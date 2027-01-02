import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import pool from "../../config/database.js";
import { applyDivisionFilter, assertOperationalScope, assertPersonnelDivisionAccess } from "../../utils/divisionAccess.js";
import { hasEffectivePermission, loadAccount } from "../../utils/account.js";
import { fail, resolveWorkSlot } from "../../utils/presence.js";

async function faceTransaction(orgId, actor, permission, action) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT id FROM organisations WHERE id = $1 FOR UPDATE", [orgId]);
    const current = await loadAccount(client, { id: String(actor.id), organisationId: orgId });
    if (!current?.actif || String(current.organisation_id) !== String(orgId) || !hasEffectivePermission(current, permission)) {
      fail(403, "Accès non autorisé.");
    }
    assertOperationalScope(current);
    const result = await action(client, current);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function findPersonnel(db, targetId, orgId, actor, activeOnly = false) {
  const { rows: [target] } = await db.query(`
    SELECT p.id, p.nom, p.prenom, p.poste, p.division_id, p.actif, d.nom AS departement_nom
    FROM personnel p LEFT JOIN divisions d ON d.id = p.division_id AND d.organisation_id = p.organisation_id
    WHERE p.id = $1 AND p.organisation_id = $2`, [targetId, orgId]);
  if (!target) fail(404, "Personnel introuvable dans votre organisation.");
  assertPersonnelDivisionAccess(actor, target);
  if (activeOnly && !target.actif) fail(400, "Ce personnel est inactif.");
  return target;
}

export function getPythonServiceUrl(env = process.env) {
  let url = env.PYTHON_SERVICE_URL?.trim();
  if (["preview", "production"].includes(env.VERCEL_ENV) &&
      (!url || /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1)(?::\d+)?\/?$/i.test(url))) {
    return "https://presence-python-ai.onrender.com";
  }
  if (!url) return "http://127.0.0.1:8000";
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    url = `https://${url}`;
  }
  return url.replace(/\/+$/, "");
}

const ACTIVE_ENGINE = "MediaPipeFaceLandmarker";

function challengeSignature(payload, { organisationId, actor, sessionId }) {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32 || !sessionId) fail(503, "Session de borne indisponible.");
  return createHmac("sha256", secret)
    .update(JSON.stringify(["face-challenge-v1", String(organisationId), String(actor.id), sessionId, payload]))
    .digest();
}

// Signed by Express only; stateless even when the API runs on Vercel.
// This prevents a token obtained directly from the Python service from authorizing a pointage.
function sealChallenge(data, context) {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return payload + "." + challengeSignature(payload, context).toString("base64url");
}

function openChallenge(token, context) {
  const parts = token.split(".");
  if (parts.length !== 2 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) {
    fail(400, "Challenge invalide. Recommencez le pointage.");
  }
  const [payload, signature] = parts;
  const actual = Buffer.from(signature, "base64url");
  const expected = challengeSignature(payload, context);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    fail(400, "Challenge invalide pour cette session. Recommencez le pointage.");
  }
  let data;
  try { data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); }
  catch { fail(400, "Challenge invalide."); }
  if (!data || !Number.isFinite(data.expires) || Date.now() >= data.expires) {
    fail(400, "Challenge expiré. Recommencez le pointage.");
  }
  return data;
}

async function callActivePython(endpoint, payload) {
  let response;
  try {
    response = await fetch(`${getPythonServiceUrl()}/challenge/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(35000),
    });
  } catch {
    fail(503, "Le service biométrique est indisponible. Réessayez dans un instant.");
  }
  if (response.status === 404 || response.status === 405) {
    fail(503, "Le serveur biométrique doit être mis à jour pour MediaPipe Face Landmarker.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    fail(response.status >= 500 ? 503 : 422, "Analyse biométrique impossible. Réessayez.");
  }
  return data;
}

async function loadKnownProfiles(organisationId, actor) {
    const params = [organisationId];
    const scope = applyDivisionFilter(actor, params);
    const { rows } = await pool.query(`
      SELECT fp.id, fp.personnel_id, fp.face_embedding, fp.updated_at::text AS version
      FROM face_profiles fp JOIN personnel p ON p.id = fp.personnel_id
      WHERE p.actif = true AND p.organisation_id = $1${scope}`, params);

    return rows;
}

function knownFaces(rows) {
  return rows.map(r => ({
    user_id: r.personnel_id,
    embedding: typeof r.face_embedding === "string" ? JSON.parse(r.face_embedding) : r.face_embedding,
  }));
}

function validChallenge(result) {
  return result.challenge_required === true && ["left", "right"].includes(result.direction)
    && typeof result.challenge_id === "string" && /^[A-Za-z0-9_-]{20,128}$/.test(result.challenge_id);
}

export class FaceService {
  static async checkPythonHealth() {
    const baseUrl = getPythonServiceUrl();
    try {
      const response = await fetch(`${baseUrl}/health`, {
        method: "GET",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) return { online: false, status: response.status, url: baseUrl };
      const data = await response.json();
      return { online: true, ...data, passiveReady: data.passive_model === "MiniFASNetV1SE", challengeReady: data.liveness_model === ACTIVE_ENGINE && data.challenge_ready === true, deferredChallengeReady: data.liveness_model === ACTIVE_ENGINE && data.deferred_challenge_ready === true };
    } catch (error) {
      console.warn(`Health check échoué vers ${baseUrl}:`, error.message);
      return { online: false, error: error.message, url: baseUrl };
    }
  }

  // Enrôlement du profil facial d'un agent
  static async enroll(targetId, imageBase64, organisationId, actor) {
    if (!targetId) {
      throw Object.assign(new Error("L'identifiant du personnel est requis."), { status: 400 });
    }
    if (!imageBase64 || typeof imageBase64 !== "string") {
      throw Object.assign(new Error("Une image au format base64 est requise."), { status: 400 });
    }

    assertOperationalScope(actor);
    const target = await findPersonnel(pool, targetId, organisationId, actor, true);

    // Appel au service Python
    const baseUrl = getPythonServiceUrl();
    let aiResponse;
    try {
      aiResponse = await fetch(`${baseUrl}/enroll`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: imageBase64,
          user_id: target.id,
        }),
        signal: AbortSignal.timeout(35000),
      });
    } catch (fetchErr) {
      console.error(`Échec appel POST ${baseUrl}/enroll:`, fetchErr);
      const isTimeout = fetchErr.name === "TimeoutError" || fetchErr.name === "AbortError";
      throw Object.assign(
        new Error(
          isTimeout
            ? "Le service biométrique met du temps à répondre. Réessayez dans un instant."
            : "Le service biométrique est injoignable. Réessayez dans un instant."
        ),
        { status: 503 }
      );
    }

    const aiData = await aiResponse.json().catch(() => ({}));
    if (!aiResponse.ok || !aiData.success || !aiData.embedding) {
      const msg = aiData.detail || aiData.message || "Erreur lors de la détection faciale.";
      throw Object.assign(new Error(msg), { status: aiResponse.status >= 400 && aiResponse.status < 500 ? aiResponse.status : 422 });
    }

    // Sauvegarde du vecteur facial
    const embeddingJson = JSON.stringify(aiData.embedding);
    const dbRes = await faceTransaction(organisationId, actor, "face_enroll", async (client, current) => {
      await findPersonnel(client, target.id, organisationId, current, true);
      return client.query(`
        INSERT INTO face_profiles (personnel_id, face_embedding, updated_at)
        VALUES ($1, $2::json, now())
        ON CONFLICT (personnel_id) WHERE (personnel_id IS NOT NULL)
        DO UPDATE SET face_embedding = EXCLUDED.face_embedding, updated_at = now()
        RETURNING id, personnel_id, created_at, updated_at`, [target.id, embeddingJson]);
    });

    return {
      success: true,
      profile: dbRes.rows[0],
      personnel: {
        id: target.id,
        nom: target.nom,
        prenom: target.prenom,
        poste: target.poste || "",
        departement_nom: target.departement_nom || "",
      },
      message: `Profil facial enregistré pour ${target.prenom} ${target.nom}.`,
    };
  }

  // Pointage par scan facial
  static async startChallenge(image, context) {
    const { organisationId, actor } = context;
    assertOperationalScope(actor);
    const knownRows = await loadKnownProfiles(organisationId, actor);

    if (knownRows.length === 0) {
      return {
        match: false,
        message: "Aucun profil facial n'est encore enregistré.",
        confidence: 0,
      };
    }

    const known_faces = knownFaces(knownRows);

    // Identify the frontal capture once, before the random direction is revealed.
    const result = await callActivePython("start", { image, known_faces, threshold: 0.55 });
    if (result.match !== true || result.challenge_required !== true) {
      return {
        match: false,
        livenessRejected: result.livenessRejected === true,
        confidence: result.confidence || 0,
        message: result.message || "Visage non reconnu ou confiance insuffisante.",
      };
    }
    const profile = knownRows.find(row => String(row.personnel_id) === String(result.user_id));
    if (!profile || !["left", "right"].includes(result.direction)
      || typeof result.challenge_id !== "string" || !/^[A-Za-z0-9_-]{20,128}$/.test(result.challenge_id)) {
      fail(503, "Réponse biométrique invalide.");
    }

    const challengeToken = sealChallenge({
      challenge_id: result.challenge_id,
      expires: Date.now() + 25_000,
      profile_id: String(profile.id),
      personnel_id: String(profile.personnel_id),
      version: profile.version,
    }, context);
    return { challengeRequired: true, challengeToken, direction: result.direction };
  }

  // Lightweight reservation: the capture is committed before direction is revealed.
  static async reserveChallenge(imageDigest, context) {
    assertOperationalScope(context.actor);
    const result = await callActivePython("reserve", { image_digest: imageDigest });
    if (!validChallenge(result)) fail(503, "Challenge biométrique indisponible.");
    const challengeToken = sealChallenge({
      protocol: "deferred",
      challenge_id: result.challenge_id,
      image_digest: imageDigest,
      expires: Date.now() + 25_000,
    }, context);
    return { challengeRequired: true, challengeToken, direction: result.direction };
  }

  // The Python challenge is single-use; no database table or API instance state.
  static async checkIn(challengeToken, frames, context, image) {
    const { organisationId, actor } = context;
    assertOperationalScope(actor);
    const signed = openChallenge(challengeToken, context);
    let verifyResult;
    let matchedProfile;
    if (signed.protocol === "deferred") {
      if (!image || createHash("sha256").update(image, "utf8").digest("hex") !== signed.image_digest) {
        fail(400, "La capture frontale a changé ou est absente. Recommencez le pointage.");
      }
      const knownRows = await loadKnownProfiles(organisationId, actor);
      if (!knownRows.length) return { match: false, message: "Aucun profil facial n'est encore enregistré.", confidence: 0 };
      verifyResult = await callActivePython("complete", {
        challenge_id: signed.challenge_id, image, frames, known_faces: knownFaces(knownRows), threshold: 0.55,
      });
      matchedProfile = knownRows.find(row => String(row.personnel_id) === String(verifyResult.user_id));
      if (matchedProfile) matchedProfile = { ...matchedProfile, personnel_id: String(matchedProfile.personnel_id) };
    } else {
      // Compatible with a previously loaded kiosk during the deployment.
      if (image !== undefined) fail(400, "Challenge facial incohérent. Recommencez.");
      verifyResult = await callActivePython("finish", { challenge_id: signed.challenge_id, frames });
      if (String(verifyResult.user_id) === signed.personnel_id) {
        matchedProfile = { id: signed.profile_id, personnel_id: signed.personnel_id, version: signed.version };
      }
    }
    if (verifyResult.liveness_verified !== true || verifyResult.match !== true) {
      return {
        match: false,
        livenessRejected: verifyResult.liveness_verified !== true,
        confidence: verifyResult.confidence || 0,
        message: verifyResult.message || (verifyResult.liveness_verified === true
          ? "Visage non reconnu ou confiance insuffisante." : "Mouvement non validé. Recommencez."),
      };
    }
    if (!matchedProfile) {
      return { match: false, message: "Challenge facial incohérent. Recommencez.", confidence: 0 };
    }

    return faceTransaction(organisationId, actor, "kiosk", async (client, current) => {
      const id = matchedProfile.personnel_id;
      const agent = await findPersonnel(client, id, organisationId, current, true);
      const { rowCount } = await client.query(
        "SELECT id FROM face_profiles WHERE id = $1 AND personnel_id = $2 AND updated_at::text IS NOT DISTINCT FROM $3",
        [matchedProfile.id, id, matchedProfile.version]
      );
      if (!rowCount) return { match: false, message: "Profil facial modifié. Recommencez le pointage.", confidence: 0 };

      const personnel = { id, nom: agent.nom, prenom: agent.prenom, poste: agent.poste || "", departement_nom: agent.departement_nom || "" };
      const confidence = verifyResult.confidence;
      const { rows: [clock] } = await client.query(
        `SELECT CURRENT_TIMESTAMP AS now,
                to_char(CURRENT_TIMESTAMP AT TIME ZONE fuseau_horaire, 'YYYY-MM-DD') AS date,
                to_char(CURRENT_TIMESTAMP AT TIME ZONE fuseau_horaire, 'HH24:MI') AS time,
                extract(dow FROM CURRENT_TIMESTAMP AT TIME ZONE fuseau_horaire)::int AS day,
                pointage_facial
         FROM organisations WHERE id = $1`, [organisationId]
      );
      if (!clock?.pointage_facial) {
        return { match: false, confidence, message: "Le pointage par reconnaissance faciale est désactivé pour cette organisation." };
      }

      const { rows: schedules } = await client.query(
        `SELECT jour_semaine, periode, fin_jour_suivant, to_char(heure_debut, 'HH24:MI') AS start,
                to_char(heure_fin, 'HH24:MI') AS end, to_char(heure_limite_absence, 'HH24:MI') AS cutoff,
                tolerance_retard_minutes AS tolerance FROM horaires_travail
         WHERE organisation_id = $1 AND jour_travaille = true ORDER BY heure_debut`, [organisationId]
      );
      const { date, previous, schedule } = resolveWorkSlot(clock, schedules);
      const slot = schedule.periode;

      const { rows: [presence] } = await client.query(
        `SELECT id, arrivee_at, depart_at FROM presences_journalieres
         WHERE organisation_id = $1 AND personnel_id = $2 AND date_presence = $3 AND periode = $4
         FOR UPDATE`, [organisationId, id, date, slot]
      );
      if (presence?.depart_at) fail(409, "Vous avez déjà pointé votre arrivée et votre départ pour ce créneau.");

      const { rows: [last] } = await client.query(
        "SELECT type, horodatage AS timestamp FROM pointages WHERE personnel_id = $1 AND organisation_id = $2 ORDER BY horodatage DESC, id DESC LIMIT 1",
        [id, organisationId]
      );
      if (last && new Date(clock.now) - new Date(last.timestamp) < 30000) {
        return { match: true, alreadyProcessed: true, type: last.type, confidence, personnel,
          message: `Pointage déjà enregistré pour ${agent.prenom} ${agent.nom}.` };
      }

      const type = presence?.arrivee_at ? "DEPARTURE" : "ARRIVAL";
      const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
      const arrivalMinutes = minutes(clock.time) + (previous ? 1440 : 0);
      if (type === "ARRIVAL" && schedule.cutoff) {
        const cutoff = minutes(schedule.cutoff) + (schedule.fin_jour_suivant && schedule.cutoff < schedule.start ? 1440 : 0);
        if (arrivalMinutes > cutoff) {
          return { match: true, rejected: true, confidence, personnel, cutoff: schedule.cutoff, slot: slot.toLowerCase(),
            message: `Heure limite de retard dépassée (${schedule.cutoff}). Pointage non validé.` };
        }
      }

      const { rows: [attendance] } = await client.query(
        `INSERT INTO pointages (organisation_id, personnel_id, type, confidence, source, horodatage, cle_idempotence)
         VALUES ($1, $2, $3, $4, 'FACE_RECOGNITION', now(), gen_random_uuid())
         RETURNING id, organisation_id, personnel_id, type, horodatage AS timestamp, confidence, source`,
        [organisationId, id, type, confidence]
      );
      if (type === "DEPARTURE") {
        await client.query("UPDATE presences_journalieres SET depart_at = $3, updated_at = now() WHERE organisation_id = $1 AND id = $2",
          [organisationId, presence.id, clock.now]);
      } else {
        const { rows: [stale] } = await client.query(
          `SELECT id FROM presences_journalieres
           WHERE organisation_id = $1 AND personnel_id = $2 AND arrivee_at IS NOT NULL AND depart_at IS NULL
           ORDER BY date_presence DESC, id DESC LIMIT 1`, [organisationId, id]
        );
        if (stale) {
          await client.query("UPDATE presences_journalieres SET depart_at = $3, updated_at = now() WHERE organisation_id = $1 AND id = $2",
            [organisationId, stale.id, clock.now]);
        }
        const late = Math.max(0, arrivalMinutes - minutes(schedule.start) - schedule.tolerance);
        await client.query(
          `INSERT INTO presences_journalieres (organisation_id, personnel_id, date_presence, periode, arrivee_at, statut, retard_minutes, source)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'AUTOMATIC')
           ON CONFLICT (organisation_id, personnel_id, date_presence, periode) DO UPDATE SET
             arrivee_at = coalesce(presences_journalieres.arrivee_at, EXCLUDED.arrivee_at),
             statut = CASE WHEN presences_journalieres.arrivee_at IS NULL THEN EXCLUDED.statut ELSE presences_journalieres.statut END,
             retard_minutes = CASE WHEN presences_journalieres.arrivee_at IS NULL THEN EXCLUDED.retard_minutes ELSE presences_journalieres.retard_minutes END,
             updated_at = now()`,
          [organisationId, id, date, slot, clock.now, late ? "LATE" : "PRESENT", late]
        );
      }
      const message = type === "ARRIVAL" ? "Arrivée enregistrée" : "Départ enregistré";
      return { match: true, attendance, type, confidence, personnel, message: `${message} pour ${agent.prenom} ${agent.nom}.` };
    });
  }

  static async listPersonnelWithEnrollmentStatus(organisationId, actor) {
    assertOperationalScope(actor);
    const params = [organisationId];
    const scope = applyDivisionFilter(actor, params);
    const query = `
      SELECT
        p.id,
        p.nom,
        p.prenom,
        p.poste,
        p.actif,
        p.organisation_id,
        p.division_id,
        d.nom AS departement_nom,
        d.nom AS division_nom,
        (fp.id IS NOT NULL) AS is_enrolled,
        coalesce(fp.updated_at, fp.created_at) AS enrolled_at
      FROM personnel p
      LEFT JOIN divisions d ON d.id = p.division_id
      LEFT JOIN face_profiles fp ON fp.personnel_id = p.id
      WHERE p.actif = true AND p.organisation_id = $1${scope}
      ORDER BY p.nom, p.prenom`;
    const { rows } = await pool.query(query, params);
    return rows;
  }

  static async deleteFaceProfile(targetId, organisationId, actor) {
    return faceTransaction(organisationId, actor, "face_enroll", async (client, current) => {
      await findPersonnel(client, targetId, organisationId, current);
      const result = await client.query("DELETE FROM face_profiles WHERE personnel_id = $1 RETURNING id", [targetId]);
      return { success: result.rowCount > 0 };
    });
  }

  static async getRecentAttendances(limit, orgId, actor) {
    assertOperationalScope(actor);
    const safeLimit = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 100) : 20;
    const params = [safeLimit, orgId];
    const scope = applyDivisionFilter(actor, params);
    const query = `
      SELECT
        pt.id,
        pt.personnel_id,
        pt.organisation_id,
        pt.type,
        pt.horodatage AS timestamp,
        pt.confidence,
        pt.source,
        coalesce(p.nom, 'Agent') AS nom,
        coalesce(p.prenom, '') AS prenom,
        coalesce(p.poste, '') AS poste,
        d.nom AS departement_nom,
        d.nom AS division_nom
      FROM pointages pt
      JOIN personnel p ON p.id = pt.personnel_id AND p.organisation_id = pt.organisation_id
      LEFT JOIN divisions d ON d.id = p.division_id
      WHERE pt.organisation_id = $2${scope}
      ORDER BY pt.horodatage DESC, pt.id DESC
      LIMIT $1
    `;
    const { rows } = await pool.query(query, params);
    return rows;
  }
}

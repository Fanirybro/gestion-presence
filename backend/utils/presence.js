import pool from "../config/database.js";
import { applyDivisionFilter, assertOperationalScope, assertPersonnelDivisionAccess } from "./divisionAccess.js";
import { hasEffectivePermission, loadAccount } from "./account.js";
export function fail(status, message) { throw Object.assign(new Error(message), { status }); }

// clock is already in the organisation's timezone. Only enabled schedules are supplied.
export function resolveWorkSlot(clock, schedules) {
  const previous = schedules.find(s => s.jour_semaine === (clock.day + 6) % 7 &&
    s.fin_jour_suivant && clock.time < s.end);
  const today = schedules.filter(s => s.jour_semaine === clock.day);
  const schedule = previous
    ?? today.find(s => clock.time >= s.start && (s.fin_jour_suivant || clock.time < s.end))
    ?? today.find(s => clock.time < s.start)
    ?? today.at(-1);
  if (!schedule) fail(409, "Jour non travaillé. Aucun créneau de travail prévu aujourd’hui.");
  let date = clock.date;
  if (previous) {
    const day = new Date(date + "T12:00:00Z");
    day.setUTCDate(day.getUTCDate() - 1);
    date = day.toISOString().slice(0, 10);
  }
  return { date, previous, schedule };
}

export const validId = value => typeof value === "string" && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
export const validDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= "0001-01-01" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export const validTime = value => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export function inputBody(req, keys) {
  const value = req.body;
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) fail(400, "Champs invalides.");
  return value;
}
export function reason(value) {
  if (typeof value !== "string" || value.trim().length < 5 || value.trim().length > 500) fail(400, "Un motif de 5 à 500 caractères est obligatoire.");
  return value.trim();
}
export function presenceController(action, { permission }) {
  return async (req, res, next) => {
    let client;
    try {
      if (req.params.id && !validId(req.params.id)) fail(400, "Identifiant invalide.");
      client = await pool.connect();
      await client.query("BEGIN");
      await client.query("SELECT id FROM organisations WHERE id = $1 FOR UPDATE", [req.user.organisation_id]);
      const actor = await loadAccount(client, { id: String(req.session.userId), organisationId: req.user.organisation_id });
      if (!actor?.actif || String(actor.organisation_id) !== String(req.user.organisation_id)) fail(403, "Accès non autorisé.");
      if (!hasEffectivePermission(actor, permission)) fail(403, "Accès non autorisé.");
      assertOperationalScope(actor);
      req.actor = actor;
      const result = await action(req, client);
      await client.query("COMMIT");
      res.json(result);
    } catch (error) {
      if (client) await client.query("ROLLBACK").catch(() => {});
      if (error.status) return res.status(error.status).json({ message: error.message });
      if (["23514", "23502", "22007", "22008"].includes(error.code)) return res.status(400).json({ message: "Dates ou horaires incohérents." });
      next(error);
    } finally { client?.release(); }
  };
}
export const attendanceSelect = `SELECT p.id, p.personnel_id AS "agentId", to_char(p.date_presence, 'YYYY-MM-DD') AS date,
  p.periode,
  coalesce(to_char(p.arrivee_at AT TIME ZONE o.fuseau_horaire, 'HH24:MI'), '') AS "arrivalAt",
  coalesce(to_char(p.depart_at AT TIME ZONE o.fuseau_horaire, 'HH24:MI'), '') AS "departureAt",
  coalesce(to_char(p.arrivee_at AT TIME ZONE o.fuseau_horaire, 'YYYY-MM-DD'), '') AS "arrivalDate",
  coalesce(to_char(p.depart_at AT TIME ZONE o.fuseau_horaire, 'YYYY-MM-DD'), '') AS "departureDate",
  p.statut AS status, p.retard_minutes AS "lateMinutes", p.source, p.remarque AS note,
  p.updated_at::text AS version FROM presences_journalieres p JOIN organisations o ON o.id = p.organisation_id`;
export async function attendanceById(client, org, id) {
  const row = (await client.query(attendanceSelect + " WHERE p.organisation_id = $1 AND p.id = $2", [org, id])).rows[0];
  if (!row) fail(404, "Pointage introuvable.");
  return row;
}

export async function assertAgentDivision(client, org, actor, agentId) {
  const { rows } = await client.query("SELECT division_id FROM personnel WHERE organisation_id=$1 AND id=$2", [org, agentId]);
  assertPersonnelDivisionAccess(actor, rows[0]);
}

// Materialize missing absences per slot (MATIN, APRES_MIDI, SOIR) as soon as its cutoff has passed.
// Never replace an arrival or an explicit manual correction.
export async function reconcileAbsences(client, org, start, end, actor = "COORDINATOR") {
  const params = [org, start, end];
  const scope = applyDivisionFilter(actor, params);
  await client.query(`WITH days AS (
    SELECT generate_series($2::date, $3::date, interval '1 day')::date AS day
  ), expected AS (
    SELECT p.id AS person, d.day, h.periode,
      ((d.day + h.heure_limite_absence +
        CASE WHEN h.fin_jour_suivant AND h.heure_limite_absence < h.heure_debut THEN interval '1 day' ELSE interval '0 day' END)
        AT TIME ZONE o.fuseau_horaire) AS cutoff,
      EXISTS (SELECT 1 FROM absences_autorisees a WHERE a.organisation_id = $1 AND a.personnel_id = p.id AND a.annule_at IS NULL
        AND d.day BETWEEN a.date_debut AND a.date_fin AND (a.type IN ('LEAVE', 'MISSION') OR
          (NOT h.fin_jour_suivant AND a.heure_debut <= h.heure_debut AND a.heure_fin >= h.heure_fin))) AS justified
    FROM days d JOIN organisations o ON o.id = $1
    JOIN personnel p ON p.organisation_id = o.id AND p.actif = true${scope}
      AND d.day >= (p.created_at AT TIME ZONE o.fuseau_horaire)::date
      AND (p.date_embauche IS NULL OR d.day >= least(p.date_embauche, (CURRENT_TIMESTAMP AT TIME ZONE o.fuseau_horaire)::date))
    JOIN horaires_travail h ON h.organisation_id = o.id AND h.jour_travaille = true AND h.jour_semaine = extract(dow FROM d.day)
  ) INSERT INTO presences_journalieres (organisation_id, personnel_id, date_presence, periode, statut, retard_minutes, source)
    SELECT $1, person, day, periode, CASE WHEN justified THEN 'JUSTIFIED' ELSE 'ABSENT' END, 0, 'AUTOMATIC' FROM expected WHERE cutoff <= CURRENT_TIMESTAMP
    ON CONFLICT (organisation_id, personnel_id, date_presence, periode) DO UPDATE SET statut = EXCLUDED.statut, updated_at = now()
    WHERE presences_journalieres.source = 'AUTOMATIC' AND presences_journalieres.arrivee_at IS NULL
      AND presences_journalieres.statut IS DISTINCT FROM EXCLUDED.statut`, params);
}

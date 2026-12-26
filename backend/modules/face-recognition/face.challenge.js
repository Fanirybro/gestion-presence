import { createHash, randomUUID } from "node:crypto";
import pool from "../../config/database.js";
import { fail } from "../../utils/presence.js";
import { assertOperationalScope } from "../../utils/divisionAccess.js";

function sessionKey(req) {
  return createHash("sha256")
    .update(JSON.stringify([req.sessionID, req.user.id, req.user.organisation_id]))
    .digest("hex");
}

export async function issueFaceChallenge(req) {
  assertOperationalScope(req.user);
  const key = sessionKey(req);
  const challengeId = randomUUID();
  // Legacy NOT NULL column shared with existing kiosks. No rotation is requested.
  await pool.query("DELETE FROM defis_vivacite_faciale WHERE expire_le <= now()");
  await pool.query(
    `INSERT INTO defis_vivacite_faciale (empreinte_session, identifiant_defi, sens_rotation, expire_le)
     VALUES ($1, $2, $3, now() + interval '20 seconds')
     ON CONFLICT (empreinte_session) DO UPDATE SET identifiant_defi = EXCLUDED.identifiant_defi,
       sens_rotation = EXCLUDED.sens_rotation, expire_le = EXCLUDED.expire_le`,
    [key, challengeId, "left"],
  );
  return { challengeId };
}

export async function consumeFaceChallenge(req, challengeId) {
  const { rows: [challenge] } = await pool.query(
    `DELETE FROM defis_vivacite_faciale
     WHERE empreinte_session = $1 AND identifiant_defi = $2 AND expire_le > now()
     RETURNING identifiant_defi`,
    [sessionKey(req), challengeId],
  );
  if (!challenge) fail(409, "Jeton expiré ou déjà utilisé. Recommencez le pointage.");
}

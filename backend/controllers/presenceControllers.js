import { hasEffectivePermission } from "../utils/account.js";
import { applyDivisionFilter } from "../utils/divisionAccess.js";
import { assertAgentDivision, presenceController, inputBody, fail, validDate, reason, attendanceSelect, attendanceById, reconcileAbsences } from "../utils/presence.js";

async function list(req, client) {
  const { start, end } = req.query;
  if (!validDate(start) || !validDate(end) || end < start || Date.parse(end) - Date.parse(start) > 92 * 86400000) fail(400, "Choisissez une période valide de 93 jours maximum.");
  const org = req.user.organisation_id;
  await reconcileAbsences(client, org, start, end, req.actor);
  let query = attendanceSelect + " JOIN personnel pers ON pers.id = p.personnel_id AND pers.organisation_id = p.organisation_id WHERE p.organisation_id = $1 AND p.date_presence BETWEEN $2::date AND $3::date";
  const params = [org, start, end];
  query += applyDivisionFilter(req.actor, params, { column: "pers.division_id" });
  query += " ORDER BY p.date_presence DESC, p.id";
  const { rows } = await client.query(query, params);
  return { attendance: rows };
}

export const listPresences = presenceController(list, { permission: "presences" });
export const listReportPresences = presenceController(async (req, client) => {
  const { attendance } = await list(req, client);
  const canReadNotes = hasEffectivePermission(req.actor, "presences");
  return { attendance: attendance.map(({ id, agentId, date, periode, arrivalAt, departureAt, status, lateMinutes, note }) => ({
    id, agentId, date, periode, arrivalAt, departureAt, status, lateMinutes,
    source: "",
    note: canReadNotes ? note : "",
  })) };
}, { permission: "reports" });

export const getPresence = presenceController(async (req, client) => {
  const org = req.user.organisation_id;
  const attendance = await attendanceById(client, org, req.params.id);
  await assertAgentDivision(client, org, req.actor, attendance.agentId);
  return { attendance };
}, { permission: "presences" });

export const justifyAbsence = presenceController(async (req, client) => {
  const body = inputBody(req, ["reason", "version"]), motif = reason(body.reason), org = req.user.organisation_id;
  const before = await attendanceById(client, org, req.params.id);
  await assertAgentDivision(client, org, req.actor, before.agentId);
  if (typeof body.version !== "string" || body.version !== before.version) fail(409, "Ce relevé a été modifié. Rechargez-le.");
  if (!["ABSENT", "JUSTIFIED"].includes(before.status)) fail(409, "Seule une absence peut être justifiée.");

  await client.query("UPDATE presences_journalieres SET statut='JUSTIFIED', source='MANUAL', remarque=$3, updated_at=clock_timestamp() WHERE organisation_id=$1 AND id=$2", [org, before.id, motif]);
  const attendance = await attendanceById(client, org, before.id);
  return { attendance };
}, { permission: "presences_justify" });

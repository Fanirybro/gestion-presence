import { isGlobalDivisionRole } from "./divisionAccess.js";

export function hasEffectivePermission(actor, ...keys) {
  return Boolean(actor && actor.actif !== false &&
    (isGlobalDivisionRole(actor) || keys.some(key => actor.permissions?.[key] === true)));
}

// Le rôle appartient à une adhésion ACTIVE, jamais directement au compte.
export async function loadAccount(db, { id = null, email = null, organisationId = null } = {}) {
  const { rows } = await db.query(
    `SELECT u.id, u.nom, u.prenom, u.email, u.actif, u.password_hash,
            m.organisation_id, m.role, m.status AS membership_status, m.permissions,
            COALESCE((
              SELECT json_agg(dr.division_id::text)
              FROM division_responsables dr
              JOIN divisions d ON d.id = dr.division_id
              WHERE dr.user_id = u.id AND d.organisation_id = m.organisation_id
            ), '[]'::json) AS managed_division_ids
     FROM users u
     LEFT JOIN LATERAL (
       SELECT om.organisation_id, om.role, om.status,
              (COALESCE(r.permissions, '{}'::jsonb) || COALESCE(om.permissions, '{}'::jsonb)) AS permissions
       FROM organisation_members om JOIN organisations o ON o.id = om.organisation_id
       LEFT JOIN organisation_roles r ON r.organisation_id = om.organisation_id AND r.code = om.role
       WHERE om.user_id = u.id AND om.status = 'ACTIVE' AND o.actif = true
         AND ($3::bigint IS NULL OR om.organisation_id = $3)
       ORDER BY om.id LIMIT 1
     ) m ON true
     WHERE ($1::bigint IS NOT NULL AND u.id = $1)
        OR ($2::text IS NOT NULL AND lower(u.email) = $2)`,
    [id, email, organisationId],
  );
  return rows[0];
}

export function publicAccount(account) {
  const { password_hash, ...publicUser } = account;
  return publicUser;
}

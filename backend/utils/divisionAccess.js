function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function isGlobalDivisionRole(actor) {
  if (!actor || (typeof actor === "object" && actor.actif === false)) {
    return false;
  }
  const role = typeof actor === "string" ? actor : actor.role;
  return role === "SUPERADMIN" || role === "COORDINATOR";
}

export function normalizeDivisionId(value) {
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value <= 0) return null;
    return String(value);
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^[1-9]\d{0,18}$/.test(trimmed)) return null;
  if (BigInt(trimmed) > 9223372036854775807n) return null;
  return trimmed;
}

/**
 * Retourne :
 * - `null` si le compte dispose d'un accès global (SUPERADMIN / COORDINATOR)
 * - un tableau d'identifiants de divisions normalisés (éventuellement vide) sinon.
 * Une liste vide `[]` signifie aucun accès aux données opérationnelles.
 */
export function getManagedDivisionIds(actor) {
  if (!actor || (typeof actor === "object" && actor.actif === false)) {
    return [];
  }
  if (isGlobalDivisionRole(actor)) {
    return null;
  }
  if (!Array.isArray(actor.managed_division_ids)) {
    return [];
  }
  const ids = new Set();
  for (const rawId of actor.managed_division_ids) {
    const normalized = normalizeDivisionId(rawId);
    if (normalized) ids.add(normalized);
  }
  return [...ids];
}

export function assertOperationalScope(actor) {
  if (getManagedDivisionIds(actor)?.length === 0) {
    fail(403, "Accès refusé : aucune division ne vous est attribuée.");
  }
}

export function canAccessDivision(actor, divisionId) {
  if (!actor || (typeof actor === "object" && actor.actif === false)) {
    return false;
  }
  const normalizedDivisionId = normalizeDivisionId(divisionId);
  if (!normalizedDivisionId) {
    return false;
  }
  const managedDivisionIds = getManagedDivisionIds(actor);
  if (managedDivisionIds === null) {
    return true;
  }
  return managedDivisionIds.includes(normalizedDivisionId);
}

export function assertDivisionAccess(
  actor,
  divisionId,
  message = "Accès refusé : cette division ne relève pas de votre périmètre.",
) {
  if (!canAccessDivision(actor, divisionId)) {
    fail(403, message);
  }
  return normalizeDivisionId(divisionId);
}

export function assertPersonnelDivisionAccess(
  actor,
  personnel,
  message = "Accès refusé : cet agent appartient à une autre division.",
) {
  if (!actor || (typeof actor === "object" && actor.actif === false)) {
    fail(403, message);
  }
  if (!personnel || typeof personnel !== "object") {
    fail(403, message);
  }
  if (isGlobalDivisionRole(actor)) {
    const rawDivisionId = personnel.division_id;
    if (rawDivisionId !== null && rawDivisionId !== undefined && rawDivisionId !== "") {
      if (!normalizeDivisionId(rawDivisionId)) {
        fail(403, message);
      }
    }
    return true;
  }
  assertDivisionAccess(actor, personnel.division_id, message);
  return true;
}

export function applyDivisionFilter(actor, params, options = {}) {
  if (!Array.isArray(params)) {
    throw new TypeError("params doit être un tableau.");
  }
  const opts = typeof options === "string" ? { column: options } : (options ?? {});
  const column = opts.column ?? "p.division_id";
  const prefix = opts.prefix ?? "AND";

  if (typeof column !== "string" || !/^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(column)) {
    throw new Error("Nom de colonne SQL invalide.");
  }

  const managedDivisionIds = getManagedDivisionIds(actor);
  if (managedDivisionIds === null) {
    return "";
  }
  if (managedDivisionIds.length === 0) {
    return prefix ? ` ${prefix} 1 = 0` : "1 = 0";
  }

  params.push(managedDivisionIds);
  const condition = `${column}::text = ANY($${params.length})`;
  return prefix ? ` ${prefix} ${condition}` : condition;
}

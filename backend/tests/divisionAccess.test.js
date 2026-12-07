import test from "node:test";
import assert from "node:assert/strict";
import {
  isGlobalDivisionRole,
  normalizeDivisionId,
  getManagedDivisionIds,
  canAccessDivision,
  assertDivisionAccess,
  assertPersonnelDivisionAccess,
  applyDivisionFilter,
} from "../utils/divisionAccess.js";

test("divisionAccess : distinction Coordonnateur, Responsable avec/sans division et ID invalides", () => {
  const coordinator = { id: "1", role: "COORDINATOR", actif: true, managed_division_ids: [] };
  const superadmin = { id: "2", role: "SUPERADMIN", actif: true, managed_division_ids: [] };
  const manager = { id: "3", role: "SECRETARY", actif: true, managed_division_ids: ["4", 7, " 4 ", "invalid", "-1"] };
  const managerNoDivision = { id: "4", role: "SECRETARY", actif: true, managed_division_ids: [] };
  const managerMissingList = { id: "5", role: "ADMIN", actif: true };
  const inactiveCoordinator = { id: "6", role: "COORDINATOR", actif: false, managed_division_ids: [] };

  assert.equal(isGlobalDivisionRole(coordinator), true);
  assert.equal(isGlobalDivisionRole(superadmin), true);
  assert.equal(isGlobalDivisionRole(manager), false);
  assert.equal(isGlobalDivisionRole(inactiveCoordinator), false);

  assert.equal(normalizeDivisionId(" 12 "), "12");
  assert.equal(normalizeDivisionId(12), "12");
  assert.equal(normalizeDivisionId(0), null);
  assert.equal(normalizeDivisionId(-5), null);
  assert.equal(normalizeDivisionId("abc"), null);
  assert.equal(normalizeDivisionId(null), null);
  assert.equal(normalizeDivisionId(undefined), null);
  assert.equal(normalizeDivisionId(""), null);

  // Coordonnateur => null (accès global), Responsable sans division => [] (aucun accès)
  assert.equal(getManagedDivisionIds(coordinator), null);
  assert.equal(getManagedDivisionIds(superadmin), null);
  assert.deepEqual(getManagedDivisionIds(manager), ["4", "7"]);
  assert.deepEqual(getManagedDivisionIds(managerNoDivision), []);
  assert.deepEqual(getManagedDivisionIds(managerMissingList), []);
  assert.deepEqual(getManagedDivisionIds(inactiveCoordinator), []);
  assert.deepEqual(getManagedDivisionIds(null), []);

  // canAccessDivision
  assert.equal(canAccessDivision(coordinator, "4"), true);
  assert.equal(canAccessDivision(coordinator, 99), true);
  assert.equal(canAccessDivision(coordinator, null), false);
  assert.equal(canAccessDivision(coordinator, undefined), false);
  assert.equal(canAccessDivision(coordinator, "abc"), false);

  assert.equal(canAccessDivision(manager, "4"), true);
  assert.equal(canAccessDivision(manager, 7), true);
  assert.equal(canAccessDivision(manager, "8"), false);
  assert.equal(canAccessDivision(manager, null), false);
  assert.equal(canAccessDivision(manager, "invalid"), false);

  assert.equal(canAccessDivision(managerNoDivision, "4"), false);
  assert.equal(canAccessDivision(managerMissingList, "4"), false);
  assert.equal(canAccessDivision(inactiveCoordinator, "4"), false);

  // assertDivisionAccess
  assert.equal(assertDivisionAccess(coordinator, 4), "4");
  assert.equal(assertDivisionAccess(manager, "7"), "7");
  assert.throws(() => assertDivisionAccess(manager, "9"), { status: 403 });
  assert.throws(() => assertDivisionAccess(managerNoDivision, "4"), { status: 403 });
  assert.throws(() => assertDivisionAccess(coordinator, null), { status: 403 });
  assert.throws(() => assertDivisionAccess(coordinator, "bad"), { status: 403 });

  // assertPersonnelDivisionAccess
  assert.equal(assertPersonnelDivisionAccess(coordinator, { id: "10", division_id: "4" }), true);
  assert.equal(assertPersonnelDivisionAccess(coordinator, { id: "11", division_id: null }), true);
  assert.throws(() => assertPersonnelDivisionAccess(coordinator, { id: "12", division_id: "abc" }), { status: 403 });
  assert.equal(assertPersonnelDivisionAccess(manager, { id: "10", division_id: "4" }), true);
  assert.throws(() => assertPersonnelDivisionAccess(manager, { id: "11", division_id: null }), { status: 403 });
  assert.throws(() => assertPersonnelDivisionAccess(manager, { id: "12", division_id: "9" }), { status: 403 });
  assert.throws(() => assertPersonnelDivisionAccess(managerNoDivision, { id: "10", division_id: "4" }), { status: 403 });
  assert.throws(() => assertPersonnelDivisionAccess(manager, null), { status: 403 });

  // applyDivisionFilter
  const coordParams = ["7"];
  assert.equal(applyDivisionFilter(coordinator, coordParams), "");
  assert.deepEqual(coordParams, ["7"]);

  const mgrParams = ["7"];
  assert.equal(applyDivisionFilter(manager, mgrParams), " AND p.division_id::text = ANY($2)");
  assert.deepEqual(mgrParams, ["7", ["4", "7"]]);

  const emptyParams = ["7"];
  assert.equal(applyDivisionFilter(managerNoDivision, emptyParams, { column: "pers.division_id" }), " AND 1 = 0");
  assert.deepEqual(emptyParams, ["7"]);

  const whereParams = [];
  assert.equal(applyDivisionFilter(manager, whereParams, { column: "p.division_id", prefix: "WHERE" }), " WHERE p.division_id::text = ANY($1)");
  assert.deepEqual(whereParams, [["4", "7"]]);
});

import test from "node:test";
import assert from "node:assert/strict";
import { requirePermission } from "../middlewares/authMiddlewares.js";

function runMiddleware(middleware, user) {
  const req = user === undefined ? {} : { user };
  let statusCode = null;
  let body = null;
  let nextCalled = false;

  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
  };

  middleware(req, res, () => {
    nextCalled = true;
  });

  return { statusCode, body, nextCalled };
}

test("requirePermission : contrôle strict des permissions sans contournement par division", () => {
  const middleware = requirePermission("agents_manage", "agents");

  const unauthenticated = runMiddleware(middleware, undefined);
  assert.equal(unauthenticated.nextCalled, false);
  assert.equal(unauthenticated.statusCode, 401);

  const coordinator = runMiddleware(middleware, { role: "COORDINATOR", permissions: {} });
  assert.equal(coordinator.nextCalled, true);

  const superadmin = runMiddleware(middleware, { role: "SUPERADMIN", permissions: {} });
  assert.equal(superadmin.nextCalled, true);

  const divisionManagerWithoutPerm = runMiddleware(middleware, {
    role: "SECRETARY",
    managed_division_ids: ["1", "2"],
    permissions: { presences: true },
  });
  assert.equal(divisionManagerWithoutPerm.nextCalled, false);
  assert.equal(divisionManagerWithoutPerm.statusCode, 403);

  const nonBooleanPerm = runMiddleware(middleware, {
    role: "SECRETARY",
    managed_division_ids: ["1"],
    permissions: { agents: "true" },
  });
  assert.equal(nonBooleanPerm.nextCalled, false);
  assert.equal(nonBooleanPerm.statusCode, 403);

  const authorizedUser = runMiddleware(middleware, {
    role: "SECRETARY",
    managed_division_ids: ["1"],
    permissions: { agents_manage: true },
  });
  assert.equal(authorizedUser.nextCalled, true);

  const noArgsMiddleware = requirePermission();
  const blockedWhenEmpty = runMiddleware(noArgsMiddleware, {
    role: "SECRETARY",
    managed_division_ids: ["1"],
    permissions: { agents: true },
  });
  assert.equal(blockedWhenEmpty.nextCalled, false);
  assert.equal(blockedWhenEmpty.statusCode, 403);
});

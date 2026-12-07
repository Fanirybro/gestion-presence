import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import pool from "../config/database.js";
import presences from "../routes/presenceRoutes.js";
import absences from "../routes/absenceRoutes.js";

test("présences et absences : droits et périmètre par division", async t => {
  const originals = { query: pool.query, connect: pool.connect };
  const actor = { id: "10", actif: true, organisation_id: "7", role: "ADMIN" };
  const agents = [
    { id: "1", division_id: "4", actif: true },
    { id: "2", division_id: "5", actif: true },
  ];
  const attendance = agents.map(p => ({ id: p.id, agentId: p.id, status: "ABSENT", date: "2026-12-05", version: "v1", note: "Motif personnel" }));
  let leaves, writes;
  t.beforeEach(() => {
    actor.permissions = { presences: true, leaves: true };
    actor.managed_division_ids = ["4"];
    leaves = agents.map(p => ({ id: p.id, agentId: p.id, cancelled: false, version: "v1" }));
    writes = [];
  });
  const account = async () => ({ rows: [actor] });
  pool.query = account;
  pool.connect = async () => ({
    release() {},
    async query(sql, values = []) {
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) return { rows: [] };
      if (sql.includes("LEFT JOIN LATERAL")) return account();
      assert.equal(values[0], "7");
      if (sql.startsWith("SELECT id FROM organisations")) return { rows: [{ id: "7" }] };
      if (sql.startsWith("WITH days")) {
        assert.match(sql, /p.division_id::text = ANY\(\$4\)/);
        assert.deepEqual(values[3], actor.managed_division_ids);
        return { rows: [] };
      }
      if (sql.includes("FROM presences_journalieres p")) {
        if (sql.includes("p.date_presence BETWEEN")) {
          assert.match(sql, /pers.division_id::text = ANY\(\$4\)/);
          return { rows: attendance.filter(row => values[3].includes(agents.find(agent => agent.id === row.agentId).division_id)) };
        }
        return { rows: attendance.filter(row => row.id === values[1]) };
      }
      if (sql.includes("FROM personnel WHERE organisation_id")) return { rows: agents.filter(agent => agent.id === values[1]) };
      if (sql.includes("FROM absences_autorisees a")) {
        if (sql.includes("ANY($2)")) {
          return { rows: leaves.filter(row => values[1].includes(agents.find(agent => agent.id === row.agentId).division_id)) };
        }
        return { rows: leaves.filter(row => row.id === values[1]) };
      }
      if (sql.startsWith("SELECT id FROM absences_autorisees")) return { rows: [] };
      if (sql.includes("AS local FROM organisations")) return { rows: [{ local: "2026-12-07 20:00" }] };
      if (sql.startsWith("UPDATE presences_journalieres")) {
        writes.push({ sql, values });
        return { rows: [] };
      }
      if (sql.startsWith("UPDATE absences_autorisees")) {
        writes.push({ sql, values });
        if (sql.includes("annule_at=now()")) leaves.find(item => item.id === values[1]).cancelled = true;
        return { rows: [] };
      }
      if (sql.startsWith("INSERT INTO absences_autorisees")) {
        writes.push({ sql, values });
        leaves.push({ id: "3", agentId: values[1], cancelled: false, version: "v1" });
        return { rows: [] };
      }
      throw new Error(`Requête inattendue : ${sql}`);
    },
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { userId: req.get("x-test-session") }; next(); });
  app.use("/presences", presences);
  app.use("/absences", absences);
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(async () => {
    pool.query = originals.query;
    pool.connect = originals.connect;
    await new Promise(resolve => server.close(resolve));
  });
  const request = (path, method = "GET", body) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "x-test-session": "10" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const dates = "?start=2026-12-05&end=2026-12-05";
  const change = { version: "v1", reason: "Horaire vérifié" };
  const leave = { agentId: "1", type: "LEAVE", start: "2026-12-07", end: "2026-12-07", remark: "Congé" };

  await t.test("consulter et recalculer uniquement les présences de la division", async () => {
    assert.equal((await request("/presences/2")).status, 403);
    const response = await request("/presences" + dates);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).attendance.map(row => row.id), ["1"]);
    actor.permissions = { reports: true };
    assert.equal((await request("/presences" + dates)).status, 403);
    const report = await request("/presences/rapport" + dates);
    assert.equal(report.status, 200);
    const { attendance: [row] } = await report.json();
    assert.equal(row.note, "");
    assert.equal(row.version, undefined);
  });

  await t.test("les corrections et justifications ont des permissions distinctes", async () => {
    assert.equal((await request("/presences/1", "PATCH", change)).status, 403);
    assert.equal((await request("/presences/1/justify", "POST", change)).status, 403);
    actor.permissions.presences_add = true;
    assert.equal((await request("/presences/2", "PATCH", change)).status, 403);
    assert.equal((await request("/presences/1", "PATCH", change)).status, 200);
    actor.permissions = { presences_justify: true };
    assert.equal((await request("/presences/2/justify", "POST", change)).status, 403);
    assert.equal((await request("/presences/1/justify", "POST", change)).status, 200);
    assert.equal(writes.length, 2);
  });

  await t.test("absences : vérifier la division de départ, de destination et le périmètre vide", async () => {
    actor.permissions.leaves = false;
    assert.equal((await request("/absences")).status, 403);
    assert.equal((await request("/absences", "POST", leave)).status, 403);
    actor.permissions.leaves = true;
    const list = await request("/absences");
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).absences.map(row => row.id), ["1"]);
    assert.equal((await request("/absences/2", "PATCH", { ...leave, version: "v1" })).status, 403);
    assert.equal((await request("/absences/1", "PATCH", { ...leave, agentId: "2", version: "v1" })).status, 403);
    assert.equal((await request("/absences/2/cancel", "POST", { version: "v1" })).status, 403);
    actor.managed_division_ids = [];
    assert.equal((await request("/absences", "POST", leave)).status, 403);
    assert.equal((await request("/absences/1/cancel", "POST", { version: "v1" })).status, 403);
    assert.deepEqual(writes, []);
    actor.managed_division_ids = ["4"];
    assert.equal((await request("/absences", "POST", leave)).status, 200);
    assert.equal((await request("/absences/1/cancel", "POST", { version: "v1" })).status, 200);
    assert.equal(leaves[0].cancelled, true);
  });
});

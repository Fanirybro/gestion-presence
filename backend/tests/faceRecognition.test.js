import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import express from "express";
import pool from "../config/database.js";
import { getPythonServiceUrl } from "../modules/face-recognition/face.service.js";
import router from "../modules/face-recognition/face.routes.js";

test("reconnaissance faciale : session, permissions et divisions", async t => {
  const originals = { query: pool.query, connect: pool.connect, fetch: globalThis.fetch };
  const people = [
    { id: "1", nom: "Rakoto", prenom: "Alice", division_id: "4", organisation_id: "7", actif: true },
    { id: "2", nom: "Rabe", prenom: "Jean", division_id: "5", organisation_id: "7", actif: true },
    { id: "3", nom: "Ranaivo", prenom: "Zo", division_id: "4", organisation_id: "8", actif: true },
    { id: "4", nom: "Rasoa", prenom: "Anne", division_id: "4", organisation_id: "7", actif: false },
  ];
  const actor = { id: "10", role: "ADMIN", organisation_id: "7", actif: true, managed_division_ids: ["4"] };
  const aiCalls = [];
  let writes = [];
  let moveAfterInference = false;
  let failDailySummary = false;
  let missingRoute = false;
  let livenessVerified = true;
  let faceMatched = true;
  const challenges = new Set();
  let nextChallenge = 0;
  let presence, events, now, localDay;
  t.beforeEach(() => {
    actor.permissions = { agents: true, face_enroll: true, kiosk: true };
    actor.managed_division_ids = ["4"];
    aiCalls.length = 0;
    challenges.clear();
    writes = [];
    moveAfterInference = false;
    failDailySummary = false;
    livenessVerified = true;
    faceMatched = true;
    localDay = 1;
    presence = null;
    events = [];
    now = "2026-12-07T06:00:00Z";
    people[0].division_id = "4";
  });
  const allowedPeople = (org, divisions) => people.filter(p => p.organisation_id === org && p.actif && divisions.includes(p.division_id));
  async function query(sql, values = []) {
    sql = sql.trim();
    if (sql.includes("LEFT JOIN LATERAL")) return { rows: [actor] };
    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql)) { writes.push(sql); return { rows: [] }; }
    if (sql.startsWith("SELECT id FROM organisations")) return { rows: [{ id: "7" }] };
    if (sql.includes("WHERE p.id = $1 AND p.organisation_id = $2")) {
      return { rows: people.filter(p => p.id === String(values[0]) && p.organisation_id === values[1]) };
    }
    if (sql.includes("FROM face_profiles fp JOIN personnel p")) {
      assert.match(sql, /p.organisation_id = \$1 AND p.division_id::text = ANY\(\$2\)/);
      return { rows: allowedPeople(...values).map(p => ({ id: p.id, personnel_id: p.id, face_embedding: [0.1], version: "v1" })) };
    }
    if (sql.includes("WHERE p.actif = true AND p.organisation_id = $1")) {
      return { rows: allowedPeople(...values) };
    }
    if (sql.startsWith("INSERT INTO face_profiles")) {
      writes.push(sql);
      return { rows: [{ id: "10", personnel_id: values[0] }] };
    }
    if (sql.startsWith("DELETE FROM face_profiles")) {
      assert.match(sql, /^DELETE FROM face_profiles WHERE personnel_id = \$1 RETURNING id$/);
      return { rowCount: 1, rows: [{ id: "10" }] };
    }
    if (sql.startsWith("SELECT id FROM face_profiles")) return { rowCount: 1 };
    if (sql.includes("FROM pointages pt")) return { rows: allowedPeople(values[1], values[2]) };
    if (sql.includes("FROM pointages WHERE personnel_id")) return { rows: events.slice(-1) };
    if (sql.includes("FROM organisations WHERE id") && sql.includes("pointage_facial")) {
      return { rows: [{ now, date: now.slice(0, 10), time: "09:00", day: localDay, pointage_facial: true }] };
    }
    if (sql.includes("FROM horaires_travail")) return { rows: [
      { jour_semaine: 1, periode: "MATIN", start: "08:00", end: "12:00", cutoff: "10:00", tolerance: 15 }
    ] };
    if (sql.includes("SELECT id, arrivee_at, depart_at FROM presences_journalieres")) return { rows: presence ? [presence] : [] };
    if (sql.includes("SELECT id FROM presences_journalieres")) return { rows: [] };
    if (sql.includes("INSERT INTO pointages")) {
      writes.push(sql);
      events.push({ timestamp: now, type: values[2] });
      return { rows: [{ id: "80", personnel_id: values[1] }] };
    }
    if (sql.includes("INSERT INTO presences_journalieres")) {
      if (failDailySummary) throw new Error("Échec de la synthèse");
      presence = { id: "1", arrivee_at: values[4], depart_at: null };
      writes.push(sql);
      return { rows: [] };
    }
    if (sql.startsWith("UPDATE presences_journalieres SET depart_at")) {
      presence.depart_at = values[2];
      return { rows: [] };
    }
    throw new Error(`Requête inattendue : ${sql}`);
  }
  pool.query = query;
  pool.connect = async () => ({ query, release() {} });
  const originalServiceUrl = process.env.PYTHON_SERVICE_URL;
  const originalSessionSecret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "test-only-secret-for-face-challenge-signatures";
  process.env.PYTHON_SERVICE_URL = "http://service-biometrique.test";
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith("http://service-biometrique.test/")) return originals.fetch(url, options);
    aiCalls.push({ endpoint: new URL(url).pathname, payload: options?.body ? JSON.parse(options.body) : null });
    if (moveAfterInference) people[0].division_id = "5";
    if (missingRoute && String(url).includes("/challenge/")) return new Response(null, { status: 404 });
    if (String(url).endsWith("/challenge/start") || String(url).endsWith("/challenge/reserve")) {
      const challenge_id = "test_challenge_id_" + String(++nextChallenge).padStart(12, "0");
      challenges.add(challenge_id);
      return Response.json({ challenge_required: true, challenge_id, direction: "left", ...(String(url).endsWith("/start") ? { match: true, user_id: "1", confidence: 0.9 } : {}) });
    }
    if (String(url).endsWith("/challenge/finish") || String(url).endsWith("/challenge/complete")) {
      const id = JSON.parse(options.body).challenge_id;
      const fresh = challenges.delete(id);
      return Response.json({ match: fresh && livenessVerified && faceMatched, liveness_verified: fresh && livenessVerified, user_id: "1", confidence: 0.9 });
    }
    if (String(url).endsWith("/health")) return Response.json({ status: "ok", liveness_model: "MediaPipeFaceLandmarker", challenge_ready: true, deferred_challenge_ready: true });
    return Response.json({ success: true, embedding: [0.1] });
  };

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.sessionID = req.get("x-test-session"); req.session = { userId: req.sessionID }; next(); });
  app.use("/face", router);
  app.use((_error, _req, res, _next) => res.status(500).json({ message: "Erreur interne." }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(async () => {
    pool.query = originals.query;
    pool.connect = originals.connect;
    globalThis.fetch = originals.fetch;
    if (originalServiceUrl === undefined) delete process.env.PYTHON_SERVICE_URL;
    else process.env.PYTHON_SERVICE_URL = originalServiceUrl;
    if (originalSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSessionSecret;
    await new Promise(resolve => server.close(resolve));
  });
  const request = (path, method = "GET", body, session = true) => fetch(`http://127.0.0.1:${server.address().port}/face${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(session ? { "x-test-session": typeof session === "string" ? session : "10" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const frames = Array(12).fill("data:image/jpeg;base64,AA==");
  async function start() {
    const response = await request("/challenge", "POST", { image: frames[0] });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.challengeRequired, true);
    return result;
  }
  async function scan() {
    const { challengeToken } = await start();
    return request("/check-in", "POST", { frames, challengeToken });
  }
  const enroll = (id, organisation_id) => request("/enroll", "POST", { personnel_id: id, image: "image-de-test", organisation_id });
  await t.test("les opérations privées exigent une session", async () => {
    assert.equal((await request("/enroll", "POST", {}, false)).status, 401);
    assert.equal((await request("/check-in", "POST", {}, false)).status, 401);
    assert.equal((await request("/challenge", "POST", {}, false)).status, 401);
    assert.equal((await request("/personnel/1", "DELETE", undefined, false)).status, 401);
    assert.equal(aiCalls.length, 0);
  });
  await t.test("validation des champs et état du service", async () => {
    assert.equal((await request("/enroll", "POST", { personnel_id: "1" })).status, 400);
    assert.equal((await request("/enroll", "POST", {})).status, 400);
    assert.equal((await request("/check-in", "POST", {})).status, 400);
    assert.equal((await request("/challenge", "POST", {})).status, 400);
    assert.equal((await (await request("/health")).json()).pythonService.online, true);
  });
  await t.test("enrôlement autorisé uniquement pour un agent actif du périmètre", async () => {
    actor.permissions.face_enroll = false;
    assert.equal((await enroll("1")).status, 403);
    actor.permissions.face_enroll = true;
    assert.equal((await enroll("2")).status, 403);
    assert.equal((await enroll("3", "8")).status, 404);
    assert.equal((await enroll("4")).status, 400);
    assert.equal(aiCalls.length, 0);
    assert.equal((await enroll("1")).status, 200);
    assert.equal(aiCalls[0].endpoint, "/enroll");
    assert.equal(writes.at(-1), "COMMIT");
  });
  await t.test("une réaffectation pendant l'inférence empêche l'enregistrement", async () => {
    moveAfterInference = true;
    assert.equal((await enroll("1")).status, 403);
    assert.deepEqual(writes, ["BEGIN", "ROLLBACK"]);
  });
  await t.test("statuts, suppression et historique sont limités au périmètre", async () => {
    assert.deepEqual((await (await request("/users?organisation_id=8")).json()).users.map(p => p.id), ["1"]);
    assert.deepEqual((await (await request("/attendances")).json()).attendances.map(p => p.id), ["1"]);
    assert.equal((await request("/personnel/2", "DELETE")).status, 403);
    assert.equal((await request("/personnel/1", "DELETE")).status, 200);
    actor.managed_division_ids = [];
    assert.equal((await request("/personnel")).status, 403);
  });
  await t.test("la permission de borne permet le pointage facial et limite les profils comparés", async () => {
    actor.permissions = { kiosk: true };
    const challenge = await start();
    assert.equal(challenge.direction, "left");
    assert.deepEqual(writes, []);
    assert.deepEqual(aiCalls[0].payload.known_faces.map(face => face.user_id), ["1"]);
    assert.equal(aiCalls[0].payload.image, frames[0]);
    assert.ok(!("frames" in aiCalls[0].payload));
    const response = await request("/check-in", "POST", { frames, challengeToken: challenge.challengeToken });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).type, "ARRIVAL");
    assert.deepEqual(aiCalls[1].payload.frames, frames);
    assert.ok(!("known_faces" in aiCalls[1].payload));
    assert.ok(!("direction" in aiCalls[1].payload));
    assert.equal(writes.at(-1), "COMMIT");
    const replay = await request("/check-in", "POST", { frames, challengeToken: challenge.challengeToken });
    assert.equal((await replay.json()).livenessRejected, true);
    assert.equal(events.length, 1);
    actor.permissions = { face_enroll: true };
    assert.equal((await request("/challenge", "POST", { image: frames[0] })).status, 403);
    assert.equal((await request("/check-in", "POST", { image: "image-de-test" })).status, 403);
  });
  const image = frames[0];
  const imageDigest = createHash("sha256").update(image).digest("hex");
  const reserve = async () => {
    const response = await request("/challenge", "POST", { imageDigest });
    assert.equal(response.status, 200);
    return response.json();
  };
  await t.test("challenge différé : seule l'empreinte est envoyée avant la rotation", async () => {
    const { challengeToken, direction } = await reserve();
    assert.equal(direction, "left");
    assert.deepEqual(aiCalls, [{ endpoint: "/challenge/reserve", payload: { image_digest: imageDigest } }]);
    assert.deepEqual(writes, []);
    const response = await request("/check-in", "POST", { image, frames, challengeToken });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).type, "ARRIVAL");
    assert.equal(aiCalls[1].endpoint, "/challenge/complete");
    assert.equal(aiCalls[1].payload.image, image);
    assert.deepEqual(aiCalls[1].payload.frames, frames);
    assert.deepEqual(aiCalls[1].payload.known_faces.map(f => f.user_id), ["1"]);
    assert.ok(!("direction" in aiCalls[1].payload));
    const replay = await request("/check-in", "POST", { image, frames, challengeToken });
    assert.equal((await replay.json()).livenessRejected, true);
    assert.equal(events.length, 1);
  });
  await t.test("challenge différé : refuse la capture remplacée, l'autre session et les deux échecs", async () => {
    assert.equal((await request("/challenge", "POST", { imageDigest: "invalid" })).status, 400);
    assert.equal((await request("/challenge", "POST", { imageDigest, image })).status, 400);
    const { challengeToken } = await reserve();
    assert.equal((await request("/check-in", "POST", { frames, challengeToken })).status, 400);
    assert.equal((await request("/check-in", "POST", { image: "data:image/jpeg;base64,BB==", frames, challengeToken })).status, 400);
    assert.equal((await request("/check-in", "POST", { image, frames, challengeToken }, "11")).status, 400);
    assert.equal(aiCalls.length, 1);
    livenessVerified = false;
    const nonlive = await request("/check-in", "POST", { image, frames, challengeToken });
    assert.equal((await nonlive.json()).livenessRejected, true);
    livenessVerified = true;
    faceMatched = false;
    const second = await reserve();
    const unknown = await (await request("/check-in", "POST", { image, frames, challengeToken: second.challengeToken })).json();
    assert.equal(unknown.match, false);
    assert.equal(unknown.livenessRejected, false);
    assert.deepEqual(writes, []);
  });
  await t.test("challenge différé : applique le périmètre et revérifie le profil après l'inférence", async () => {
    const { challengeToken } = await reserve();
    moveAfterInference = true;
    const response = await request("/check-in", "POST", { image, frames, challengeToken });
    assert.equal(response.status, 403);
    assert.deepEqual(writes, ["BEGIN", "ROLLBACK"]);
    assert.equal(events.length, 0);
  });
  await t.test("refuse un serveur Python sans MediaPipe", async () => {
    missingRoute = true;
    try {
      const response = await request("/challenge", "POST", { image: frames[0] });
      assert.equal(response.status, 503);
      assert.match((await response.json()).message, /MediaPipe/);
      assert.deepEqual(writes, []);
    } finally { missingRoute = false; }
  });
  await t.test("refuse un score facial sans validation de vivacité et un jeton falsifié", async () => {
    assert.equal((await request("/check-in", "POST", { image: frames[0] })).status, 400);
    assert.equal((await request("/check-in", "POST", { frames, challengeToken: "fake.token" })).status, 400);
    assert.equal(aiCalls.length, 0);
    const { challengeToken } = await start();
    assert.equal((await request("/check-in", "POST", { frames, challengeToken }, "11")).status, 400);
    assert.equal((await request("/check-in", "POST", { frames: frames.slice(0, 3), challengeToken })).status, 400);
    livenessVerified = false;
    const response = await request("/check-in", "POST", { frames, challengeToken });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).livenessRejected, true);
    assert.equal(aiCalls.length, 2);
    assert.deepEqual(writes, []);
  });
  await t.test("un changement de division pendant le challenge empêche le pointage", async () => {
    const { challengeToken } = await start();
    people[0].division_id = "5";
    const response = await request("/check-in", "POST", { frames, challengeToken });
    assert.equal(response.status, 403);
    assert.deepEqual(writes, ["BEGIN", "ROLLBACK"]);
    assert.equal(events.length, 0);
  });
  await t.test("samedi non travaillé : ni arrivée ni départ facial, même avec une arrivée existante", async () => {
    localDay = 6;
    now = "2026-12-26T06:00:00Z";
    for (const existing of [null, { id: "1", arrivee_at: now, depart_at: null }]) {
      presence = existing;
      const response = await scan();
      assert.equal(response.status, 409);
      assert.match((await response.json()).message, /Jour non travaillé/);
      assert.equal(presence?.depart_at ?? null, null);
      assert.deepEqual(events, []);
      assert.equal(writes.at(-1), "ROLLBACK");
    }
  });
  await t.test("un créneau facial clôturé refuse les scans suivants sans écriture", async () => {
    assert.equal((await (await scan()).json()).type, "ARRIVAL");
    now = "2026-12-07T06:01:00Z";
    assert.equal((await (await scan()).json()).type, "DEPARTURE");
    const before = structuredClone(presence);
    const closed = await scan();
    assert.equal(closed.status, 409);
    assert.match((await closed.json()).message, /déjà pointé votre arrivée et votre départ/);
    now = "2026-12-07T06:05:00Z";
    assert.equal((await scan()).status, 409);
    assert.deepEqual(events.map(e => e.type), ["ARRIVAL", "DEPARTURE"]);
    assert.deepEqual(presence, before);
  });
  await t.test("le pointage et sa synthèse font partie de la même transaction", async () => {
    failDailySummary = true;
    assert.equal((await scan()).status, 500);
    assert.equal(writes.at(-1), "ROLLBACK");
  });
});

test("adresse Render pour la prévisualisation et priorité à la configuration explicite", () => {
  const preview = { VERCEL_ENV: "preview" };
  assert.equal(getPythonServiceUrl({ VERCEL_ENV: "production" }), "https://presence-python-ai.onrender.com");
  assert.equal(getPythonServiceUrl(preview), "https://presence-python-ai.onrender.com");
  assert.equal(getPythonServiceUrl({...preview, PYTHON_SERVICE_URL: "http://127.0.0.1:8000"}), getPythonServiceUrl(preview));
  assert.equal(getPythonServiceUrl({...preview, PYTHON_SERVICE_URL: "https://custom.test/"}), "https://custom.test");
  assert.equal(getPythonServiceUrl({}), "http://127.0.0.1:8000");
});

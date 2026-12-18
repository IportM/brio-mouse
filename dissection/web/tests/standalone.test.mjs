import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runnerImport } from "vite";
import { migrateGameBrain, migrationPlan } from "../scripts/migrate-gamebrain.mjs";
const { module: { createApplicationApi } } = await runnerImport(fileURLToPath(new URL("../server/sessionApi.ts", import.meta.url)), { configFile: false });
const write = (path, data) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, typeof data === "object" ? JSON.stringify(data) : data); };
async function call(api, url, method = "GET", cookie) {
  const request = Object.assign(new PassThrough(), { url, method, headers: { host: "127.0.0.1", ...(cookie ? { cookie } : {}) }, socket: {} });
  const chunks = [], headers = new Map();
  const response = Object.assign(new Writable({ write(chunk, _, done) { chunks.push(chunk); done(); } }), { statusCode: 200, setHeader(key, value) { headers.set(key.toLowerCase(), value); } });
  const finished = new Promise((done) => response.once("finish", done));
  request.end();
  await api.handle(request, response, () => { response.statusCode = 404; response.end("null"); }); await finished;
  return { code: response.statusCode, data: JSON.parse(Buffer.concat(chunks).toString()), cookie: headers.get("set-cookie")?.split(";")[0] ?? cookie };
}
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "ds-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 })); return root;
}
function seed(directory, digest) {
  write(join(directory, ".session.json"), { version: 2, digest, createdAt: new Date().toISOString() });
  write(join(directory, "Mesh/imports/prepared/pilot/model.glb"), "synthetic");
  write(join(directory, "Mesh/imports/prepared/pilot/manifest.json"), { version: 2, stage: "01", name: "Synthetic", bytes: 9, vertices: 3, triangles: 1, bounds: [[0, 0, 0], [1, 1, 1]] });
}

test("standalone sessions recover copied ownership, use a distinct cookie and delete no native or reference data", async (t) => {
  const root = fixture(t), token = "a".repeat(64), owner = createHash("sha256").update(token).digest("hex");
  const directory = join(root, ".gb", "0123456789abcdef"); seed(directory, owner);
  write(join(directory, "registration/native-sentinel"), "preserve");
  write(join(root, "Bradipho/sentinel"), "reference");
  const report = { status: "ready", selected: { python: "never-executed" }, candidates: [], explicit: false };
  const api = createApplicationApi(root, { requestAllowed: () => true, environment: { getReport: () => report, check: async () => report } });
  t.after(() => api.close());
  const old = `gamebrain-session=${token}`;
  const a = await call(api, "/api/dissection/stages", "GET", old);
  assert.match(a.cookie, /^gamebrain-dissection-session=/); assert.equal(a.data.series.stages.length, 1);
  const b = await call(api, "/api/dissection/stages");
  assert.equal(b.data.series, null); assert.notEqual(a.cookie, b.cookie);
  assert.equal((await call(api, "/api/spaces", "GET", a.cookie)).code, 404);
  assert.equal((await call(api, "/api/session", "DELETE", b.cookie)).code, 200);
  assert.equal(existsSync(join(directory, "Mesh")), true);
  assert.equal((await call(api, "/api/session", "DELETE", a.cookie)).code, 200);
  assert.equal(existsSync(join(directory, "Mesh")), false);
  assert.equal(readFileSync(join(directory, "registration/native-sentinel"), "utf8"), "preserve");
  assert.equal(readFileSync(join(root, "Bradipho/sentinel"), "utf8"), "reference");
});

test("migration plans only dissection data; verified copy is repeatable and never overwrites conflicts", async (t) => {
  const source = fixture(t), destination = fixture(t);
  write(join(source, "web/package.json"), {});
  write(join(source, "Mesh/brain.obj"), "source geometry");
  write(join(source, "Bradipho/prepared/reference"), "reference bytes");
  const session = join(source, ".gb/0123456789abcdef"); seed(session, "b".repeat(64));
  write(join(session, "registration/native-sentinel"), "native");
  const plan = migrationPlan(source, destination);
  assert.ok(plan.files.length > 3); assert.ok(!plan.files.some((item) => item.path.includes("native-sentinel")));
  await migrateGameBrain(source, destination, { log() {} });
  assert.equal(existsSync(join(destination, "Mesh")), false);
  const report = await migrateGameBrain(source, destination, { apply: true, log() {} });
  assert.equal(report.completed, true);
  assert.equal(report.files.length, plan.files.length);
  assert.ok(report.files.every((item) => /^[a-f0-9]{64}$/.test(item.sha256)));
  await migrateGameBrain(source, destination, { apply: true, log() {} });
  assert.equal(readFileSync(join(source, "Mesh/brain.obj"), "utf8"), "source geometry");
  assert.equal(existsSync(join(destination, ".gb/0123456789abcdef/registration")), false);
  write(join(destination, "Mesh/brain.obj"), "different");
  await assert.rejects(migrateGameBrain(source, destination, { apply: true, log() {} }), /nothing overwritten/);
  write(join(source, "registration/sessions/.server.lock"), { pid: 123 });
  await assert.rejects(migrateGameBrain(source, destination, { apply: true, log() {} }), /EEXIST/);
});

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runnerImport } from "vite";

const { module: { createDissectionWorkspaceApi } } = await runnerImport(fileURLToPath(new URL("../server/dissectionApi.ts", import.meta.url)), { configFile: false });
const { module: { createTaskSupervisor } } = await runnerImport(fileURLToPath(new URL("../server/taskSupervisor.ts", import.meta.url)), { configFile: false });

function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), "gb-split-"));
  const tasks = createTaskSupervisor(() => { throw new Error("Synthetic tests must not start Python"); });
  const apis = [];
  t.after(async () => {
    apis.forEach((api) => api.close());
    await tasks.stopAll();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  return { root, api(owner) {
    const api = createDissectionWorkspaceApi(root, join(root, owner), tasks, {
      python: () => "not-executed", busy: () => false, ...options,
    });
    apis.push(api); return api;
  } };
}
async function call(api, url, method = "GET") {
  const request = Object.assign(new PassThrough(), { url, method, headers: {} });
  let body;
  const response = { statusCode: 200, setHeader() {}, end(text) { body = JSON.parse(text); } };
  const handled = await api.handle(request, response);
  return { handled, code: response.statusCode, body };
}
function stage(root, directory, extra = {}) {
  const target = join(root, directory);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "model.glb"), "synthetic");
  writeFileSync(join(target, "manifest.json"), JSON.stringify({
    version: 2, stage: "01", name: "Synthetic", bytes: 9, vertices: 3, triangles: 1,
    bounds: [[0, 0, 0], [1, 1, 1]], ...extra,
  }));
}

test("dissection API leaves native and connectivity routes to their own handler", async (t) => {
  const api = fixture(t).api("A");
  for (const route of ["/api/spaces", "/api/connectivity/status", "/api/import/start", "/api/dissection-other"])
    assert.equal((await call(api, route)).handled, false);
  assert.equal((await call(api, "/api/dissection/import/status")).body.status, "idle");
  api.reset(); assert.equal(api.busy(), false);
});

test("private epochs remain isolated while both workspaces can read reference specimens", async (t) => {
  const f = fixture(t), a = f.api("A"), b = f.api("B");
  stage(f.root, "A/Mesh/imports/prepared/pilot");
  stage(f.root, "Bradipho/prepared/spc-01/pilot", { specimen: "bradipho-01", bradipho_preparation: 1 });
  assert.equal((await call(a, "/api/dissection/stages")).body.series.stages.length, 1);
  assert.equal((await call(b, "/api/dissection/stages")).body.series, null);
  for (const api of [a, b])
    assert.equal((await call(api, "/api/dissection/specimens")).body.specimens[0].id, "bradipho-01");
  a.reset();
  assert.equal((await call(a, "/api/dissection/stages")).body.series.stages.length, 1, "Resetting task state must not delete files");
});

test("disk protection rejects dissection writes before creating any upload", async (t) => {
  const f = fixture(t, { disk: { check() { throw new Error("Insufficient disk space"); } } });
  const api = f.api("A");
  const result = await call(api, "/api/dissection/import/start", "POST");
  assert.equal(result.handled, true); assert.equal(result.code, 507);
  assert.match(result.body.message, /disk space/);
  assert.equal(existsSync(join(f.root, "A/Mesh")), false);
  assert.equal((await call(api, "/api/dissection/import/status")).body.status, "idle");
});

test("integrated application can still prevent imports during other calculations", async (t) => {
  const api = fixture(t, { busy: () => true }).api("A");
  const result = await call(api, "/api/dissection/import/closure", "POST");
  assert.equal(result.code, 409);
  assert.equal(api.busy(), false);
});

import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runnerImport } from "vite";
import { compiledModule } from "./render-module.mjs";

const { module: { createProductionServer, productionOptions } } = await runnerImport(fileURLToPath(new URL("../server/production.ts", import.meta.url)), { configFile: false });
const { acquireServerLock } = await import(compiledModule(new URL("../server/serverLock.ts", import.meta.url)));
const { createBrowserSessions } = await import(compiledModule(new URL("../server/browserSessions.ts", import.meta.url)));
let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional browser check. */ }

function send(port, path, options = {}) {
  return new Promise((done, fail) => {
    const req = httpRequest({ hostname: "127.0.0.1", port, path, method: options.method ?? "GET", headers: options.headers }, (res) => {
      const chunks = []; res.on("data", (value) => chunks.push(value));
      res.once("end", () => done({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
    });
    req.once("error", fail); req.end(options.body);
  });
}

async function fixture(t, password, options = {}) {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-production-"));
  const dist = join(root, "web/dist");
  mkdirSync(join(dist, "assets"), { recursive: true }); mkdirSync(join(dist, "atlas"));
  writeFileSync(join(dist, "index.html"), "<!doctype html><title>GameBrain fixture</title>");
  writeFileSync(join(dist, "assets/app-12345678.js"), "export const fixture = true;");
  writeFileSync(join(dist, "atlas/model.glb"), "0123456789");
  writeFileSync(join(dist, ".env"), "SECRET=not-public");
  const sessions = createBrowserSessions(root, (directory) => ({
    start() {}, busy: () => false, async close() {},
    async handle(req, res, next) {
      if (req.url !== "/api/spaces") return next();
      res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ privateWorkspace: basename(directory) }));
    },
  }), { secureCookies: options.publicOrigin !== undefined });
  const app = createProductionServer(root, { handle: sessions.handle, close: sessions.close }, password, options);
  t.after(async () => { await app.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  try {
    await new Promise((done, fail) => { app.server.once("error", fail); app.server.listen(0, "127.0.0.1", done); });
    await send(app.server.address().port, "/");
  }
  catch (error) { if (["EACCES", "EPERM"].includes(error.code)) { t.skip("Local sockets unavailable."); return; } throw error; }
  return { root, dist, app, port: app.server.address().port };
}

test("production serves compiled assets, not source files, private paths or an HTML API fallback", async (t) => {
  const f = await fixture(t); if (!f) return;
  const home = await send(f.port, "/");
  assert.equal(home.status, 200); assert.match(home.headers["content-type"], /text\/html/);
  assert.equal(home.headers["x-frame-options"], "DENY");
  assert.match(home.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.match(home.headers["content-security-policy"], /'wasm-unsafe-eval'/);
  assert.doesNotMatch(home.headers["content-security-policy"], /'unsafe-eval'/);
  assert.match(home.headers["content-security-policy"], /connect-src 'self' blob:/);
  const asset = await send(f.port, "/assets/app-12345678.js");
  assert.equal(asset.status, 200); assert.match(asset.headers["cache-control"], /immutable/);
  for (const path of ["/api/unknown", "/@vite/client", "/@fs/etc/passwd", "/src/App.tsx", "/server/plugin.ts", "/registration/sessions/file.json", "/assets/missing.js"]) {
    const result = await send(f.port, path);
    assert.equal(result.status, 404, path); assert.match(result.headers["content-type"], /application\/json/);
    assert.doesNotMatch(result.text, /<!doctype/);
  }
  for (const path of ["/.env", "/assets/%2e%2e%2f.env", "/atlas/..%5csecret", "/assets/%00bad.js", "/assets/%invalid"]) {
    assert.ok([400, 404].includes((await send(f.port, path)).status), path);
  }
  assert.equal((await send(f.port, "/", { method: "POST" })).status, 405);
});

test("HEAD and byte ranges stream public atlas assets without reading entire files into memory", async (t) => {
  const f = await fixture(t); if (!f) return;
  const head = await send(f.port, "/atlas/model.glb", { method: "HEAD" });
  assert.equal(head.status, 200); assert.equal(head.text, ""); assert.equal(head.headers["content-length"], "10");
  const range = await send(f.port, "/atlas/model.glb", { headers: { range: "bytes=2-5" } });
  assert.equal(range.status, 206); assert.equal(range.text, "2345"); assert.equal(range.headers["content-range"], "bytes 2-5/10");
  assert.equal((await send(f.port, "/atlas/model.glb", { headers: { range: "bytes=-3" } })).text, "789");
  for (const value of ["bytes=11-20", "bytes=7-2", "bytes=-0", "bytes=0-1,3-4", "bytes=-"]) {
    assert.equal((await send(f.port, "/atlas/model.glb", { headers: { range: value } })).status, 416);
  }
});

test("production keeps browser sessions isolated and refuses foreign Host and Origin headers", async (t) => {
  const f = await fixture(t); if (!f) return;
  const [a, b] = await Promise.all([send(f.port, "/api/spaces"), send(f.port, "/api/spaces")]);
  assert.notEqual(a.text, b.text);
  assert.notEqual(a.headers["set-cookie"][0], b.headers["set-cookie"][0]);
  assert.equal((await send(f.port, "/api/spaces", { headers: { cookie: a.headers["set-cookie"][0].split(";")[0] } })).text, a.text);
  assert.match(a.headers["cache-control"], /no-store/); assert.equal(a.headers.vary, "Cookie");
  for (const headers of [{ host: "untrusted.invalid" }, { origin: "https://untrusted.invalid" }, { origin: "http://127.0.0.1:9" }, { "sec-fetch-site": "cross-site" }]) {
    assert.equal((await send(f.port, "/", { headers })).status, 403);
    assert.equal((await send(f.port, "/api/spaces", { headers })).status, 403);
  }
  await f.app.close();
  assert.deepEqual(f.app.server.address(), null);
});

test("Duke installed after a build is read-only and cannot expose source data or linked private files", async (t) => {
  const f = await fixture(t); if (!f) return;
  const duke = join(f.root, "web/public/duke");
  mkdirSync(join(duke, "versions/v1-test"), { recursive: true });
  writeFileSync(join(duke, "manifest.json"), '{"id":"duke"}');
  writeFileSync(join(duke, "versions/v1-test/labels.bin"), "0123456789");
  assert.equal((await send(f.port, "/duke/manifest.json")).text, '{"id":"duke"}');
  assert.equal((await send(f.port, "/duke/versions/v1-test/labels.bin", { headers: { range: "bytes=2-5" } })).text, "2345");
  assert.equal((await send(f.port, "/duke/manifest.json", { method: "DELETE" })).status, 405);
  for (const path of ["/data-source/duke/original-15um/source.raw", "/duke/.prepare.lock", "/duke/versions/v1-test/partial.bin.part", "/duke/..%2f..%2fprivate.json"]) {
    assert.ok([400, 404].includes((await send(f.port, path)).status));
  }
  writeFileSync(join(f.root, "private.json"), "PRIVATE");
  try { symlinkSync(f.root, join(duke, "linked"), process.platform === "win32" ? "junction" : "dir"); }
  catch (error) { if (["EACCES", "EPERM"].includes(error.code)) { t.skip("Link creation unavailable"); return; } throw error; }
  assert.equal((await send(f.port, "/duke/linked/private.json")).status, 404);
});

test("a linked public asset cannot escape the compiled directory", async (t) => {
  const f = await fixture(t); if (!f) return;
  const outside = join(f.root, "private.json"); writeFileSync(outside, "PRIVATE");
  try { symlinkSync(f.root, join(f.dist, "assets/linked"), process.platform === "win32" ? "junction" : "dir"); }
  catch (error) { if (["EACCES", "EPERM"].includes(error.code)) { t.skip("Symlinks unavailable."); return; } throw error; }
  assert.equal((await send(f.port, "/assets/linked/private.json")).status, 404);
});

test("production CLI refuses public binding and invalid ports", () => {
  assert.deepEqual(productionOptions([], {}), { port: 5173, host: "127.0.0.1" });
  assert.equal(productionOptions(["--port", "4173"], {}).port, 4173);
  for (const args of [["--host", "0.0.0.0"], ["--port", "0"], ["--port"], ["--unknown"]]) assert.throws(() => productionOptions(args, {}));
  assert.throws(() => productionOptions(["--public"], {}), /PUBLIC_ORIGIN/);
  assert.throws(() => productionOptions([], { GAMEBRAIN_PUBLIC_ORIGIN: "https://brain.example" }), /--public/);
  assert.deepEqual(productionOptions(["--public"], { GAMEBRAIN_PUBLIC_ORIGIN: "https://brain.example" }), {
    port: 5173, host: "127.0.0.1", publicOrigin: "https://brain.example",
  });
});

test("HTTPS proxy mode requires a password, exact origin and secure host-only access/workspace cookies", async (t) => {
  assert.throws(() => createProductionServer("unused", undefined, undefined, { publicOrigin: "https://brain.example" }), /requires an access password/);
  assert.throws(() => createProductionServer("unused", undefined, "", { publicOrigin: "https://brain.example" }), /16 to 512/);
  const password = "synthetic-password-for-tests";
  const f = await fixture(t, password, { publicOrigin: "https://brain.example" }); if (!f) return;
  const proxy = { host: "brain.example", "x-forwarded-proto": "https" };
  assert.equal((await send(f.port, "/", { headers: proxy })).status, 303);
  for (const headers of [{}, { ...proxy, host: "evil.example" }, { ...proxy, origin: "https://evil.example" },
    { ...proxy, origin: "null" }, { ...proxy, "x-forwarded-proto": "http" }, { ...proxy, "x-forwarded-proto": "https,http" },
    { host: "brain.example", "x-forwarded-host": "brain.example" }, { ...proxy, "sec-fetch-site": "cross-site" }]) {
    for (const path of ["/", "/auth/login", "/api/spaces", "/atlas/model.glb"]) assert.equal((await send(f.port, path, { headers })).status, 403);
  }
  const a = await send(f.port, "/auth/login", { method: "POST", headers: { ...proxy, origin: "https://brain.example", "content-type": "application/x-www-form-urlencoded" }, body: `password=${password}` });
  assert.equal(a.status, 303);
  assert.equal(a.headers["strict-transport-security"], "max-age=86400");
  assert.match(a.headers["set-cookie"][0], /^__Host-gamebrain-access=.*; Secure$/);
  assert.doesNotMatch(a.headers["set-cookie"][0], /Domain=/);
  const access = a.headers["set-cookie"][0].split(";")[0];
  const workspace = await send(f.port, "/api/spaces", { headers: { ...proxy, cookie: access } });
  assert.equal(workspace.status, 200);
  assert.match(workspace.headers["set-cookie"][0], /^__Host-gamebrain-session=.*; Secure$/);
  const cookie = `${access}; ${workspace.headers["set-cookie"][0].split(";")[0]}`;
  assert.equal((await send(f.port, "/api/spaces", { headers: { ...proxy, cookie } })).text, workspace.text);
  const logout = await send(f.port, "/auth/logout", { method: "POST", headers: { ...proxy, cookie, origin: "https://brain.example" } });
  assert.match(logout.headers["set-cookie"][0], /Max-Age=0; Secure$/);
  assert.equal((await send(f.port, "/api/spaces", { headers: { ...proxy, cookie } })).status, 401);
});

test("password protects every asset and API, rotates tokens and preserves independent workspaces", async (t) => {
  const password = "synthetic-password-for-tests";
  const f = await fixture(t, password); if (!f) return;
  const login = (value, headers = {}) => send(f.port, "/auth/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams({ password: value }).toString() });
  assert.equal((await send(f.port, "/")).headers.location, "/auth/login");
  for (const path of ["/api/spaces", "/assets/app-12345678.js", "/atlas/model.glb"]) {
    const denied = await send(f.port, path);
    assert.equal(denied.status, 401); assert.equal(denied.headers["set-cookie"], undefined);
  }
  assert.match((await send(f.port, "/auth/login")).text, /type="password"/);
  assert.equal((await login("wrong")).status, 401);
  assert.equal((await login(password, { origin: "https://evil.invalid" })).status, 403);
  assert.equal((await login(password, { "sec-fetch-site": "cross-site" })).status, 403);
  const a = await login(password), b = await login(password);
  assert.equal(a.status, 303); assert.equal(a.headers.location, "/");
  const accessA = a.headers["set-cookie"][0].split(";")[0], accessB = b.headers["set-cookie"][0].split(";")[0];
  assert.notEqual(accessA, accessB);
  assert.match(a.headers["set-cookie"][0], /HttpOnly; SameSite=Strict; Path=\//);
  const wa = await send(f.port, "/api/spaces", { headers: { cookie: accessA } });
  const wb = await send(f.port, "/api/spaces", { headers: { cookie: accessB } });
  assert.notEqual(wa.text, wb.text);
  const workspace = wa.headers["set-cookie"][0].split(";")[0];
  assert.equal((await send(f.port, "/api/spaces", { headers: { cookie: workspace } })).status, 401);
  assert.equal((await send(f.port, "/assets/app-12345678.js", { headers: { cookie: accessA } })).headers["cache-control"], "private, no-store");
  const cookie = `${accessA}; ${workspace}`;
  assert.equal((await send(f.port, "/api/spaces", { headers: { cookie } })).text, wa.text);
  await send(f.port, "/auth/logout", { method: "POST", headers: { cookie } });
  assert.equal((await send(f.port, "/api/spaces", { headers: { cookie } })).status, 401);
  assert.equal((await send(f.port, "/api/spaces", { headers: { cookie: accessB } })).status, 200);
  const again = await login(password);
  assert.equal((await send(f.port, "/api/spaces", { headers: { cookie: `${again.headers["set-cookie"][0].split(";")[0]}; ${workspace}` } })).text, wa.text);
  assert.equal((await send(f.port, "/api/spaces", { headers: { cookie: "gamebrain-access=forged" } })).status, 401);
  assert.equal((await send(f.port, "/api/spaces", { headers: { cookie: `${accessB}; ${accessB}` } })).status, 401);
  assert.equal((await send(f.port, "/auth/status", { headers: { cookie: accessB } })).text, '{"protected":true}');
  const future = Date.now() + 13 * 60 * 60_000;
  t.mock.method(Date, "now", () => future);
  assert.equal((await send(f.port, "/api/spaces", { headers: { cookie: accessB } })).status, 401);
});

test("password sign-in has a bounded global attempt budget, independent of spoofed IP headers", async (t) => {
  const f = await fixture(t, "synthetic-password-for-tests"); if (!f) return;
  for (let i = 0; i < 10; i++) {
    assert.equal((await send(f.port, "/auth/login", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": `192.0.2.${i}` }, body: "password=wrong" })).status, 401);
  }
  const limited = await send(f.port, "/auth/login", { method: "POST" });
  assert.equal(limited.status, 429); assert.ok(Number(limited.headers["retry-after"]) > 0);
});

test("the sign-in form works on desktop and mobile under the production security policy", { skip: !playwright }, async (t) => {
  const f = await fixture(t, "synthetic-password-for-tests"); if (!f) return;
  const browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  try {
    const page = await browser.newPage();
    for (const [name, viewport] of [["desktop", { width: 1280, height: 800 }], ["mobile", { width: 360, height: 640 }]]) {
      await page.setViewportSize(viewport);
      await page.goto(`http://127.0.0.1:${f.port}/`);
      assert.match(page.url(), /\/auth\/login$/);
      assert.equal(await page.locator("input").getAttribute("type"), "password");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (process.env.ACCESS_SCREENSHOT_DIR) {
        mkdirSync(process.env.ACCESS_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: join(process.env.ACCESS_SCREENSHOT_DIR, `login-${name}.png`) });
      }
    }
    await page.getByLabel("Access password").fill("wrong-password");
    const [rejected] = await Promise.all([page.waitForNavigation(), page.getByRole("button", { name: "Sign in" }).click()]);
    assert.equal(rejected.status(), 401, await page.locator("body").innerText());
    assert.match(await page.locator("body").innerText(), /Incorrect password/);
    await page.getByLabel("Access password").fill("synthetic-password-for-tests");
    await Promise.all([page.waitForNavigation(), page.getByRole("button", { name: "Sign in" }).click()]);
    assert.equal(new URL(page.url()).pathname, "/");
    assert.equal(await page.title(), "GameBrain fixture");
    const cookies = await page.context().cookies();
    assert.equal(cookies.find((cookie) => cookie.name === "gamebrain-access").httpOnly, true);
    await page.setContent('<form action="/auth/logout" method="post"><button>Sign out</button></form>');
    await Promise.all([page.waitForNavigation(), page.getByRole("button", { name: "Sign out" }).click()]);
    assert.match(page.url(), /\/auth\/login$/);
  } finally { await browser.close(); }
});

test("a browser can sign in and out through an HTTPS proxy with Secure cookies", { skip: !playwright }, async (t) => {
  const openssl = process.env.OPENSSL || (process.platform === "win32" ? "C:/Program Files/Git/usr/bin/openssl.exe" : "openssl");
  try { execFileSync(openssl, ["version"], { stdio: "ignore" }); } catch { t.skip("Optional TLS certificate generator unavailable."); return; }
  const directory = mkdtempSync(join(tmpdir(), "gb-tls-"));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5 }));
  writeFileSync(join(directory, "openssl.cnf"), "");
  execFileSync(openssl, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(directory, "key.pem"),
    "-out", join(directory, "cert.pem"), "-days", "1", "-subj", "/CN=brain.example"], {
    env: { ...process.env, OPENSSL_CONF: join(directory, "openssl.cnf") }, stdio: "ignore", timeout: 15_000,
  });
  let f;
  const proxy = createHttpsServer({ key: readFileSync(join(directory, "key.pem")), cert: readFileSync(join(directory, "cert.pem")) }, (req, res) => {
    const upstream = httpRequest({ hostname: "127.0.0.1", port: f.port, method: req.method, path: req.url,
      headers: { ...req.headers, "x-forwarded-proto": "https" } }, (response) => {
      res.writeHead(response.statusCode, response.headers); response.pipe(res);
    });
    upstream.on("error", () => res.destroy()); req.pipe(upstream);
  });
  await new Promise((done, fail) => { proxy.once("error", fail); proxy.listen(0, "127.0.0.1", done); });
  t.after(async () => { proxy.closeAllConnections(); await new Promise((done) => proxy.close(done)); });
  const origin = `https://brain.example:${proxy.address().port}`;
  f = await fixture(t, "synthetic-password-for-tests", { publicOrigin: origin }); if (!f) return;
  const browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    args: ["--host-resolver-rules=MAP brain.example 127.0.0.1", "--no-proxy-server"] });
  try {
    // The test hostname resolves only to the loopback TLS proxy. No external traffic or imports.
    const page = await browser.newPage({ ignoreHTTPSErrors: true });
    await page.goto(origin);
    assert.equal(new URL(page.url()).pathname, "/auth/login");
    await page.getByLabel("Access password").fill("synthetic-password-for-tests");
    await Promise.all([page.waitForNavigation(), page.getByRole("button", { name: "Sign in" }).click()]);
    assert.equal(new URL(page.url()).pathname, "/");
    await page.goto(`${origin}/api/spaces`);
    assert.match(await page.locator("body").innerText(), /privateWorkspace/);
    const cookies = await page.context().cookies(origin);
    for (const name of ["__Host-gamebrain-access", "__Host-gamebrain-session"]) {
      const cookie = cookies.find((cookie) => cookie.name === name);
      assert.equal(cookie?.secure, true); assert.equal(cookie?.httpOnly, true); assert.equal(cookie?.sameSite, "Strict");
    }
    await page.setContent('<form action="/auth/logout" method="post"><button>Sign out</button></form>');
    await Promise.all([page.waitForNavigation(), page.getByRole("button", { name: "Sign out" }).click()]);
    assert.equal(new URL(page.url()).pathname, "/auth/login");
  } finally { await browser.close(); }
});

test("server lock prevents two API runtimes on the same data and is released explicitly", (t) => {
  const root = mkdtempSync(join(tmpdir(), "gamebrain-server-lock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const release = acquireServerLock(root);
  assert.throws(() => acquireServerLock(root), /Another MouseBrainStudio server/);
  release(); release();
  const next = acquireServerLock(root); next();
  assert.equal(existsSync(join(root, "registration/sessions/.server.lock")), false);
  writeFileSync(join(root, "registration/sessions/.server.lock"), "damaged");
  assert.throws(() => acquireServerLock(root), /After a crash/);
});

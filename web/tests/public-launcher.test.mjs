import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, request } from "node:http";
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";

const source = fileURLToPath(new URL("..", import.meta.url));

test("public launcher gates startup, hides the secret from the tunnel and gracefully closes the server", { timeout: 30_000 }, async (t) => {
  if (!existsSync(join(source, "server-dist/production.js"))) { t.skip("Build the production server first."); return; }
  const probe = createServer((_req, res) => res.end());
  try {
    await new Promise((done, fail) => { probe.once("error", fail); probe.listen(0, "127.0.0.1", done); });
    await new Promise((done, fail) => {
      const req = request({ hostname: "127.0.0.1", port: probe.address().port }, (res) => { res.resume(); res.once("end", done); });
      req.once("error", fail); req.end();
    });
  }
  catch (error) {
    if (probe.listening) await new Promise((done) => probe.close(done));
    if (["EACCES", "EPERM"].includes(error.code)) { t.skip("Local sockets unavailable."); return; } throw error;
  }
  await new Promise((done) => probe.close(done));
  const root = mkdtempSync(join(tmpdir(), "gb-launch-"));
  const storage = mkdtempSync(join(tmpdir(), "g-"));
  const scripts = join(root, "web/scripts"), evidence = join(root, "evidence.json");
  mkdirSync(scripts, { recursive: true }); mkdirSync(join(root, "web/dist")); mkdirSync(join(root, "web/server-dist"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  writeFileSync(join(root, "web/dist/index.html"), "<!doctype html><title>Synthetic public test</title>");
  for (const name of ["start-public.mjs", "access-password.mjs"]) copyFileSync(join(source, "scripts", name), join(scripts, name));
  copyFileSync(join(source, "server-dist/production.js"), join(root, "web/server-dist/production.js"));
  const fake = join(root, "fake-tunnel.mjs"), preload = join(root, "preload.mjs");
  writeFileSync(fake, `import {request} from 'node:http';import {writeFileSync} from 'node:fs';
    if(process.argv.includes('--version'))process.exit(0);
    const url=process.argv[process.argv.indexOf('--url')+1];
    request(url,res=>{res.resume();res.on('end',()=>{
      writeFileSync(${JSON.stringify(evidence)},JSON.stringify({port:new URL(url).port,status:res.statusCode,passwordPresent:'GAMEBRAIN_ACCESS_PASSWORD' in process.env}));
      console.error('https://synthetic-test.trycloudflare.com');
      setInterval(()=>{},1000);
    });}).end();`);
  // Only the fake executable is intercepted. The protected server is the real compiled code.
  writeFileSync(preload, `import child from 'node:child_process';import {syncBuiltinESMExports} from 'node:module';
    const original=child.spawn;child.spawn=(file,args,options)=>file==='synthetic-cloudflared'
      ?original(process.execPath,[${JSON.stringify(fake)},...args],options):original(file,args,options);syncBuiltinESMExports();`);
  const child = spawn(process.execPath, [join(scripts, "start-public.mjs")], {
    env: { ...process.env, NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`, GAMEBRAIN_CLOUDFLARED: "synthetic-cloudflared",
      GAMEBRAIN_ACCESS_PASSWORD: "synthetic-password-for-tests", GAMEBRAIN_DATA_DIR: storage },
    stdio: ["ignore", "pipe", "pipe", "ipc"], windowsHide: true,
  });
  let output = "";
  child.stdout.on("data", (value) => { output += value; }); child.stderr.on("data", (value) => { output += value; });
  t.after(async () => {
    if (child.connected) child.disconnect();
    if (child.exitCode === null && child.signalCode === null) await once(child, "exit");
    for (const path of [root, storage]) rmSync(path, { recursive: true, force: true, maxRetries: 5 });
  });
  await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`Launcher timeout: ${output}`)), 15_000);
    child.once("exit", (code) => { clearTimeout(timer); fail(new Error(`Launcher exited ${code}: ${output}`)); });
    child.stdout.on("data", () => { if (output.includes("Share this HTTPS link:")) { clearTimeout(timer); done(); } });
  });
  const report = JSON.parse(readFileSync(evidence, "utf8"));
  assert.equal(report.status, 503); assert.equal(report.passwordPresent, false);
  assert.doesNotMatch(output, /synthetic-password-for-tests/);
  const result = await new Promise((done, fail) => {
    const req = request({ hostname: "127.0.0.1", port: report.port, path: "/api/spaces",
      headers: { host: "synthetic-test.trycloudflare.com", "x-forwarded-proto": "https" } }, (res) => { res.resume(); res.on("end", () => done(res.statusCode)); });
    req.once("error", fail); req.end();
  });
  assert.equal(result, 401);
  child.disconnect();
  const [code] = await once(child, "exit");
  assert.equal(code, 0, output);
  assert.equal(existsSync(join(root, "registration/sessions/.server.lock")), false);
  assert.equal(existsSync(join(storage, ".server.lock")), false);
});

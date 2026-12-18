import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build } from "vite";
test("the bundled production entry starts exactly one independent server", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "ds-")), web = join(root, "web");
  mkdirSync(join(web, "dist"), { recursive: true }); writeFileSync(join(web, "dist/index.html"), "synthetic dissection shell");
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  await build({ configFile: false, publicDir: false, logLevel: "silent", build: {
    ssr: fileURLToPath(new URL("../server/start.ts", import.meta.url)), outDir: join(web, "server-dist"),
    rollupOptions: { output: { entryFileNames: "production.mjs", inlineDynamicImports: true } },
  } });
  const socket = createServer(); await new Promise((done) => socket.listen(0, "127.0.0.1", done));
  const port = socket.address().port; await new Promise((done) => socket.close(done));
  const child = spawn(process.execPath, [join(web, "server-dist/production.mjs")], { windowsHide: true, env: { ...process.env, PORT: String(port), GAMEBRAIN_ACCESS_PASSWORD: undefined, GAMEBRAIN_PUBLIC_ORIGIN: undefined, DISSECTION_DATA_DIR: undefined } });
  let output = ""; child.stdout.on("data", (value) => { output += value; }); child.stderr.on("data", (value) => { output += value; });
  const exited = new Promise((done) => child.once("exit", done));
  t.after(async () => { if (child.exitCode === null) child.kill(); await exited; });
  let response;
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) assert.fail(output);
    try { response = await fetch(`http://127.0.0.1:${port}/`); if (response.ok) break; } catch { /* Wait for the loopback listener. */ }
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.ok(response?.ok, output); assert.equal(await response.text(), "synthetic dissection shell");
  assert.equal((output.match(/Dissection: http/g) ?? []).length, 1, output);
});

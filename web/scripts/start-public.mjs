import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readAccessPassword } from "./access-password.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const entry = join(root, "web/server-dist/production.js");
if (process.argv.length > 2) throw new Error("Usage: pnpm run start:public (no arguments).");
if (!existsSync(entry) || !existsSync(join(root, "web/dist/index.html"))) throw new Error("Run pnpm run build first.");
if (existsSync(join(root, "registration/sessions/.server.lock")) || existsSync(resolve(root, process.env.GAMEBRAIN_DATA_DIR || ".gb", ".server.lock"))) {
  throw new Error("Stop the current MouseBrainStudio server first. Existing locks are never removed automatically.");
}
const executable = process.env.GAMEBRAIN_CLOUDFLARED || "cloudflared";
const cleanEnv = { ...process.env };
for (const key of Object.keys(cleanEnv)) if (/^(TUNNEL_|GAMEBRAIN_ACCESS_PASSWORD$|GAMEBRAIN_PUBLIC_ORIGIN$)/.test(key)) delete cleanEnv[key];
await new Promise((done, fail) => {
  const check = spawn(executable, ["--version"], { env: cleanEnv, stdio: "ignore", windowsHide: true });
  const timer = setTimeout(() => { check.kill(); fail(new Error("cloudflared version check timed out.")); }, 10_000);
  check.once("error", () => { clearTimeout(timer); fail(new Error("Install cloudflared first (Windows: winget install --id Cloudflare.cloudflared -e), then reopen your terminal.")); });
  check.once("exit", (code) => { clearTimeout(timer); code === 0 ? done() : fail(new Error("cloudflared is unavailable.")); });
});
let password = await readAccessPassword();
const temporary = mkdtempSync(join(tmpdir(), "gamebrain-tunnel-"));
const config = join(temporary, "config.yml");
writeFileSync(config, "{}\n", { mode: 0o600 });
// Reserve an unused loopback port with a closed gate before any tunnel exists.
const guard = createServer((_req, res) => { res.writeHead(503, { "Cache-Control": "no-store" }); res.end("MouseBrainStudio is starting."); });
let tunnel, server, stopping;
const exited = (child) => !child || !child.pid || child.exitCode !== null || child.signalCode !== null;
const waitForExit = (child) => exited(child) ? Promise.resolve() : new Promise((done) => child.once("exit", done));
const stop = () => stopping ??= (async () => {
  // Cut public access first; disconnect asks Node to close workspace jobs and locks.
  if (tunnel && !exited(tunnel)) tunnel.kill();
  if (server?.connected) server.disconnect();
  else if (server && !exited(server)) server.kill("SIGTERM");
  guard.closeAllConnections();
  if (guard.listening) await new Promise((done) => guard.close(done));
  await Promise.all([waitForExit(tunnel), waitForExit(server)]);
  unlinkSync(config); rmdirSync(temporary);
})();
process.once("SIGINT", () => { void stop(); });
process.once("SIGTERM", () => { void stop(); });
process.once("disconnect", () => { void stop(); });
try {
  await new Promise((done, fail) => { guard.once("error", fail); guard.listen(0, "127.0.0.1", done); });
  if (stopping) throw new Error("Startup cancelled.");
  const port = guard.address().port;
  console.log("Preparing a temporary HTTPS address. Public requests remain blocked until the protected server is ready.");
  tunnel = spawn(executable, ["--no-autoupdate", "tunnel", "--config", config, "--url", `http://127.0.0.1:${port}`], {
    env: cleanEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  const origin = await new Promise((done, fail) => {
    let tail = "";
    const timer = setTimeout(() => fail(new Error("No HTTPS tunnel address received within 90 seconds.")), 90_000);
    const output = (chunk) => {
      tail = (tail + chunk.toString()).slice(-8192);
      const match = tail.match(/https:\/\/[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com(?=[\s|/]|$)/);
      if (match) { clearTimeout(timer); done(match[0]); }
    };
    tunnel.stdout.on("data", output); tunnel.stderr.on("data", output);
    tunnel.once("error", (error) => { clearTimeout(timer); fail(error); });
    tunnel.once("exit", () => { clearTimeout(timer); fail(new Error("The HTTPS tunnel stopped before startup.")); });
  });
  if (stopping || exited(tunnel)) throw new Error("The HTTPS tunnel stopped.");
  guard.closeAllConnections();
  await new Promise((done) => guard.close(done));
  if (stopping || exited(tunnel)) throw new Error("Startup cancelled.");
  server = spawn(process.execPath, [entry, "--public", "--port", String(port)], {
    cwd: join(root, "web"), env: { ...cleanEnv, GAMEBRAIN_ACCESS_PASSWORD: password, GAMEBRAIN_PUBLIC_ORIGIN: origin },
    stdio: ["inherit", "inherit", "inherit", "ipc"], windowsHide: true,
  });
  password = undefined;
  // A lost launcher also removes public access and asks the app to shut down.
  tunnel.once("exit", () => { if (!stopping) { console.error("HTTPS tunnel disconnected; stopping MouseBrainStudio."); process.exitCode = 1; void stop(); } });
  await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error("The protected server did not start within 90 seconds.")), 90_000);
    server.once("error", (error) => { clearTimeout(timer); fail(error); });
    server.once("exit", () => { clearTimeout(timer); fail(new Error("The protected server stopped during startup.")); });
    server.on("message", (message) => { if (message?.type === "ready") { clearTimeout(timer); done(); } });
  });
  if (stopping) throw new Error("Startup cancelled.");
  console.log(`\nShare this HTTPS link: ${origin}\nVisitors must enter your access password. Ctrl+C stops public access.\nThe address changes next time; browser workspaces do not transfer between different addresses.`);
  await waitForExit(server);
} catch (error) {
  console.error(`[ERROR] ${error.message}`); process.exitCode = 1;
} finally {
  password = undefined;
  await stop();
  if (process.connected) process.disconnect();
}

import { createServer } from "node:http";
import { createReadStream, existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createApplicationApi } from "./sessionApi";
import { productionRequestPolicy, publicOrigin } from "./security";
import { createAccessGate } from "./accessGate";

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".glb": "model/gltf-binary", ".bin": "application/octet-stream",
  ".wasm": "application/wasm", ".woff": "font/woff", ".woff2": "font/woff2",
};
type ApplicationApi = Pick<ReturnType<typeof createApplicationApi>, "handle" | "close">;
const studioPath = "/pmndrs/drei-assets/456060a26bbeb8fdf79326f224b6d99b8bcce736/hdri/studio_small_03_1k.hdr";
const securityPolicy = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "worker-src 'self' blob:",
  `connect-src 'self' blob: https://raw.githack.com${studioPath} https://raw.githubusercontent.com${studioPath}`,
  "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
].join("; ");

export function createProductionServer(projectRoot: string, providedApi?: ApplicationApi, accessPassword = process.env.GAMEBRAIN_ACCESS_PASSWORD, options: { publicOrigin?: string } = {}) {
  const requestAllowed = productionRequestPolicy(options.publicOrigin);
  const publicMode = options.publicOrigin !== undefined;
  if (publicMode && accessPassword === undefined) throw new Error("Public mode requires an access password.");
  const accessGate = createAccessGate(accessPassword, publicMode);
  const root = resolve(projectRoot), dist = resolve(root, "web/dist");
  if (!existsSync(resolve(dist, "index.html"))) throw new Error("Production build missing. Run pnpm run build from web/ first.");
  if (lstatSync(dist).isSymbolicLink()) throw new Error("Production build directory cannot be a symbolic link.");
  const realDist = realpathSync(dist);
  const api = providedApi ?? createApplicationApi(root, { requestAllowed, secureCookies: publicMode });
  let stopping = false;
  const server = createServer({ maxHeaderSize: 16384, requestTimeout: 30 * 60_000, headersTimeout: 15_000 }, async (request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    // Same-origin form POSTs need their Origin; external sites still receive no referrer.
    response.setHeader("Referrer-Policy", "same-origin");
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    response.setHeader("Content-Security-Policy", securityPolicy);
    response.setHeader("Cache-Control", "no-store");
    if (publicMode) response.setHeader("Strict-Transport-Security", "max-age=86400");
    const fail = (status: number, message: string) => {
      response.statusCode = status;
      response.setHeader("Content-Type", "application/json; charset=utf-8");
      response.end(JSON.stringify({ message }));
    };
    if (stopping) { fail(503, "The server is stopping."); return; }
    if (!requestAllowed(request)) { fail(403, "Request origin or HTTPS proxy is not allowed."); return; }
    let path: string;
    try {
      if (!request.url?.startsWith("/") || request.url.startsWith("//")) throw new Error();
      path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
      if (/[\u0000-\u001f\\]/.test(path) || path.split("/").some((part) => part.startsWith("."))) throw new Error();
    } catch { fail(400, "Invalid URL."); return; }
    if (accessGate && await accessGate(request, response, path)) return;
    if (path === "/auth/status" && request.method === "GET") {
      response.setHeader("Content-Type", "application/json; charset=utf-8");
      response.end(JSON.stringify({ protected: Boolean(accessGate) })); return;
    }
    if (path === "/api" || path.startsWith("/api/")) {
      try { await api.handle(request, response, () => fail(404, "API endpoint unavailable.")); }
      catch { if (!response.headersSent) fail(500, "Request failed."); else response.destroy(); }
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") { response.setHeader("Allow", "GET, HEAD"); fail(405, "Method not allowed."); return; }
    if (path === "/") path = "/index.html";
    if (path === "/favicon.ico" && !existsSync(resolve(dist, "favicon.ico"))) { response.statusCode = 204; response.end(); return; }
    const duke = path.startsWith("/duke/");
    if (path !== "/index.html" && path !== "/favicon.ico" && !path.startsWith("/assets/") && !path.startsWith("/atlas/") && !duke) { fail(404, "Resource unavailable."); return; }
    const type = contentTypes[extname(path).toLowerCase()];
    if (!type) { fail(404, "Resource unavailable."); return; }
    try {
      // Prepared reference assets are read-only and can be installed after a build.
      // Original 15 um sources remain outside this public directory.
      const directory = duke ? resolve(root, "web/public/duke") : dist;
      if (duke && lstatSync(directory).isSymbolicLink()) { fail(404, "Resource unavailable."); return; }
      const boundary = duke ? realpathSync(directory) : realDist;
      const file = realpathSync(resolve(directory, "." + (duke ? path.slice(5) : path))), child = relative(boundary, file);
      if (isAbsolute(child) || child === ".." || child.startsWith(`..${sep}`) || !statSync(file).isFile()) { fail(404, "Resource unavailable."); return; }
      const size = statSync(file).size;
      let start = 0, end = size - 1;
      if (request.headers.range) {
        const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
        if (range && (range[1] || range[2])) {
          start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
          end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        }
        if (!range || !(range[1] || range[2]) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= size) {
          response.setHeader("Content-Range", `bytes */${size}`); fail(416, "Invalid byte range."); return;
        }
        response.statusCode = 206; response.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
      }
      response.setHeader("Content-Type", type);
      response.setHeader("Accept-Ranges", "bytes");
      response.setHeader("Content-Length", Math.max(0, end - start + 1));
      const immutable = path.startsWith("/assets/") && /-[\w-]{8,}\.(js|css|woff2?)$/.test(path);
      response.setHeader("Cache-Control", accessGate ? "private, no-store" : immutable ? "public, max-age=31536000, immutable" : "no-cache");
      if (request.method === "HEAD" || size === 0) { response.end(); return; }
      const stream = createReadStream(file, { start, end });
      stream.once("error", () => response.destroy()); response.once("close", () => stream.destroy()); stream.pipe(response);
    } catch { fail(404, "Resource unavailable."); }
  });
  server.keepAliveTimeout = 5000;
  let closing: Promise<void> | null = null;
  const close = () => closing ??= (async () => {
    stopping = true;
    const drained = new Promise<void>((done, fail) => server.close((error) => error && (error as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING" ? fail(error) : done()));
    await api.close();
    server.closeAllConnections();
    await drained;
  })();
  return { server, close };
}

export function productionOptions(args: string[], env = process.env) {
  let port = env.PORT === undefined ? 5173 : Number(env.PORT);
  let publicMode = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--port") port = Number(args[++i]);
    else if (args[i] === "--public") publicMode = true;
    else if (args[i] === "--host" && args[++i] === "127.0.0.1") { /* Local only for this stage. */ }
    else throw new Error("Usage: pnpm start [--port 5173] [--host 127.0.0.1]. Public binding is not enabled.");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535.");
  if (publicMode) {
    if (!env.GAMEBRAIN_PUBLIC_ORIGIN) throw new Error("Public mode requires GAMEBRAIN_PUBLIC_ORIGIN.");
    return { port, host: "127.0.0.1", publicOrigin: publicOrigin(env.GAMEBRAIN_PUBLIC_ORIGIN) };
  }
  if (env.GAMEBRAIN_PUBLIC_ORIGIN !== undefined) throw new Error("Use --public with GAMEBRAIN_PUBLIC_ORIGIN.");
  return { port, host: "127.0.0.1" };
}

async function main() {
  const supervised = Boolean(process.send);
  const { port, host, publicOrigin: origin } = productionOptions(process.argv.slice(2));
  const accessPassword = process.env.GAMEBRAIN_ACCESS_PASSWORD;
  // Python jobs must not inherit the shared access password.
  delete process.env.GAMEBRAIN_ACCESS_PASSWORD;
  const application = createProductionServer(resolve(dirname(fileURLToPath(import.meta.url)), "../.."), undefined, accessPassword, { publicOrigin: origin });
  try {
    await new Promise<void>((done, fail) => { application.server.once("error", fail); application.server.listen(port, host, done); });
  } catch (error) { await application.close(); throw error; }
  console.log(origin ? `MouseBrainStudio public (HTTPS proxy only): ${origin}` : `MouseBrainStudio production (local only): http://${host}:${port}/`);
  console.log(accessPassword === undefined ? "Access password: disabled (local testing only)." : "Access password: enabled.");
  const shutdown = () => { void application.close().then(() => process.exit(0)).catch((error) => { console.error(error.message); process.exit(1); }); };
  process.once("SIGINT", shutdown); process.once("SIGTERM", shutdown);
  process.once("disconnect", shutdown);
  if (supervised && !process.connected) { shutdown(); return; }
  if (process.connected) process.send?.({ type: "ready" });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch((error) => { console.error(`[ERROR] ${error.message}`); process.exitCode = 1; });
}

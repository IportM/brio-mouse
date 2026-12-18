import { existsSync, lstatSync, renameSync, rmSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { createBrowserSessions } from "./browserSessions";
import { createDissectionWorkspaceApi } from "./dissectionApi";
import { createComputeQueue, createQueuedTaskSupervisor } from "./computeQueue";
import { createDiskGuard, resourceLimits } from "./resourceLimits";
import { acquireServerLock } from "./serverLock";
import { isLocalApiRequest } from "./security";
import { createPythonEnvironment } from "./pythonEnvironment";

export function createApplicationApi(projectRoot: string, transport: { requestAllowed?: (request: IncomingMessage) => boolean; secureCookies?: boolean; environment?: ReturnType<typeof createPythonEnvironment> } = {}) {
  const root = resolve(projectRoot), storage = resolve(root, process.env.DISSECTION_DATA_DIR || ".gb");
  const inside = relative(root, storage);
  if (storage !== resolve(root, ".gb") && !isAbsolute(inside) && inside !== ".." && !inside.startsWith(`..${sep}`)) throw new Error("DISSECTION_DATA_DIR must be outside the source repository.");
  if (process.platform === "win32" && resolve(storage, "0000000000000000").length > 70) throw new Error("Use a shorter private DISSECTION_DATA_DIR on Windows. No existing data was moved.");
  const releases: (() => void)[] = [];
  try {
    releases.push(acquireServerLock(root));
    releases.push(acquireServerLock(root, storage));
    const environment = transport.environment ?? createPythonEnvironment(root);
    const limits = resourceLimits(), disk = createDiskGuard(storage, limits.minFreeBytes);
    const queue = createComputeQueue(limits.concurrent, limits.waitingPerSession);
    const sessions = createBrowserSessions(root, (dataRoot) => {
      const tasks = createQueuedTaskSupervisor(queue, dataRoot, disk, limits);
      let closing = false, deleting = false;
      const api = createDissectionWorkspaceApi(root, dataRoot, tasks, {
        python: () => { const report = environment.getReport(); if (report.status !== "ready" || !report.selected) throw new Error("Run setup in web to install the mesh dependencies, then retry."); return report.selected.python; },
        busy: () => closing || deleting, disk,
      });
      const json = (response: ServerResponse, code: number, payload: unknown) => { response.statusCode = code; response.setHeader("Content-Type", "application/json; charset=utf-8"); response.end(JSON.stringify(payload)); };
      return {
        start() { void environment.check(); },
        busy: () => api.busy() || deleting,
        async close() { closing = true; api.close(); await tasks.stopAll(); },
        async handle(request: IncomingMessage, response: ServerResponse, next: () => void) {
          if (request.url === "/api/environment" && request.method === "GET") { json(response, 200, environment.getReport()); return; }
          if (request.url === "/api/environment/check" && request.method === "POST") { json(response, 200, await environment.check()); return; }
          if (request.url === "/api/tasks/status" && request.method === "GET") { json(response, 200, { running: api.busy(), dissection: api.busy(), stopping: tasks.stopping, queue: tasks.queueStatus() }); return; }
          if (request.url === "/api/tasks/cancel" && request.method === "DELETE") { api.close(); await tasks.stopAll(); json(response, 200, { stopped: true }); return; }
          if (deleting) { json(response, 409, { message: "Deleting personal data. Please retry." }); return; }
          if (request.method === "POST" && ["/api/dissection/import/begin", "/api/dissection/import/closure"].includes(request.url ?? "") && environment.getReport().status !== "ready") {
            json(response, 503, { message: "Mesh dependencies are not ready. Run setup in web, then check the environment again." }); return;
          }
          if (request.url === "/api/session" && request.method === "DELETE") {
            if (api.busy() || tasks.stopping) { json(response, 409, { message: "Stop imports and calculations before deleting personal data." }); return; }
            deleting = true;
            try {
              const mesh = resolve(dataRoot, "Mesh");
              if (existsSync(mesh)) {
                if (lstatSync(mesh).isSymbolicLink()) throw new Error("Linked personal data cannot be deleted.");
                const trash = resolve(dataRoot, "Mesh.deleting");
                if (existsSync(trash)) throw new Error("A previous deletion needs administrator review.");
                renameSync(mesh, trash); rmSync(trash, { recursive: true });
              }
              api.reset(); json(response, 200, { deleted: true });
            } finally { deleting = false; }
            return;
          }
          if (await api.handle(request, response)) return;
          next();
        },
      };
    }, { storageRoot: storage, migrateLegacy: false, cookieName: "gamebrain-dissection-session", importedCookieName: "gamebrain-session", secureCookies: transport.secureCookies });
    const timer = setInterval(() => { void sessions.sweep(); }, 300_000); timer.unref();
    let closed = false;
    return {
      async handle(request: IncomingMessage, response: ServerResponse, next: () => void) {
        if (!request.url?.startsWith("/api/")) { next(); return; }
        if (!(transport.requestAllowed ?? isLocalApiRequest)(request) || request.headers["sec-fetch-site"] === "cross-site") { response.statusCode = 403; response.end("Local API requests only."); return; }
        await sessions.handle(request, response, next);
      },
      async close() { if (closed) return; closed = true; clearInterval(timer); queue.close(); try { await sessions.close(); } finally { releases.reverse().forEach((release) => release()); } },
    };
  } catch (error) { releases.reverse().forEach((release) => release()); throw error; }
}
export function importApi(projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..")): Plugin {
  let api: ReturnType<typeof createApplicationApi> | undefined;
  return { name: "dissection-session-api", configureServer(server) { api = createApplicationApi(projectRoot); server.middlewares.use(api.handle); }, async closeBundle() { await api?.close(); } };
}

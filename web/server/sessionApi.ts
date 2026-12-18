import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import type { Plugin } from "vite";
import { createBrowserSessions } from "./browserSessions";
import { createWorkspaceApi } from "./plugin";
import { createPythonEnvironment } from "./pythonEnvironment";
import { isLocalApiRequest } from "./security";
import { createComputeQueue, createQueuedTaskSupervisor } from "./computeQueue";
import { createDiskGuard, resourceLimits } from "./resourceLimits";
import { acquireServerLock } from "./serverLock";
import { checkFilePath } from "./pathBudget";

export function createApplicationApi(projectRoot: string, transport: {
  requestAllowed?: (request: import("node:http").IncomingMessage) => boolean;
  secureCookies?: boolean;
} = {}) {
  const releaseLock = acquireServerLock(projectRoot);
  let releaseStorage = () => {};
  let releasePreviousStorage = () => {};
  try {
  const storageRoot = resolve(projectRoot, process.env.GAMEBRAIN_DATA_DIR || ".gb");
  const inside = relative(resolve(projectRoot), storageRoot);
  if (storageRoot !== resolve(projectRoot, ".gb") && !isAbsolute(inside) && inside !== ".." && !inside.startsWith(`..${sep}`)) {
    throw new Error("A custom GAMEBRAIN_DATA_DIR must be outside the source repository, never inside web or a public directory.");
  }
  if (process.platform === "win32" && resolve(storageRoot, "0000000000000000").length > 70) {
    throw new Error("Private storage needs a shorter root on Windows. Set GAMEBRAIN_DATA_DIR to a short private directory before starting GameBrain. Existing data was not changed.");
  }
  checkFilePath(resolve(projectRoot, "registration/src/prepare_native_import.py"));
  releaseStorage = acquireServerLock(projectRoot, storageRoot);
  if (storageRoot !== resolve(projectRoot, ".gb") && existsSync(resolve(projectRoot, ".gb"))) {
    releasePreviousStorage = acquireServerLock(projectRoot, resolve(projectRoot, ".gb"));
  }
  const environment = createPythonEnvironment(projectRoot);
  const limits = resourceLimits();
  const disk = createDiskGuard(storageRoot, limits.minFreeBytes);
  const queue = createComputeQueue(limits.concurrent, limits.waitingPerSession);
  const sessions = createBrowserSessions(projectRoot, (dataRoot) => createWorkspaceApi(projectRoot, environment,
    createQueuedTaskSupervisor(queue, dataRoot, disk, limits), dataRoot, disk), { storageRoot, secureCookies: transport.secureCookies });
  releasePreviousStorage();
  const timer = setInterval(() => { void sessions.sweep(); }, 5 * 60_000);
  timer.unref();
  let closed = false;
  return {
    async handle(request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse, next: () => void) {
        if (!request.url?.startsWith("/api/")) { next(); return; }
        if (!(transport.requestAllowed ?? isLocalApiRequest)(request) || request.headers["sec-fetch-site"] === "cross-site") {
          response.statusCode = 403;
          response.setHeader("Cache-Control", "no-store");
          response.end("Local API requests only.");
          return;
        }
        await sessions.handle(request, response, next);
    },
    async close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      queue.close();
      await sessions.close();
      releaseStorage();
      releaseLock();
    },
  };
  } catch (error) { releasePreviousStorage(); releaseStorage(); releaseLock(); throw error; }
}

export function importApi(projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..")): Plugin {
  let api: ReturnType<typeof createApplicationApi> | undefined;
  return {
    name: "gamebrain-session-api",
    configureServer(server) {
      api = createApplicationApi(projectRoot);
      server.middlewares.use(api.handle);
    },
    async closeBundle() { await api?.close(); },
  };
}

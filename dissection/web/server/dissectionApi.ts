import type { IncomingMessage, ServerResponse } from "node:http";
import { serveDissection } from "./dissection";
import { createDissectionImport } from "./dissectionImport";
import type { createTaskSupervisor } from "./taskSupervisor";
import type { createDiskGuard } from "./resourceLimits";

// Keep private workspace storage distinct from read-only reference specimens.
export function createDissectionWorkspaceApi(
  projectRoot: string,
  dataRoot: string,
  tasks: ReturnType<typeof createTaskSupervisor>,
  options: { python: () => string; busy: () => boolean; disk?: ReturnType<typeof createDiskGuard> },
) {
  const importer = createDissectionImport(dataRoot, tasks, {
    ...options, projectRoot, readOnlyReferences: dataRoot !== projectRoot,
  });
  return {
    busy: importer.busy,
    close: importer.close,
    reset: importer.reset,
    async handle(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
      if (!request.url?.startsWith("/api/dissection/")) return false;
      if (request.url.startsWith("/api/dissection/import/")) {
        if (options.disk && request.method === "POST") {
          try { options.disk.check(Number(request.headers["content-length"] ?? 0)); }
          catch (error) {
            response.statusCode = 507;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.end(JSON.stringify({ message: error instanceof Error ? error.message : "Disk space check failed." }));
            return true;
          }
        }
        if (await importer.handle(request, response)) return true;
      }
      return serveDissection(request, response, dataRoot, projectRoot);
    },
  };
}

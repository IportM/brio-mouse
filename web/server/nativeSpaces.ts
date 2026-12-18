import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

export const MAX_NATIVE_SPACES = 5;
export function createNativeSpaces(root: string) {
  const pointer = resolve(root, ".active-space.json");
  const physical = (id: string) => {
    if (!/^[a-zA-Z0-9_-]{1,240}$/.test(id)) throw new Error("Invalid native space identifier.");
    const path = resolve(root, id);
    if (!existsSync(path) || dirname(realpathSync(path)) !== realpathSync(root)) throw new Error("Native space is outside the import library.");
    return path;
  };
  const scan = () => {
    if (!existsSync(root)) return [];
    return readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && /^[a-zA-Z0-9_-]{1,240}$/.test(entry.name)).flatMap((entry) => {
      try {
        const directory = physical(entry.name);
        const manifestFile = resolve(directory, "web/manifest.json");
        const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
        if (!Array.isArray(manifest.shape) || manifest.shape.length !== 3 || !manifest.shape.every((value: number) => Number.isInteger(value) && value > 0)) return [];
        let metadata: { id?: string; fileName?: string; experimentId?: number | null } = {};
        try { metadata = JSON.parse(readFileSync(resolve(directory, "space.json"), "utf8")); } catch { /* Older imports are recovered without modifying them. */ }
        const id = metadata.id ?? entry.name;
        if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,240}$/.test(id)) return [];
        return [{ directory: entry.name, id, name: metadata.fileName || entry.name.replace(/-\d{4}-\d{2}-\d{2}T.*$/, ""),
          kind: manifest.import_mode === "native" ? manifest.native?.image_kind === "rgb" ? "rgb" : "scalar" : manifest.reference_kind === "image" ? "image" : "anatomical",
          finishedAt: statSync(manifestFile).mtime.toISOString(), experimentId: metadata.experimentId }];
      } catch { return []; }
    }).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  };
  const list = () => scan().map(({ directory: _directory, ...entry }) => entry);
  const job = (id: string) => {
    const matches = scan().filter((entry) => entry.id === id);
    if (matches.length !== 1) throw new Error("Native space is unavailable or ambiguous.");
    return physical(matches[0].directory);
  };
  const idForOutput = (output: string) => {
    const name = basename(resolve(output, ".."));
    physical(name);
    return scan().find((entry) => entry.directory === name)?.id ?? name;
  };
  const setActive = (id: string | null) => {
    if (id !== null && !list().some((entry) => entry.id === id)) throw new Error("Native space is unavailable or incomplete.");
    mkdirSync(root, { recursive: true });
    writeFileSync(pointer + ".part", JSON.stringify({ id }), "utf8"); renameSync(pointer + ".part", pointer);
  };
  const active = () => {
    const entries = list();
    if (existsSync(pointer)) {
      try {
        const { id } = JSON.parse(readFileSync(pointer, "utf8"));
        if (id === null) return null;
        return entries.find((entry) => entry.id === id) ?? entries[0] ?? null;
      } catch { /* Fall back to the latest valid import if a pointer is damaged. */ }
    }
    return entries[0] ?? null;
  };
  return { list, active, setActive, idForOutput, output(id: string) { return resolve(job(id), "web"); },
    canAdd: () => list().length < MAX_NATIVE_SPACES,
    remember(output: string, fileName: string | null, experimentId: number | null) {
      const directory = physical(basename(resolve(output, "..")));
      const metadata = resolve(directory, "space.json");
      let existing = {}; try { existing = JSON.parse(readFileSync(metadata, "utf8")); } catch { /* New space. */ }
      writeFileSync(metadata + ".part", JSON.stringify({ ...existing, fileName, experimentId }), "utf8");
      renameSync(metadata + ".part", metadata);
    },
  };
}

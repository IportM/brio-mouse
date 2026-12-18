import { createHash } from "node:crypto";
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const controls = new Set([".session.json", "space.json", ".space-before-path-migration.json", ".path-migration.json", ".identity.json"]);
async function signature(directory) {
  const hashes = new Map(); let files = 0, bytes = 0;
  async function visit(path) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const file = resolve(path, entry.name);
      if (lstatSync(file).isSymbolicLink()) throw new Error("Cannot verify linked data.");
      if (entry.isDirectory()) await visit(file);
      else if (!controls.has(entry.name)) {
        const sha = createHash("sha256"); let size = 0;
        for await (const chunk of createReadStream(file)) { size += chunk.length; sha.update(chunk); }
        const key = `${size}:${sha.digest("hex")}`;
        hashes.set(key, (hashes.get(key) ?? 0) + 1); files++; bytes += size;
      }
    }
  }
  await visit(directory);
  return { files, bytes, hashes: Object.fromEntries([...hashes].sort(([a], [b]) => a.localeCompare(b))) };
}
async function collect() {
  const result = {};
  for (const [directory, legacy] of [[resolve(root, "registration/sessions"), true], [resolve(root, process.env.GAMEBRAIN_DATA_DIR || ".gb"), false]]) {
    if (!existsSync(directory)) continue;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || !(legacy ? /^[a-f0-9]{64}$/ : /^[a-f0-9]{16}$/).test(entry.name)) continue;
      const path = resolve(directory, entry.name), marker = JSON.parse(readFileSync(resolve(path, ".session.json"), "utf8"));
      const digest = legacy ? entry.name : marker.digest;
      if (!/^[a-f0-9]{64}$/.test(digest) || result[digest]) throw new Error("Ambiguous verification owner.");
      result[digest] = await signature(path);
    }
  }
  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}
const [mode, file] = process.argv.slice(2);
if (!["--snapshot", "--verify"].includes(mode) || !file) throw new Error("Usage: node scripts/verify-session-migration.mjs --snapshot|--verify <private-report.json>. Snapshot with the server stopped.");
const data = await collect();
if (mode === "--snapshot") writeFileSync(resolve(file), JSON.stringify(data), { flag: "wx", mode: 0o600 });
else if (JSON.stringify(data) !== JSON.stringify(JSON.parse(readFileSync(resolve(file), "utf8")))) throw new Error("Migration verification mismatch. Preserve both layouts and the report; do not delete data.");
console.log(`[OK] ${mode}: ${Object.keys(data).length} sessions, ${Object.values(data).reduce((sum, item) => sum + item.files, 0)} data files, SHA-256 verified per owner. Control metadata excluded.`);

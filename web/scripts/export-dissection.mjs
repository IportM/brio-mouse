import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../.."), source = resolve(root, "dissection");
const outputIndex = process.argv.indexOf("--to"), output = process.argv[outputIndex + 1];
if (outputIndex < 0 || !output) throw new Error("Usage: node scripts/export-dissection.mjs --to EMPTY_DIRECTORY");
const target = resolve(output), child = relative(source, target);
if (!child || (!isAbsolute(child) && child !== ".." && !child.startsWith(`..${sep}`))) throw new Error("Do not export inside the source application.");
if (existsSync(target)) throw new Error("Export destination must not exist. Nothing was overwritten.");
const skipped = new Set([".git", "node_modules", "dist", "server-dist", ".gb", ".tmp-registration", ".venv-registration", "Mesh", "Bradipho", "__pycache__"]);
const pending = [];
function collect(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (skipped.has(entry.name) || entry.name.endsWith(".tsbuildinfo") || entry.name.endsWith(".pyc") || entry.name === "migration-report.json" || entry.name.startsWith(".env")) continue;
    const path = resolve(directory, entry.name);
    if (lstatSync(path).isSymbolicLink()) throw new Error(`Linked source file refused: ${path}`);
    if (entry.isDirectory()) collect(path); else pending.push(path);
  }
}
collect(source);
for (const path of pending) {
  const destination = resolve(target, relative(source, path));
  mkdirSync(dirname(destination), { recursive: true }); copyFileSync(path, destination);
}
console.log(`Exported ${pending.length} source files to ${target}. No datasets or credentials copied.`);

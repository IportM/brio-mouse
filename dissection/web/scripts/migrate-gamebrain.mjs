import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, renameSync, statfsSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const GiB = 1024 ** 3;
function noLinks(path) {
  for (let current = resolve(path);;) {
    if (existsSync(current) && lstatSync(current).isSymbolicLink()) throw new Error(`Linked path refused: ${current}`);
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
}
function inside(root, path) {
  const child = relative(resolve(root), resolve(path));
  if (!child || isAbsolute(child) || child === ".." || child.startsWith(`..${sep}`)) throw new Error("Unsafe migration destination");
}
async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
function files(root, directory, result) {
  if (!existsSync(directory)) return;
  noLinks(directory);
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, item.name); noLinks(path);
    if (item.isDirectory()) files(root, path, result);
    else if (item.isFile()) result.push({ path: relative(root, path), bytes: statSync(path).size });
    else throw new Error(`Unsupported file: ${path}`);
  }
}
function lock(root) {
  const directory = resolve(root, "registration/sessions"); noLinks(directory); mkdirSync(directory, { recursive: true });
  const file = resolve(directory, ".server.lock"), token = randomBytes(16).toString("hex");
  const fd = openSync(file, "wx", 0o600);
  try { writeFileSync(fd, JSON.stringify({ pid: process.pid, token })); } finally { closeSync(fd); }
  return () => { if (JSON.parse(readFileSync(file, "utf8")).token === token) unlinkSync(file); };
}
export function migrationPlan(source, destination) {
  source = resolve(source); destination = resolve(destination);
  if (source === destination || !existsSync(resolve(source, "web/package.json"))) throw new Error("Choose the original GameBrain repository as source.");
  noLinks(source); noLinks(destination);
  const result = [];
  files(source, resolve(source, "Mesh"), result);
  files(source, resolve(source, "Bradipho"), result);
  const sessions = resolve(source, ".gb");
  if (existsSync(sessions)) for (const id of readdirSync(sessions)) if (/^[a-f0-9]{16}$/.test(id)) {
    const directory = resolve(sessions, id); noLinks(directory);
    if (!existsSync(resolve(directory, "Mesh"))) continue;
    const marker = resolve(directory, ".session.json"); noLinks(marker);
    const owner = JSON.parse(readFileSync(marker, "utf8"));
    if (owner.version !== 2 || !/^[a-f0-9]{64}$/.test(owner.digest)) throw new Error("Invalid session ownership. Nothing was copied.");
    files(source, resolve(directory, "Mesh"), result);
    // Ownership is published only after the session's meshes are verified.
    result.push({ path: relative(source, marker), bytes: statSync(marker).size });
  }
  for (const item of result) { inside(source, resolve(source, item.path)); inside(destination, resolve(destination, item.path)); }
  return { source, destination, files: result, bytes: result.reduce((sum, item) => sum + item.bytes, 0) };
}
export async function migrateGameBrain(source, destination, { apply = false, log = console.log } = {}) {
  let plan = migrationPlan(source, destination);
  log(`${plan.files.length} files, ${(plan.bytes / GiB).toFixed(2)} GiB. Source files will never be moved or deleted.`);
  if (!apply) { log("Plan only. Stop both sites, then repeat with --apply to copy and verify."); return plan; }
  // Both server locks are held for the complete copy, not merely checked once.
  const releases = [];
  try {
    releases.push(lock(plan.source)); releases.push(lock(plan.destination));
    for (const root of [plan.source, plan.destination]) {
      const marker = resolve(root, ".gb/.server.lock");
      if (existsSync(marker)) throw new Error("Stop both sites before migrating. A private storage lock is still present.");
    }
    plan = migrationPlan(source, destination);
    const remaining = plan.files.filter((item) => !existsSync(resolve(plan.destination, item.path))).reduce((sum, item) => sum + item.bytes, 0);
    const disk = statfsSync(plan.destination, { bigint: true });
    if (Number(disk.bavail * disk.bsize) < remaining + 20 * GiB) throw new Error("Not enough disk space for a verified copy plus 20 GiB reserve.");
    const report = { version: 1, source: plan.source, completed: false, files: [] };
    for (const [index, item] of plan.files.entries()) {
      const from = resolve(plan.source, item.path), to = resolve(plan.destination, item.path);
      noLinks(from); noLinks(to); mkdirSync(dirname(to), { recursive: true });
      const hash = await digest(from);
      if (existsSync(to)) {
        if (statSync(to).size !== item.bytes || await digest(to) !== hash) throw new Error(`Destination differs; nothing overwritten: ${item.path}`);
      } else {
        const partial = `${to}.migration-${randomBytes(8).toString("hex")}`;
        await pipeline(createReadStream(from), createWriteStream(partial, { flags: "wx", mode: 0o600 }));
        if (statSync(partial).size !== item.bytes || await digest(partial) !== hash || await digest(from) !== hash) throw new Error(`Copy verification failed: ${item.path}`);
        if (existsSync(to)) throw new Error("Destination appeared during migration. Copy was not published.");
        renameSync(partial, to);
      }
      report.files.push({ path: item.path, bytes: item.bytes, sha256: hash });
      if (index % 100 === 0 || index === plan.files.length - 1) log(`Verified ${index + 1}/${plan.files.length}`);
    }
    report.completed = true;
    writeFileSync(resolve(plan.destination, "migration-report.json"), JSON.stringify(report, null, 2), { mode: 0o600 });
    log("Copy complete and SHA-256 verified. Original data is unchanged.");
    return report;
  } finally { releases.reverse().forEach((release) => release()); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), index = args.indexOf("--from");
  if (index < 0 || !args[index + 1]) throw new Error("Usage: node scripts/migrate-gamebrain.mjs --from PATH [--apply]");
  await migrateGameBrain(args[index + 1], resolve(dirname(fileURLToPath(import.meta.url)), "../.."), { apply: args.includes("--apply") });
}

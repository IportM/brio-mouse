import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const validId = /^[a-zA-Z0-9_-]{1,240}$/;
export function logicalDataId(root: string, physical: string) {
  if (!validId.test(physical)) throw new Error("Invalid data identity.");
  const directory = resolve(root, physical);
  if (lstatSync(directory).isSymbolicLink()) throw new Error("Linked data directories are not allowed.");
  const marker = resolve(directory, ".identity.json");
  if (!existsSync(marker)) return physical;
  if (lstatSync(marker).isSymbolicLink() || lstatSync(marker).size > 1024) throw new Error("Invalid data identity marker.");
  const { id } = JSON.parse(readFileSync(marker, "utf8"));
  if (typeof id !== "string" || !validId.test(id)) throw new Error("Invalid data identity marker.");
  return id;
}
export function storedDataId(root: string, logical: string) {
  if (!validId.test(logical)) throw new Error("Invalid data identity.");
  const matches = existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && validId.test(entry.name) && logicalDataId(root, entry.name) === logical) : [];
  if (matches.length > 1) throw new Error("Ambiguous data identity.");
  return matches[0]?.name ?? logical;
}

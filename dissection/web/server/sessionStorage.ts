import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const digestPattern = /^[a-f0-9]{64}$/, idPattern = /^[a-f0-9]{16}$/;
export function privateDirectory(directory: string) {
  let current = resolve(directory);
  while (true) {
    if (existsSync(current) && (!lstatSync(current).isDirectory() || lstatSync(current).isSymbolicLink())) throw new Error("Private storage cannot contain linked directories.");
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
}
function readJson(file: string) {
  if (lstatSync(file).isSymbolicLink() || lstatSync(file).size > 16_384) throw new Error("Invalid private storage metadata.");
  return JSON.parse(readFileSync(file, "utf8"));
}
function writeJson(file: string, value: unknown) {
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error("Invalid private storage metadata.");
  writeFileSync(file + ".path-part", JSON.stringify(value), { mode: 0o600 }); renameSync(file + ".path-part", file);
}
function newId(root: string) {
  let id: string; do { id = randomBytes(8).toString("hex"); } while (existsSync(resolve(root, id))); return id;
}

// Folder IDs are not credentials: the full SHA-256 cookie digest still owns the session.
export function createSessionStorage(projectRoot: string, storageRoot = resolve(projectRoot, ".gb"), options: { migrateLegacy?: boolean } = {}) {
  const root = resolve(storageRoot), legacy = resolve(projectRoot, "registration/sessions");
  privateDirectory(root);
  const defaultRoot = resolve(projectRoot, ".gb");
  if (options.migrateLegacy !== false && root !== defaultRoot && existsSync(defaultRoot)) {
    privateDirectory(defaultRoot);
    for (const entry of readdirSync(defaultRoot, { withFileTypes: true })) if (idPattern.test(entry.name)) {
      const source = resolve(defaultRoot, entry.name), target = resolve(root, entry.name);
      privateDirectory(source);
      const metadata = readJson(resolve(source, ".session.json"));
      if (![1, 2].includes(metadata.version)) throw new Error("Invalid session ownership for storage relocation.");
      if (metadata.version === 2 && !digestPattern.test(metadata.digest)) throw new Error("Invalid session ownership for storage relocation.");
      if (existsSync(target)) throw new Error("Storage relocation conflict. Neither directory was overwritten.");
      renameSync(source, target);
    }
  }
  if (existsSync(legacy)) privateDirectory(legacy);
  const owners = new Map<string, string>();
  const finish = (directory: string, digest: string, createdAt: string) => {
    const file = resolve(directory, ".session.json");
    writeJson(file, { version: 2, digest, createdAt });
    compactSpaces(directory);
  };
  // A receipt precedes each atomic rename, so interrupted migrations can be resumed.
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!idPattern.test(entry.name)) continue;
    const directory = resolve(root, entry.name); privateDirectory(directory);
    const marker = resolve(directory, ".session.json");
    let metadata = readJson(marker);
    if (metadata.version === 1) {
      const receipt = readJson(resolve(directory, ".path-migration.json"));
      if (!digestPattern.test(receipt.digest) || receipt.target !== entry.name) throw new Error("Invalid session migration receipt.");
      finish(directory, receipt.digest, metadata.createdAt); metadata = readJson(marker);
    }
    if (metadata.version !== 2 || !digestPattern.test(metadata.digest) || owners.has(metadata.digest)) throw new Error("Ambiguous session ownership. Storage was not merged.");
    owners.set(metadata.digest, directory);
    if (options.migrateLegacy !== false) compactSpaces(directory);
  }
  if (options.migrateLegacy !== false && existsSync(legacy)) for (const entry of readdirSync(legacy, { withFileTypes: true })) {
    if (!digestPattern.test(entry.name)) continue;
    const source = resolve(legacy, entry.name); privateDirectory(source);
    const marker = resolve(source, ".session.json");
    if (!existsSync(marker)) throw new Error("Legacy session ownership marker is missing. Nothing was deleted.");
    const metadata = readJson(marker);
    if (metadata.version !== 1 || owners.has(entry.name)) throw new Error("Conflicting session migration. Nothing was merged or deleted.");
    const receiptFile = resolve(source, ".path-migration.json");
    const receipt = existsSync(receiptFile) ? readJson(receiptFile) : { digest: entry.name, target: newId(root) };
    if (receipt.digest !== entry.name || !idPattern.test(receipt.target)) throw new Error("Invalid session migration receipt.");
    const target = resolve(root, receipt.target);
    if (existsSync(target)) throw new Error("Migration destination already exists. Nothing was overwritten.");
    writeJson(receiptFile, receipt);
    renameSync(source, target);
    finish(target, entry.name, metadata.createdAt);
    owners.set(entry.name, target);
  }
  return {
    get(digest: string) {
      const directory = owners.get(digest); if (!directory) return null;
      privateDirectory(directory);
      const metadata = readJson(resolve(directory, ".session.json"));
      if (metadata.version !== 2 || metadata.digest !== digest) throw new Error("Session ownership mismatch.");
      return directory;
    },
    create(digest: string, createdAt: string) {
      if (!digestPattern.test(digest) || owners.has(digest)) throw new Error("Invalid session owner.");
      const directory = resolve(root, newId(root)); privateDirectory(directory);
      writeJson(resolve(directory, ".session.json"), { version: 2, digest, createdAt });
      owners.set(digest, directory); return directory;
    },
  };
}

function compactSpaces(session: string) {
  const imports = resolve(session, "registration/imports");
  if (!existsSync(imports)) return;
  privateDirectory(imports);
  for (const entry of readdirSync(imports, { withFileTypes: true })) {
    if (entry.isDirectory()) compactModalities(resolve(imports, entry.name));
    if (!entry.isDirectory() || !/^[a-zA-Z0-9_-]{1,240}$/.test(entry.name) || entry.name.length <= 16) continue;
    const source = resolve(imports, entry.name); privateDirectory(source);
    if (!existsSync(resolve(source, "web/manifest.json"))) continue;
    const metadataFile = resolve(source, "space.json");
    const metadata = existsSync(metadataFile) ? readJson(metadataFile) : {};
    const logicalId = metadata.id ?? entry.name;
    if (typeof logicalId !== "string" || !/^[a-zA-Z0-9_-]{1,240}$/.test(logicalId)) throw new Error("Invalid native space identity.");
    const receiptFile = resolve(source, ".path-migration.json");
    const receipt = existsSync(receiptFile) ? readJson(receiptFile) : { target: newId(imports), id: logicalId };
    if (!idPattern.test(receipt.target) || receipt.id !== logicalId || existsSync(resolve(imports, receipt.target))) throw new Error("Conflicting native space migration. Nothing was overwritten.");
    if (existsSync(metadataFile) && !existsSync(resolve(source, ".space-before-path-migration.json"))) {
      writeFileSync(resolve(source, ".space-before-path-migration.json"), readFileSync(metadataFile), { flag: "wx", mode: 0o600 });
    }
    writeJson(receiptFile, receipt);
    writeJson(metadataFile, { ...metadata, id: logicalId, fileName: metadata.fileName ?? entry.name.replace(/-\d{4}-\d{2}-\d{2}T.*$/, "") });
    renameSync(source, resolve(imports, receipt.target));
  }
}

function compactModalities(job: string) {
  const root = resolve(job, "modalities");
  if (!existsSync(root)) return;
  privateDirectory(root);
  const maskedRoots: string[] = [];
  const masks = resolve(job, "web/brain-masks");
  if (existsSync(masks)) {
    privateDirectory(masks);
    for (const entry of readdirSync(masks, { withFileTypes: true })) if (entry.isDirectory() && /^\d+$/.test(entry.name)) {
      const directory = resolve(masks, entry.name, "modalities");
      if (existsSync(directory)) { privateDirectory(directory); maskedRoots.push(directory); }
    }
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-zA-Z0-9_-]{17,240}$/.test(entry.name)) continue;
    const source = resolve(root, entry.name); privateDirectory(source);
    const receiptFile = resolve(source, ".path-migration.json");
    const receipt = existsSync(receiptFile) ? readJson(receiptFile) : { target: newId(root), id: entry.name };
    if (!idPattern.test(receipt.target) || receipt.id !== entry.name || existsSync(resolve(root, receipt.target))) throw new Error("Conflicting modality migration. Nothing was overwritten.");
    writeJson(receiptFile, receipt);
    writeJson(resolve(source, ".identity.json"), { id: entry.name });
    for (const masked of maskedRoots) if (existsSync(resolve(masked, entry.name))) {
      privateDirectory(resolve(masked, entry.name));
      if (existsSync(resolve(masked, receipt.target))) throw new Error("Conflicting mask migration. Nothing was overwritten.");
      renameSync(resolve(masked, entry.name), resolve(masked, receipt.target));
    }
    renameSync(source, resolve(root, receipt.target));
  }
}

import { randomBytes } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { privateDirectory } from "./sessionStorage";

// Fail closed after an unclean shutdown: never guess whether a live server owns the files.
export function acquireServerLock(projectRoot: string, storageDirectory?: string) {
  const root = resolve(projectRoot), directory = storageDirectory ?? resolve(root, "registration/sessions");
  privateDirectory(directory);
  const file = resolve(directory, ".server.lock"), token = randomBytes(16).toString("hex");
  let fd: number;
  try { fd = openSync(file, "wx", 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    let owner = "unknown";
    try { if (!lstatSync(file).isSymbolicLink() && lstatSync(file).size < 1024) owner = String(JSON.parse(readFileSync(file, "utf8")).pid); } catch { /* Do not trust a damaged lock. */ }
    throw new Error(`Another MouseBrainStudio server may be using these data (PID ${owner}). Stop it before starting a new server. After a crash, confirm that process is stopped before removing ${file}.`);
  }
  try { writeFileSync(fd, JSON.stringify({ pid: process.pid, token })); }
  finally { closeSync(fd); }
  let released = false;
  const release = () => {
    if (released) return;
    if (existsSync(file) && !lstatSync(file).isSymbolicLink()
      && JSON.parse(readFileSync(file, "utf8")).token === token) unlinkSync(file);
    released = true;
  };
  return release;
}

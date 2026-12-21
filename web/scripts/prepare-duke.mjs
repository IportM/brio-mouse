import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const python = process.env.GAMEBRAIN_PYTHON ? resolve(root, process.env.GAMEBRAIN_PYTHON)
  : resolve(root, ".venv-registration", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
if (!existsSync(python)) { console.error("Run setup first, or set GAMEBRAIN_PYTHON to the prepared Python interpreter."); process.exit(1); }
const result = spawnSync(python, [resolve(root, "tools/atlas/prepare_duke.py"), ...process.argv.slice(2).filter((arg) => arg !== "--")], {
  cwd: root, stdio: "inherit", windowsHide: true,
  env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);

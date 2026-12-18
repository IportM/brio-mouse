import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../.."), windows = process.platform === "win32";
const suffix = windows ? "Scripts/python.exe" : "bin/python";
const local = resolve(root, ".venv-registration", suffix);
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", windowsHide: true });
  if (result.error || result.status !== 0) throw new Error(result.error?.message || `${command} failed`);
}
try {
  let python = process.env.GAMEBRAIN_PYTHON ? resolve(root, process.env.GAMEBRAIN_PYTHON) : local;
  if (!existsSync(python) && !process.argv.includes("--check")) {
    const candidates = windows ? [["py", "-3.12"], ["python"]] : [["python3.12"], ["python3"]];
    const candidate = candidates.find(([cmd, ...args]) => spawnSync(cmd, [...args, "-c", "import sys,struct;sys.exit(not(sys.version_info[:2]==(3,12) and struct.calcsize('P')==8))"], { windowsHide: true }).status === 0);
    if (!candidate) throw new Error("Install Python 3.12 (64-bit), then run setup again.");
    if (process.env.GAMEBRAIN_PYTHON) throw new Error("GAMEBRAIN_PYTHON does not point to an existing interpreter.");
    run(candidate[0], [...candidate.slice(1), "-m", "venv", resolve(root, ".venv-registration")]); python = local;
  }
  if (process.argv.includes("--check")) run(python, [resolve(root, "registration/src/probe_environment.py"), "--verify"]);
  else run(python, ["-m", "pip", "install", "-r", resolve(root, "registration/requirements-dissection.txt")]);
} catch (error) { console.error(`[ERROR] ${error.message}`); process.exitCode = 1; }

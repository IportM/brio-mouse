import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readAccessPassword } from "./access-password.mjs";

let password = await readAccessPassword();
const child = spawn(process.execPath, [fileURLToPath(new URL("../server-dist/production.js", import.meta.url)), ...process.argv.slice(2)], {
  stdio: "inherit", env: { ...process.env, GAMEBRAIN_ACCESS_PASSWORD: password },
});
password = undefined;
child.once("error", (error) => { console.error(error.message); process.exitCode = 1; });
child.once("exit", (code) => { process.exitCode = code ?? 1; });

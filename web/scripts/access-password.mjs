import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

export async function readAccessPassword() {
  let password = process.env.GAMEBRAIN_ACCESS_PASSWORD;
  delete process.env.GAMEBRAIN_ACCESS_PASSWORD;
  if (password === undefined) {
    if (!process.stdin.isTTY) throw new Error("Use an interactive terminal or configure GAMEBRAIN_ACCESS_PASSWORD.");
    const silent = new Writable({ write(_chunk, _encoding, done) { done(); } });
    const input = createInterface({ input: process.stdin, output: silent, terminal: true });
    try {
      process.stdout.write("Access password (16+ characters, hidden): ");
      password = await input.question("");
      process.stdout.write("\nConfirm password (hidden): ");
      const confirmation = await input.question("");
      process.stdout.write("\n");
      if (password !== confirmation) throw new Error("Passwords do not match.");
    } finally { input.close(); }
  }
  if (password.length < 16 || password.length > 512) throw new Error("Use a password of 16 to 512 characters.");
  return password;
}

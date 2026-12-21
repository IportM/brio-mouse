import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const { name } = JSON.parse(read("../package.json"));
test("Brain Studio branding is consistent without renaming existing workspace cookies", () => {
  assert.ok(["mousebrainstudio-web", "bradiphostudio-web"].includes(name));
  const mouse = name === "mousebrainstudio-web", brand = mouse ? "MouseBrainStudio" : "BraDIPhoStudio";
  const repository = mouse ? "MouseBrainStudio" : "BraDIPhoStudio";
  assert.ok(read("../index.html").includes(`<title>${brand}</title>`));
  assert.ok(read("../src/App.tsx").includes(`>${brand}</h1>`));
  assert.ok(read("../server/accessGate.ts").includes(`<h1>${brand}</h1>`));
  assert.ok(read("../../README.md").startsWith(`# ${brand}`));
  assert.ok(read("../../README.md").includes(`github.com/IportM/${repository}.git`));
  const sessions = read("../server/browserSessions.ts");
  assert.ok(sessions.includes('options.cookieName ?? "gamebrain-session"'));
  if (!mouse) assert.ok(read("../server/sessionApi.ts").includes('cookieName: "gamebrain-dissection-session"'));
});

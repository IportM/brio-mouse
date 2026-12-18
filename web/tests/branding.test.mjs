import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const { name } = JSON.parse(read("../package.json"));
test("BRIO branding is consistent without renaming existing workspace cookies", () => {
  assert.ok(["brio-mouse-web", "brio-dissection-web"].includes(name));
  const mouse = name === "brio-mouse-web", brand = mouse ? "BRIO Mouse" : "BRIO Dissection";
  const repository = mouse ? "brio-mouse" : "brio-dissection";
  assert.ok(read("../index.html").includes(`<title>${brand}</title>`));
  assert.ok(read("../src/App.tsx").includes(`>${brand}</h1>`));
  assert.ok(read("../server/accessGate.ts").includes(`<h1>${brand}</h1>`));
  assert.ok(read("../../README.md").startsWith(`# ${brand}`));
  assert.ok(read("../../README.md").includes(`github.com/IportM/${repository}.git`));
  const sessions = read("../server/browserSessions.ts");
  assert.ok(sessions.includes('options.cookieName ?? "gamebrain-session"'));
  if (!mouse) assert.ok(read("../server/sessionApi.ts").includes('cookieName: "gamebrain-dissection-session"'));
});

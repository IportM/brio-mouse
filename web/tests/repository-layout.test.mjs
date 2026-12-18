import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import ts from "typescript";
const root = fileURLToPath(new URL("../..", import.meta.url));
const read = (file) => readFileSync(resolve(root, file), "utf8");

test("Mouse retains its scientific modules but no longer ships the dissection application", () => {
  for (const file of ["web/src/DissectionViewer.tsx", "web/server/dissectionApi.ts", "web/scripts/extract-dissection.mjs", "web/scripts/download-data.mjs", "dissection/README.md", "registration/src/prepare_dissection_mesh.py"])
    assert.equal(existsSync(resolve(root, file)), false, file);
  for (const file of ["web/src/NativeViewer.tsx", "web/src/LayeredSceneRenderer.tsx", "registration/src/export_native_region_mesh.py", "registration/src/task_progress.py"])
    assert.ok(existsSync(resolve(root, file)), file);
  const { scripts } = JSON.parse(read("web/package.json"));
  for (const name of ["test", "setup", "doctor", "build", "start"]) assert.ok(scripts[name], name);
  for (const name of ["setup:dissection", "test:dissection", "prepare:bradipho", "download:data"]) assert.equal(scripts[name], undefined);
});

test("local TypeScript imports still resolve after removing dissection modules", () => {
  for (const directory of ["web/src", "web/server"]) for (const name of readdirSync(resolve(root, directory))) {
    if (!/\.tsx?$/.test(name)) continue;
    const file = resolve(root, directory, name), imports = ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles;
    for (const { fileName } of imports) {
      if (!fileName.startsWith(".")) continue;
      const path = resolve(dirname(file), fileName);
      assert.ok([path, `${path}.ts`, `${path}.tsx`, `${path}.json`].some(existsSync), `${directory}/${name}: ${fileName}`);
      assert.doesNotMatch(fileName, /\/(?:[Dd]issection|[Bb]radipho)/);
    }
  }
});

test("current documentation links resolve and historical audits remain available", () => {
  const current = ["README.md", ...readdirSync(resolve(root, "docs")).filter((name) => name.endsWith(".md")).map((name) => `docs/${name}`)];
  for (const file of current) for (const [, destination] of read(file).matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    if (/^(?:https?:|#)/.test(destination)) continue;
    assert.ok(existsSync(resolve(root, dirname(file), destination.split("#")[0])), `${file}: ${destination}`);
  }
  assert.match(read("docs/audits/AUDIT_ISSUES.md"), /Reproduction/);
  assert.match(read("docs/audits/ORIENTATION_AUDIT.md"), /180709230/);
  assert.match(read("docs/archive/PROJECT_SPLIT.md"), /Historical extraction record/);
});

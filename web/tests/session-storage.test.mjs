import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname, basename, win32 } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { compiledModule } from "./render-module.mjs";
const { createSessionStorage } = await import(compiledModule(new URL("../server/sessionStorage.ts", import.meta.url)));
const { createNativeSpaces } = await import(compiledModule(new URL("../server/nativeSpaces.ts", import.meta.url)));
const { storedDataId, logicalDataId } = await import(compiledModule(new URL("../server/dataIdentity.ts", import.meta.url)));
const { checkFilePath, checkDirectoryPath, checkScientificPaths } = await import(compiledModule(new URL("../server/pathBudget.ts", import.meta.url)));
const write = (file, value) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof value === "object" ? JSON.stringify(value) : value); };
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "gb-migration-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const owner = "a".repeat(64), other = "b".repeat(64);
  const source = join(root, "registration/sessions", owner);
  const id = "a_long_named_reference_image-2026-12-10T12-38-45-684Z";
  write(join(source, ".session.json"), { version: 1, createdAt: "2026-12-10" });
  write(join(source, "registration/imports/.active-space.json"), { id });
  const job = join(source, "registration/imports", id);
  write(join(job, "web/manifest.json"), { shape: [2, 3, 4], import_mode: "native", native: {} });
  write(join(job, "space.json"), { fileName: "original.nii.gz", experimentId: 42 });
  const assets = { "input.nii.gz": "original image", "web/native-volume.bin": "volume", "registration/transforms/inverse_00.mat": "transform",
    "registration/native-connectivity/42/web/volumes/projection.bin": "projection", "web/native-rgb/1/volume.bin": "RGB", "web/native-tractograms/1/positions.bin": "streamlines" };
  for (const [file, bytes] of Object.entries(assets)) write(join(job, file), bytes);
  write(join(source, "Mesh/imports/prepared/pilot/model.glb"), "mesh");
  return { root, owner, other, source, job, id, assets };
}
test("migration preserves ownership, logical IDs, active space and every scientific asset byte", (t) => {
  const f = fixture(t), before = new Map(Object.entries(f.assets).map(([file]) => [file, createHash("sha256").update(readFileSync(join(f.job, file))).digest("hex")]));
  const store = createSessionStorage(f.root), directory = store.get(f.owner);
  assert.equal(basename(directory).length, 16); assert.equal(store.get(f.other), null);
  assert.equal(existsSync(f.source), false);
  const spaces = createNativeSpaces(join(directory, "registration/imports"));
  assert.equal(spaces.active().id, f.id); assert.equal(spaces.active().name, "original.nii.gz");
  const job = dirname(spaces.output(f.id)); assert.equal(basename(job).length, 16);
  assert.equal(spaces.idForOutput(join(job, "web")), f.id);
  for (const [file, hash] of before) assert.equal(createHash("sha256").update(readFileSync(join(job, file))).digest("hex"), hash, file);
  assert.equal(readFileSync(join(directory, "Mesh/imports/prepared/pilot/model.glb"), "utf8"), "mesh");
  spaces.remember(join(job, "web"), "original.nii.gz", 43);
  assert.equal(spaces.active().id, f.id);
  assert.equal(createSessionStorage(f.root).get(f.owner), directory);
});

test("an interrupted root rename resumes without assigning a session to a different owner", (t) => {
  const f = fixture(t), targetId = "1234567890abcdef", target = join(f.root, ".gb", targetId);
  write(join(f.source, ".path-migration.json"), { digest: f.owner, target: targetId });
  mkdirSync(dirname(target)); renameSync(f.source, target);
  assert.equal(createSessionStorage(f.root).get(f.owner), target);
  assert.equal(JSON.parse(readFileSync(join(target, ".session.json"))).digest, f.owner);
});

test("conflicting ownership or destination never merges or overwrites either directory", (t) => {
  const f = fixture(t), targetId = "1234567890abcdef", target = join(f.root, ".gb", targetId);
  write(join(f.source, ".path-migration.json"), { digest: f.owner, target: targetId });
  write(join(target, ".session.json"), { version: 2, digest: f.other });
  write(join(target, "keep.bin"), "other data");
  assert.throws(() => createSessionStorage(f.root), /already exists/);
  assert.equal(readFileSync(join(target, "keep.bin"), "utf8"), "other data");
  assert.equal(readFileSync(join(f.job, "input.nii.gz"), "utf8"), "original image");
});

test("long modality IDs and matching masked slices remain accessible by their original IDs", (t) => {
  const f = fixture(t), id = "a_very_long_modality_name-1796906000000";
  write(join(f.job, "modalities", id, "manifest.json"), { name: "T2 map" });
  write(join(f.job, "modalities", id, "prepared.nii.gz"), "modality");
  write(join(f.job, "web/brain-masks/1/modalities", id, "slices-masked/coronal/coronal-001.webp"), "slice");
  const directory = createSessionStorage(f.root).get(f.owner);
  const job = dirname(createNativeSpaces(join(directory, "registration/imports")).output(f.id));
  const physical = storedDataId(join(job, "modalities"), id);
  assert.equal(physical.length, 16); assert.equal(logicalDataId(join(job, "modalities"), physical), id);
  assert.equal(readFileSync(join(job, "modalities", physical, "prepared.nii.gz"), "utf8"), "modality");
  assert.equal(readFileSync(join(job, "web/brain-masks/1/modalities", physical, "slices-masked/coronal/coronal-001.webp"), "utf8"), "slice");
});

test("configured short storage can relocate compact data without changing owner credentials", (t) => {
  const f = fixture(t), store = createSessionStorage(f.root), old = store.get(f.owner);
  const directory = createSessionStorage(f.root, join(f.root, "short")).get(f.owner);
  assert.equal(basename(directory), basename(old)); assert.equal(existsSync(old), false);
  assert.equal(createNativeSpaces(join(directory, "registration/imports")).active().id, f.id);
});

test("the full bounded Windows layout leaves room for ANTs, extraction, QC, CSV, modalities and meshes", () => {
  const session = "C:\\" + "s".repeat(67); assert.equal(session.length, 70);
  const job = win32.join(session, "registration/imports", "0".repeat(16));
  const web = win32.join(job, "web"), registration = win32.join(job, "registration");
  const nativeConnectivity = win32.join(registration, "native-connectivity", "9007199254740991");
  const masks = win32.join(web, "brain-masks", "1796906000000");
  const mesh = win32.join(session, "Mesh/imports/jobs", "0".repeat(16), "prepared/08");
  const directories = [registration, nativeConnectivity, masks, mesh, win32.join(job, "modalities", "0".repeat(16))];
  for (const path of directories) assert.doesNotThrow(() => checkDirectoryPath(path, true), path);
  const files = [
    win32.join(registration, ".gamebrain-registration-12345678", "input_to_allen_1InverseWarp.nii.gz"),
    win32.join(registration, "native-web/detailed-regions/123456789_R.glb"),
    win32.join(nativeConnectivity, "web/overlays/injection/coronal/coronal-0000.webp"),
    win32.join(masks, "anatomical-modality/slices-masked/coronal/coronal-0000.webp"),
    win32.join(masks, "modalities", "0".repeat(16), "slices-masked/coronal/coronal-0000.webp"),
    win32.join(job, "modalities", "0".repeat(16), "prepared.nii.gz"),
    win32.join(mesh, "preview/obj/texture.jpg"), win32.join(mesh, "closure.json"),
  ];
  for (const path of files) assert.doesNotThrow(() => checkFilePath(path, true), path);
  assert.throws(() => checkScientificPaths(["script.py", "--output", "C:\\" + "x".repeat(160)], true), /working directory/);
  assert.throws(() => checkFilePath("C:\\" + "x".repeat(220), true), /too long/);
  assert.doesNotThrow(() => checkFilePath("/" + "a".repeat(300), false));
});

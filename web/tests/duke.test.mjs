import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { referenceAtlasAssets, validateReferenceAtlas } from "../src/referenceAtlas.ts";

const manifest = { id: "duke", version: "test", resolution_um: 25, source_resolution_um: 15, license: "CC-BY-NC-SA-4.0",
  assets_base: "/duke/versions/v1-test", structures: [{ id: 1, path: [1], color: "#268f45" }],
  viewer: { native: { assumed_mm: false, shape: [8, 8, 8], spacing_mm: [.025, .025, .025], affine_mm: [[.025, 0, 0, -1], [0, .025, 0, -2], [0, 0, .025, -3], [0, 0, 0, 1]] } } };

test("Duke resources are read-only, own their identifiers and reject foreign paths/grids", () => {
  assert.equal(validateReferenceAtlas(manifest), manifest);
  const assets = referenceAtlasAssets(manifest);
  assert.equal(assets.regionMesh(4090000000, "left"), "/duke/versions/v1-test/regions/4090000000-left.glb");
  for (const base of ["/api/import", "/duke/versions/../subject", "https://example.com/"]) assert.throws(() => referenceAtlasAssets({ ...manifest, assets_base: base }));
  assert.throws(() => assets.regionMesh(-1, "left"));
  assert.throws(() => assets.regionMesh(1, "invented"));
  assert.throws(() => validateReferenceAtlas({ ...manifest, license: "MIT" }));
  assert.throws(() => validateReferenceAtlas({ ...manifest, structures: [...manifest.structures, ...manifest.structures] }));
  assert.throws(() => validateReferenceAtlas({ ...manifest, viewer: { native: { ...manifest.viewer.native, shape: [4096, 4096, 4096] } } }));
});

test("Duke reuses the established renderer/tree without calling personal import or registration APIs", () => {
  const wrapper = readFileSync(new URL("../src/DukeViewer.tsx", import.meta.url), "utf8");
  assert.match(wrapper, /<NativeViewer referenceAssets=/);
  assert.match(wrapper, /<RegionSidebar/);
  assert.match(wrapper, /updateRegionSelection/);
  assert.match(wrapper, /<ReferenceSettingsContext.Provider value=\{`duke:/);
  assert.doesNotMatch(wrapper, /fetch\("\/api\//);
  const renderer = readFileSync(new URL("../src/NativeViewer.tsx", import.meta.url), "utf8");
  assert.match(renderer, /if \(referenceAssets\) \{ setTractograms\(\[\]\)/);
  assert.match(renderer, /if \(referenceAssets\) \{ setRgb\(null\)/);
  assert.match(renderer, /if \(!referenceAssets\) \{/);
});

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build } from "vite";
let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional browser test. */ }

test("Duke synthetic view preserves region interactions, planes and mobile layout without personal APIs", { skip: !playwright }, async () => {
  const grid = { image_kind: "scalar", shape: [8, 8, 8], affine_mm: [[.025, 0, 0, -.1], [0, .025, 0, -.1], [0, 0, .025, -.1], [0, 0, 0, 1]],
    source_shape: [8, 8, 8], source_affine: [[.015, 0, 0, -.1], [0, .015, 0, -.1], [0, 0, .015, -.1], [0, 0, 0, 1]],
    source_units: "mm", assumed_mm: false, spacing_mm: [.025, .025, .025], window: [0, 1], range: [0, 1] };
  const manifest = { id: "duke", version: "v1-test", resolution_um: 25, source_resolution_um: 15, license: "CC-BY-NC-SA-4.0", citation: "Synthetic Duke test", source_url: "https://doi.org/10.1126/sciadv.adq8089",
    assets_base: "/duke/versions/v1-test", structures: [{ id: 1, name: "Synthetic region", acronym: "SYN", path: [1], color: "#268f45", parentId: null, parentName: null, meshAvailable: true, maskValue: 1 }],
    viewer: { native: grid, mask_available: true, shape: [8, 8, 8], spacing_mm: [.025, .025, .025], size_mm: [.2, .2, .2], slice_counts: { coronal: 8, sagittal: 8, axial: 8 }, planes: {} } };
  const values = new Float32Array(512).fill(.7), labels = new Uint32Array(512), hemispheres = new Uint8Array(512), mask = new Uint8Array(512);
  for (let x = 1; x < 7; x++) for (let y = 1; y < 7; y++) for (let z = 1; z < 7; z++) {
    const offset = (x * 8 + y) * 8 + z; labels[offset] = 1; hemispheres[offset] = x < 4 ? 1 : 2; mask[offset] = 1;
  }
  const positions = Buffer.from(new Float32Array([-.08, -.08, 0, .08, -.08, 0, 0, .08, 0]).buffer);
  const jsonSource = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: positions.length }], bufferViews: [{ buffer: 0, byteLength: positions.length }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-.08, -.08, 0], max: [.08, .08, 0] }] }));
  const json = Buffer.concat([jsonSource, Buffer.alloc((4 - jsonSource.length % 4) % 4, 32)]), header = Buffer.alloc(20), bin = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + json.length + positions.length, 8); header.writeUInt32LE(json.length, 12); header.writeUInt32LE(0x4e4f534a, 16); bin.writeUInt32LE(positions.length); bin.writeUInt32LE(0x004e4942, 4);
  const glb = Buffer.concat([header, json, bin, positions]);
  const path = (name) => JSON.stringify(fileURLToPath(new URL(name, import.meta.url)).replaceAll("\\", "/"));
  const entry = `import React from'react';import{createRoot}from'react-dom/client';import Duke from ${path("../src/DukeViewer.tsx")};import ${path("../src/styles.css")};function Harness(){const[shown,setShown]=React.useState(true);return React.createElement('main',{className:'app-shell'},React.createElement('header',{className:'topbar'},'Duke synthetic verification',React.createElement('button',{onClick:()=>setShown(v=>!v)},'Toggle reference')),shown?React.createElement(Duke,{resetRevision:0}):React.createElement('p',null,'Reference hidden'));}createRoot(document.getElementById('root')).render(React.createElement(Harness));`;
  const bundle = await build({ configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "silent",
    plugins: [{ name: "duke-fixture", resolveId(id) { if (id === "virtual:duke.tsx") return "\0duke.tsx"; }, load(id) { if (id === "\0duke.tsx") return entry; } }],
    esbuild: { jsx: "automatic" }, build: { write: false, minify: false, rollupOptions: { input: "virtual:duke.tsx", output: { inlineDynamicImports: true } } } });
  const js = bundle.output.find((item) => item.type === "chunk").code, css = bundle.output.filter((item) => item.fileName.endsWith(".css")).map((item) => item.source).join("\n");
  const personal = [], errors = [];
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url.startsWith("/api/")) { personal.push(request.url); response.writeHead(400); return response.end("Personal data forbidden"); }
    const send = (type, data) => { response.setHeader("Content-Type", type); response.end(data); };
    if (request.url === "/app.js") return send("text/javascript", js);
    if (request.url === "/app.css") return send("text/css", css);
    if (request.url === "/duke/manifest.json") return send("application/json", JSON.stringify(manifest));
    if (request.url.endsWith(".glb")) return send("model/gltf-binary", glb);
    for (const [name, data] of Object.entries({ "native-volume.bin": values, "labels.bin": labels, "hemispheres.bin": hemispheres, "mask.bin": mask }))
      if (request.url.endsWith(name)) return send("application/octet-stream", Buffer.from(data.buffer));
    send("text/html", '<!doctype html><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script>');
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator(".native-anatomy-canvas canvas").waitFor();
    await page.getByRole("button", { name: "Left hemisphere: Synthetic region", exact: true }).click();
    await page.getByRole("button", { name: "Right hemisphere: Synthetic region", exact: true }).click({ modifiers: ["Shift"] });
    await page.locator(".region-selection-list button").last().waitFor();
    assert.equal(await page.locator(".region-selection-list button").count(), 2);
    await page.getByRole("button", { name: "Isolate", exact: true }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".region-selection-list button").count(), 0);
    const image = page.locator(".native-anatomy-canvas canvas");
    const box = await image.boundingBox();
    await page.mouse.move(box.x + box.width * .7, box.y + box.height * .5);
    await page.getByRole("tooltip").filter({ hasText: "Synthetic region" }).waitFor();
    await page.mouse.click(box.x + box.width * .7, box.y + box.height * .5);
    await page.getByRole("button", { name: "Isolate", exact: true }).waitFor();
    for (const name of ["Sagittal", "Axial", "Coronal"]) await page.getByRole("tab", { name, exact: true }).click();
    await page.getByRole("button", { name: "Clipped brain", exact: true }).click();
    const canvas = page.locator(".native-scene canvas");
    assert.ok((await canvas.boundingBox()).height > 100);
    const pixels = await page.locator(".native-anatomy-canvas canvas").evaluate((element) => [...element.getContext("2d").getImageData(0, 0, 8, 8).data].some((value, i) => i % 4 !== 3 && value > 20));
    assert.equal(pixels, true);
    const before = await canvas.screenshot();
    const bounds = await canvas.boundingBox();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2 + 60, bounds.y + bounds.height / 2 + 30, { steps: 5 });
    await page.mouse.up();
    assert.notDeepEqual(await canvas.screenshot(), before, "The 3D camera moves without changing region selection");
    const colored = await page.evaluate(async (data) => {
      const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
      const c = document.createElement("canvas"); c.width = image.width; c.height = image.height; const ctx = c.getContext("2d"); ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 1] > 80 && pixels[i + 1] > pixels[i] * 1.3) n++; return n;
    }, (await canvas.screenshot()).toString("base64"));
    assert.ok(colored > 50, "The 3D region is not blank");
    await page.getByRole("button", { name: "Toggle reference", exact: true }).click();
    await page.getByText("Reference hidden", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Toggle reference", exact: true }).click();
    await page.locator(".native-anatomy-canvas canvas").waitFor();
    await page.getByRole("button", { name: "Isolate", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Clipped brain", exact: true }).getAttribute("aria-pressed"), "true");
    const output = fileURLToPath(new URL("../../.tmp-registration/duke-ui/", import.meta.url)); await mkdir(output, { recursive: true });
    await page.screenshot({ path: `${output}/desktop.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Collapse 3D panel", exact: true }).click();
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: `${output}/mobile.png` });
    assert.deepEqual(personal, []); assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise((done) => server.close(done)); }
});

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build } from "vite";
let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional browser dependency. */ }

test("the independent app preserves navigation, import access and layout on desktop and mobile", { skip: !playwright }, async () => {
  const positions = Buffer.from(new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]).buffer);
  const source = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorFactor: [1, .7, .4, 1] } }], extensionsUsed: ["KHR_materials_unlit"],
    buffers: [{ byteLength: positions.length }], bufferViews: [{ buffer: 0, byteLength: positions.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-1, -1, 0], max: [1, 1, 0] }] }));
  const json = Buffer.concat([source, Buffer.alloc((4 - source.length % 4) % 4, 32)]), header = Buffer.alloc(20), bin = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + json.length + positions.length, 8);
  header.writeUInt32LE(json.length, 12); header.writeUInt32LE(0x4e4f534a, 16); bin.writeUInt32LE(positions.length); bin.writeUInt32LE(0x004e4942, 4);
  const glb = Buffer.concat([header, json, bin, positions]);
  const stages = ["01", "02"].map((stage) => ({ stage, name: "Synthetic", source_file: "synthetic.glb", vertices: 3, triangles: 1,
    bounds: [[-1, -1, -.1], [1, 1, .1]], texture_size: [1, 1], bytes: glb.length, model_url: `/model-${stage}.glb` }));
  const personal = { id: "imported-dissection", revision: "test", name: "My dissection", stages };
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import App from ${JSON.stringify(fileURLToPath(new URL("../src/App.tsx", import.meta.url)).replaceAll("\\", "/"))};import ${JSON.stringify(fileURLToPath(new URL("../src/styles.css", import.meta.url)).replaceAll("\\", "/"))};import ${JSON.stringify(fileURLToPath(new URL("../src/standalone.css", import.meta.url)).replaceAll("\\", "/"))};createRoot(document.getElementById('root')).render(React.createElement(App));`;
  const bundle = await build({ configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "silent",
    plugins: [{ name: "standalone-probe", resolveId(id) { if (id === "virtual:standalone") return "\0standalone"; }, load(id) { if (id === "\0standalone") return entry; } }],
    build: { write: false, minify: false, rollupOptions: { input: "virtual:standalone", output: { inlineDynamicImports: true } } } });
  const js = bundle.output.find((item) => item.type === "chunk").code, css = bundle.output.filter((item) => item.fileName.endsWith(".css")).map((item) => item.source).join("\n");
  let writes = 0;
  const server = createServer((request, response) => {
    const send = (payload) => { response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify(payload)); };
    if (request.method !== "GET") { writes++; response.statusCode = 400; send({ message: "No user imports permitted in this synthetic test" }); return; }
    if (request.url === "/app.js") { response.setHeader("Content-Type", "text/javascript"); response.end(js); }
    else if (request.url === "/app.css") { response.setHeader("Content-Type", "text/css"); response.end(css); }
    else if (request.url?.startsWith("/model-")) { response.setHeader("Content-Type", "model/gltf-binary"); response.end(glb); }
    else if (request.url === "/api/dissection/stages") send({ series: personal });
    else if (request.url === "/api/dissection/specimens") send({ specimens: [{ ...personal, id: "bradipho-01", reference: true, name: "Synthetic reference" }] });
    else if (request.url === "/api/tasks/status") send({ running: false, dissection: false, stopping: false });
    else if (request.url === "/api/environment") send({ status: "ready", selected: null, candidates: [], explicit: false });
    else if (request.url === "/api/dissection/import/status") send({ id: null, status: "idle", message: "Choose files", existingStages: [], logTail: [] });
    else if (request.url?.includes("annotations")) send({ atlases: [] });
    else if (request.url?.includes("tractography")) send({ bundles: [] });
    else { response.setHeader("Content-Type", "text/html"); response.end('<!doctype html><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script>'); }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator(".dissection-source", { hasText: /^Full resolution$/ }).waitFor();
    const canvas = page.locator(".dissection-canvas canvas");
    const nonblank = async () => page.evaluate(async (data) => {
      const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
      const c = document.createElement("canvas"); c.width = image.width; c.height = image.height; const ctx = c.getContext("2d"); ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 120 && pixels[i] > pixels[i + 2] * 1.2) n++; return n;
    }, (await canvas.screenshot()).toString("base64"));
    assert.ok(await nonblank() > 30);
    await page.getByRole("button", { name: "Next dissection epoch" }).click();
    assert.equal(await page.locator("#dissection-stage").inputValue(), "1");
    await page.locator(".dissection-source", { hasText: /^Full resolution$/ }).waitFor();
    await page.getByLabel("Dissection specimen", { exact: true }).selectOption("bradipho-01");
    await page.getByLabel("Dissection specimen", { exact: true }).selectOption("imported-dissection");
    assert.equal(await page.locator("#dissection-stage").inputValue(), "1");
    const output = fileURLToPath(new URL("../../.tmp-registration/standalone-ui/", import.meta.url)); await mkdir(output, { recursive: true });
    await page.screenshot({ path: `${output}/desktop.png` });
    await page.getByRole("button", { name: "Import data", exact: true }).click();
    await page.getByRole("dialog", { name: "Import data", exact: true }).waitFor();
    assert.match(await page.getByRole("dialog").innerText(), /matching MTL and texture/);
    const closure = page.getByRole("checkbox", { name: "Prepare visual closure", exact: true });
    await closure.focus(); await page.waitForTimeout(1200);
    assert.equal(await closure.evaluate((element) => element === document.activeElement), true, "Environment polling must not steal form focus");
    await page.keyboard.press("Escape"); assert.equal(await page.getByRole("dialog").count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Collapse 3D panel", exact: true }).click();
    assert.ok((await canvas.boundingBox()).height > 100); assert.ok(await nonblank() > 30);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: `${output}/mobile.png` });
    await page.getByRole("button", { name: "Import data", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Import data", exact: true }); await dialog.waitFor();
    const box = await dialog.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 391);
    await page.screenshot({ path: `${output}/mobile-import.png` });
    assert.equal(writes, 0); assert.deepEqual(errors, []);
  } finally { await browser.close(); server.closeAllConnections(); await new Promise((done) => server.close(done)); }
});

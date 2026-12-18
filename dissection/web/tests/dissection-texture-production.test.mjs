import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build, runnerImport } from "vite";

let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional browser integration test. */ }

function texturedGlb(png) {
  const positions = Buffer.from(new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]).buffer);
  const uv = Buffer.from(new Float32Array([0, 0, 1, 0, .5, 1]).buffer);
  const binary = Buffer.concat([positions, uv, png, Buffer.alloc((4 - png.length % 4) % 4)]);
  const source = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    materials: [{ extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    extensionsUsed: ["KHR_materials_unlit"], textures: [{ source: 0 }], images: [{ bufferView: 2, mimeType: "image/png" }],
    buffers: [{ byteLength: binary.length }], bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 24 }, { buffer: 0, byteOffset: 60, byteLength: png.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-1, -1, 0], max: [1, 1, 0] }, { bufferView: 1, componentType: 5126, count: 3, type: "VEC2" }] }));
  const json = Buffer.concat([source, Buffer.alloc((4 - source.length % 4) % 4, 32)]);
  const header = Buffer.alloc(20), binHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + json.length + binary.length, 8);
  header.writeUInt32LE(json.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  binHeader.writeUInt32LE(binary.length); binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, json, binHeader, binary]);
}

test("production GLB textures remain visible under translucent annotations and after specimen switches", { skip: !playwright }, async () => {
  const root = mkdtempSync(join(tmpdir(), "gb-texture-"));
  const dist = join(root, "web/dist"), assets = join(dist, "assets"); mkdirSync(assets, { recursive: true });
  const browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  let application;
  try {
    const page = await browser.newPage();
    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement("canvas"); canvas.width = canvas.height = 2;
      const ctx = canvas.getContext("2d"); ctx.fillStyle = "#8a4c24"; ctx.fillRect(0, 0, 2, 2);
      return canvas.toDataURL("image/png").split(",")[1];
    }), "base64");
    const glb = texturedGlb(png); writeFileSync(join(assets, "photo.glb"), glb);
    const viewer = fileURLToPath(new URL("../src/DissectionViewer.tsx", import.meta.url)).replaceAll("\\", "/");
    const entry = `import {loadStageData} from ${JSON.stringify(viewer)};
      import {Scene,WebGLRenderer,OrthographicCamera,Mesh,MeshBasicMaterial} from 'three';
      try {
        const stage={model_url:'/assets/photo.glb',bytes:${glb.length}};
        const first=await loadStageData(stage,new AbortController().signal,()=>{});
        const second=await loadStageData(stage,new AbortController().signal,()=>{});
        let geometry;let maps=0;for(const group of [first,second])group.traverse(o=>{if(o.isMesh){geometry=o.geometry;o.material.toneMapped=false;if(o.material.map?.image)maps++;}});
        const renderer=new WebGLRenderer({preserveDrawingBuffer:true});renderer.setSize(200,200);renderer.setClearColor(0x101514);document.body.appendChild(renderer.domElement);
        const scene=new Scene(),camera=new OrthographicCamera(-1.5,1.5,1.5,-1.5,.1,10);camera.position.z=3;
        scene.add(first,second);second.visible=false;
        const overlay=new Mesh(geometry,new MeshBasicMaterial({color:0x0044ff,transparent:true,opacity:.6,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,toneMapped:false}));overlay.renderOrder=3;scene.add(overlay);
        window.sample=(opacity,personal=false)=>{first.visible=!personal;second.visible=personal;overlay.visible=!personal&&opacity>0;overlay.material.opacity=opacity;renderer.render(scene,camera);const pixel=new Uint8Array(4);renderer.getContext().readPixels(100,100,1,1,renderer.getContext().RGBA,renderer.getContext().UNSIGNED_BYTE,pixel);return [...pixel].slice(0,3);};
        window.maps=maps;window.sample(.6);window.ready=true;
      }catch(error){window.failure=error.message;window.ready=true;}`;
    const bundle = await build({ configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "silent",
      plugins: [{ name: "texture-probe", resolveId(id) { if (id === "virtual:texture") return "\0texture"; }, load(id) { if (id === "\0texture") return entry; } }],
      build: { write: false, target: "esnext", rollupOptions: { input: "virtual:texture", output: { inlineDynamicImports: true } } } });
    writeFileSync(join(assets, "probe.js"), bundle.output.find((item) => item.type === "chunk").code);
    writeFileSync(join(dist, "index.html"), '<!doctype html><script type="module" src="/assets/probe.js"></script>');
    const { module: { createProductionServer } } = await runnerImport(fileURLToPath(new URL("../server/production.ts", import.meta.url)), { configFile: false });
    application = createProductionServer(root, { handle: async (_req, res) => res.end(), close: async () => {} });
    await new Promise((done, fail) => { application.server.once("error", fail); application.server.listen(0, "127.0.0.1", done); });
    const url = `http://127.0.0.1:${application.server.address().port}/`;
    const errors = []; page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url); await page.waitForFunction(() => window.ready);
    assert.equal(await page.evaluate(() => window.failure), undefined);
    assert.equal(await page.evaluate(() => window.maps), 2);
    const photo = await page.evaluate(() => window.sample(0));
    assert.ok(photo[0] > 100 && photo[0] < 180 && photo[1] < 120 && photo[2] < 80, `Photograph must not be white: ${photo}`);
    const atlas = await page.evaluate(() => window.sample(1)); assert.ok(atlas[2] > 200 && atlas[0] < 30);
    const low = await page.evaluate(() => window.sample(.1));
    assert.ok(low[0] < 190 && low[1] < 130, `Low opacity must reveal the photograph: ${low}`);
    assert.deepEqual(await page.evaluate(() => window.sample(0)), photo);
    assert.deepEqual(await page.evaluate(() => window.sample(0, true)), photo, "A second specimen retains its texture");
    assert.deepEqual(errors, []);
    // Reproduce the old policy: img-src blob: alone cannot authorize ImageBitmapLoader.fetch.
    const blocked = await browser.newPage();
    await blocked.route(url, async (route) => {
      const response = await route.fetch(); const headers = response.headers();
      headers["content-security-policy"] = headers["content-security-policy"].replace("connect-src 'self' blob:", "connect-src 'self'");
      await route.fulfill({ response, headers });
    });
    await blocked.goto(url); await blocked.waitForFunction(() => window.ready);
    assert.match(await blocked.evaluate(() => window.failure), /Dissection texture could not be loaded/);
  } finally { await browser.close(); await application?.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
});

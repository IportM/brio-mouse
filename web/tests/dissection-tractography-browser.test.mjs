import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build } from "vite";

let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional browser check. */ }

test("dissection tractography defaults to intact surfaces and selects every bundle without a memory cutoff", { skip: !playwright }, async () => {
  const endpoint = "/api/dissection/reference/bradipho-01/tractography";
  const bundles = Array.from({ length: 200 }, (_, i) => {
    const name = `B${i}`, hash = "a".repeat(64), prefix = `${endpoint}/HCP842/${name}`;
    return { preparation_version: 1, specimen: "bradipho-01", collection: "HCP842", bundle: name,
      source_file: `spc-01_hem-R_HCP842_tractography_${name}.ply`, source_sha256: hash,
      bytes: 100_000_000, vertices: 9_000_000, triangles: 9_000_000, bounds: [[0, 0, 0], [1, 1, 1]],
      coordinates: "source-unchanged", colors: "srgb8", geometry: "triangle-surface", units: "unspecified",
      model_url: `${prefix}/model.glb?v=${hash}`, preview: { bytes: 1000, vertices: 300, triangles: 100,
        bounds: [[0, 0, 0], [1, 1, 1]], target_triangles: 100, source_sha256: hash, simplified: true,
        method: "quadric-edge-collapse", visual_only: true, model_url: `${prefix}/preview.glb?v=${hash}:100:1000:1` } };
  });
  const modulePath = fileURLToPath(new URL("../src/DissectionTractographyLayers.tsx", import.meta.url)).replaceAll("\\", "/");
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';
    import{useDissectionTractography,DissectionTractographyToolbar}from ${JSON.stringify(modulePath)};
    function Probe(){const state=useDissectionTractography('bradipho-01');
      return React.createElement(React.Fragment,null,React.createElement(DissectionTractographyToolbar,{state}),
        React.createElement('output',{id:'selected'},state.selected.length),
        React.createElement('output',{id:'model'},state.active[0]?.model_url??''));}
    createRoot(document.getElementById('root')).render(React.createElement(Probe));`;
  const bundle = await build({ configFile: false, root: fileURLToPath(new URL("..", import.meta.url)), logLevel: "silent",
    plugins: [{ name: "bundle-selection-probe", resolveId(id) { if (id === "virtual:probe") return "\0probe"; }, load(id) { if (id === "\0probe") return entry; } }],
    build: { write: false, minify: false, rollupOptions: { input: "virtual:probe", output: { inlineDynamicImports: true } } } });
  const javascript = bundle.output.find((output) => output.type === "chunk").code;
  let geometryRequests = 0;
  const server = createServer((req, res) => {
    if (req.url === "/probe.js") { res.setHeader("Content-Type", "text/javascript"); res.end(javascript); }
    else if (req.url === endpoint) { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ bundles })); }
    else if (req.url.includes(".glb")) { geometryRequests++; res.writeHead(500); res.end(); }
    else { res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><div id="root"></div><script type="module" src="/probe.js"></script>'); }
  });
  await new Promise((done, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", done); });
  let browser;
  try {
    browser = await playwright.chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
    const page = await browser.newPage();
    const errors = []; page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByLabel("B0", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Bundle quality").count(), 0);
    await page.getByLabel("B0", { exact: true }).check();
    await page.getByRole("button", { name: "Show all", exact: true }).click();
    assert.equal(await page.locator("#selected").textContent(), "200");
    assert.match(await page.locator("#model").textContent(), /\/model\.glb\?/);
    assert.match(await page.locator(".dissection-bundle-warning").innerText(), /All selected bundles remain enabled/);
    await page.getByRole("button", { name: "Hide all", exact: true }).click();
    assert.equal(await page.locator("#selected").textContent(), "0");
    assert.equal(geometryRequests, 0, "Only synthetic metadata was used; no mesh was imported or allocated.");
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections(); await new Promise((done) => server.close(done));
  }
});

test("a recently hidden full-resolution bundle reappears without another download and with identical canvas pixels", { skip: !playwright }, async () => {
  const positions=Buffer.from(new Float32Array([-1,-1,0,1,-1,0,0,1,0]).buffer);
  const normals=Buffer.from(new Float32Array([0,0,1,0,0,1,0,0,1]).buffer);
  const colors=Buffer.from([220,60,90,255,220,60,90,255,220,60,90,255]);
  const binary=Buffer.concat([positions,normals,colors]);
  const source=Buffer.from(JSON.stringify({asset:{version:"2.0"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,COLOR_0:2}}]}],
    buffers:[{byteLength:binary.length}],bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:36},{buffer:0,byteOffset:72,byteLength:12}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:"VEC3",min:[-1,-1,0],max:[1,1,0]},{bufferView:1,componentType:5126,count:3,type:"VEC3"},{bufferView:2,componentType:5121,count:3,type:"VEC4",normalized:true}]}));
  const json=Buffer.concat([source,Buffer.alloc((4-source.length%4)%4,32)]),header=Buffer.alloc(20),binHeader=Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67);header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+binary.length,8);header.writeUInt32LE(json.length,12);header.writeUInt32LE(0x4e4f534a,16);
  binHeader.writeUInt32LE(binary.length);binHeader.writeUInt32LE(0x004e4942,4);const glb=Buffer.concat([header,json,binHeader,binary]);
  const endpoint="/api/dissection/reference/bradipho-01/tractography",hash="a".repeat(64),url=`${endpoint}/HCP842/AF/model.glb?v=${hash}`;
  const catalogue={bundles:[{preparation_version:1,specimen:"bradipho-01",collection:"HCP842",bundle:"AF",source_file:"spc-01_hem-R_HCP842_tractography_AF.ply",source_sha256:hash,
    bytes:glb.length,vertices:3,triangles:1,bounds:[[-1,-1,0],[1,1,0]],coordinates:"source-unchanged",colors:"srgb8",geometry:"triangle-surface",units:"unspecified",model_url:url}]};
  const modulePath=fileURLToPath(new URL("../src/DissectionTractographyLayers.tsx",import.meta.url)).replaceAll("\\","/");
  const entry=`import React,{useEffect}from'react';import{createRoot}from'react-dom/client';import{Canvas,useThree}from'@react-three/fiber';
    import{useDissectionTractography,DissectionTractographyToolbar,DissectionTractographyOverlay}from ${JSON.stringify(modulePath)};
    function Pixel(){const{gl}=useThree();useEffect(()=>{window.pixel=()=>{const p=new Uint8Array(4),c=gl.getContext();c.readPixels(c.drawingBufferWidth/2,c.drawingBufferHeight/2,1,1,c.RGBA,c.UNSIGNED_BYTE,p);return[...p];};},[gl]);return null;}
    const center=[0,0,0];function Probe(){const state=useDissectionTractography('bradipho-01');return React.createElement(React.Fragment,null,
      React.createElement(DissectionTractographyToolbar,{state}),React.createElement('div',{style:{width:256,height:256}},React.createElement(Canvas,{frameloop:'demand',gl:{preserveDrawingBuffer:true},camera:{position:[0,0,4]}},React.createElement(Pixel),React.createElement(DissectionTractographyOverlay,{state,center}))));}
    createRoot(document.getElementById('root')).render(React.createElement(Probe));`;
  const built=await build({configFile:false,root:fileURLToPath(new URL("..",import.meta.url)),logLevel:"silent",
    plugins:[{name:"full-bundle-probe",resolveId(id){if(id==="virtual:probe")return"\0probe";},load(id){if(id==="\0probe")return entry;}}],
    build:{write:false,minify:false,rollupOptions:{input:"virtual:probe",output:{inlineDynamicImports:true}}}});
  let downloads=0;
  const server=createServer((req,res)=>{
    if(req.url==="/probe.js"){res.setHeader("Content-Type","text/javascript");res.end(built.output.find(o=>o.type==="chunk").code);}
    else if(req.url===endpoint){res.setHeader("Content-Type","application/json");res.end(JSON.stringify(catalogue));}
    else if(req.url===url){downloads++;res.setHeader("Content-Type","model/gltf-binary");res.end(glb);}
    else{res.setHeader("Content-Type","text/html");res.end('<!doctype html><div id="root"></div><script type="module" src="/probe.js"></script>');}
  });
  await new Promise((done,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",done);});
  let browser;
  try{
    browser=await playwright.chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL||undefined});const page=await browser.newPage();
    const errors=[];page.on("pageerror",e=>errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByLabel("AF",{exact:true}).check();
    await page.waitForFunction(()=>window.pixel?.()[0]>30);
    const first=await page.evaluate(()=>window.pixel());
    await page.getByLabel("AF",{exact:true}).uncheck();
    await page.waitForFunction(()=>window.pixel?.()[0]===0);
    await page.getByLabel("AF",{exact:true}).check();
    await page.waitForFunction(()=>window.pixel?.()[0]>30);
    assert.deepEqual(await page.evaluate(()=>window.pixel()),first);assert.equal(downloads,1);assert.deepEqual(errors,[]);
  }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(done=>server.close(done));}
});

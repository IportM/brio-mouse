import assert from "node:assert/strict";
import { test } from "node:test";
import { BufferGeometry, BufferAttribute, Color, Group, Mesh } from "three";
import { compiledModule } from "./render-module.mjs";
const { compactBundleColors, withBundleLoadSlot, withBundleDecodeSlot, createBundleLoadQueue, createBundleSceneCache, bundleGeometryBytes } = await import(compiledModule(new URL("../src/dissectionBundleResources.ts",import.meta.url)));
function geometry(rgba) {
  return new BufferGeometry().setAttribute("position",new BufferAttribute(new Float32Array(rgba.length/4*3),3))
    .setAttribute("color",new BufferAttribute(new Uint8Array(rgba),4,true));
}
test("uniform colors become one exact material RGBA without modifying geometry",async()=>{
  const mesh=geometry([128,42,210,99,128,42,210,99,128,42,210,99]);
  const positions=mesh.getAttribute("position");
  const result=await compactBundleColors(mesh,new AbortController().signal);
  assert.equal(mesh.getAttribute("color"),undefined);
  assert.equal(mesh.getAttribute("position"),positions);
  assert.equal(result.vertexColors,false);assert.equal(result.alpha,99/255);assert.equal(result.sourceAlpha,true);
  const expected=new Color().setRGB(128/255,42/255,210/255).convertSRGBToLinear();
  assert.deepEqual(result.color.toArray(),expected.toArray());
});
test("nonuniform colors and alpha remain per-vertex, including a different final vertex",async()=>{
  const mesh=geometry([128,42,210,255,128,42,210,255,128,43,210,99]);
  const result=await compactBundleColors(mesh,new AbortController().signal);
  const colors=mesh.getAttribute("color");
  assert.equal(result.vertexColors,true);assert.equal(result.alpha,1);assert.equal(result.sourceAlpha,true);
  assert.equal(colors.array.byteLength,3*16);
  assert.notEqual(colors.getY(0),colors.getY(2));
  assert.ok(Math.abs(colors.getW(2)-99/255)<1e-7);
  const expected=new Color().setRGB(128/255,43/255,210/255).convertSRGBToLinear();
  assert.ok(Math.abs(colors.getY(2)-expected.g)<1e-7);
});
test("uniform-color compaction avoids a 16 MB display array for one million vertices",async()=>{
  const count=1_000_000, colors=new Uint8Array(count*4);colors.fill(255);
  const mesh=new BufferGeometry().setAttribute("position",new BufferAttribute(new Float32Array(count*3),3))
    .setAttribute("color",new BufferAttribute(colors,4,true));
  await compactBundleColors(mesh,new AbortController().signal);
  assert.equal(mesh.getAttribute("color"),undefined);
  assert.equal(count*4*Float32Array.BYTES_PER_ELEMENT,16_000_000);
});

test("the 8-bit lookup matches all 256 source levels bit-for-bit without changing positions, normals or triangles",async()=>{
  const rgba=Array.from({length:256},(_,i)=>[i,255-i,(i*17)%256,(i*13)%256]).flat();
  const mesh=geometry(rgba);
  const positions=mesh.getAttribute("position");
  const normals=new BufferAttribute(new Float32Array(positions.count*3).fill(1),3);
  mesh.setAttribute("normal",normals);mesh.setIndex([0,1,2,2,3,4]);
  const indices=mesh.index,source=mesh.getAttribute("color"),expected=new Float32Array(rgba.length),color=new Color();
  for(let i=0;i<source.count;i++){
    color.setRGB(source.getX(i),source.getY(i),source.getZ(i)).convertSRGBToLinear().toArray(expected,i*4);
    expected[i*4+3]=source.getW(i);
  }
  await compactBundleColors(mesh,new AbortController().signal);
  assert.deepEqual(mesh.getAttribute("color").array,expected);
  assert.deepEqual([...source.array],rgba,"Source colors are not mutated");
  assert.equal(mesh.getAttribute("position"),positions);assert.equal(mesh.getAttribute("normal"),normals);assert.equal(mesh.index,indices);
});

test("float source colors retain their original conversion path and precision",async()=>{
  const mesh=new BufferGeometry().setAttribute("position",new BufferAttribute(new Float32Array(9),3))
    .setAttribute("color",new BufferAttribute(new Float32Array([.12345,.5,.75,.9,.42,.8,.2,.1,.76543]),3));
  const source=mesh.getAttribute("color"),expected=new Float32Array(9),color=new Color();
  for(let i=0;i<3;i++)color.setRGB(source.getX(i),source.getY(i),source.getZ(i)).convertSRGBToLinear().toArray(expected,i*3);
  await compactBundleColors(mesh,new AbortController().signal);
  assert.deepEqual(mesh.getAttribute("color").array,expected);
});
test("resident array accounting counts shared buffers only once and excludes deleted colors",async()=>{
  const mesh=geometry([128,42,210,255,128,42,210,255,128,42,210,255]);
  const scene=new Group();scene.add(new Mesh(mesh),new Mesh(mesh));
  assert.equal(bundleGeometryBytes(scene),36+12);
  await compactBundleColors(mesh,new AbortController().signal);
  assert.equal(bundleGeometryBytes(scene),36);
});
test("bundle loading is serialized; cancelled queued loads never start and failures release the slot",async()=>{
  const events=[];let release;
  const first=withBundleLoadSlot(new AbortController().signal,async()=>{events.push("first");await new Promise(r=>release=r);events.push("done")});
  await Promise.resolve();
  const controller=new AbortController();
  const cancelled=withBundleLoadSlot(controller.signal,async()=>{events.push("cancelled")});
  const rejected=assert.rejects(cancelled,/abort/i);controller.abort();
  const last=withBundleLoadSlot(new AbortController().signal,async()=>{events.push("last");throw new Error("synthetic failure")});
  const failed=assert.rejects(last,/synthetic failure/);
  assert.deepEqual(events,["first"]);release();await first;await rejected;await failed;
  assert.deepEqual(events,["first","done","last"]);
  assert.equal(await withBundleLoadSlot(new AbortController().signal,async()=>"recovered"),"recovered");
});

test("one download can run ahead while geometry decoding stays serialized",async()=>{
  const queue=createBundleLoadQueue(100),events=[];
  let releaseFirst,releaseSecond;
  const first=queue(new AbortController().signal,async()=>{
    events.push("download-first");
    await withBundleDecodeSlot(new AbortController().signal,async()=>{events.push("decode-first");await new Promise(r=>releaseFirst=r);});
  },40);
  const second=queue(new AbortController().signal,async()=>{
    events.push("download-second");
    await withBundleDecodeSlot(new AbortController().signal,async()=>{events.push("decode-second");await new Promise(r=>releaseSecond=r);});
  },40);
  const third=queue(new AbortController().signal,async()=>{events.push("download-third");},10);
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(events,["download-first","download-second","decode-first"]);
  releaseFirst();await first;await new Promise(r=>setImmediate(r));
  assert.ok(events.includes("download-third"));assert.ok(events.includes("decode-second"));
  releaseSecond();await second;await third;
});

test("download overlap obeys its byte budget and an oversized file runs alone",async()=>{
  const queue=createBundleLoadQueue(100),events=[];let release;
  const first=queue(new AbortController().signal,async()=>{events.push("large");await new Promise(r=>release=r);},150);
  const controller=new AbortController();
  const cancelled=queue(controller.signal,async()=>events.push("cancelled"),10);
  const rejected=assert.rejects(cancelled,/abort/i);controller.abort();
  const next=queue(new AbortController().signal,async()=>events.push("next"),20);
  await new Promise(r=>setImmediate(r));assert.deepEqual(events,["large"]);
  release();await first;await rejected;await next;assert.deepEqual(events,["large","next"]);
});

test("decoded cache reuses the exact scene, bounds idle memory and evicts old geometry",()=>{
  const disposed=[],cache=createBundleSceneCache(scene=>disposed.push(scene),72);
  const scene=()=>{const group=new Group();group.add(new Mesh(new BufferGeometry().setAttribute("position",new BufferAttribute(new Float32Array(9),3))));return group;};
  const a=scene(),b=scene(),c=scene();
  cache.store("a",a);cache.store("b",b);
  assert.equal(cache.take("a"),a,"No geometry conversion or copy on reuse");
  cache.clear();assert.deepEqual(disposed,[b],"Borrowed scenes stay alive");
  cache.store("a",a);cache.store("b",scene());cache.store("c",c);
  assert.equal(cache.take("a"),undefined);assert.equal(disposed.filter(s=>s===a).length,1);
  assert.equal(cache.take("c"),c);
  const huge=new Group();huge.add(new Mesh(new BufferGeometry().setAttribute("position",new BufferAttribute(new Float32Array(99),3))));
  cache.store("huge",huge);assert.equal(cache.take("huge"),undefined);assert.ok(disposed.includes(huge));
  cache.clear();
});

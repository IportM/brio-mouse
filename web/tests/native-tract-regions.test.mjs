import assert from "node:assert/strict";
import { test } from "node:test";
import { compiledModule } from "./render-module.mjs";
const { tractRegionTargets, tractRegionVolume, tractRegionMask, writeTractSegmentIndices } = await import(compiledModule(new URL("../src/nativeTractRegions.ts", import.meta.url)));
const { centeredWorldToVoxels, tractSliceSegments } = await import(compiledModule(new URL("../src/nativeTractSlice.ts", import.meta.url)));
const data = (lines) => ({ positions: new Float32Array(lines.flat(2)), offsets: new Uint32Array([0,...lines.map((_,i)=>lines.slice(0,i+1).reduce((n,line)=>n+line.length,0))]) });
const offset = (shape,x,y,z) => (x*shape[1]+y)*shape[2]+z;

test("ROI unions pinned regions and descendants while preserving independent hemispheres", () => {
  const structures=[{id:11,path:[10,11]},{id:12,path:[10,11,12]},{id:99,path:[99]}];
  assert.deepEqual(tractRegionTargets([{id:10,detailed:false,hemisphere:"left"},{id:11,detailed:true,hemisphere:"right"}],structures),[[10,1],[11,3],[12,3]]);
  const shape=[4,1,1],labels=new Uint32Array([11,11,11,99]),hemispheres=new Uint8Array([2,0,1,1]);
  assert.deepEqual([...tractRegionVolume(labels,hemispheres,shape,[[11,1]])],[0,0,1,0]);
  assert.deepEqual([...tractRegionVolume(labels,hemispheres,shape,[[11,3]])],[1,1,1,0]);
  assert.throws(()=>tractRegionVolume(labels,new Uint8Array(1),shape,[[11,1]]),/grid mismatch/);
});

test("whole streamlines are kept for segment crossings even when no original vertex is inside", () => {
  const shape=[7,3,3],roi=new Uint8Array(63);roi[offset(shape,3,1,1)]=1;
  const paths=data([[[0,1,1],[6,1,1]],[[0,0,0],[6,0,0]],[[6,1,1],[0,1,1]],[[-20,1,1],[20,1,1]],[[3,1,1],[3,1,1]]]);
  const result=tractRegionMask(paths,shape,roi);
  assert.deepEqual([...result.mask],[1,0,1,1,1]);assert.equal(result.matched,4);assert.equal(result.total,5);
  assert.deepEqual([...tractRegionMask(paths,shape,new Uint8Array(63)).mask],[0,0,0,0,0]);
});

test("diagonal crossings do not add corner-adjacent cells and outer faces use half-open bounds", () => {
  const shape=[3,3,3],roi=new Uint8Array(27);roi[offset(shape,1,0,0)]=1;
  assert.equal(tractRegionMask(data([[[0,0,0],[2,2,2]]]),shape,roi).matched,0);
  roi.fill(0);roi[offset(shape,1,1,1)]=1;
  assert.equal(tractRegionMask(data([[[0,0,0],[2,2,2]]]),shape,roi).matched,1);
  roi.fill(1);
  assert.equal(tractRegionMask(data([[[2.5,0,0],[2.5,2,2]]]),shape,roi).matched,0);
  assert.equal(tractRegionMask(data([[[-.5,0,0],[-.5,2,2]]]),shape,roi).matched,1);
});

test("voxel traversal agrees with analytic segment/voxel intersections on oblique synthetic paths", () => {
  const shape=[6,5,4],roi=new Uint8Array(120);const cell=[2,3,1];roi[offset(shape,...cell)]=1;
  let seed=123456;
  const rand=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/2**32;};
  for(let i=0;i<1000;i++){
    const points=[Array.from({length:3},()=>rand()*12-3),Array.from({length:3},()=>rand()*12-3)];
    const path=data([points]),p=[...path.positions.slice(0,3)],q=[...path.positions.slice(3,6)];
    let low=0,high=1;
    for(let axis=0;axis<3;axis++){
      const delta=q[axis]-p[axis],a=(cell[axis]-.5-p[axis])/delta,b=(cell[axis]+.5-p[axis])/delta;
      low=Math.max(low,Math.min(a,b));high=Math.min(high,Math.max(a,b));
    }
    assert.equal(tractRegionMask(path,shape,roi).matched,Number(low<=high),`Path ${i}`);
  }
});

test("centered RAS-mm conversion respects translation, anisotropy and oblique native grids", () => {
  const affine=[[0,-2,0,10],[3,0,0,-12],[0,0,4,50],[0,0,0,1]],shape=[5,3,3];
  // Voxel x=0..4, y=z=1 becomes centered world y=-6..6. Affine translation cancels centering.
  const path=data([[[0,-6,0],[0,6,0]]]),copy=path.positions.slice();
  const voxels=centeredWorldToVoxels(copy,affine,shape),roi=new Uint8Array(45);roi[offset(shape,2,1,1)]=1;
  assert.deepEqual([...path.positions],[0,-6,0,0,6,0]);
  assert.equal(tractRegionMask({...path,positions:voxels},shape,roi).matched,1);
});

test("3D index filtering and 2D slabs keep the same complete streamlines and can restore all", () => {
  const paths=data([[[0,1,1],[1,1,1],[2,1,1]],[[0,1,2],[2,1,2]]]),mask=new Uint8Array([0,1]),indices=new Uint32Array(6);
  assert.equal(writeTractSegmentIndices(paths.offsets,indices,mask),2);assert.deepEqual([...indices.slice(0,2)],[3,4]);
  assert.equal(writeTractSegmentIndices(paths.offsets,indices,null),0);
  assert.equal(writeTractSegmentIndices(paths.offsets,indices),6);assert.deepEqual([...indices],[0,1,1,2,3,4]);
  const filtered=tractSliceSegments(paths,[3,3,3],"coronal",1,undefined,{streamlineMask:mask});
  const single=tractSliceSegments(data([[[0,1,2],[2,1,2]]]),[3,3,3],"coronal",1);
  assert.deepEqual(filtered,single);
  assert.throws(()=>writeTractSegmentIndices(paths.offsets,indices,new Uint8Array(1)),/selection/);
});

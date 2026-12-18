import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build } from "vite";

let playwright;
try { playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright"); } catch { /* Optional browser integration. */ }

test("native region filtering shares whole-streamline results with 3D and slice views without any import", { skip: !playwright }, async () => {
  const shape=[5,3,3],affine=[[.1,0,0,2],[0,.1,0,3],[0,0,.1,4],[0,0,0,1]];
  const native={shape,affine_mm:affine,source_shape:shape,source_affine:affine,source_units:"mm",assumed_mm:false,spacing_mm:[.1,.1,.1],window:[0,1],range:[0,1]};
  const manifest={import_mode:"native",native,shape,spacing_mm:[.1,.1,.1],size_mm:[.5,.3,.3],slice_counts:{coronal:3,sagittal:5,axial:3},planes:{}};
  const labels=new Uint32Array(45),hemispheres=new Uint8Array(45),volume=new Float32Array(45).fill(.3);
  labels[(1*3+1)*3+1]=10;hemispheres[(1*3+1)*3+1]=1;
  labels[(3*3+1)*3+1]=10;hemispheres[(3*3+1)*3+1]=2;
  const positions=new Float32Array([-.1,-.1,0,-.1,.1,0,.1,-.1,0,.1,.1,0,-.2,-.1,-.1,-.2,.1,-.1]),offsets=new Uint32Array([0,2,4,6]);
  const path=fileURLToPath(new URL("../src/NativeViewer.tsx",import.meta.url)).replaceAll("\\","/");
  const css=fileURLToPath(new URL("../src/styles.css",import.meta.url)).replaceAll("\\","/");
  const entry=`import React,{useState}from'react';import{createRoot}from'react-dom/client';import NativeViewer from ${JSON.stringify(path)};import ${JSON.stringify(css)};
    const manifest=${JSON.stringify(manifest)},cameraViews={current:{}},noop=()=>{},structures=[{id:10,path:[10],name:'Synthetic region',acronym:'ROI',color:'#44aa77'}];
    function Probe(){const[selections,setSelections]=useState([]),[plane,setPlane]=useState('coronal'),[indexes,setIndexes]=useState({coronal:1,sagittal:2,axial:1});
      const[registration,setRegistration]=useState('synthetic-registration');
      return React.createElement(React.Fragment,null,React.createElement('header',null,
        ...['left','right','both'].map(side=>React.createElement('button',{key:side,onClick:()=>setSelections([{id:10,detailed:true,hemisphere:side}])},'Select '+side)),
        React.createElement('button',{onClick:()=>setSelections([])},'Clear selection'),
        React.createElement('button',{onClick:()=>setRegistration('')},'Remove registration')),
      React.createElement('div',{style:{height:800}},React.createElement(NativeViewer,{manifest,revision:'synthetic',name:'Synthetic FA',rgbRevision:0,tractRevision:0,registrationRevision:registration,
        structures,selections,availableRegionIds:[],regionSidebar:null,previewRegionId:null,previewHemisphere:'both',bilateralSelection:false,onHemispheresReady:noop,
        wholeBrainVisible:true,isolatedRegions:null,persistentRegionIds:[],onHoverRegion:noop,onSelectRegion:noop,onInspectRegion:noop,
        cameraViews,cameraResetRevision:0,workspaceResetRevision:0,onCenterCamera:noop,annotationsVisible:true,onAnnotationsVisibleChange:noop,
        sidebarCollapsed:true,onSidebarCollapsedChange:noop,envelopeOpacity:.35,onEnvelopeOpacityChange:noop,slice3DMode:'none',onSlice3DModeChange:noop,
        clipDirection:'negative',onClipDirectionChange:noop,plane,onPlaneChange:setPlane,indexes,onIndexChange:value=>setIndexes({...indexes,[plane]:value})})));}
    createRoot(document.getElementById('root')).render(React.createElement(Probe));`;
  const built=await build({configFile:false,root:fileURLToPath(new URL("..",import.meta.url)),logLevel:"silent",
    plugins:[{name:"native-region-filter-probe",resolveId(id){if(id==="virtual:probe")return"\0probe";},load(id){if(id==="\0probe")return entry;}}],
    build:{write:false,minify:false,rollupOptions:{input:"virtual:probe",output:{inlineDynamicImports:true}}}});
  const files=new Map(built.output.map(item=>[`/${item.fileName}`,item.type==="chunk"?item.code:item.source]));
  const javascript=built.output.find(item=>item.type==="chunk"&&item.isEntry).fileName;
  const styles=built.output.filter(item=>item.fileName.endsWith(".css")).map(item=>`<link rel="stylesheet" href="/${item.fileName}">`).join("");
  let blockedWrites=0;
  const server=createServer((req,res)=>{
    const pathname=new URL(req.url,"http://localhost").pathname;
    if(req.method!=="GET"){blockedWrites++;res.writeHead(409,{"Content-Type":"application/json"});res.end('{"message":"Synthetic test: no envelope calculation"}');return;}
    const asset=files.get(pathname);
    if(asset!==undefined){res.setHeader("Content-Type",pathname.endsWith(".css")?"text/css":"text/javascript");res.end(asset);return;}
    const binary=pathname.endsWith("native-volume.bin")?volume:pathname.endsWith("native-labels.bin")?labels:pathname.endsWith("native-template.bin")?volume:
      pathname==="/api/allen-registration/hemispheres"?hemispheres:pathname.endsWith("positions.bin")?positions:pathname.endsWith("offsets.bin")?offsets:null;
    if(binary){res.setHeader("Content-Type","application/octet-stream");res.end(Buffer.from(binary.buffer));return;}
    if(pathname==="/api/import/tractograms"){res.setHeader("Content-Type","application/json");res.end(JSON.stringify({results:[{id:"synthetic",name:"Synthetic tract",source_file:"synthetic.trk",point_count:6,streamline_count:3,segment_count:3}]}));return;}
    if(pathname==="/api/import/rgb/status"){res.setHeader("Content-Type","application/json");res.end('{"rgb":null}');return;}
    if(pathname.startsWith("/api/")){res.writeHead(404);res.end();return;}
    res.setHeader("Content-Type","text/html");res.end(`<!doctype html>${styles}<div id="root"></div><script type="module" src="/${javascript}"></script>`);
  });
  await new Promise((done,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",done);});
  let browser;
  let page;
  const errors=[];
  try{
    browser=await playwright.chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL||undefined});
    page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(10_000);
    page.on("pageerror",error=>errors.push(error.stack||error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const filter=page.getByRole("checkbox",{name:"Selected regions only",exact:true});await filter.waitFor();
    assert.equal(await filter.isEnabled(),false);
    await page.getByRole("button",{name:"Select left",exact:true}).click();
    await filter.waitFor();await page.waitForFunction(()=>!document.querySelector('[aria-label="Selected regions only"]').disabled);
    await filter.check();
    await page.getByText("1 / 3 trajectories (33.3%)",{exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelector('.native-tract-slice-overlay')?.dataset.ready==='true');
    await page.waitForFunction(()=>{const c=document.querySelector('.native-tract-slice-overlay');return [...c.getContext('2d').getImageData(0,0,c.width,c.height).data].some((v,i)=>i%4===3&&v>0);});
    const canvas=page.locator('.native-scene canvas');
    const first3D=await canvas.screenshot();
    const colored=await page.evaluate(async bytes=>{
      const bitmap=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}));
      const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;
      const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();const p=ctx.getImageData(0,0,c.width,c.height).data;
      let n=0;for(let i=0;i<p.length;i+=4)if(Math.max(p[i],p[i+1],p[i+2])-Math.min(p[i],p[i+1],p[i+2])>30)n++;return n;
    },[...first3D]);
    assert.ok(colored>10,"The synthetic streamline is actually visible in 3D");
    await page.getByRole("button",{name:"Select right",exact:true}).click();
    await page.getByText("1 / 3 trajectories (33.3%)",{exact:true}).waitFor();
    await page.waitForFunction(()=>{const c=document.querySelector('.native-tract-slice-overlay');if(c?.dataset.ready!=='true')return false;const p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let left=0,right=0;for(let y=0;y<c.height;y++){left+=p[(y*c.width+1)*4+3];right+=p[(y*c.width+3)*4+3];}return right>left;});
    assert.notDeepEqual(await canvas.screenshot(),first3D,"The 3D geometry follows the same hemisphere filter as the slice");
    await page.getByRole('button',{name:'Select left',exact:true}).click();
    await page.getByRole('button',{name:'Select right',exact:true}).click();
    await page.getByRole('button',{name:'Select left',exact:true}).click();
    await page.getByText("1 / 3 trajectories (33.3%)",{exact:true}).waitFor();
    await page.waitForFunction(()=>{const c=document.querySelector('.native-tract-slice-overlay');if(c?.dataset.ready!=='true')return false;const p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let left=0,right=0;for(let y=0;y<c.height;y++){left+=p[(y*c.width+1)*4+3];right+=p[(y*c.width+3)*4+3];}return left>right;});
    await page.getByRole("button",{name:"Select both",exact:true}).click();
    await page.getByText("2 / 3 trajectories (66.7%)",{exact:true}).waitFor();
    await page.getByRole('tab',{name:'Axial',exact:true}).click();
    await page.getByText("2 / 3 trajectories (66.7%)",{exact:true}).waitFor();
    await page.getByRole('tab',{name:'Sagittal',exact:true}).click();
    await page.getByText("2 / 3 trajectories (66.7%)",{exact:true}).waitFor();
    await filter.uncheck();await page.getByText("3 trajectories",{exact:true}).waitFor();
    await filter.check();await page.getByText("2 / 3 trajectories (66.7%)",{exact:true}).waitFor();
    await page.getByRole('button',{name:'Clear selection',exact:true}).click();await page.getByText("3 trajectories",{exact:true}).waitFor();
    assert.equal(await filter.isEnabled(),false);
    await page.getByRole('button',{name:'Select left',exact:true}).click();await page.getByText("1 / 3 trajectories (33.3%)",{exact:true}).waitFor();
    await page.getByRole('button',{name:'Remove registration',exact:true}).click();await page.getByText("3 trajectories",{exact:true}).waitFor();
    assert.equal(await filter.isEnabled(),false);assert.equal(blockedWrites,1,"The only POST was refused by the synthetic envelope stub.");assert.deepEqual(errors,[]);
  }catch(error){throw new Error(`${error.stack||error.message}\nPage errors: ${JSON.stringify(errors)}\n${await page?.locator('body').innerText().catch(()=>"")}`);}
  finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(done=>server.close(done));}
});

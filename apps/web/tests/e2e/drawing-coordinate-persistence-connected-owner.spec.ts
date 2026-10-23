import {test,expect,type Page,type BrowserContext,type APIRequestContext} from '@playwright/test';
import {readFileSync,writeFileSync} from 'node:fs';
import {seedLocalSession} from '@/tests/e2e/helpers/local-auth';

const file=process.env.DRAWING_COORDINATE_MANIFEST;
if(!file)throw new Error('Requires coordinate-persistence-connected-browser.cjs native fixture');
const fixture=JSON.parse(readFileSync(file,'utf8')) as {tenantId:string;registryId:string;webUrl:string;gatewayUrl:string;leafControl:string;evidencePrefix:string;frame:Record<string,unknown>};
type Point={x:number;y:number};
type Line={id:string;points:Point[];[key:string]:unknown};
type Draft={entranceLines:Line[];ignoreRegions:unknown[];frame:Record<string,unknown>;audit:unknown;[key:string]:unknown};
type Cold={draft:Draft;published:unknown;counts:{drafts:number;published:number;frames:number;events:number}};
const path=`/en/admin/tools/drawing?cameraId=${encodeURIComponent(fixture.registryId)}`;
const api=`/web-api/topology/cameras/${fixture.registryId}/calibration`;
const stable=(draft:Draft)=>{const copy=JSON.parse(JSON.stringify(draft));delete copy.audit;return copy;};
async function cold(request:APIRequestContext):Promise<Cold>{const response=await request.get(`${fixture.gatewayUrl}/qa/coordinate-cold`,{headers:{'x-qa-leaf-control':fixture.leafControl}});expect(response.status()).toBe(200);const value=await response.json();expect(value.counts).toEqual({drafts:1,published:0,frames:1,events:0});expect(value.published).toBeNull();return value;}
async function open(context:BrowserContext):Promise<Page>{await seedLocalSession(context,'admin');const page=await context.newPage();const session=await page.request.get('/api/auth/session');expect(session.status()).toBe(200);expect(await session.json()).toMatchObject({tenant:fixture.tenantId,roles:['admin'],authMode:'local-e2e'});
 const response=page.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='GET');await page.goto(path,{waitUntil:'domcontentloaded'});expect((await response).status()).toBe(200);await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible();await expect(page.getByRole('button',{name:'Save Draft',exact:true})).toBeEnabled();return page;}
async function bounds(page:Page){const canvas=page.getByTestId('drawing-interaction-canvas');await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox();expect(box).not.toBeNull();expect(box!.width).toBeGreaterThan(50);expect(box!.height).toBeGreaterThan(50);return box!;}
async function tap(page:Page,point:Point){const box=await bounds(page);await page.touchscreen.tap(box.x+box.width*point.x,box.y+box.height*point.y);return box;}
let dragSequence=0;
async function drag(context:BrowserContext,page:Page,from:Point,to:Point){
 await page.getByRole("button",{name:"Select",exact:true}).click();
 const box=await bounds(page),cdp=await context.newCDPSession(page),sequence=++dragSequence;
 // Passive diagnostics retain the original input rectangle and one-pixel oracle.
 await page.evaluate(()=>{
  const canvas=document.querySelector<HTMLCanvasElement>("[data-testid=drawing-interaction-canvas]")!;
  const rect=(element:Element)=>{const value=element.getBoundingClientRect();return{x:value.x,y:value.y,width:value.width,height:value.height};};
  const samples:unknown[]=[];
  const sample=(phase:string,event?:PointerEvent)=>{
   if(samples.length>=64)return;
   const canvasRect=rect(canvas);
   samples.push({phase,at:performance.now(),canvas:canvasRect,container:rect(canvas.parentElement!),toolbar:rect(canvas.parentElement!.previousElementSibling!),intrinsic:{width:canvas.width,height:canvas.height},scroll:{x:scrollX,y:scrollY},viewport:{width:innerWidth,height:innerHeight},pointer:event?{type:event.type,pointerId:event.pointerId,pointerType:event.pointerType,clientX:event.clientX,clientY:event.clientY,buttons:event.buttons,normalized:{x:(event.clientX-canvasRect.x)/canvasRect.width,y:(event.clientY-canvasRect.y)/canvasRect.height}}:undefined});
  };
  const listener=(event:Event)=>{if(event.target===canvas){sample("pointer-capture",event as PointerEvent);if(event.type==="pointerdown")requestAnimationFrame(()=>sample("after-down-animation-frame"));}};
  const scroll=()=>sample("scroll");
  for(const type of ["pointerdown","pointermove","pointerup","pointercancel"])document.addEventListener(type,listener,{capture:true,passive:true});
  window.addEventListener("scroll",scroll,{passive:true});
  const state={sample,samples,dispose:()=>{for(const type of ["pointerdown","pointermove","pointerup","pointercancel"])document.removeEventListener(type,listener,true);window.removeEventListener("scroll",scroll);}};
  (window as unknown as {coordinateDragDiagnostic:typeof state}).coordinateDragDiagnostic=state;
  sample("before-touch-start");
 });
 const start={x:box.x+box.width*from.x,y:box.y+box.height*from.y,id:1};
 const move={x:box.x+box.width*to.x,y:box.y+box.height*to.y,id:1};
 try{
  await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[start]});
  await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[move]});
  await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
 }finally{
  const observed=await page.evaluate(()=>{const state=(window as unknown as {coordinateDragDiagnostic:{sample:(phase:string)=>void;samples:unknown[];dispose:()=>void}}).coordinateDragDiagnostic;state.sample("after-touch-end");state.dispose();return state.samples;});
  writeFileSync(fixture.evidencePrefix+"-drag-"+sequence+"-geometry.json",JSON.stringify({sequence,from,to,inputBox:box,requestedClient:{start,move},observed},null,2),{flag:"wx"});
  await cdp.detach();
 }
 return box;
}
async function save(page:Page){const pending=page.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='PUT');await page.getByRole('button',{name:'Save Draft',exact:true}).click();const response=await pending;const submitted=response.request().postDataJSON();const text=await response.text();let result:(Record<string,unknown>&{data?:Draft})|undefined;try{result=JSON.parse(text);}catch{}
 if(response.status()!==200){const detail=Object.fromEntries(['type','title','status','detail','message','error'].filter(key=>typeof result?.[key]==='string'||typeof result?.[key]==='number').map(key=>[key,String(result![key]).replace(/Bearer\s+\S+/gi,'[redacted]').slice(0,2000)]));writeFileSync(`${fixture.evidencePrefix}-failed-save-http.json`,JSON.stringify({status:response.status(),contentType:response.headers()['content-type'],body:detail,nonJson:result===undefined,submitted},null,2),{flag:'wx'});}
 expect(response.status()).toBe(200);expect(result).toBeDefined();const frozen=await cold(page.request);expect(frozen.draft).toEqual(result!.data);expect(frozen.draft.frame).toEqual(fixture.frame);return{cold:frozen,submitted};}
function pixelClose(actual:Point,target:Point,box:{width:number;height:number}){expect(Math.abs(actual.x-target.x)*box.width).toBeLessThanOrEqual(1);expect(Math.abs(actual.y-target.y)*box.height).toBeLessThanOrEqual(1);}

test.use({serviceWorkers:'block'});
test('D20 connected touch coordinates persist exactly through cold context and viewport changes',async({browser})=>{
 test.setTimeout(120000);const firstContext=await browser.newContext({baseURL:fixture.webUrl,hasTouch:true,viewport:{width:1024,height:900},serviceWorkers:'block'});
 let narrow:BrowserContext|undefined;const reads:string[]=[];const writes:unknown[]=[];
 try{
  const page=await open(firstContext);page.on('request',r=>{if(new URL(r.url()).pathname===api&&r.method()==='PUT')writes.push(r.postDataJSON());if(new URL(r.url()).pathname.endsWith('/calibration/publish'))reads.push('publication-request');});
  await page.getByRole('button',{name:'Entry Line',exact:true}).click();const initialBox=await tap(page,{x:.2,y:.3});await tap(page,{x:.7,y:.3});
  const movedBox=await drag(firstContext,page,{x:.2,y:.3},{x:.4,y:.5});const first=await save(page);
  const target=first.cold.draft.entranceLines.find(line=>line.id!=='independent-line');expect(target).toBeDefined();expect(first.cold.draft.entranceLines).toHaveLength(2);
  pixelClose(target!.points[0],{x:.4,y:.5},movedBox);pixelClose(target!.points[1],{x:.7,y:.3},initialBox);
  expect(first.cold.draft.entranceLines.find(line=>line.id==='independent-line')).toBeDefined();expect(first.cold.draft.ignoreRegions).toHaveLength(1);
  await page.screenshot({path:`${fixture.evidencePrefix}-wide.png`,fullPage:true});await firstContext.close();
  narrow=await browser.newContext({baseURL:fixture.webUrl,hasTouch:true,viewport:{width:390,height:844},serviceWorkers:'block'});const fresh=await open(narrow);
  fresh.on('request',r=>{if(new URL(r.url()).pathname===api&&r.method()==='PUT')writes.push(r.postDataJSON());if(new URL(r.url()).pathname.endsWith('/calibration/publish'))reads.push('publication-request');});
  // GET/cold read prove the public owner reloaded these exact coordinates; no local draft injection.
  const afterReload=await cold(fresh.request);expect(stable(afterReload.draft)).toEqual(stable(first.cold.draft));
  await expect(fresh.getByRole('button',{name:'Publish Calibration',exact:true})).toBeVisible();
  await fresh.screenshot({path:`${fixture.evidencePrefix}-narrow-reload.png`,fullPage:true});
  await fresh.setViewportSize({width:1024,height:900});const resizeBox=await bounds(fresh);expect(resizeBox.width).toBeGreaterThan(300);
  const unchanged=await save(fresh);expect(stable(unchanged.cold.draft)).toEqual(stable(first.cold.draft));
  expect(unchanged.submitted.entranceLines).toEqual(first.cold.draft.entranceLines);expect(unchanged.submitted.frame).toEqual(first.cold.draft.frame);
  await fresh.setViewportSize({width:390,height:844});const dragBox=await drag(narrow,fresh,target!.points[0],{x:.6,y:.6});const last=await save(fresh);
  const finalLine=last.cold.draft.entranceLines.find(line=>line.id===target!.id)!;expect(finalLine).toBeDefined();pixelClose(finalLine.points[0],{x:.6,y:.6},dragBox);expect(finalLine.points[0]).not.toEqual(target!.points[0]);
  const expected=stable(unchanged.cold.draft);const expectedLine=expected.entranceLines.find((line:Line)=>line.id===target!.id);expectedLine.points[0]=finalLine.points[0];expect(stable(last.cold.draft)).toEqual(expected);
  expect(finalLine.points[1]).toEqual(target!.points[1]);expect(last.cold.draft.frame).toEqual(first.cold.draft.frame);expect(last.cold.draft.ignoreRegions).toEqual(first.cold.draft.ignoreRegions);
  expect(last.cold.draft.entranceLines.find(line=>line.id==='independent-line')).toEqual(first.cold.draft.entranceLines.find(line=>line.id==='independent-line'));
  await fresh.reload({waitUntil:'domcontentloaded'});await expect(fresh.getByTestId('drawing-interaction-canvas')).toBeVisible();expect(stable((await cold(fresh.request)).draft)).toEqual(stable(last.cold.draft));
  await fresh.screenshot({path:`${fixture.evidencePrefix}-narrow-edited.png`,fullPage:true});expect(writes).toHaveLength(3);expect(reads).toEqual([]);
  writeFileSync(`${fixture.evidencePrefix}-browser.json`,JSON.stringify({passed:true,first:first.cold,resized:unchanged.cold,last:last.cold,targetId:target!.id,pointerTolerancePixels:1,viewports:[{width:1024,height:900},{width:390,height:844}],publicationRequests:reads,writeCount:writes.length},null,2),{flag:'wx'});
 }finally{await narrow?.close();if(firstContext.browser())await firstContext.close().catch(()=>{});}
});

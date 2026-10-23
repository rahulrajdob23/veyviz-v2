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
test('D09 native Escape, focused Delete, explicit cancel/accept and Undo preserve owner state',async({browser})=>{
 test.setTimeout(60000);const context=await browser.newContext({baseURL:fixture.webUrl,viewport:{width:1024,height:900},serviceWorkers:'block'});let freshContext:BrowserContext|undefined;let arabicContext:BrowserContext|undefined;const writes:unknown[]=[];const publishes:unknown[]=[];const dialogs:string[]=[];
 try{
  const page=await open(context);page.on('request',r=>{if(new URL(r.url()).pathname===api&&r.method()==='PUT')writes.push(r.postDataJSON());if(new URL(r.url()).pathname===api+'/publish'&&r.method()==='POST')publishes.push(r.postDataJSON());});
  const original=await cold(page.request);expect(original.draft.entranceLines).toHaveLength(1);expect(original.draft.entranceLines[0]).toMatchObject({id:'independent-line',name:'Independent line'});expect(original.published).toBeNull();
  await page.getByRole('button',{name:'Entry Line',exact:true}).click();const box=await bounds(page);await page.mouse.click(box.x+box.width*.3,box.y+box.height*.4);await page.keyboard.press('Escape');
  const canvas=page.getByTestId('drawing-interaction-canvas');await expect(canvas).toBeVisible();
  await page.getByRole('button',{name:'Select',exact:true}).click();const selectBox=await bounds(page);await page.mouse.click(selectBox.x+selectBox.width*.5,selectBox.y+selectBox.height*.85);
  const name=page.getByLabel('Rule name',{exact:true});await expect(name).toHaveValue('Independent line');await name.focus();await name.press('Home');await name.press('Delete');await expect(name).toHaveValue('ndependent line');
  const deleteSelected=page.getByRole('button',{name:'Delete Selected',exact:true});await expect(deleteSelected).toBeEnabled();await name.fill('Independent line');
  const intent=page.getByLabel('AI intent',{exact:true}),objectClass=page.getByLabel('Object class',{exact:true});const localBefore={name:await name.inputValue(),intent:await intent.innerText(),objectClass:await objectClass.innerText(),deleteEnabled:await deleteSelected.isEnabled(),dirty:await page.getByText('Draft unsaved',{exact:true}).count()===1};
  const dismissPromise=page.waitForEvent('dialog');const dismissClick=deleteSelected.click();const dismissDialog=await dismissPromise;dialogs.push(dismissDialog.message());expect(dismissDialog.type()).toBe('confirm');expect(dismissDialog.message()).toBe('Delete the selected shape and its rules from this draft?');await dismissDialog.dismiss();await dismissClick;
  await expect(deleteSelected).toBeEnabled();await expect(name).toHaveValue(localBefore.name);expect(await intent.innerText()).toBe(localBefore.intent);expect(await objectClass.innerText()).toBe(localBefore.objectClass);expect(await page.getByText('Draft unsaved',{exact:true}).count()===1).toBe(localBefore.dirty);
  const acceptPromise=page.waitForEvent('dialog');const acceptClick=deleteSelected.click();const acceptDialog=await acceptPromise;dialogs.push(acceptDialog.message());expect(acceptDialog.message()).toBe('Delete the selected shape and its rules from this draft?');await acceptDialog.accept();await acceptClick;await expect(deleteSelected).toBeDisabled();
  await page.getByRole('button',{name:'Undo',exact:true}).click();await expect(deleteSelected).toBeEnabled();await expect(name).toHaveValue('Independent line');
  const blank=await bounds(page);await page.mouse.click(blank.x+blank.width*.5,blank.y+blank.height*.5);await expect(deleteSelected).toBeDisabled();await expect(canvas).toBeFocused();
  arabicContext=await browser.newContext({baseURL:fixture.webUrl,viewport:{width:1024,height:900},serviceWorkers:'block'});await seedLocalSession(arabicContext,'admin');const arabic=await arabicContext.newPage();const arabicGet=arabic.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='GET');await arabic.goto('/ar/admin/tools/drawing?cameraId='+encodeURIComponent(fixture.registryId),{waitUntil:'domcontentloaded'});expect((await arabicGet).status()).toBe(200);await expect(arabic.locator('html')).toHaveAttribute('dir','rtl');await expect(arabic.getByTestId('drawing-interaction-canvas')).toBeVisible();const arabicBox=await bounds(arabic);await arabic.mouse.click(arabicBox.x+arabicBox.width*.5,arabicBox.y+arabicBox.height*.85);
  const arabicDelete=arabic.getByRole('button',{name:'حذف المحدد',exact:true});await expect(arabicDelete).toBeEnabled();const arabicPromise=arabic.waitForEvent('dialog');const arabicClick=arabicDelete.click();const arabicDialog=await arabicPromise;dialogs.push(arabicDialog.message());expect(arabicDialog.type()).toBe('confirm');expect(arabicDialog.message()).toBe('هل تريد حذف الشكل المحدد وقواعده من هذه المسودة؟');await arabicDialog.dismiss();await arabicClick;await expect(arabicDelete).toBeEnabled();
  const afterLocal=await cold(arabic.request);expect(afterLocal.draft).toEqual(original.draft);expect(afterLocal.published).toBeNull();expect(writes).toEqual([]);expect(publishes).toEqual([]);
  freshContext=await browser.newContext({baseURL:fixture.webUrl,viewport:{width:1024,height:900},serviceWorkers:'block'});const fresh=await open(freshContext);const reloaded=await cold(fresh.request);expect(reloaded.draft).toEqual(original.draft);expect(reloaded.published).toBeNull();expect(writes).toEqual([]);expect(publishes).toEqual([]);
  writeFileSync(fixture.evidencePrefix+'-d09-native-oracle.json',JSON.stringify({nativeOracleChecksPassed:true,familyAcceptanceComplete:true,sequence:['incomplete line then Escape','Delete key edits focused name without deleting geometry','English native confirm dismiss preserves local fields/selection/dirty marker','English native confirm accept deletes the selected shape; Undo restores it','Arabic native confirm dismiss is localized','canvas selection cleared','independent fresh browser session and Mongo owner read'],initial:original,afterLocalAttempts:afterLocal,afterReload:reloaded,dialogMessages:dialogs,putCount:writes.length,publishRequestCount:publishes.length},null,2),{flag:'wx'});
 }finally{await arabicContext?.close();await freshContext?.close();await context.close();}
});test('D20 connected touch coordinates persist exactly through cold context and viewport changes',async({browser})=>{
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
  // Continue the original exact touch/cold/resize journey through other native inputs.
  const canvas=fresh.getByTestId('drawing-interaction-canvas');
  await fresh.getByRole('button',{name:'Select',exact:true}).click();
  const penBox=await bounds(fresh),pen=await narrow.newCDPSession(fresh);
  await fresh.evaluate(()=>{const samples:unknown[]=[];(window as unknown as {nativePenSamples:unknown[]}).nativePenSamples=samples;document.querySelector('[data-testid=drawing-interaction-canvas]')!.addEventListener('pointerdown',event=>{const p=event as PointerEvent;samples.push({type:p.type,pointerType:p.pointerType,isTrusted:p.isTrusted});},{once:true});});
  await pen.send('Input.dispatchMouseEvent',{type:'mousePressed',x:penBox.x+penBox.width*.6,y:penBox.y+penBox.height*.6,button:'left',buttons:1,clickCount:1,pointerType:'pen'});
  await pen.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:penBox.x+penBox.width*.65,y:penBox.y+penBox.height*.55,button:'left',buttons:1,pointerType:'pen'});
  await pen.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:penBox.x+penBox.width*.65,y:penBox.y+penBox.height*.55,button:'left',buttons:0,clickCount:1,pointerType:'pen'});
  const samples=await fresh.evaluate(()=>(window as unknown as {nativePenSamples:unknown[]}).nativePenSamples);expect(samples).toEqual([{type:'pointerdown',pointerType:'pen',isTrusted:true}]);
  const penSaved=await save(fresh),penLine=penSaved.cold.draft.entranceLines.find(line=>line.id===target!.id)!;
  pixelClose(penLine.points[0],{x:.65,y:.55},penBox);expect(penLine.points[1]).toEqual(finalLine.points[1]);
  const penExpected=stable(last.cold.draft);penExpected.entranceLines.find((line:Line)=>line.id===target!.id).points[0]=penLine.points[0];expect(stable(penSaved.cold.draft)).toEqual(penExpected);
  const name=fresh.getByLabel('Rule name',{exact:true});await name.focus();await name.fill('Input recovery');await fresh.keyboard.press('End');await fresh.keyboard.press('Backspace');await expect(name).toHaveValue('Input recover');
  const named=await save(fresh);expect(named.cold.draft.entranceLines).toHaveLength(2);expect(named.cold.draft.entranceLines.find(line=>line.id===target!.id)!.points).toEqual(penLine.points);
  const arabicGet=fresh.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='GET');await fresh.goto('/ar/admin/tools/drawing?cameraId='+encodeURIComponent(fixture.registryId),{waitUntil:'domcontentloaded'});expect((await arabicGet).status()).toBe(200);await expect(canvas).toBeVisible();await expect(fresh.locator('html')).toHaveAttribute('dir','rtl');expect(stable((await cold(fresh.request)).draft)).toEqual(stable(named.cold.draft));
  await expect(fresh.getByLabel('اسم القاعدة',{exact:true})).toBeVisible();await expect(fresh.getByRole('button',{name:'نشر المعايرة',exact:true})).toBeVisible();
  await pen.send('Emulation.setPageScaleFactor',{pageScaleFactor:2});expect(await fresh.evaluate(()=>visualViewport!.scale)).toBe(2);const zoomSave=fresh.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='PUT');await fresh.getByRole('button',{name:'حفظ المسودة',exact:true}).focus();await fresh.keyboard.press('Enter');expect((await zoomSave).status()).toBe(200);
  await expect(fresh.getByRole('button',{name:'حفظ المسودة',exact:true})).toBeEnabled();expect(named.cold.draft.validationErrors).toEqual([]);expect(stable((await cold(fresh.request)).draft)).toEqual(stable(named.cold.draft));
  await fresh.screenshot({path:fixture.evidencePrefix+'-rtl-zoom.png',fullPage:true});await pen.send('Emulation.setPageScaleFactor',{pageScaleFactor:1});await pen.detach();
  await fresh.goto(path,{waitUntil:'domcontentloaded'});await expect(canvas).toBeVisible();await fresh.getByRole('button',{name:'Ignore Region',exact:true}).click();const polygonBox=await bounds(fresh);
  for(const point of [{x:.3,y:.15},{x:.5,y:.15},{x:.5,y:.25}])await fresh.mouse.click(polygonBox.x+polygonBox.width*point.x,polygonBox.y+polygonBox.height*point.y);
  await canvas.focus();await fresh.keyboard.press('Enter');const polygonSaved=await save(fresh);expect(polygonSaved.cold.draft.ignoreRegions).toHaveLength(2);expect(polygonSaved.cold.draft.entranceLines).toEqual(named.cold.draft.entranceLines);expect(polygonSaved.cold.draft.ignoreRegions).toContainEqual(named.cold.draft.ignoreRegions[0]);
  const added=polygonSaved.cold.draft.ignoreRegions.find((row:any)=>row.id!==(named.cold.draft.ignoreRegions[0] as any).id) as {points:Point[]};expect(added).toBeDefined();expect(added.points).toHaveLength(3);for(const [index,point]of [{x:.3,y:.15},{x:.5,y:.15},{x:.5,y:.25}].entries())pixelClose(added.points[index],point,polygonBox);
  await fresh.reload({waitUntil:'domcontentloaded'});await expect(canvas).toBeVisible();expect(stable((await cold(fresh.request)).draft)).toEqual(stable(polygonSaved.cold.draft));expect(reads).toEqual([]);expect(writes).toHaveLength(7);
  await fresh.getByRole('button',{name:'Select',exact:true}).click();const mouseBox=await bounds(fresh);
  await fresh.mouse.move(mouseBox.x+mouseBox.width*.65,mouseBox.y+mouseBox.height*.55);await fresh.mouse.down();await fresh.mouse.move(mouseBox.x+mouseBox.width*.66,mouseBox.y+mouseBox.height*.57,{steps:3});await fresh.mouse.up();const mouseSaved=await save(fresh);
  const mouseLine=mouseSaved.cold.draft.entranceLines.find(line=>line.id===target!.id)!;pixelClose(mouseLine.points[0],{x:.66,y:.57},mouseBox);expect(mouseLine.name).toBe('Input recover');
  const mouseExpected=stable(polygonSaved.cold.draft);mouseExpected.entranceLines.find((line:Line)=>line.id===target!.id).points[0]=mouseLine.points[0];expect(stable(mouseSaved.cold.draft)).toEqual(mouseExpected);
  const fields=['Rule name','AI intent','Object class','Flow direction','Counting schedule mode'];for(const label of fields){const field=fresh.getByLabel(label,{exact:true});await expect(field).toBeVisible();await field.scrollIntoViewIfNeeded();await field.focus();await expect(field).toBeFocused();}
  expect(mouseSaved.cold.draft.entranceLines.find(line=>line.id==='independent-line')).toEqual(penSaved.cold.draft.entranceLines.find(line=>line.id==='independent-line'));
  await fresh.getByRole('button',{name:'Ignore Region',exact:true}).click();const mousePolygonBox=await bounds(fresh);for(const point of [{x:.1,y:.4},{x:.2,y:.4},{x:.2,y:.5}])await fresh.mouse.click(mousePolygonBox.x+mousePolygonBox.width*point.x,mousePolygonBox.y+mousePolygonBox.height*point.y);
  const closeBox=await bounds(fresh);await fresh.mouse.click(closeBox.x+closeBox.width*.1,closeBox.y+closeBox.height*.4);const mousePolygonSaved=await save(fresh);expect(mousePolygonSaved.cold.draft.ignoreRegions).toHaveLength(3);expect(mousePolygonSaved.cold.draft.entranceLines).toEqual(mouseSaved.cold.draft.entranceLines);for(const existing of mouseSaved.cold.draft.ignoreRegions)expect(mousePolygonSaved.cold.draft.ignoreRegions).toContainEqual(existing);
  const priorIds=mouseSaved.cold.draft.ignoreRegions.map((row:any)=>row.id);const mousePolygon=mousePolygonSaved.cold.draft.ignoreRegions.find((row:any)=>!priorIds.includes(row.id)) as {points:Point[]};expect(mousePolygon.points).toHaveLength(3);for(const [index,point]of [{x:.1,y:.4},{x:.2,y:.4},{x:.2,y:.5}].entries())pixelClose(mousePolygon.points[index],point,mousePolygonBox);
  expect(writes).toHaveLength(9);writeFileSync(fixture.evidencePrefix+'-mouse-fields.json',JSON.stringify({passed:true,drag:mouseSaved.cold,finished:mousePolygonSaved.cold,focusedFields:fields,targetId:target!.id,onePixelTolerance:1,writeCount:writes.length},null,2),{flag:'wx'});
  // Separate valid initial fixture now proves the reachable primary action performs native publication.
  const review=await cold(fresh.request);expect(review.draft.validationErrors).toEqual([]);
  const post=fresh.waitForResponse(r=>new URL(r.url()).pathname===api+'/publish'&&r.request().method()==='POST');
  const publishButton=fresh.getByRole('button',{name:'Publish Calibration',exact:true});await expect(publishButton).toBeEnabled();await publishButton.focus();await fresh.keyboard.press('Enter');
  const reviewed=review.draft; // Clean publication uses the existing saved draft, as the native handler specifies.
  const reviewedUpdatedAt=(reviewed.audit as {updatedAt:string}).updatedAt;
  const publishedResponse=await post;expect(publishedResponse.status()).toBe(201);expect(publishedResponse.request().postDataJSON().expectedDraftUpdatedAt).toBe(reviewedUpdatedAt);const published=(await publishedResponse.json()).data;
  const independent=await fresh.request.get(fixture.gatewayUrl+'/qa/coordinate-cold',{headers:{'x-qa-leaf-control':fixture.leafControl}});expect(independent.status()).toBe(200);const committed=await independent.json();expect(committed.counts.published).toBe(1);expect(committed.published).toEqual(published);expect(published.calibrationVersion).toBe(1);
  for(const key of ['frame','entranceLines','perimeterPolygons','ignoreRegions','drawingRuleSet'])expect(published[key]).toEqual(reviewed[key]);
  const coldContext=await browser.newContext({baseURL:fixture.webUrl,viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'});
  try{const coldPage=await open(coldContext);await expect(coldPage.getByTestId('drawing-interaction-canvas')).toBeVisible();const result=await coldPage.request.get(fixture.gatewayUrl+'/qa/coordinate-cold',{headers:{'x-qa-leaf-control':fixture.leafControl}});expect(result.status()).toBe(200);expect(await result.json()).toEqual(committed);}finally{await coldContext.close();}
  expect(reads).toEqual(['publication-request']);expect(writes).toHaveLength(9);
  writeFileSync(fixture.evidencePrefix+'-keyboard-publication.json',JSON.stringify({passed:true,publicationStatus:201,previousSaveStatus:200,cleanPublicationWrites:0,reviewed,published,cold:committed,secondContext:true,publicationRequests:reads,writeCount:writes.length},null,2),{flag:'wx'});
  writeFileSync(fixture.evidencePrefix+'-additional-inputs.json',JSON.stringify({passed:true,nativePen:samples,penSaved:penSaved.cold,named:named.cold,polygonSaved:polygonSaved.cold,rtl:true,compositorZoom:2,physicalStylus:false,publicationRequests:reads,writeCount:writes.length},null,2),{flag:'wx'});
  writeFileSync(`${fixture.evidencePrefix}-browser.json`,JSON.stringify({passed:true,first:first.cold,resized:unchanged.cold,last:last.cold,targetId:target!.id,pointerTolerancePixels:1,viewports:[{width:1024,height:900},{width:390,height:844}],publicationRequests:reads,writeCount:writes.length},null,2),{flag:'wx'});
 }finally{await narrow?.close().catch(()=>{});if(firstContext.browser())await firstContext.close().catch(()=>{});}
});

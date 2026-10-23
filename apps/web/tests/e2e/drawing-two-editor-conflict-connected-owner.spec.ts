import {test,expect,type Page,type BrowserContext,type APIRequestContext} from '@playwright/test';
import {readFileSync,writeFileSync} from 'node:fs';
import {seedLocalSession} from '@/tests/e2e/helpers/local-auth';

const file=process.env.DRAWING_TWO_EDITOR_MANIFEST;
if(!file)throw new Error('Requires two-editor-conflict-connected-browser.cjs');
const f=JSON.parse(readFileSync(file,'utf8'));
const route=`/web-api/topology/cameras/${f.registryId}/calibration`;
type Line={id:string;points:{x:number;y:number}[]};
type Draft={entranceLines:Line[];audit:{updatedAt:string};[key:string]:unknown};
const evidence:{stage:string;passed:boolean;observations:unknown[];error?:unknown}={stage:'open',passed:false,observations:[]};
async function cold(request:APIRequestContext){const r=await request.get(`${f.gatewayUrl}/qa/coordinate-cold`,{headers:{'x-qa-leaf-control':f.leafControl}});expect(r.status()).toBe(200);return await r.json();}
async function open(context:BrowserContext){await seedLocalSession(context,'admin');const p=await context.newPage();const get=p.waitForResponse(r=>new URL(r.url()).pathname===route&&r.request().method()==='GET');await p.goto(`/en/admin/tools/drawing?cameraId=${f.registryId}`,{waitUntil:'domcontentloaded'});expect((await get).status()).toBe(200);await expect(p.getByTestId('drawing-interaction-canvas')).toBeVisible();await expect(p.getByRole('button',{name:'Save Draft',exact:true})).toBeEnabled();return p;}
async function line(p:Page,y:number){await p.getByRole('button',{name:'Entry Line',exact:true}).click();const canvas=p.getByTestId('drawing-interaction-canvas');await canvas.scrollIntoViewIfNeeded();const box=(await canvas.boundingBox())!;await p.mouse.click(box.x+box.width*.2,box.y+box.height*y);await p.mouse.click(box.x+box.width*.7,box.y+box.height*y);}
async function write(p:Page,button:string){const response=p.waitForResponse(r=>new URL(r.url()).pathname===route&&r.request().method()==='PUT');await p.getByRole('button',{name:button,exact:true}).click();const r=await response;const observed={button,status:r.status(),submitted:r.request().postDataJSON(),body:await r.json()};evidence.observations.push(observed);return observed;}

test.use({serviceWorkers:'block'});
test('D17 two isolated editors retain unseen local edits after native save/publication conflict',async({browser})=>{
 test.setTimeout(120000);const aContext=await browser.newContext({baseURL:f.webUrl,viewport:{width:1200,height:950}}),bContext=await browser.newContext({baseURL:f.webUrl,viewport:{width:1200,height:950}});
 try{
  const a=await open(aContext),b=await open(bContext);const initial=await cold(a.request);evidence.observations.push({initial});expect(initial.draft).toEqual(f.initialDraft);
  const bPosts:unknown[]=[];b.on('request',r=>{if(new URL(r.url()).pathname===route+'/publish')bPosts.push(r.postDataJSON());});
  evidence.stage='A_save_reviewed_draft';await line(a,.65);
  const saved=await write(a,'Save Draft');expect(saved.status).toBe(200);const draftA=saved.body.data as Draft;expect(draftA.entranceLines).toHaveLength(2);expect(draftA.audit.updatedAt).not.toBe(initial.draft.audit.updatedAt);
  evidence.stage='B_unsaved_after_A_save';await line(b,.4);evidence.stage='A_reviewed_publication';const publication=a.waitForResponse(r=>new URL(r.url()).pathname===route+'/publish'&&r.request().method()==='POST');await a.getByRole('button',{name:'Publish Calibration',exact:true}).click();const pub=await publication;const published={status:pub.status(),submitted:pub.request().postDataJSON(),body:await pub.json()};evidence.observations.push({published});expect(published.status).toBe(201);expect(published.submitted.expectedDraftUpdatedAt).toBe(draftA.audit.updatedAt);expect(published.body.data.entranceLines).toEqual(draftA.entranceLines);
  const before=await cold(b.request);evidence.observations.push({before});expect(before.published.calibrationVersion).toBe(1);
  evidence.stage='B_stale_save';const stale=await write(b,'Save Draft');const afterSave=await cold(b.request);evidence.observations.push({afterSave});await b.screenshot({path:f.evidencePrefix+'-B-save-conflict.png',fullPage:true});expect(stale.status).toBe(409);expect(JSON.stringify(stale.body)).toMatch(/Drawing draft changed/i);const readableConflict=await b.getByText('Drawing draft changed; reload before saving',{exact:false}).first().isVisible();evidence.observations.push({readableConflict,generic409Toast:await b.getByText('Request failed with status 409',{exact:false}).first().isVisible()});expect(stale.submitted.expectedDraftUpdatedAt).toBe(initial.draft.audit.updatedAt);expect(stale.submitted.entranceLines).toHaveLength(2);expect(stale.submitted.entranceLines).not.toEqual(draftA.entranceLines);expect(afterSave).toEqual(before);
  evidence.stage='B_stale_publish_keeps_local_geometry';const retry=await write(b,'Publish Calibration');const final=await cold(b.request);evidence.observations.push({final,bPublicationRequests:bPosts});await b.screenshot({path:f.evidencePrefix+'-B-publish-conflict-local-retained.png',fullPage:true});expect(retry.status).toBe(409);expect(retry.submitted.entranceLines).toEqual(stale.submitted.entranceLines);expect(retry.submitted.expectedDraftUpdatedAt).toBe(initial.draft.audit.updatedAt);expect(bPosts).toEqual([]);expect(final).toEqual(before);expect(final.counts.published).toBe(1);expect(final.published.entranceLines).toEqual(draftA.entranceLines);
  // Recovery is the still-rendered local editor and a second supported UI submission carrying
  // the exact unsaved B geometry. No storage/React injection or forced newer draft token.
  await expect(b.getByTestId('drawing-interaction-canvas')).toBeVisible();await expect(b.getByRole('button',{name:'Save Draft',exact:true})).toBeEnabled();evidence.stage='explicit_conflict_message';expect(readableConflict,'Native conflict detail must be shown so operator knows to reload; generic409 is insufficient').toBe(true);evidence.passed=true;evidence.stage='passed';
 }catch(error){evidence.error={name:(error as Error).name,message:(error as Error).message,stack:(error as Error).stack};throw error;}
 finally{writeFileSync(f.evidencePrefix+'-browser.json',JSON.stringify(evidence,null,2),{flag:'wx'});await aContext.close();await bContext.close();}
});

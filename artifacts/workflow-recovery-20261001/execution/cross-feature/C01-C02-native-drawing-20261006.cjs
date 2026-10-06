'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),c=require('../applying-human/Applying-human-common.cjs');
const {expect}=require(path.join(c.root,'apps/web/node_modules/@playwright/test'));
const payload=d=>Object.fromEntries(['frame','entranceLines','perimeterPolygons','ignoreRegions','drawingRuleSet','detectionGate','validationErrors'].filter(k=>d[k]!==undefined).map(k=>[k,d[k]]));
async function run({graph,session,receipt,guard,save}){
 const {fixture,topology}=graph,{tenantId}=fixture.scope,page=session.page,api='/web-api/topology/cameras/'+encodeURIComponent(fixture.camera.id)+'/calibration';
 const read=async()=> (await topology.calibrations.getForCamera(tenantId,fixture.camera.id)).data;
 receipt.c01={chronology:[],syntheticFrame:true,productResponsesMocked:false,fullChainComplete:false};
 const stage=name=>{receipt.stage=name;receipt.c01.chronology.push({stage:name,at:new Date().toISOString()});save();guard.assert();};
 const initial=await read();assert.equal(initial.published,null);assert.equal(initial.draft.perimeterPolygons.length,0);
 stage('C01-types-created-on-empty-camera-through-genuine-session');
 const types=[];
 for(const[k,label]of [['queue','C01 Queue'],['crowd','C01 Crowd']]){
  const response=await session.context.request.post(new URL('/web-api/alert-types',graph.http.webUrl).href,{data:{key:'c01-'+k,label,category:'operational',defaultSeverity:'medium',enabled:true,isDefault:false,thresholds:{low:0,medium:50,high:80},notifications:{whatsapp:[],email:[],notifyOnSeverities:[]}}});
  const body=await response.json();assert.equal(response.status(),201,'actual types create');const list=await graph.alerts.taxonomy.list(tenantId),saved=list.find(t=>t.key==='c01-'+k);assert(saved);assert.equal(saved.id,body.id??body.data?.id);types.push({id:saved.id,key:saved.key});
 }
 receipt.c01.types=types;
 const capture=await topology.frames.create(tenantId,fixture.camera.id,{streamVariant:'hd_ai',width:640,height:360,rotationDegrees:0,mirrored:false,capturedAt:new Date().toISOString(),mimeType:'image/png',imageBase64:require('../applying-human/Applying-human-D21-fixture.cjs').png(640,360).toString('base64')});
 receipt.c01.frame={frameId:capture.data.frameId,frameHash:capture.data.frameHash};
 const framed=await topology.calibrations.saveDraft(tenantId,fixture.camera.id,{frame:{sourceFrameId:capture.data.frameId,frameHash:capture.data.frameHash,streamVariant:'hd_ai',width:640,height:360,rotationDegrees:0,mirrored:false},entranceLines:[],perimeterPolygons:[],ignoreRegions:[],expectedDraftUpdatedAt:null},{actorId:graph.human.sub});
 assert.equal(framed.data.perimeterPolygons.length,0);receipt.c01.syntheticFrameSetup={nativeEmptyDraft:framed.data,physicalCaptureClaimed:false,writer:'native CameraCalibrationsService.saveDraft; no geometry/rule seeded'};
 const open=async()=>{await page.goto(new URL('en/admin/tools/drawing?cameraId='+encodeURIComponent(fixture.camera.id),graph.http.webUrl).href,{waitUntil:'domcontentloaded'});await expect(page.getByTestId('drawing-interaction-canvas')).toBeVisible({timeout:20000});};
 await open();await expect(page.getByRole('button',{name:'Save Draft',exact:true})).toBeDisabled();
 stage('C01-real-empty-camera-shared-geometry-two-rules');
 await page.getByRole('button',{name:'Queue Zone',exact:true}).click();const canvas=page.getByTestId('drawing-interaction-canvas');await canvas.scrollIntoViewIfNeeded();const box=await canvas.boundingBox();assert(box?.width>100);
 for(const[x,y]of [[.15,.2],[.45,.2],[.45,.5],[.15,.5]])await canvas.click({position:{x:box.width*x,y:box.height*y}});await page.keyboard.press('Enter');
 const ed=page.getByTestId('drawing-rule-set-editor');await expect(ed).toBeVisible();const queue=await ed.getByLabel('Select drawing rule').inputValue();assert(queue);
 async function fields(id,name,threshold,type){await ed.getByLabel('Select drawing rule').selectOption(id);await ed.getByLabel('Rule name',{exact:true}).fill(name);await ed.getByLabel('Threshold',{exact:true}).fill(String(threshold));await expect(ed.getByLabel('Alert Type',{exact:true})).toBeEnabled();await ed.getByLabel('Alert Type',{exact:true}).selectOption(type);await ed.getByLabel('Review status',{exact:true}).selectOption('approved');await ed.getByLabel('Timezone',{exact:true}).fill('UTC');await ed.getByLabel('Cooldown seconds').fill('120');}
 await fields(queue,'C01 Queue',11,types[0].key);await ed.getByRole('button',{name:'Add rule to shape',exact:true}).click();const crowd=await ed.getByLabel('Select drawing rule').inputValue();assert(crowd&&crowd!==queue);await fields(crowd,'C01 Crowd',16,types[1].key);
 // A real UI PUT, followed by native persisted read, establishes IDs before publication.
 const responsePromise=page.waitForResponse(r=>new URL(r.url()).pathname===api&&r.request().method()==='PUT');await page.getByRole('button',{name:'Save Draft',exact:true}).click();const response=await responsePromise,body=await response.json();assert.equal(response.status(),200);
 const saved=await read();assert.deepEqual(payload(body.data),payload(saved.draft));const rules=saved.draft.drawingRuleSet.rules;assert.equal(rules.length,2);assert.equal(new Set(rules.map(r=>r.geometryId)).size,1);assert.equal(new Set(rules.map(r=>r.ruleId)).size,2);assert.deepEqual(rules.map(r=>r.condition.predicates[0].value).sort((a,b)=>a-b),[11,16]);assert.equal(saved.draft.perimeterPolygons.length,1);
 stage('C01-same-draft-native-persisted-reload');await page.reload({waitUntil:'domcontentloaded'});await expect(page.getByTestId('drawing-rule-set-editor')).toBeVisible();assert.deepEqual(payload((await read()).draft),payload(saved.draft));for(const[id,name,threshold]of [[queue,'C01 Queue',11],[crowd,'C01 Crowd',16]]){await ed.getByLabel('Select drawing rule').selectOption(id);await expect(ed.getByLabel('Rule name',{exact:true})).toHaveValue(name);await expect(ed.getByLabel('Threshold',{exact:true})).toHaveValue(String(threshold));}
 stage('C01-native-publication-before-worker-apply');const publication=page.waitForResponse(r=>new URL(r.url()).pathname===api+'/publish'&&r.request().method()==='POST');await page.getByRole('button',{name:'Publish Calibration',exact:true}).click();const publishedResponse=await publication,publishedBody=await publishedResponse.json();assert.equal(publishedResponse.status(),201);const state=await read();assert.equal(state.published.calibrationVersion,1);assert.deepEqual(payload(state.published),payload(saved.draft));assert.equal(publishedBody.data.calibrationVersion,1);
 const active=await topology.m.rules.find({tenantId,registryId:fixture.camera.id,active:true,withdrawn:false}).lean();assert.equal(active.length,2);assert.equal(new Set(active.map(r=>r.geometryRevisionId)).size,1);
 receipt.c01.identity={tenantId,siteId:fixture.site.id,agentId:fixture.agent.id,registryId:fixture.camera.id,cameraId:fixture.camera.cameraId,geometryId:rules[0].geometryId,geometryRevisionId:active[0].geometryRevisionId,ruleIds:[queue,crowd],calibrationVersion:1};receipt.c01.savedDraft=saved.draft;receipt.c01.published=state.published;
 stage('C02-offline-worker-published-revision-remains-valid');const before=(await graph.worker.send('observe')).appliedCursor;assert.equal(before,'0');assert.equal((await read()).published.calibrationVersion,1);receipt.c01.offlineWorker={publishedVersion:1,localAppliedCursor:before,actualConfigurationReceived:false};
 stage('C01-registered-machine-HTTPS-compiled-snapshot');const fetched=await graph.worker.send('fetch');assert.equal(fetched.localAppliedCursor,'0');receipt.c01.receivedUnapplied=fetched;
 stage('C01-explicit-local-AI-application-native-signed-receipt');const applied=await graph.worker.send('apply'),projection=applied.projection;assert.equal(projection.calibrationVersion,1);assert.equal(new Set(projection.rules.map(r=>r.geometryId)).size,1);assert.deepEqual(projection.rules.map(r=>r.ruleId).sort(),[queue,crowd].sort());
 receipt.c01.applied=applied;let native;for(let i=0;i<100;i++){native=await graph.telemetry.projection.read(tenantId,fixture.camera.id);if(native?.projectionSeq===projection.projectionSeq)break;await new Promise(resolve=>setTimeout(resolve,50));}assert.equal(native?.projectionSeq,projection.projectionSeq,'native projection delivery acknowledged');receipt.c01.nativeAnalyticsProjection=native;
 stage('C01-connected-prefix-complete-O1-and-report-not-yet-run');receipt.c01.connectedPrefixComplete=true;save();return receipt.c01;
}
module.exports={run,payload};

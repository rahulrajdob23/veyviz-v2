const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {MongoClient}=require('mongodb');
const root=process.cwd(),dir=path.resolve(__dirname,'../drawing'),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const {toTopologySyncCameraCalibration}=require(path.join(root,'services/topology/dist/services/topology-sync.utils'));
const normalize=x=>JSON.parse(JSON.stringify(x));
const names=['drawing-d10-d11-2026-10-03T03-08-33.916Z-d6a87c15-e6f6-469f-ab73-af05baee1e73','drawing-d10-d11-2026-10-03T03-09-26.240Z-5bbbed0b-6b58-4110-89b5-cda350d77579'];
(async()=>{
 for(let i=0;i<names.length;i++){
  const id=i?'D11':'D10',file=names[i]+'.json',bytes=fs.readFileSync(path.join(dir,file)),run=JSON.parse(bytes),variant=JSON.parse(fs.readFileSync(path.join(dir,names[i]+'-'+id+'.json')));
  assert.equal(run.completed,true);assert.equal(run.browserExit,0);assert.equal(run.nativePinAudit.ok,true);assert.equal(run.pins.length,67);assert.equal(run.nativePinAudit.checked.length,67);
  for(const pin of run.pins){assert.equal(sha(fs.readFileSync(pin.source)),pin.sourceSha,pin.source);assert.equal(sha(fs.readFileSync(pin.dist)),pin.distSha,pin.dist);}
  for(const [file,expected]of Object.entries(run.hashes.web))assert.equal(sha(fs.readFileSync(path.join(root,'apps/web',file))),expected,file);
  assert.equal(fs.readFileSync('apps/web/.next/BUILD_ID','utf8').trim(),run.buildId);
  const expected=i?variant.coldAfterDraft:variant.owner;
  if(i){assert.equal(variant.settingsOpenedInNewTab,true);assert.equal(variant.settingsTabCount,2);assert.equal(variant.finalContextPageCount,1);assert.deepEqual(variant.navigationDialogs,[]);assert.equal(variant.selectedAlertType,'');assert.equal(variant.originalNameAfterReturn,'D11 recoverable count-only draft');assert.deepEqual(variant.before.draft,run.initialDraft);assert.deepEqual(variant.afterCreate.draft,run.initialDraft);assert.equal(expected.draft.entranceLines[0].name,variant.originalNameAfterReturn);assert(!expected.draft.entranceLines[0].rule.alertTypeKey);}
  else{assert.equal(variant.passedBehavior,true);for(const k of ['mappingBlockedDuringLoad','mappingBlockedAfterFailure','publicationBlockedDuringLoad','publicationBlockedAfterFailure','publicationEnabledAfterRetry'])assert.equal(variant[k],true,k);assert.deepEqual(variant.responses.map(x=>x.status),[403,200]);assert.deepEqual(variant.writes,[]);assert.equal(variant.unsavedValueAfterRetry,'D10 retained unsaved rule');assert.deepEqual(expected.draft,run.initialDraft);}
  const conn=new MongoClient('mongodb://127.0.0.1:51469');let whole;
  try{
   await conn.connect();const db=conn.db(run.dbName),rows={};
   for(const {name}of await db.listCollections().toArray())rows[name]=await db.collection(name).find({tenantId:run.tenantId}).sort({_id:1}).toArray();
   const drafts=rows.camera_calibrations.filter(x=>x.status==='draft'),published=rows.camera_calibrations.filter(x=>x.status==='published');
   assert.equal(drafts.length,expected.counts.drafts);assert.equal(published.length,0);assert.equal(rows.camera_calibration_frames.length,expected.counts.frames);assert.equal(rows.topology_sync_events.length,expected.counts.events);
   assert.deepEqual(normalize(toTopologySyncCameraCalibration(drafts[0])),expected.draft);
   const types=rows.alert_types.map(x=>({key:x.key,label:x.label,enabled:x.enabled,category:x.category,defaultSeverity:x.defaultSeverity,notifications:x.notifications}));
   assert.deepEqual(normalize(types),expected.alertTypes);whole=rows;
  }finally{await conn.close();}
  const proof={status:'passed',capturedAt:new Date().toISOString(),family:id,receipt:file,receiptSha256:sha(bytes),nativePairs:67,webPaths:Object.keys(run.hashes.web).length,buildId:run.buildId,wholeColdSha256:sha(JSON.stringify(whole)),wholeCold:whole,qualification:'Root new independent Mongo connection; full saved calibration owner projection compared exactly, taxonomy/counts verified, raw whole collection custody retained. Product browser used real owner routes. Synthetic initial identity/frame inputs and local HTTP transport remain declared; no physical handset, staging deployment or full-stack claim.'};
  fs.writeFileSync(path.join(__dirname,id+'-final-independent-verification.json'),JSON.stringify(proof,null,2));console.log(JSON.stringify({family:id,status:proof.status,nativePairs:67,wholeColdSha256:proof.wholeColdSha256}));
 }
})().catch(e=>{console.error(e.stack);process.exitCode=1;});

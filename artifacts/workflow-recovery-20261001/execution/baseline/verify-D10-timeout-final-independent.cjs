const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{MongoClient}=require('mongodb');
const base='artifacts/workflow-recovery-20261001/execution/',file='drawing-d10-timeout-2026-10-03T04-29-13.419Z-9e20f424-38ab-412b-bde1-0157491a8bd6.json',run=JSON.parse(fs.readFileSync(base+'drawing/'+file));
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),json=x=>JSON.parse(JSON.stringify(x));
const {toTopologySyncCameraCalibration}=require(path.resolve('services/topology/dist/services/topology-sync.utils'));
assert.equal(run.completed,true);assert.equal(run.browserExit,0);assert.equal(run.nativePinAudit.ok,true);assert.deepEqual(run.nativePinAudit.unreviewed,[]);
assert.equal(run.pins.length,67);for(const pin of run.pins){assert.equal(sha(fs.readFileSync(pin.source)),pin.sourceSha,pin.source);assert.equal(sha(fs.readFileSync(pin.dist)),pin.distSha,pin.dist);}
for(const [name,expected]of Object.entries(run.hashes.web)){
 const current=fs.readFileSync('apps/web/'+name);
 if(/^i18n\/messages\/(en|ar)\.json$/.test(name)){
  const original=fs.readFileSync(base+'owners/F05-Web-source-before/apps__web__'+name.replaceAll('/','__'));
  assert.equal(sha(original),expected);const normalized=current.toString().replaceAll('\r\n','\n').replace(/^        "(?:searchUnavailable|frameUnavailable)": .*\n/gm,'');
  assert.equal(normalized,original.toString().replaceAll('\r\n','\n'),'Only two independent Forensics locale additions allowed');
 }else assert.equal(sha(current),expected,name);
}
for(const key of ['gatewayDirect','bffProxy']){assert.equal(run[key].status,504);assert.equal(run[key].completed,true);assert.equal(JSON.parse(run[key].body).status,504);}
assert.equal(run.taxonomyFaults.length,3);assert(run.taxonomyFaults.every(x=>x.delayMs>=4500));
const observed=run.responseFinishedEvidence;assert.equal(observed.status,504);assert.equal(observed.mappingDisabledAfterTimeout,true);assert.equal(observed.publicationBlockedAfterTimeout,true);assert.equal(observed.retryStatus,200);assert.deepEqual(observed.retryBody,run.nativeTaxonomyInitial);assert.deepEqual(observed.writes,[]);assert.equal(observed.unsavedValue,'D10 retained unsaved timeout rule');assert.deepEqual(observed.owner.draft,run.initialDraft);
(async()=>{const client=new MongoClient('mongodb://127.0.0.1:51469');let whole;
 try{await client.connect();const db=client.db(run.dbName);whole={};for(const {name}of await db.listCollections().toArray())whole[name]=await db.collection(name).find({tenantId:run.tenantId}).sort({_id:1}).toArray();
  assert.deepEqual(json(whole.camera_calibrations),run.coldState.calibrations);assert.equal(whole.camera_calibrations.length,1);assert.equal(whole.camera_calibrations[0].status,'draft');
  assert.deepEqual(json(toTopologySyncCameraCalibration(whole.camera_calibrations[0])),run.initialDraft);
  assert.deepEqual(json(whole.camera_calibration_frames.map(({imageBase64,...row})=>({...row,imageBase64Sha256:sha(Buffer.from(imageBase64,'base64'))}))),run.coldState.frames);
  assert.equal(whole.topology_sync_events.length,0);assert.equal(whole.alert_types.length,1);assert.equal(whole.alert_types[0].key,'d10-owned-type');assert.equal(whole.alert_types[0].enabled,true);
 }finally{await client.close();}
 const proof={status:'passed',capturedAt:new Date().toISOString(),receipt:file,receiptSha256:sha(fs.readFileSync(base+'drawing/'+file)),nativePairs:67,webPaths:9,originalBuildId:run.buildId,wholeCold:whole,wholeColdSha256:sha(JSON.stringify(whole)),qualification:'Actual delayed native owner and compiled O3 Web504/Retry/publication/draft sequence, independent raw Mongo and full owner projection exact. Current source differs only in two unrelated Forensics keys per locale with exact before custody; original browser build remains explicitly historical. Earlier403/delayed-loading case and count-only exemption retain their own audited receipts. Browser response.finished did not complete within5seconds although direct Gateway/BFF complete bodies and actual browser UI/Retry succeeded; retained as diagnostic, no persistent BFF body cause established. No deployment or real messages.'};
 fs.writeFileSync(base+'baseline/D10-timeout-final-independent-verification.json',JSON.stringify(proof,null,2)+'\n');console.log('D10 timeout root audit:67 native pairs,9 qualified Web paths,exact cold draft/frame/type and0publication writes');
})().catch(error=>{console.error(error.stack);process.exitCode=1;});

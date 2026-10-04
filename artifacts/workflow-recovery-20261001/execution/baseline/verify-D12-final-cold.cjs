require('reflect-metadata');
const fs=require('fs'),assert=require('assert/strict'),crypto=require('crypto'),{MongoClient}=require('mongodb');
const {toTopologySyncCameraCalibration}=require('../../../../services/topology/dist/services/topology-sync.utils');
const dir='artifacts/workflow-recovery-20261001/execution/drawing/';
const prefixes=['drawing-d12-d13-2026-10-03T06-14-06.244Z-02959255-acae-4387-8774-4c0d52324597','drawing-d12-d13-2026-10-03T06-15-06.586Z-d65fe723-c92f-45e6-bdde-b2a43a57e51c','drawing-d12-d13-2026-10-03T06-15-49.820Z-10c8bf6e-c732-402d-995f-faca8fa772a3','drawing-d12-d13-2026-10-03T06-18-16.160Z-e2bc501a-158b-49bf-8b27-c10033185c00'];
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),normalize=x=>JSON.parse(JSON.stringify(x));
(async()=>{
 const client=await MongoClient.connect('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal'),audits=[];
 try{for(const prefix of prefixes){
  const artifact=dir+prefix+'.json',main=JSON.parse(fs.readFileSync(artifact)),proof=JSON.parse(fs.readFileSync(dir+prefix+'-D12.json'));
  assert(main.completed);assert(main.nativePinAudit.ok);assert.equal(main.nativePinAudit.unreviewed.length,0);assert(proof.invalidKeyVisible);assert.equal(proof.publishOutcome.status,400);assert.equal(proof.saveRefusal.status,400);
  assert.deepEqual(proof.before.draft,proof.afterRefusal.draft);assert.deepEqual(proof.before.counts,proof.afterRefusal.counts);assert.equal(proof.afterRecovery.published,null);
  assert.deepEqual(proof.summaryChecks,{category:'Suspicious',severity:'High',channels:['WhatsApp','Email'],recipientValuesNotShown:true});
  for(const pin of main.pins){assert.equal(sha(fs.readFileSync(pin.source)),pin.sourceSha);assert.equal(sha(fs.readFileSync(pin.dist)),pin.distSha);}
  const db=client.db(main.dbName),scope={tenantId:main.tenantId},draft=await db.collection('camera_calibrations').findOne({...scope,status:'draft'});
  assert.deepEqual(normalize(toTopologySyncCameraCalibration(draft)),proof.afterRecovery.draft);
  assert.equal(draft.entranceLines.find(x=>x.rule?.ruleId==='independent-line').rule.alertTypeKey,proof.remappedTo);
  const counts={drafts:await db.collection('camera_calibrations').countDocuments({...scope,status:'draft'}),published:await db.collection('camera_calibrations').countDocuments({...scope,status:'published'}),frames:await db.collection('camera_calibration_frames').countDocuments(scope),events:await db.collection('topology_sync_events').countDocuments(scope)};assert.deepEqual(counts,proof.afterRecovery.counts);
  audits.push({variant:proof.variant,artifact,artifactSha256:sha(fs.readFileSync(artifact)),sidecarSha256:sha(fs.readFileSync(dir+prefix+'-D12.json')),nativePairs:main.pins.length,wholeOwnerDtoIndependentColdEqual:true,wholeRawDraftSha256:sha(JSON.stringify(normalize(draft))),counts,remappedTo:proof.remappedTo});
 }}finally{await client.close();}
 const output={capturedAt:new Date().toISOString(),completeLocalD12:true,audits,limits:'Historical invalid saved mappings are declared synthetic fixtures; native lifecycle fences already prevent creating new orphans. Actual owner/browser denial, visible invalid key/reason, remap and summary plus independent cold reads. No staging deployment.'};
 fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/D12-final-independent-verification.json',JSON.stringify(output,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({completeLocalD12:true,variants:audits.map(x=>x.variant),nativePairs:audits.map(x=>x.nativePairs)}));
})().catch(error=>{console.error(error.message);process.exitCode=1;});

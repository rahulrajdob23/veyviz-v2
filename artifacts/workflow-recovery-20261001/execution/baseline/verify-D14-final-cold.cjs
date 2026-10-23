require('reflect-metadata');
const fs=require('fs'),assert=require('assert/strict'),crypto=require('crypto'),{MongoClient}=require('mongodb');
const {toTopologySyncCameraCalibration}=require('../../../../services/topology/dist/services/topology-sync.utils');
const base='artifacts/workflow-recovery-20261001/execution/drawing/drawing-d14-2026-10-03T07-14-55.709Z-c3df8470-62b0-4896-a56a-dc636c852c74';
const main=JSON.parse(fs.readFileSync(base+'.json')),proof=JSON.parse(fs.readFileSync(base+'-D14-browser.json'));
const sha=value=>crypto.createHash('sha256').update(value).digest('hex'),json=value=>JSON.parse(JSON.stringify(value));
(async()=>{
 assert(main.completed);assert.equal(main.browserExit,0);assert(main.nativePinAudit.ok);assert.equal(main.nativePinAudit.unreviewed.length,0);assert(Object.values(proof.assertions).every(value=>value===true));
 assert.equal(proof.afterSave.gate.status,200);assert.equal(proof.afterPublish.gate.status,201);assert.equal(proof.rejectedPublish.response.status,400);
 assert.deepEqual(proof.rejectedPublish.beforeRelease.rawPublished,proof.final.cameraA.rawPublished);
 for(const pin of main.pins){assert.equal(sha(fs.readFileSync(pin.source)),pin.sourceSha);assert.equal(sha(fs.readFileSync(pin.dist)),pin.distSha);}
 assert.equal(fs.readFileSync('apps/web/.next/BUILD_ID','utf8').trim(),main.buildId);
 const adjacentArtifact='artifacts/workflow-recovery-20261001/execution/drawing/two-editor-conflict-2026-10-03T07-19-50.143Z-8482b8bc-7931-426d-971e-53684ba7cf19.json',adjacent=JSON.parse(fs.readFileSync(adjacentArtifact));assert(adjacent.completed);
 const client=await MongoClient.connect('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal');
 try{
  const db=client.db(main.dbName),scope={tenantId:main.tenantId},rows=await db.collection('camera_calibrations').find(scope).sort({id:1}).toArray();
  for(const [index,key] of ['cameraA','cameraB'].entries()){
   const cameraRows=rows.filter(row=>row.registryId===proof.cameraIds[index]),draft=cameraRows.find(row=>row.status==='draft'),published=cameraRows.find(row=>row.status==='published');
   assert.deepEqual(json(draft?toTopologySyncCameraCalibration(draft):null),proof.final[key].draft);
   assert.deepEqual(json(published?toTopologySyncCameraCalibration(published):null),proof.final[key].published);
   assert.deepEqual(json(published??null),proof.final[key].rawPublished);
  }
  const counts={drafts:await db.collection('camera_calibrations').countDocuments({...scope,status:'draft'}),published:await db.collection('camera_calibrations').countDocuments({...scope,status:'published'}),frames:await db.collection('camera_calibration_frames').countDocuments(scope),events:await db.collection('topology_sync_events').countDocuments(scope)};assert.deepEqual(counts,proof.final.cameraA.counts);assert.deepEqual(counts,proof.final.cameraB.counts);
  const output={capturedAt:new Date().toISOString(),completeLocalD14:true,artifact:base+'.json',artifactSha256:sha(fs.readFileSync(base+'.json')),browserArtifactSha256:sha(fs.readFileSync(base+'-D14-browser.json')),adjacentArtifact,adjacentSha256:sha(fs.readFileSync(adjacentArtifact)),nativePairs:main.pins.length,buildId:main.buildId,wholeBothCameraOwnerDtoColdEqual:true,wholeRawPublishedColdEqual:true,wholeRawRowsSha256:sha(JSON.stringify(json(rows))),counts,limits:'Synthetic initial camera/frame/human input; actual native owner responses, delayed real completed HTTP delivery, compiled browser and independent cold Mongo. Complete literal D14 and existing stale two-editor regression; no staging deployment.'};
  fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/D14-final-independent-verification.json',JSON.stringify(output,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({completeLocalD14:true,nativePairs:main.pins.length,counts,buildId:main.buildId}));
 }finally{await client.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});

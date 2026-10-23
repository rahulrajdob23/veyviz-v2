const fs=require('fs'),assert=require('assert/strict'),crypto=require('crypto'),{MongoClient}=require('mongodb');
const artifact='artifacts/workflow-recovery-20261001/execution/drawing/drawing-d14-2026-10-03T06-53-34.551Z-96b3897a-6108-41d3-9e48-f57f1d206672.json';
const receipt=JSON.parse(fs.readFileSync(artifact)),sha=value=>crypto.createHash('sha256').update(value).digest('hex'),json=value=>JSON.parse(JSON.stringify(value));
(async()=>{
 assert.equal(receipt.completed,false);assert.equal(receipt.browserExit,1);assert(receipt.nativePinAudit.ok);assert.equal(receipt.nativePinAudit.unreviewed.length,0);
 for(const pin of receipt.pins){assert.equal(sha(fs.readFileSync(pin.source)),pin.sourceSha);assert.equal(sha(fs.readFileSync(pin.dist)),pin.distSha);}
 assert.equal(fs.readFileSync('apps/web/.next/BUILD_ID','utf8').trim(),receipt.buildId);
 const client=await MongoClient.connect('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal');
 try{
  const db=client.db(receipt.dbName),scope={tenantId:receipt.tenantId,registryId:'coordinate-camera-a'};
  const calibrations=json(await db.collection('camera_calibrations').find(scope).toArray());assert.deepEqual(calibrations,receipt.failureColdState.calibrations);
  const frames=json((await db.collection('camera_calibration_frames').find(scope).toArray()).map(({imageBase64,...row})=>({...row,imageBase64Sha256:sha(Buffer.from(imageBase64,'base64'))})));assert.deepEqual(frames,receipt.failureColdState.frames);
  assert.equal(calibrations.filter(row=>row.status==='published').length,1);assert.equal(calibrations.filter(row=>row.status==='draft').length,1);
  const proof={capturedAt:new Date().toISOString(),artifact,artifactSha256:sha(fs.readFileSync(artifact)),nativePairs:receipt.pins.length,buildId:receipt.buildId,wholeCameraAColdEqual:true,calibrations:calibrations.length,frames:frames.length,wholeSha256:sha(JSON.stringify({calibrations,frames})),qualification:'Actual D14 before failure remains open. Independent cold custody of camera A confirms durable save/publication and refused publication state. Browser camera-switch failure is evidenced by its retained trace, not established by this database read.'};
  fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/D14-before-independent-cold.json',JSON.stringify(proof,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(proof));
 }finally{await client.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});

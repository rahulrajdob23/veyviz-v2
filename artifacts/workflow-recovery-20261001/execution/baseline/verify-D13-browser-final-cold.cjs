const fs=require('fs'),assert=require('assert/strict'),crypto=require('crypto'),{MongoClient}=require('mongodb');
const base='artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T06-08-29.080Z-f7903f95-4c25-433a-b84a-1c6a890cf94f';
const main=JSON.parse(fs.readFileSync(base+'.json')),proof=JSON.parse(fs.readFileSync(base+'-D13.json'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
(async()=>{
 assert(main.completed);assert(main.nativePinAudit.ok);assert.equal(main.nativePinAudit.unreviewed.length,0);
 assert.equal(proof.untouchedPublishStatus,201);assert.equal(proof.editedDraftSave.status,200);assert.equal(proof.editedPublishOutcome.status,400);assert(proof.blockedByOwner);assert(!proof.blockedByClient);
 assert(proof.editedDraftHasNoType);assert(proof.countsUnchanged);assert.deepEqual(proof.rawPublishedBefore,proof.rawPublishedAfter);assert.deepEqual(proof.afterUntouched.published,proof.afterEditedAttempt.published);
 for(const pin of main.pins){assert.equal(sha(fs.readFileSync(pin.source)),pin.sourceSha);assert.equal(sha(fs.readFileSync(pin.dist)),pin.distSha);}
 assert.equal(fs.readFileSync('apps/web/.next/BUILD_ID','utf8').trim(),main.webCompatibility.currentBuildId);
 const client=await MongoClient.connect('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal');
 try{
  const db=client.db(main.dbName),scope={tenantId:main.tenantId};
  const published=JSON.parse(JSON.stringify(await db.collection('camera_calibrations').findOne({...scope,id:proof.rawPublishedAfter.id})));assert.deepEqual(published,proof.rawPublishedAfter);
  const draft=await db.collection('camera_calibrations').findOne({...scope,status:'draft'});assert(draft.legacyAlertRuleIds.includes('independent-line'));assert.equal(draft.entranceLines.find(x=>x.rule?.ruleId==='independent-line').rule.alertTypeKey,null);
  const counts={drafts:await db.collection('camera_calibrations').countDocuments({...scope,status:'draft'}),published:await db.collection('camera_calibrations').countDocuments({...scope,status:'published'}),frames:await db.collection('camera_calibration_frames').countDocuments(scope),events:await db.collection('topology_sync_events').countDocuments(scope)};assert.deepEqual(counts,proof.afterEditedAttempt.counts);
  const output={capturedAt:new Date().toISOString(),artifact:base+'.json',artifactSha256:sha(fs.readFileSync(base+'.json')),browserArtifactSha256:sha(fs.readFileSync(base+'-D13.json')),nativePairs:main.pins.length,buildId:main.webCompatibility.currentBuildId,wholePublishedRowIndependentColdEqual:true,counts,savedDraftTypeNull:true,legacyRequirementRetained:true,nativeCompanion:'baseline/D13-unmapped-publish-independent-cold.json',limits:'Complete literal D13 local sequence combined with actual native untouched/unmapped condition/new/count-only controls. Synthetic initial historical rows and human identity seams; no staging deployment or physical inference claim.'};
  fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/D13-final-independent-verification.json',JSON.stringify(output,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(output));
 }finally{await client.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});

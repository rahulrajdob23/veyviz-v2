const fs=require('fs'),assert=require('assert/strict'),crypto=require('crypto'),{MongoClient}=require('mongodb');
const artifact='artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T05-52-28.522Z-40607a3a-27a7-4340-b90f-c24f471308bc.json';
const receipt=JSON.parse(fs.readFileSync(artifact));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
(async()=>{
  assert(receipt.completed);assert(receipt.nativePinAudit.ok);assert.equal(receipt.nativePinAudit.unreviewed.length,0);
  assert.equal(receipt.actualOwnerRequests.find(x=>x.label==='publish untouched historical unmapped restricted-zone calibration').status,201);
  assert.equal(receipt.actualLegacyPublish.data.status,'published');
  assert.equal(receipt.unmappedAdvancedCriteriaRefusal.status,400);
  assert.equal(receipt.actualOwnerRequests.find(x=>x.label==='activate supported unmapped count-zone criteria exemption').status,201);
  assert.equal(receipt.unmappedCountZoneActivation.data.active,true);
  assert.equal(receipt.mismatchedTaxonomyRefusal.status,409);
  assert.equal(receipt.unmappedAdvancedPublishRefusal.status,400);
  assert.match(receipt.unmappedAdvancedPublishRefusal.body.detail,/Alert Type is required/);
  assert.deepEqual(receipt.coldBeforeAndAfterUnmappedAdvancedPublish.before,receipt.coldBeforeAndAfterUnmappedAdvancedPublish.after);
  const client=await MongoClient.connect('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal');
  try{
    const db=client.db(receipt.dbName),scope={tenantId:receipt.tenantId};
    const actual={calibrations:await db.collection('camera_calibrations').find({...scope,registryId:receipt.initialDraft.registryId}).sort({id:1}).toArray(),criteria:await db.collection('ai_rule_criteria').find({...scope,registryId:receipt.initialDraft.registryId}).sort({id:1}).toArray(),events:await db.collection('topology_sync_events').find(scope).sort({id:1}).toArray()};
    const normalized=JSON.parse(JSON.stringify(actual));
    assert.deepEqual(normalized,receipt.coldBeforeAndAfterUnmappedAdvancedPublish.after);
    assert.equal(normalized.criteria.length,1);assert.equal(normalized.criteria[0].criteria.intent,'count_zone');assert.equal(normalized.criteria[0].criteria.alertTypeKey,undefined);
    assert.equal(normalized.calibrations.filter(x=>x.status==='published').length,1);
    const draft=normalized.calibrations.find(x=>x.status==='draft');assert(draft.legacyAlertRuleIds.includes('condition-only-rule'));
    const proof={capturedAt:new Date().toISOString(),artifact,artifactSha256:sha(fs.readFileSync(artifact)),independentColdWholeRowsEqual:true,counts:Object.fromEntries(Object.entries(actual).map(([k,v])=>[k,v.length])),wholeSha256:sha(JSON.stringify(normalized)),limits:'Native compatibility, condition-only and new unmapped advanced save/publish refusal; browser clear/remap and complete D13 pending.'};
    fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/D13-unmapped-publish-independent-cold.json',JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify(proof));
  }finally{await client.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});

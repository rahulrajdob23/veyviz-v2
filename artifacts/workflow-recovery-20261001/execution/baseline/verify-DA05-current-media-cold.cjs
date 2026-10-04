const fs=require('fs'),assert=require('assert/strict'),crypto=require('crypto'),{MongoClient}=require('mongodb');
const artifact='artifacts/workflow-recovery-20261001/execution/analytics/DA05-media-linked-read-ready-after-native-2026-10-03T06-01-14.339Z-709d5338-6e27-4bfc-a517-7b5314450135.json';
const receipt=JSON.parse(fs.readFileSync(artifact)),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
(async()=>{
 assert(receipt.checks.every(x=>x.passed));assert(receipt.da05Media.completed);assert.equal(receipt.da05Media.productResponsesFulfilled,0);
 for(const pair of receipt.pins.pairs){assert.equal(sha(fs.readFileSync(pair.source)),pair.sourceSha256);assert.equal(sha(fs.readFileSync(pair.dist)),pair.distSha256);}
 for(const pin of receipt.webPins.records)assert.equal(sha(fs.readFileSync(pin.path)),pin.sha256);
 const client=await MongoClient.connect('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal');
 try{
  const db=client.db(receipt.dbName),scope={tenantId:receipt.tenantId},actual={};
  for(const [name,collection,sort] of [['sources','alerts',{ts:1,id:1}],['incidents','alert_incidents',{firstSeenAt:1,id:1}],['history','perimeter_events',{ts:1,sourceEventId:1}],['journal','alerts_incident_journal',{revision:1}],['daily','alerts_daily',{}]])actual[name]=await db.collection(collection).find(scope).sort(sort).toArray();
  const normalized=JSON.parse(JSON.stringify(actual));assert.deepEqual(normalized,receipt.finalNative);
  const mediaRows=JSON.parse(JSON.stringify(await db.collection('alerts').find({tenantId:receipt.tenantId+'-M'}).sort({id:1}).toArray()));assert.deepEqual(mediaRows,receipt.mediaRowsBeforeBrowser);assert.deepEqual(mediaRows,receipt.finalMediaRows);
  const proof={capturedAt:new Date().toISOString(),artifact,artifactSha256:sha(fs.readFileSync(artifact)),nativePairs:receipt.pins.pairs.length,webRecords:receipt.webPins.records.length,nativeChecks:receipt.checks.length,wholeIndependentColdEqual:true,counts:Object.fromEntries(Object.entries(actual).map(([k,v])=>[k,v.length])),mediaCount:mediaRows.length,wholeSha256:sha(JSON.stringify({normalized,mediaRows})),limits:'Controlled external object transport; actual native owners and compiled browser. Complete DA05 oracle mapping and DA08 destination workflows require separate assessment.'};
  fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/DA05-current-media-root-independent-cold.json',JSON.stringify(proof,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(proof));
 }finally{await client.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});

const fs=require('fs'),assert=require('assert/strict'),crypto=require('crypto'),{MongoClient}=require('mongodb');
const dir='artifacts/workflow-recovery-20261001/execution/analytics/';
const artifacts=['DA05-owner-arrival-route-refresh-fixed-port-native-authority-2026-10-03T07-26-32.647Z-ae09dd7d-1eb0-481d-a669-850f4e67dd56.json','DA05-owner-canonical-arrival-after-native-authority-2026-10-03T07-13-55.845Z-7f134be6-5743-4bd9-8a6b-45f52e7356bc.json'];
const sha=value=>crypto.createHash('sha256').update(value).digest('hex'),json=value=>JSON.parse(JSON.stringify(value));
(async()=>{
 const client=await MongoClient.connect('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal'),audits=[];
 try{for(const artifact of artifacts){
  const r=JSON.parse(fs.readFileSync(dir+artifact));assert(r.checks.every(check=>check.passed));
  for(const pair of r.pins.pairs){assert.equal(sha(fs.readFileSync(pair.source)),pair.sourceSha256);assert.equal(sha(fs.readFileSync(pair.dist)),pair.distSha256);}
  const db=client.db(r.dbName),read=async(collection,sort,tenant)=>json(await db.collection(collection).find({tenantId:tenant}).sort(sort).toArray()),a={},m={};
  for(const [key,collection,sort] of [['sources','alerts',{ts:1,id:1}],['incidents','alert_incidents',{firstSeenAt:1,id:1}],['history','perimeter_events',{ts:1,sourceEventId:1}],['journal','alerts_incident_journal',{revision:1}],['daily','alerts_daily',{}]])a[key]=await read(collection,sort,r.tenantId);
  assert.deepEqual(a,r.finalNative);
  for(const [key,collection,sort] of [['alerts','alerts',{id:1}],['incidents','alert_incidents',{id:1}],['journal','alerts_incident_journal',{incidentId:1,revision:1}],['changes','alerts_incident_changes',{sequence:1}],['daily','alerts_daily',{cameraId:1}]])m[key]=await read(collection,sort,r.tenantId+'-M');
  assert.deepEqual(m,r.finalMediaNative??r.canonicalArrival.after);assert.deepEqual(m.alerts,r.arrivalScopeCold);
  if(r.da05ArrivalUi){
   assert(r.da05ArrivalUi.completed);assert.equal(r.da05ArrivalUi.productResponsesFulfilled,0);assert.deepEqual(r.da05ArrivalUi.variants.map(v=>v.locale),['en','ar']);
   for(const pin of r.webPins.records)assert.equal(sha(fs.readFileSync(pin.path)),pin.sha256);
   for(const variant of r.da05ArrivalUi.variants){assert.equal(variant.beforeActualSavedLink,variant.afterActualSavedLink);assert.equal(variant.initialSnapshotControls,0);assert.equal(variant.initialClipControls,0);assert.equal(variant.ownerProcessingClaimed,false);}
  }
  audits.push({artifact:dir+artifact,artifactSha256:sha(fs.readFileSync(dir+artifact)),checks:r.checks.length,nativePairs:r.pins.pairs.length,webRecords:r.webPins?.records.length??0,wholeNativeAndMediaColdEqual:true,counts:Object.fromEntries(Object.entries(m).map(([key,rows])=>[key,rows.length])),wholeSha256:sha(JSON.stringify({a,m}))});
 }}finally{await client.close();}
 const output={capturedAt:new Date().toISOString(),audits,qualification:'Current native canonical and EN/AR route-refresh complete actual evidence, guarded source/build and independent whole owner collections. Initial absent references remain unavailable; no authoritative Processing enum or remote-provider claim. Earlier readable long-name/value/limit/history-retry/private-media variants retain their separate revision-qualified receipts.'};
 fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/DA05-arrival-final-independent-verification.json',JSON.stringify(output,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({audits:audits.map(a=>({checks:a.checks,nativePairs:a.nativePairs,wholeColdEqual:a.wholeNativeAndMediaColdEqual}))}));
})().catch(error=>{console.error(error.message);process.exitCode=1;});

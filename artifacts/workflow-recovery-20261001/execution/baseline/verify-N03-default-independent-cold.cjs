require('reflect-metadata');
const fs=require('fs'),assert=require('assert/strict'),crypto=require('crypto'),mongoose=require('mongoose');
const {DeliveryOutboxService}=require('../../../../services/alerts/dist/services/delivery-outbox.service');
const {DeliveryJobSchema}=require('../../../../services/alerts/dist/models/delivery-job.model');
const {DeliveryAttemptSchema}=require('../../../../services/alerts/dist/models/delivery-attempt.model');
const artifact='artifacts/workflow-recovery-20261001/execution/notifications-ui/N03-native-default-attempt-bound-2026-10-03T06-19-17.707Z-56bd9847-053c-4997-8d8c-bc1f51e2cfcc.json';
const receipt=JSON.parse(fs.readFileSync(artifact)),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),normalize=x=>JSON.parse(JSON.stringify(x));
(async()=>{
 assert(receipt.completed);assert.equal(receipt.requests.length,23);for(const pin of receipt.pins){assert.equal(sha(fs.readFileSync(pin.source)),pin.sourceSha256);assert.equal(sha(fs.readFileSync(pin.dist)),pin.distSha256);}
 const conn=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:receipt.dbName}).asPromise();
 try{
  const jobs=conn.model('DeliveryJob',DeliveryJobSchema),attempts=conn.model('DeliveryAttempt',DeliveryAttemptSchema),scope={tenantId:receipt.tenantId};
  const raw={jobs:await jobs.find(scope).sort({sourceId:1}).lean(),attempts:await attempts.find(scope).sort({sourceId:1,attemptNumber:1}).lean()},actual=normalize(raw);assert.deepEqual(actual,receipt.cases.find(x=>x.independent).independent);assert.equal(actual.jobs.length,11);assert.equal(actual.attempts.length,23);
  for(const row of [...raw.jobs,...raw.attempts]){assert(row.createdAt instanceof Date);assert(row.updatedAt instanceof Date);assert(row.expiresAt instanceof Date);}
  const owner=new DeliveryOutboxService(jobs,attempts);try{for(const scenario of receipt.cases.filter(x=>x.fault)){assert.deepEqual(normalize(await owner.listForTenant({tenantId:receipt.tenantId,sourceId:'failure-'+scenario.fault})),scenario.publicRows);}}finally{owner.onModuleDestroy();}
  const proof={capturedAt:new Date().toISOString(),artifact,artifactSha256:sha(fs.readFileSync(artifact)),wholeJobsAndAttemptsIndependentColdEqual:true,publicOwnerAllElevenCasesEqual:true,properBsonDates:true,jobs:11,attempts:23,nativePairs:receipt.pins.length,wholeSha256:sha(JSON.stringify(actual)),limits:'Actual native public final states and complete durable rows, not compiled browser final-state/history acceptance. Capped loopback provider input only; no external messages.'};
  fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/N03-default-independent-cold.json',JSON.stringify(proof,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(proof));
 }finally{await conn.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});

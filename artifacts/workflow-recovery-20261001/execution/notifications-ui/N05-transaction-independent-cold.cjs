'use strict';
const assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const r=require('../lpr-effects/runtime.cjs');
const {DeliveryOutboxService}=r.product('alerts','services/delivery-outbox.service');
const {DeliveryJobSchema}=r.product('alerts','models/delivery-job.model');
const {DeliveryAttemptSchema}=r.product('alerts','models/delivery-attempt.model');
const evidenceName='N05-meta-callback-transaction-after-2026-10-03T00-14-11.985Z-f7596c70-a6c5-4ff3-960a-8e7c41d34d7c.json';
const evidence=JSON.parse(r.fs.readFileSync(r.path.join(__dirname,evidenceName)));
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bytes=file=>createHash('sha256').update(r.fs.readFileSync(r.path.join(r.root,file))).digest('hex');
async function main(){
  let conn,owner,error;const checks=[];const timer=setTimeout(()=>{console.error('Cold native fixture deadline');process.exit(1);},20000);timer.unref();
  try{
    assert.equal(evidence.completed,true);assert.equal(evidence.cleanupClosed,true);assert.deepEqual(evidence.sourcePins,evidence.finalPins);
    for(const[file,sha]of Object.entries(evidence.finalPins))assert.equal(bytes(file),sha,'Current proof bytes changed: '+file);
    conn=await r.connection(evidence.dbName);const jobs=conn.model('N05IndependentJob',DeliveryJobSchema),attempts=conn.model('N05IndependentAttempt',DeliveryAttemptSchema);
    owner=new DeliveryOutboxService(jobs,attempts);
    const snapshot=async()=>({jobs:await jobs.find().sort({_id:1}).lean(),attempts:await attempts.find().sort({_id:1}).lean()});
    const before=await snapshot();assert.equal(before.jobs.length,3);assert.equal(before.attempts.length,3);
    const expected=evidence.checks.find(x=>x.name==='Actual closed writer MongoClient refuses a batch safely without any durable fallback').actual.wholeColdRowsUnchanged;
    assert.equal(hash(before),expected);
    const a=await owner.listForTenant({tenantId:evidence.tenantId,sourceId:'forward-transitions'});
    const b=await owner.listForTenant({tenantId:evidence.tenantId+'-other',sourceId:'failure-recovery'});
    const retry=await owner.listForTenant({tenantId:evidence.tenantId+'-other',sourceId:'retry-race'});
    assert.equal(a.length,1);assert.equal(b.length,1);assert.equal(retry.length,1);
    assert.equal(a[0].state,'read');assert.equal(b[0].state,'read');assert.equal(retry[0].state,'queued');
    const row=before.jobs.find(x=>x.sourceId==='retry-race');assert.equal(row.providerMessageId,undefined);assert.ok(row.payload);assert.equal(row.attemptCount,1);
    assert.deepEqual(await snapshot(),before);checks.push({name:'Fresh-process native owner and whole raw rows retain committed/rejected/race/outage outcomes',passed:true,jobs:3,attempts:3,A:'read',B:'read',retry:'queued',wholeSha:expected,noWrites:true});
  }catch(e){error=r.safeError(e);error.message='Independent cold oracle failed';process.exitCode=1;}
  finally{if(owner)await owner.onModuleDestroy();if(conn)await conn.close();clearTimeout(timer);const capturedAt=new Date().toISOString(),file='N05-transaction-independent-cold-'+capturedAt.replaceAll(':','-')+'.json';const proof={capturedAt,completed:!error,sourceReceipt:evidenceName,sourceReceiptSha256:bytes(r.path.relative(r.root,r.path.join(__dirname,evidenceName))),dbName:evidence.dbName,checks,error,resourcesClosed:true,sourcePins:evidence.finalPins,runnerSha256:bytes(r.path.relative(r.root,__filename)),limitations:['Read-only fresh-process actual Mongo/native delivery owner; no callback/provider request, source mutation or external send.']};r.fs.writeFileSync(r.path.join(__dirname,file),JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify({artifact:file,completed:proof.completed,checks,error}));}
}
main().catch(e=>{console.error(r.safeError(e));process.exitCode=1;});

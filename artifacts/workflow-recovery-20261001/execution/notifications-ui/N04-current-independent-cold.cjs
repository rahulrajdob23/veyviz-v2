'use strict';
const assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const r=require('../lpr-effects/runtime.cjs');
const {DeliveryOutboxService}=r.product('alerts','services/delivery-outbox.service');
const {DeliveryJobSchema}=r.product('alerts','models/delivery-job.model');
const {DeliveryAttemptSchema}=r.product('alerts','models/delivery-attempt.model');
const sourceReceipt='N04-current-transaction-regression-2026-10-03T00-22-48.972Z-bbd4fafa-b518-4f0d-a23d-5b07cc3794b2.json';
const evidence=JSON.parse(r.fs.readFileSync(r.path.join(__dirname,sourceReceipt)));
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
async function main(){let conn,owner,failure;const checks=[];const timer=setTimeout(()=>{console.error('N04 cold deadline exceeded');process.exit(1);},20000);timer.unref();
  try{
    assert.equal(evidence.completed,true);assert.equal(evidence.cleanupClosed,true);assert.deepEqual(evidence.sourcePins,evidence.finalPins);
    for(const[file,sha]of Object.entries(evidence.finalPins))assert.equal(createHash('sha256').update(r.fs.readFileSync(r.path.join(r.root,file))).digest('hex'),sha,'Current bytes changed: '+file);
    conn=await r.connection(evidence.dbName);const jobs=conn.model('N04ColdJob',DeliveryJobSchema),attempts=conn.model('N04ColdAttempt',DeliveryAttemptSchema);owner=new DeliveryOutboxService(jobs,attempts);
    const snapshot=async()=>({jobs:await jobs.find().sort({_id:1}).lean(),attempts:await attempts.find().sort({_id:1}).lean()});const before=await snapshot();assert.equal(before.jobs.length,2);assert.equal(before.attempts.length,2);
    for(const[tenantId,sourceId]of[[evidence.tenantId,'forward-transitions'],[evidence.tenantId+'-other','failure-recovery']]){
      const proof=await owner.listForTenant({tenantId,sourceId});assert.equal(proof.length,1);assert.equal(proof[0].state,'read');
      const row=before.jobs.find(x=>x.tenantId===tenantId&&x.sourceId===sourceId);assert.ok(row);assert.equal(row.providerCallbackState,'read');assert.equal(row.providerCallbackAuthenticated,true);assert.equal(row.failureReason,undefined);assert.equal(row.failedAt,undefined);assert.equal(row.payload,undefined);
      assert.ok(row.providerMessageId);assert.ok(row.providerReadAt instanceof Date);assert.ok(row.providerDeliveredAt instanceof Date);assert.equal(row.attemptCount,1);assert.equal(before.attempts.filter(x=>String(x.deliveryJobId)===String(row._id)).length,1);
    }
    assert.deepEqual(await snapshot(),before);checks.push({name:'Fresh-process actual owner reads and raw forward truth remain exact with one attempt per job',passed:true,jobs:2,attempts:2,states:['read','read'],wholeSha:hash(before),noWrites:true});
  }catch(e){failure=r.safeError(e);failure.message='Independent N04 cold oracle failed';process.exitCode=1;}
  finally{if(owner)await owner.onModuleDestroy();if(conn)await conn.close();clearTimeout(timer);const capturedAt=new Date().toISOString(),file='N04-current-independent-cold-'+capturedAt.replaceAll(':','-')+'.json';const proof={capturedAt,completed:!failure,sourceReceipt,dbName:evidence.dbName,checks,failure,cleanupClosed:true,sourcePins:evidence.finalPins,runnerSha256:createHash('sha256').update(r.fs.readFileSync(__filename)).digest('hex'),limitations:['Fresh-process read-only native Mongo/outbox proof; no callback requests/provider attempts/data writes.']};r.fs.writeFileSync(r.path.join(__dirname,file),JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify({artifact:file,completed:proof.completed,checks,failure}));}
}
main().catch(e=>{console.error(r.safeError(e));process.exitCode=1;});

import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {ALERTS_OUTBOX_MODEL,AlertsOutboxStore,AlertsWorkflowOutboxSchema} from './alerts-outbox.store';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
describe('real owner defer and claim',()=>{
 let connection:Connection;const name=`i4_resolution_defer_${randomUUID().replaceAll('-','')}`;
 beforeAll(async()=>{if(!uri||!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');connection=await createConnection(uri,{dbName:name}).asPromise();
  await connection.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema).init();});
 afterAll(async()=>{if(connection){if(connection.name!==name||!/^i4_resolution_defer_[a-f0-9]{32}$/.test(name))throw new Error('fixture_cleanup_scope');
  await connection.dropDatabase();await connection.close();}});
 it('preserves pending work beyond the normal attempt budget and rejects a stale claim',async()=>{
  const model=connection.model(ALERTS_OUTBOX_MODEL),store=new AlertsOutboxStore(model as never),event='alerts.response-policy.ledger-verify.v1',start=Date.now();
  await model.create({tenantId:'tenant',eventType:event,aggregateId:'incident',payload:{factId:'fact'},status:'pending',nextAttemptAt:new Date(start),maxAttempts:8});
  let previous:string|undefined;
  for(let n=0;n<12;n++){
   const now=new Date(start+n*30000),rows=await store.claimDueByEventType(event,1,now);expect(rows).toHaveLength(1);const row=rows[0];
   if(previous){const stale=await store.deferClaim({...row,claimToken:previous},now);expect(stale.matchedCount).toBe(0);}
   previous=row.claimToken;expect((await store.deferClaim(row,now)).matchedCount).toBe(1);
  }
  const ready=await store.claimDueByEventType(event,1,new Date(start+12*30000));expect(ready).toHaveLength(1);
  expect(ready[0].attemptCount).toBe(1);expect((await store.markPublished(ready[0],new Date(start+12*30000))).modifiedCount).toBe(1);
  expect(await model.countDocuments({tenantId:'tenant',status:'published'})).toBe(1);
 });
});

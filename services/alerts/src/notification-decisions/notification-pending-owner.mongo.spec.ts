// Cloud-only isolated Mongo; fixture-created index is not runtime index admission.
import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from '../response-policy/response-policy.store';
import {occurrenceId,occurrencePolicyId,type Trigger} from './notification-decisions.contract';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL,MongoPendingNotificationOccurrences,MongoPendingConfiguredPolicyDecisions} from './notification-pending-owner';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('I4 bounded pending owner page (no deployment/index admission)',()=>{
  let connection:Connection;const dbName=`i4_pending_${randomUUID().replaceAll('-','')}`;
  beforeAll(async()=>{connection=await createConnection(uri!,{dbName}).asPromise();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();});
  afterAll(async()=>{if(connection.name!==dbName||!/^i4_pending_[a-f0-9]{32}$/.test(dbName))throw new Error('owned fixture identity changed');
    await connection.dropDatabase();await connection.close();});
  it('fails without the admitted index, then uses bounded indexed pages across tenants after a cold restart',async()=>{
    const rows=connection.model(RESPONSE_POLICY_MODEL);const first=new MongoPendingNotificationOccurrences(connection);
    await expect(first.page(null,32)).rejects.toThrow('notification_pending_index_unavailable');
    await rows.collection.createIndex(I4_PENDING_INDEX_KEYS,{name:I4_PENDING_INDEX,partialFilterExpression:I4_PENDING_INDEX_PARTIAL});
    for(let n=0;n<33;n++){
      const tenantId=n%2?'tenant-b':'tenant-a';const trigger:Trigger={version:1,tenantId,causalActionId:`action-${n}`,kind:'source_event',triggerEventId:`event-${n}`,registryIds:['camera-a']};
      await rows.create({tenantId,policyId:occurrencePolicyId(occurrenceId(trigger)),kind:'i4.intent',key:'head',data:{trigger,status:'collecting',nextAttemptAt:1}});
    }
    const page=await first.page(null,32);expect(page.triggers).toHaveLength(32);expect(page.next).not.toBeNull();
    const restarted=new MongoPendingNotificationOccurrences(connection);const tail=await restarted.page(page.next,32);expect(tail.triggers).toHaveLength(1);
    expect(new Set([...page.triggers,...tail.triggers].map(value=>value.causalActionId)).size).toBe(33);
    const plan=await rows.find({kind:'i4.intent',key:'head','data.status':'collecting','data.nextAttemptAt':{$lte:Date.now()}})
      .sort({'data.nextAttemptAt':1,_id:1}).hint(I4_PENDING_INDEX).limit(32).explain('executionStats');
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain('IXSCAN');expect(plan.executionStats.totalDocsExamined).toBeLessThanOrEqual(32);
  });
  it('pages pending policy continuations by the admitted index across restart and tenant boundaries',async()=>{
    const rows=connection.model(RESPONSE_POLICY_MODEL);await rows.deleteMany({});
    await rows.collection.createIndex(I4_PENDING_INDEX_KEYS,{name:I4_PENDING_INDEX,partialFilterExpression:I4_PENDING_INDEX_PARTIAL});
    for(let n=0;n<33;n++)await rows.create({tenantId:n%2?'tenant-b':'tenant-a',policyId:`i4-configured-detection:${n}`,kind:'i4.configured-policy-pending',key:`action-${n}`,data:{status:'pending',nextAttemptAt:1}});
    const first=await new MongoPendingConfiguredPolicyDecisions(connection).page(null,32);expect(first.items).toHaveLength(32);
    const next=await new MongoPendingConfiguredPolicyDecisions(connection).page(first.next,32);expect(next.items).toHaveLength(1);
    expect(new Set([...first.items,...next.items].map(item=>item.key)).size).toBe(33);
    const plan=await rows.find({kind:'i4.configured-policy-pending','data.status':'pending','data.nextAttemptAt':{$lte:Date.now()}})
      .sort({'data.nextAttemptAt':1,_id:1}).hint(I4_PENDING_INDEX).limit(32).explain('executionStats');
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain('IXSCAN');expect(plan.executionStats.totalDocsExamined).toBeLessThanOrEqual(32);
  });
  it('skips a malformed owner row without making it a trigger or starving later tenants',async()=>{
    const rows=connection.model(RESPONSE_POLICY_MODEL);await rows.deleteMany({});
    await rows.create({tenantId:'tenant-a',policyId:'bad',kind:'i4.intent',key:'head',data:{status:'collecting',nextAttemptAt:0,trigger:{tenantId:'tenant-b'}}});
    for(let n=0;n<33;n++){
      const tenantId=n%2?'tenant-b':'tenant-a';const trigger:Trigger={version:1,tenantId,causalActionId:`valid-${n}`,kind:'source_event',triggerEventId:`event-${n}`,registryIds:['camera-a']};
      await rows.create({tenantId,policyId:occurrencePolicyId(occurrenceId(trigger)),kind:'i4.intent',key:'head',data:{trigger,status:'collecting',nextAttemptAt:1}});
    }
    const owner=new MongoPendingNotificationOccurrences(connection),first=await owner.page(null,32),next=await owner.page(first.next,32);
    expect(first.triggers).toHaveLength(31);expect(next.triggers).toHaveLength(2);
    expect([...first.triggers,...next.triggers].every(trigger=>trigger.causalActionId.startsWith('valid-'))).toBe(true);
  });
});

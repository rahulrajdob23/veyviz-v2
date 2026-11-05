// Disposable Cloud Mongo only. No issuer, provider or runtime effect is exercised.
import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {PreparedPolicyTimer} from './prepared-policy-timer';
import type {NotificationRuntime} from './notification-runtime';
import type {PreparedPolicyOperation} from './prepared-policy-operation';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-pending-owner';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('prepared policy timer — owned Mongo due scope',()=>{
  const dbName=`i3_timer_${randomUUID().replaceAll('-','')}`;let connection:Connection;
  beforeAll(async()=>{connection=await createConnection(uri!,{dbName}).asPromise();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    await connection.model(RESPONSE_POLICY_MODEL).collection.createIndex(I4_PENDING_INDEX_KEYS,{name:I4_PENDING_INDEX,partialFilterExpression:I4_PENDING_INDEX_PARTIAL});});
  afterAll(async()=>{if(connection){try{if(connection.name!==dbName||!/^i3_timer_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}finally{await connection.close();}}});
  it('rejects a stale due generation before requesting any owner or pin',async()=>{
    const rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL),dueAt=Date.now()-1000;
    await rows.create({tenantId:'tenant-a',policyId:'policy-a',kind:'case',key:'case-a',data:{id:'case-a',tenantId:'tenant-a',policyId:'policy-a',
      status:'active',version:2,timerGeneration:2,dueAt,facts:[{}],stages:{stage:{}}}});
    const timerOwners=jest.fn(()=>{throw new Error('unexpected_owner_access');}),enrollTimer=jest.fn();
    const timer=new PreparedPolicyTimer(connection,{timerOwners} as unknown as NotificationRuntime,{enrollTimer} as unknown as PreparedPolicyOperation);
    await expect(timer.process('tenant-a','policy-a','case-a',{caseVersion:1,timerGeneration:1,dueAt,attemptGeneration:0})).rejects.toThrow('prepared_policy_timer_unavailable');
    expect(timerOwners).not.toHaveBeenCalled();expect(enrollTimer).not.toHaveBeenCalled();
    expect(await rows.countDocuments({tenantId:'tenant-a',kind:'i4.actionable-operation'})).toBe(0);
  });
  it('advances a bounded indexed page past held rows without calling an owner',async()=>{
    const rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL),dueAt=Date.now()-1000;
    await rows.insertMany(Array.from({length:33},(_,index)=>({tenantId:'tenant-page',policyId:'policy-page',kind:'i3.timer-due',key:`case-${index}`,
      data:{version:1,tenantId:'tenant-page',policyId:'policy-page',caseId:`case-${index}`,caseVersion:1,timerGeneration:1,dueAt,attemptGeneration:0,status:'pending',nextAttemptAt:dueAt}})));
    const timerOwners=jest.fn(()=>{throw new Error('unexpected_owner_access');}),timer=new PreparedPolicyTimer(connection,
      {timerOwners} as unknown as NotificationRuntime,{} as PreparedPolicyOperation);
    expect(await timer.page()).toBe(true);expect(await timer.page()).toBe(false);expect(timerOwners).not.toHaveBeenCalled();
    expect(await rows.countDocuments({tenantId:'tenant-page',kind:'i3.timer-due','data.nextAttemptAt':{$gt:dueAt}})).toBe(33);
  });

});

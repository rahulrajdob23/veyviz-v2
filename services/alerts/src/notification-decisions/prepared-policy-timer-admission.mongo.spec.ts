// Disposable Cloud Mongo only; no actual issuer, provider or staging data.
import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-pending-owner';
import {PreparedPolicyTimerAdmission} from './prepared-policy-timer-admission';
import type {NotificationRuntime} from './notification-runtime';
import type {PreparedPolicyOperation} from './prepared-policy-operation';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('policy timer admission — real Mongo index and held records',()=>{
  const dbName=`i3_timer_admission_${randomUUID().replaceAll('-','')}`;let connection:Connection;
  beforeAll(async()=>{connection=await createConnection(uri!,{dbName}).asPromise();
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();});
  afterAll(async()=>{if(connection){try{if(connection.name!==dbName||!/^i3_timer_admission_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}finally{await connection.close();}}});
  it('passes the mounted native and resolution owners into the scheduled timer',()=>{
    const native=Object.freeze({}),capability=Object.freeze({});
    const runtime={nativeTimerEvidenceOwner:()=>native,resolutionExecutionCapability:()=>capability} as unknown as NotificationRuntime;
    const admission=new PreparedPolicyTimerAdmission(connection,runtime,{} as PreparedPolicyOperation);
    const timer=Reflect.get(admission,'timer');expect(Reflect.get(timer,'nativeEvidence')).toBe(native);
    expect(Reflect.get(timer,'resolutionCapability')).toBe(capability);
  });
  it('holds without the exact admitted index and never creates it',async()=>{
    const owners=jest.fn(),admission=new PreparedPolicyTimerAdmission(connection,{timerOwners:owners,nativeTimerEvidenceOwner:()=>undefined,resolutionExecutionCapability:()=>undefined} as unknown as NotificationRuntime,{} as PreparedPolicyOperation);
    expect(await admission.runOnce()).toEqual({status:'held',reason:'timer_pending_index_unavailable'});
    expect((await connection.model(RESPONSE_POLICY_MODEL).collection.indexes()).some(index=>index.name===I4_PENDING_INDEX)).toBe(false);
    expect(owners).not.toHaveBeenCalled();
  });
  it('holds when an index has the expected name but different keys',async()=>{
    const collection=connection.model(RESPONSE_POLICY_MODEL).collection,owners=jest.fn();
    await collection.createIndex({kind:1,'data.nextAttemptAt':1},{name:I4_PENDING_INDEX});
    try{
      const admission=new PreparedPolicyTimerAdmission(connection,{timerOwners:owners,nativeTimerEvidenceOwner:()=>undefined,resolutionExecutionCapability:()=>undefined} as unknown as NotificationRuntime,{} as PreparedPolicyOperation);
      expect(await admission.runOnce()).toEqual({status:'held',reason:'timer_pending_index_unavailable'});
      expect(owners).not.toHaveBeenCalled();
    }finally{await collection.dropIndex(I4_PENDING_INDEX);}
  });
  it('leaves old or unlineaged due rows held after the index is admitted',async()=>{
    const rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL),dueAt=Date.now()-1000;
    await rows.collection.createIndex(I4_PENDING_INDEX_KEYS,{name:I4_PENDING_INDEX,partialFilterExpression:I4_PENDING_INDEX_PARTIAL});
    await rows.create([{tenantId:'tenant-a',policyId:'policy-a',kind:'i3.timer-due',key:'old-case',data:{version:1,tenantId:'tenant-a',policyId:'policy-a',caseId:'old-case',caseVersion:1,timerGeneration:1,dueAt,status:'pending',nextAttemptAt:dueAt}},
      {tenantId:'tenant-a',policyId:'policy-a',kind:'i3.timer-due',key:'unlinked-case',data:{version:1,tenantId:'tenant-a',policyId:'policy-a',caseId:'unlinked-case',caseVersion:1,timerGeneration:1,attemptGeneration:0,dueAt,status:'pending',nextAttemptAt:dueAt}},
      {tenantId:'tenant-a',policyId:'policy-a',kind:'case',key:'unlinked-case',data:{id:'unlinked-case',tenantId:'tenant-a',policyId:'policy-a',status:'active',version:1,timerGeneration:1,dueAt,facts:[{}],stages:{stage:{}}}}]);
    const owners=jest.fn(),admission=new PreparedPolicyTimerAdmission(connection,{timerOwners:owners,nativeTimerEvidenceOwner:()=>undefined,resolutionExecutionCapability:()=>undefined} as unknown as NotificationRuntime,{} as PreparedPolicyOperation);
    expect(await admission.runOnce()).toMatchObject({status:'processed'});
    expect(owners).not.toHaveBeenCalled();
    expect(await rows.countDocuments({tenantId:'tenant-a',kind:'i4.actionable-operation'})).toBe(0);
    expect(await rows.countDocuments({tenantId:'tenant-a',kind:'i3.timer-due','data.status':'pending'})).toBe(2);
    expect((await rows.findOne({tenantId:'tenant-a',kind:'i3.timer-due',key:'old-case'}).lean().exec())?.data.attemptGeneration).toBeUndefined();
  });
});

import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {ruleActionableOperationHash,ruleActionableTerminalHash,RuleActionableTimerOperationV1Schema,RuleActionableStatusV1Schema,type RuleActionableOperationV1,type RuleActionableTimerOperationV1,
  type RuleActionableOwnedTerminalV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {MEASUREMENT_V2_DURABLE_MODELS} from '../models/measurement-v2.model';
import {MeasurementRuleActionablePins} from './measurement-rule-actionable-pins';
import {recordRuleBoundary} from './measurement-v2-rule-boundaries';
import {markMeasurementTenantPurged} from './measurement-tenant-fence';
import {buildRuleCheckpoint,checkpointMilestone} from './measurement-v2-rule-checkpoint';
import {evaluateMeasurementRulePredicates} from './measurement-v2-evaluator';
import {validateMeasurementProjection} from './measurement-config-projection.service';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
import {firstScheduleEnd} from './measurement-v2-episode';

const uri=process.env.ANALYTICS_V2_MONGO_URI;
(uri?describe:describe.skip)('REAL Mongo current-head pin and native writer barrier',()=>{
  const dbName=`veyviz_rule_pin_${randomUUID().replaceAll('-','')}`;
  let connection:Connection,owner:MeasurementRuleActionablePins,operation:RuleActionableOperationV1|RuleActionableTimerOperationV1;
  let state:'open'|'committed'|'aborted',terminal:RuleActionableOwnedTerminalV1|undefined,statusReads:number;
  const model=(name:string)=>connection.model<Record<string,any>>(name);
  const authorize=async()=>Date.now()+5000;
  async function closeNative(){
    const session=await connection.startSession();try{
      await session.withTransaction(async()=>{
        const head=await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a'}).session(session).lean().exec();
        const at=new Date().toISOString();
        await recordRuleBoundary(connection,session,head!,{occurredAt:at,committedAt:at,reason:'configuration_withdrawal',
          active:false,boundary:'configuration_withdrawal',close:{closedAt:at,reason:'configuration_changed'}});
      });
    }finally{await session.endSession();}
  }
  function finish(next:'committed'|'aborted'){
    state=next;
    const body:RuleActionableOwnedTerminalV1=next==='committed'
      ?'purpose' in operation?{status:next,evaluationHash:'b'.repeat(64),terminalHash:'0'.repeat(64)}
        :{status:next,decisionHash:'b'.repeat(64),terminalHash:'0'.repeat(64)}
      :{status:next,abortHash:'c'.repeat(64),terminalHash:'0'.repeat(64)};
    terminal={...body,terminalHash:ruleActionableTerminalHash(operation,body)};
  }
  const release=()=>owner.release({tenantId:operation.tenantId,operationId:operation.operationId,
    inputHash:operation.inputHash,terminal:state as 'committed'|'aborted'});
  beforeAll(async()=>{
    connection=await createConnection(uri!,{dbName}).asPromise();
    for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS)await connection.model(name,schema).createIndexes();
    owner=new MeasurementRuleActionablePins(connection,async scope=>{
      RuleActionableStatusV1Schema.parse({...scope,internalToken:'fixture-status-token'});
      statusReads++;return {data:{operation,status:state,...(terminal?{terminal}:{})}};
    });
  });
  beforeEach(async()=>{
    for(const current of Object.values(connection.models))await current.deleteMany({});
    state='open';terminal=undefined;statusReads=0;
    const projection=validateMeasurementProjection('tenant-a',projectionFixture()),rule=projection.rules[0],binding=projection.bindings[0];
    const at=new Date().toISOString(),observation={geometryId:binding.geometryId,measurementBindingId:binding.measurementBindingId,
      bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,objectClass:'person' as const,
      measurementKind:'queue_depth' as const,queueDepth:12};
    const checkpoint=checkpointMilestone(buildRuleCheckpoint({projection,rule,
      result:evaluateMeasurementRulePredicates(rule,projection.bindings,[observation]),sources:[{
        measurementBindingId:binding.measurementBindingId,bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,
        geometryId:binding.geometryId,geometryRevisionId:projection.geometryRevisionIdByMeasurementBindingId[binding.measurementBindingId],
        eventId:'event-a',payloadHash:'a'.repeat(64),publisherId:'worker-a',sourceInstanceId:'source-a',sequence:1,occurredAt:at,
        assignmentId:'assignment-a',workGeneration:1,configuredEvaluationAuthorityRef:'issued-a',
        configuredEvaluationExpiresAt:new Date(Date.now()+60000).toISOString(),workAuthorityEventId:'grant-a'}],
      occurredAt:at,committedAt:at,maxGapMs:10000,episodeId:'episode-a',episodeActive:true,qualifying:true}),'opened','open').checkpoint;
    await model('MeasurementRuleCheckpoint').create({tenantId:'tenant-a',registryId:checkpoint.registryId,ruleId:checkpoint.ruleId,
      ruleRevisionId:checkpoint.ruleRevisionId,ruleHash:checkpoint.ruleHash,
      streamGeneration:checkpoint.streamGeneration,decisionThrough:checkpoint.decisionThrough,milestoneThrough:checkpoint.milestoneThrough,
      checkpoint,active:true,updatedAt:new Date()});
    operation={version:1,tenantId:'tenant-a',operationId:randomUUID(),inputHash:'0'.repeat(64),sourceCausalActionId:'action-a',
      policyId:'policy-a',caseId:'case-a',notificationAttemptHash:'d'.repeat(64),heads:[{tenantId:'tenant-a',registryId:checkpoint.registryId,
        ruleId:checkpoint.ruleId,episodeId:checkpoint.episodeId!,streamGeneration:checkpoint.streamGeneration,
        decisionThrough:checkpoint.decisionThrough,checkpointId:checkpoint.checkpointId,checkpointHash:checkpoint.payloadHash}]};
    operation.inputHash=ruleActionableOperationHash(operation);
  });
  afterAll(async()=>{
    if(connection){if(connection.name!==dbName||!/^veyviz_rule_pin_[a-f0-9]{32}$/.test(dbName))throw new Error('Owned database identity changed');
      await connection.dropDatabase();await connection.close();}
  });
  it('blocks the actual native close and its effects until durable terminal release',async()=>{
    const pin=await owner.acquire(operation,authorize);
    await expect(closeNative()).rejects.toThrow('measurement_rule_checkpoint_pinned_or_changed');
    expect(await model('MeasurementRuleDecision').countDocuments()).toBe(0);
    expect(await model('AnalyticsBusinessOutbox').countDocuments()).toBe(0);
    expect(await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a'}).lean()).toMatchObject({active:true,
      currentActionablePin:{pinHash:pin.data.pinHash}});
    finish('committed');await release();await closeNative();
    expect(await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a'}).lean()).toMatchObject({active:false});
    expect(await model('MeasurementRuleDecision').countDocuments()).toBe(1);
    expect(await model('AnalyticsBusinessOutbox').countDocuments()).toBe(1);
  });
  it('retains an abort tombstone before delayed acquisition and rejects that exact operation',async()=>{
    finish('aborted');await release();state='open';terminal=undefined;
    await expect(owner.acquire(operation,authorize)).rejects.toThrow('measurement_rule_actionable_pin_unavailable');
    expect(await model('MeasurementRuleActionableOperation').findOne({operationId:operation.operationId}).lean()).toMatchObject({state:'aborted'});
    expect(await model('MeasurementRuleCheckpoint').countDocuments({currentActionablePin:{$exists:true}})).toBe(0);
  });
  it('revalidates only the exact existing pin and never creates one after missing or altered owner records',async()=>{
    const first=(await owner.acquire(operation,authorize)).data;
    expect((await owner.acquire(operation,authorize,first.pinHash)).data).toEqual(first);
    const head=await model('MeasurementRuleCheckpoint').findOne({tenantId:operation.tenantId}).lean().exec();
    if(!head?.currentActionablePin)throw new Error('fixture_pin_marker_missing');
    const marker=structuredClone(head.currentActionablePin),scope={tenantId:operation.tenantId,operationId:operation.operationId};
    const retained=await model('MeasurementRuleActionableOperation').findOne(scope).lean().exec();
    expect(retained?.pin).toEqual(first);
    await expect(owner.acquire(operation,authorize,'f'.repeat(64))).rejects.toThrow('measurement_rule_actionable_pin_unavailable');
    expect((await model('MeasurementRuleCheckpoint').findById(head._id).lean().exec())?.currentActionablePin).toEqual(marker);
    expect((await model('MeasurementRuleActionableOperation').findOne(scope).lean().exec())?.pin).toEqual(first);
    expect((await owner.acquire(operation,authorize,first.pinHash)).data).toEqual(first);
    await model('MeasurementRuleCheckpoint').updateOne({_id:head._id},{$unset:{currentActionablePin:1}});
    await expect(owner.acquire(operation,authorize,first.pinHash)).rejects.toThrow('measurement_rule_actionable_pin_unavailable');
    expect((await model('MeasurementRuleCheckpoint').findById(head._id).lean().exec())?.currentActionablePin).toBeUndefined();
    await model('MeasurementRuleCheckpoint').updateOne({_id:head._id},{$set:{currentActionablePin:marker}});
    expect((await owner.acquire(operation,authorize,first.pinHash)).data).toEqual(first);
    const altered={...marker,inputHash:'0'.repeat(64)};
    await model('MeasurementRuleCheckpoint').updateOne({_id:head._id},{$set:{currentActionablePin:altered}});
    await expect(owner.acquire(operation,authorize,first.pinHash)).rejects.toThrow('measurement_rule_actionable_pin_unavailable');
    expect((await model('MeasurementRuleCheckpoint').findById(head._id).lean().exec())?.currentActionablePin).toEqual(altered);
    expect((await model('MeasurementRuleActionableOperation').findOne(scope).lean().exec())?.pin).toEqual(first);
    await model('MeasurementRuleCheckpoint').updateOne({_id:head._id},{$set:{currentActionablePin:marker}});
    expect((await owner.acquire(operation,authorize,first.pinHash)).data).toEqual(first);
    await model('MeasurementRuleActionableOperation').deleteOne({tenantId:operation.tenantId,operationId:operation.operationId});
    await model('MeasurementRuleCheckpoint').updateOne({_id:head._id},{$unset:{currentActionablePin:1}});
    await expect(owner.acquire(operation,authorize,first.pinHash)).rejects.toThrow('measurement_rule_actionable_pin_unavailable');
    expect(await model('MeasurementRuleActionableOperation').countDocuments({tenantId:operation.tenantId,operationId:operation.operationId})).toBe(0);
    expect((await model('MeasurementRuleCheckpoint').findById(head._id).lean().exec())?.currentActionablePin).toBeUndefined();
  });
  it('retries a lost terminal acknowledgement without requiring another remote status read',async()=>{
    await owner.acquire(operation,authorize);finish('aborted');const first=await release(),reads=statusReads;
    expect(await release()).toEqual(first);expect(statusReads).toBe(reads);
    expect(await model('MeasurementRuleActionableOperation').countDocuments()).toBe(1);
  });
  it('blocks purge while pinned, then retains the tenant fence against delayed acquisition',async()=>{
    await owner.acquire(operation,authorize);
    await expect(markMeasurementTenantPurged(connection,'tenant-a')).rejects.toThrow('measurement_rule_actionable_pin_drain_required');
    expect(await model('MeasurementWorkFence').countDocuments({purgedAt:{$exists:true}})).toBe(0);
    finish('aborted');await release();await markMeasurementTenantPurged(connection,'tenant-a');
    await model('MeasurementRuleActionableOperation').deleteMany({tenantId:'tenant-a'});
    expect((await release()).data.terminal).toBe('aborted');
    state='open';terminal=undefined;
    await expect(owner.acquire(operation,authorize)).rejects.toThrow('measurement_tenant_purged');
    expect(await model('MeasurementRuleActionableOperation').countDocuments()).toBe(0);
  });
  it('cannot release an OPEN operation using a caller-supplied aborted flag',async()=>{
    await owner.acquire(operation,authorize);
    await expect(owner.release({tenantId:operation.tenantId,operationId:operation.operationId,inputHash:operation.inputHash,terminal:'aborted'}))
      .rejects.toThrow('measurement_rule_actionable_pin_unavailable');
    expect(await model('MeasurementRuleCheckpoint').countDocuments({currentActionablePin:{$exists:true}})).toBe(1);
  });
  it('bounds the returned pin at the actual schedule end without expiring its writer lock',async()=>{
    const boundary=Date.UTC(2026,10,4,10,1),now=boundary-1000,clock=jest.spyOn(Date,'now').mockReturnValue(now);
    try{
      const rule={...validateMeasurementProjection('tenant-a',projectionFixture()).rules[0],schedule:{mode:'windows' as const,
        timezone:'UTC',windows:[{days:['wed' as const],startMinuteOfDay:600,endMinuteOfDay:601}]}};
      const pin=await owner.acquire(operation,async()=>firstScheduleEnd(rule,now,now+5000)??now+5000);
      expect(pin.data.validUntil).toBe(boundary);clock.mockReturnValue(boundary);
      await expect(owner.acquire(operation,authorize)).rejects.toThrow('measurement_rule_actionable_pin_unavailable');
      await expect(closeNative()).rejects.toThrow('measurement_rule_checkpoint_pinned_or_changed');
      finish('aborted');await release();await closeNative();
    }finally{clock.mockRestore();}
  });
  it.each(['missing','partial'] as const)('starts %s index refusal from a valid acquisition and never repairs the index at runtime',async variant=>{
    await owner.acquire(operation,authorize);finish('aborted');await release();
    await model('MeasurementRuleActionableOperation').collection.dropIndex('measurement_rule_actionable_operation_v1');
    if(variant==='partial')await model('MeasurementRuleActionableOperation').collection.createIndex({tenantId:1,operationId:1},
      {name:'measurement_rule_actionable_operation_v1',unique:true,partialFilterExpression:{state:'active'}});
    try{await expect(owner.acquire(operation,authorize)).rejects.toThrow('measurement_rule_actionable_pin_index_unavailable');
      const retained=(await model('MeasurementRuleActionableOperation').collection.indexes()).find(index=>index.name==='measurement_rule_actionable_operation_v1');
      if(variant==='missing')expect(retained).toBeUndefined();else expect(retained?.partialFilterExpression).toEqual({state:'active'});
    }finally{if(variant==='partial')await model('MeasurementRuleActionableOperation').collection.dropIndex('measurement_rule_actionable_operation_v1');
      await model('MeasurementRuleActionableOperation').createIndexes();}
  });
  function timerOperation(){
    const timer=RuleActionableTimerOperationV1Schema.parse({version:1,purpose:'policy_timer',tenantId:operation.tenantId,
      operationId:randomUUID(),inputHash:'0'.repeat(64),policyId:operation.policyId,policyRevision:1,policyHash:'a'.repeat(64),
      caseId:operation.caseId,caseVersion:1,timerGeneration:2,attemptGeneration:0,dueAt:Date.now()-1,factSnapshotHash:'c'.repeat(64),heads:operation.heads});
    return {...timer,inputHash:ruleActionableOperationHash(timer)};
  }
  it('pins and releases a policy timer using an evaluation terminal without a fabricated dispatch decision',async()=>{
    operation=timerOperation();await owner.acquire(operation,authorize);
    await expect(closeNative()).rejects.toThrow('measurement_rule_checkpoint_pinned_or_changed');
    finish('committed');await release();await closeNative();
    const row=await model('MeasurementRuleActionableOperation').findOne({operationId:operation.operationId}).lean();
    expect(row).toMatchObject({state:'committed',operation:{purpose:'policy_timer'},terminal:{status:'committed',evaluationHash:'b'.repeat(64)}});
    expect(row?.terminal).not.toHaveProperty('decisionHash');expect(row?.operation).not.toHaveProperty('notificationAttemptHash');
  });
  it('rejects a dispatch terminal substituted for a valid cached timer terminal',async()=>{
    operation=timerOperation();await owner.acquire(operation,authorize);finish('committed');await release();
    const wrong={status:'committed' as const,decisionHash:'d'.repeat(64),terminalHash:'0'.repeat(64)};
    await model('MeasurementRuleActionableOperation').updateOne({operationId:operation.operationId},
      {$set:{terminal:{...wrong,terminalHash:ruleActionableTerminalHash(operation,wrong)}}});
    await expect(release()).rejects.toThrow('terminal purpose mismatch');
  });
  it('rejects dispatch-only fields on an otherwise valid timer operation before owner authorization',async()=>{
    operation=timerOperation();await owner.acquire(operation,authorize);finish('aborted');await release();
    const reads=statusReads;
    for(const extra of [{notificationAttemptHash:'a'.repeat(64)},{sourceCausalActionId:'pretend-source'}]){
      await expect(owner.acquire({...operation,...extra},authorize)).rejects.toThrow();
      expect(statusReads).toBe(reads);
    }
  });
});

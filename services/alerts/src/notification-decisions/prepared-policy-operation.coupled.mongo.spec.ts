// Cloud-only replica fixtures. RPC transport, issuer and kernel samples are synthetic;
// both owners, their transactions, the configured writer and durable records are real.
import {createConnection,type Connection} from 'mongoose';
import {createHash,randomUUID} from 'node:crypto';
import {from} from 'rxjs';
import {measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {RuleActionableOperationV1Schema,ruleActionableOperationHash,RULE_ACTIONABLE_PIN_COMMANDS} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {MeasurementConfigProjectionV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';
import {AlertsDomainController} from '../domains/alerts/alerts.controller';
import {AlertsDomainService} from '../domains/alerts/alerts.service';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {DeliveryJobEntity,DeliveryJobSchema} from '../models/delivery-job.model';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {decisionKey,occurrenceId,occurrencePolicyId,TriggerSchema} from './notification-decisions.contract';
import {PreparedPolicyOperation} from './prepared-policy-operation';
import {AnalyticsCoreController} from '../../../analytics/src/domains/analytics-core/analytics-core.controller';
import {MEASUREMENT_V2_DURABLE_MODELS,MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema,MeasurementConfigHandoffReceiptEntity,MeasurementConfigHandoffReceiptSchema} from '../../../analytics/src/models/measurement-v2.model';
import {MeasurementV2Service} from '../../../analytics/src/services/measurement-v2.service';
import {MeasurementConfigProjectionService} from '../../../analytics/src/services/measurement-config-projection.service';
import {CONFIGURED_EVALUATION_CONTRACT,type ConfiguredEvaluationAuthorityPort} from '../../../analytics/src/services/measurement-v2-configured-authority';
import {projectionFixture} from '../../../analytics/src/services/__fixtures__/measurement-config.fixture';
import {configuredHandoffOwnerFixture} from '../../../analytics/src/services/__fixtures__/configured-handoff-owner.fixture';
import {readKernelClockSample} from '../../../analytics/src/services/capture-clock-sample';

jest.mock('../../../analytics/src/services/capture-clock-sample',()=>({...jest.requireActual('../../../analytics/src/services/capture-clock-sample'),readKernelClockSample:jest.fn()}));
const clock=jest.mocked(readKernelClockSample),uri=process.env.ANALYTICS_V2_MONGO_URI;
(uri?describe:describe.skip)('coupled actionable pin — real owners and native writer, synthetic issuer and clock',()=>{
  const analyticsName=`i3_pin_analytics_${randomUUID().replaceAll('-','')}`,alertsName=`i3_pin_alerts_${randomUUID().replaceAll('-','')}`;
  const previous={...process.env};let analytics:Connection,alerts:Connection,writer:MeasurementV2Service,projector:MeasurementConfigProjectionService;
  let handoff:Awaited<ReturnType<typeof configuredHandoffOwnerFixture>>,owner:PreparedPolicyOperation,controller:AnalyticsCoreController;
  let fence:MeasurementWorkFence,start:number,tick:number;let delayed:Promise<void>|undefined,markRead:(()=>void)|undefined;
  const model=(name:string)=>analytics.model<Record<string,any>>(name),rows=()=>alerts.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
  const jobs=()=>alerts.model<DeliveryJobEntity>(DeliveryJobEntity.name);
  const trigger=TriggerSchema.parse({version:1,tenantId:'tenant-a',causalActionId:'source-action',kind:'source_event',triggerEventId:'alert-a',registryIds:['resource-a']});
  const occurrence=occurrenceId(trigger),key=decisionKey('tenant-a',occurrence,'recipient-a','email');
  const sample=(offset:number)=>({version:1 as const,state:'synchronized' as const,bootId:'11111111-2222-4333-8444-555555555555',
    realtimeNs:String(BigInt(start+offset)*1000000n),monotonicBeforeNs:String(BigInt(1000+offset)*1000000n),
    monotonicAfterNs:String(BigInt(1000+offset)*1000000n+1000n),maxErrorUs:500,precisionUs:1,resolutionNs:1000 as const});
  const proof=()=>({contractVersion:CONFIGURED_EVALUATION_CONTRACT,capabilityVersion:1 as const,authorityRef:'fixture-issued',fence,
    calibrationVersion:1,projectionSeq:1,expiresAt:fence.expiresAt});
  const port:ConfiguredEvaluationAuthorityPort={issueForAssignment:async()=>proof(),resolveCurrent:async()=>proof()};
  async function fresh(eventId:string,sequence:number,value:number){
    const p=projectionFixture(),binding=p.bindings[0],at=new Date(start+(sequence===1?20:120)).toISOString();
    const challenge=await writer.issueCaptureChallenge('tenant-a',fence.publisherId,{version:1,eventId,registryId:fence.registryId,measurementBindingIds:['queue']},fence);
    const frame={schemaVersion:2,eventId,sourceInstanceId:fence.sourceInstanceId,sequence,occurredAt:at,emittedAt:at,registryId:fence.registryId,
      calibrationVersion:1,projectionSeq:1,deliveryMode:'live',ruleTargets:[],observations:[{geometryId:binding.geometryId,measurementBindingId:binding.measurementBindingId,
        bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,measurementKind:'queue_depth',objectClass:'person',queueDepth:value}]};
    return {frame,request:{version:1,nonce:challenge!.data.nonce,frame}};
  }
  async function operation(){
    const head=await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a',registryId:'resource-a',ruleId:'queue-rule'}).lean();
    if(!head?.checkpoint||head.checkpoint.condition.result!=='true'||!head.checkpoint.episodeId)throw new Error('fixture_positive_head_missing');
    const cp=head.checkpoint,raw={version:1 as const,tenantId:'tenant-a',operationId:`operation-${randomUUID()}`,inputHash:'0'.repeat(64),sourceCausalActionId:trigger.causalActionId,
      policyId:'policy-a',caseId:'case-a',notificationAttemptHash:ruleEpisodeHash(['i4-current-actionable','tenant-a',trigger.causalActionId,key]),
      heads:[{tenantId:'tenant-a',registryId:'resource-a',ruleId:'queue-rule',episodeId:cp.episodeId,streamGeneration:cp.streamGeneration,
        decisionThrough:cp.decisionThrough,checkpointId:cp.checkpointId,checkpointHash:cp.payloadHash}]};
    return RuleActionableOperationV1Schema.parse({...raw,inputHash:ruleActionableOperationHash(raw)});
  }
  beforeAll(async()=>{
    if(!uri||!process.env.BUILD_ID||!/^i3_pin_analytics_[a-f0-9]{32}$/.test(analyticsName)||!/^i3_pin_alerts_[a-f0-9]{32}$/.test(alertsName))throw new Error('owned_cloud_mongo_required');
    analytics=await createConnection(uri,{dbName:analyticsName}).asPromise();alerts=await createConnection(uri,{dbName:alertsName}).asPromise();
    const config=analytics.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);
    await analytics.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema).createIndexes();
    for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS)await analytics.model(name,schema).createIndexes();
    await alerts.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();await alerts.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    await alerts.model(DeliveryJobEntity.name,DeliveryJobSchema).init();
    projector=new MeasurementConfigProjectionService(config);await projector.onModuleInit();handoff=await configuredHandoffOwnerFixture(uri,projector);
  });
  beforeEach(async()=>{
    for(const connection of [analytics,alerts])for(const collection of Object.values(connection.collections))await collection.deleteMany({});
    await handoff.reset();start=Date.now()-1000;tick=0;delayed=undefined;markRead=undefined;
    clock.mockReset().mockImplementation(async()=>sample(tick++*50));
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED='true';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a';delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
    const raw=projectionFixture(),p=MeasurementConfigProjectionV2Schema.parse({...raw,rules:[{...raw.rules[0],evaluationPolicy:{version:1,mode:'configured_affected_rules',maxAgeMs:10000,maxSkewMs:3000}}],geometryRevisionIdByRuleId:{'queue-rule':'geometry-rev1'}});
    await projector.project('tenant-a',p);
    fence={tenantId:'tenant-a',registryId:'resource-a',assignmentId:'assignment-a',measurementBindingIds:['queue'],publisherId:'publisher-a',installationRef:'install-a',sessionEpoch:1,sourceInstanceId:'source-a',workGeneration:1,state:'active',expiresAt:new Date(start+120000).toISOString()};
    writer=new MeasurementV2Service(analytics,port);const grant={authorityEventId:'grant-a',expectedGeneration:0,fence};
    await writer.installMeasurementWork({...grant,payloadHash:createHash('sha256').update(measurementWorkCanonical(grant)).digest('hex')});
    await model('MeasurementWorkFence').updateOne({tenantId:'tenant-a',kind:'binding',registryId:'resource-a',measurementBindingId:'queue'},{$set:{configuredEvaluationContract:CONFIGURED_EVALUATION_CONTRACT,configuredEvaluationAuthorityRef:'fixture-issued'}});
    owner=new PreparedPolicyOperation(alerts);const alertsService=Object.create(AlertsDomainService.prototype) as AlertsDomainService;Object.assign(alertsService,{preparedPolicyOperation:owner});
    const alertsController=new AlertsDomainController(alertsService);controller=new AnalyticsCoreController({} as never,projector,writer);
    Reflect.set(writer,'rulePinAlerts',{send:(_pattern:unknown,payload:unknown)=>from((async()=>{const result=await alertsController.ruleActionableOperationStatus(payload);if(delayed){const gate=delayed;delayed=undefined;markRead?.();await gate;}return result;})()),close:()=>undefined});
    Reflect.set(owner,'client',{send:({cmd}:{cmd:string},payload:unknown)=>from(Promise.resolve(cmd===RULE_ACTIONABLE_PIN_COMMANDS.acquire?controller.acquireRuleActionablePin(payload):controller.releaseRuleActionablePin(payload))),close:()=>undefined});
    const scope={tenantId:'tenant-a',policyId:occurrencePolicyId(occurrence)};
    await rows().create([{...scope,kind:'i4.intent',key:'head',data:{trigger,decisionKeys:[key]}},{...scope,kind:'i4.decision',key,data:{version:1,tenantId:'tenant-a',occurrenceId:occurrence,key,recipientKey:'recipient-a',channel:'email',payloadHash:'b'.repeat(64),status:'pending'}}]);
    const a=await fresh('positive-a',1,12);expect((await writer.submitFreshAssigned('tenant-a',fence.publisherId,a.request,fence)).data.receipt.result).toBe('accepted');
  });
  afterEach(async()=>{owner?.onModuleDestroy();await writer?.onModuleDestroy();});
  afterAll(async()=>{process.env=previous;clock.mockReset();
    const cleanup=await Promise.allSettled([handoff?.close(),...([[alerts,alertsName,/^i3_pin_alerts_[a-f0-9]{32}$/],
      [analytics,analyticsName,/^i3_pin_analytics_[a-f0-9]{32}$/]] as const).map(async([connection,name,pattern])=>{
      if(connection){try{if(connection.name!==name||!pattern.test(name))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}finally{await connection.close();}}
    })]);
    const failed=cleanup.find(result=>result.status==='rejected');if(failed?.status==='rejected')throw failed.reason;
  });
  async function enqueue(session:import('mongoose').ClientSession){
    await rows().updateOne({tenantId:'tenant-a',policyId:occurrencePolicyId(occurrence),kind:'i4.decision',key},{$set:{'data.status':'admitting'}},{session});
    await jobs().create([{tenantId:'tenant-a',sourceDomain:'alerts',sourceId:key,idempotencyKey:key,recipientHash:'r',recipientMasked:'masked',recipientResolvedAt:new Date(),recipientLabel:'fixture',channel:'email',provider:'smtp',status:'queued',expiresAt:new Date(Date.now()+60000),i4Reference:{decisionKey:key},payload:{notificationDecision:{occurrenceId:occurrence,recipientKey:'recipient-a',payloadHash:'b'.repeat(64)}}}],{session});
  }
  it('blocks the actual false native writer until the exact Alerts terminal and owner release',async()=>{
    const op=await operation();await owner.enroll(op,key);const b=await fresh('false-b',2,0),pin=await owner.acquire(op);
    const before=await Promise.all(['MeasurementInbox','MeasurementRuleDecision','AnalyticsBusinessOutbox'].map(name=>model(name).countDocuments()));
    const [headBefore,episodeBefore,currentBefore,nonceBefore]=await Promise.all([
      model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a',ruleId:'queue-rule'}).lean(),
      model('RuleEpisode').findOne({tenantId:'tenant-a',ruleId:'queue-rule',active:true}).lean(),
      model('MeasurementCurrentState').findOne({tenantId:'tenant-a',measurementBindingId:'queue'}).lean(),
      model('MeasurementCaptureClock').findOne({tenantId:'tenant-a',eventId:'false-b'}).lean()]);
    await expect(writer.submitFreshAssigned('tenant-a',fence.publisherId,b.request,fence)).rejects.toThrow('measurement_rule_checkpoint_pinned_or_changed');
    expect(await Promise.all(['MeasurementInbox','MeasurementRuleDecision','AnalyticsBusinessOutbox'].map(name=>model(name).countDocuments()))).toEqual(before);
    expect(await Promise.all([model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a',ruleId:'queue-rule'}).lean(),
      model('RuleEpisode').findOne({tenantId:'tenant-a',ruleId:'queue-rule',active:true}).lean(),
      model('MeasurementCurrentState').findOne({tenantId:'tenant-a',measurementBindingId:'queue'}).lean(),
      model('MeasurementCaptureClock').findOne({tenantId:'tenant-a',eventId:'false-b'}).lean()])).toEqual([headBefore,episodeBefore,currentBefore,nonceBefore]);
    const session=await alerts.startSession();try{await session.withTransaction(()=>owner.consumeInSession(session,op,pin,key,()=>enqueue(session)));}finally{await session.endSession();}
    expect((await owner.status(op)).data?.status).toBe('committed');expect(await jobs().countDocuments({sourceId:key})).toBe(1);
    await owner.release(op);expect((await writer.submitFreshAssigned('tenant-a',fence.publisherId,b.request,fence)).data.receipt.result).toBe('accepted');
    expect((await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a',ruleId:'queue-rule'}).lean())?.checkpoint.condition.result).toBe('false');
    expect(await model('RuleEpisode').countDocuments({tenantId:'tenant-a',ruleId:'queue-rule',active:true})).toBe(0);
    expect(await model('AnalyticsBusinessOutbox').countDocuments({tenantId:'tenant-a',command:'alerts.rule-episode.close'})).toBe(1);
  });
  it('retains an abort tombstone before a delayed acquire and never resurrects a pin',async()=>{
    const op=await operation();await owner.enroll(op,key);const b=await fresh('abort-false-b',2,0);let resume!:()=>void;delayed=new Promise<void>(resolve=>{resume=resolve;});
    let observed!:()=>void;const read=new Promise<void>(resolve=>{observed=resolve;});markRead=observed;
    const acquisition=owner.acquire(op);await read;await owner.abort(op);await owner.release(op);resume();
    await expect(acquisition).rejects.toThrow();expect((await owner.status(op)).data?.status).toBe('aborted');
    expect((await model('MeasurementRuleActionableOperation').findOne({tenantId:'tenant-a',operationId:op.operationId}).lean())?.state).toBe('aborted');
    expect((await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a',ruleId:'queue-rule'}).lean())?.currentActionablePin).toBeUndefined();
    expect(await jobs().countDocuments()).toBe(0);
    expect((await writer.submitFreshAssigned('tenant-a',fence.publisherId,b.request,fence)).data.receipt.result).toBe('accepted');
  });
  it('recovers a lost release acknowledgement without duplicating the Analytics tombstone',async()=>{
    const op=await operation();await owner.enroll(op,key);const b=await fresh('recovery-false-b',2,0);await owner.acquire(op);await owner.abort(op);let lost=true;
    Reflect.set(owner,'client',{send:({cmd}:{cmd:string},payload:unknown)=>from((async()=>{const result=await controller.releaseRuleActionablePin(payload);if(cmd===RULE_ACTIONABLE_PIN_COMMANDS.release&&lost){lost=false;throw new Error('fixture_lost_release_ack');}return result;})()),close:()=>undefined});
    await expect(owner.recover(op)).rejects.toThrow('fixture_lost_release_ack');await owner.recover(op);
    expect(await model('MeasurementRuleActionableOperation').countDocuments({tenantId:'tenant-a',operationId:op.operationId,state:'aborted'})).toBe(1);
    expect((await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a',ruleId:'queue-rule'}).lean())?.currentActionablePin).toBeUndefined();
    expect(await jobs().countDocuments()).toBe(0);
    expect((await writer.submitFreshAssigned('tenant-a',fence.publisherId,b.request,fence)).data.receipt.result).toBe('accepted');
  });
  it('caps the real service pin at the rule schedule boundary and refuses consumption at that boundary',async()=>{
    // Bound the synthetic wall-clock override to this fixture and restore it even on failure.
    // Choosing the preceding UTC minute avoids advancing Mongoose's heartbeat clock.
    const boundary=Math.floor(Date.now()/60000)*60000,at=boundary-1000,instant=new Date(at);
    const day=(['sun','mon','tue','wed','thu','fri','sat'] as const)[instant.getUTCDay()];
    const minute=instant.getUTCHours()*60+instant.getUTCMinutes();
    const wall=jest.spyOn(Date,'now').mockReturnValue(at);let session:import('mongoose').ClientSession|undefined;
    try{
      for(const collection of Object.values(analytics.collections))await collection.deleteMany({});
      await handoff.reset();process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
      start=at-20;tick=0;clock.mockReset().mockImplementation(async()=>sample(tick++*50));
      const raw=projectionFixture(),scheduled=MeasurementConfigProjectionV2Schema.parse({...raw,
        rules:[{...raw.rules[0],schedule:{mode:'windows',timezone:'UTC',windows:[{days:[day],startMinuteOfDay:minute,endMinuteOfDay:(minute+1)%1440}]},
          evaluationPolicy:{version:1,mode:'configured_affected_rules',maxAgeMs:10000,maxSkewMs:3000}}],geometryRevisionIdByRuleId:{'queue-rule':'geometry-rev1'}});
      await projector.project('tenant-a',scheduled);
      fence={...fence,expiresAt:new Date(at+120000).toISOString()};const grant={authorityEventId:'schedule-grant',expectedGeneration:0,fence};
      await writer.installMeasurementWork({...grant,payloadHash:createHash('sha256').update(measurementWorkCanonical(grant)).digest('hex')});
      await model('MeasurementWorkFence').updateOne({tenantId:'tenant-a',kind:'binding',registryId:'resource-a',measurementBindingId:'queue'},
        {$set:{configuredEvaluationContract:CONFIGURED_EVALUATION_CONTRACT,configuredEvaluationAuthorityRef:'fixture-issued'}});
      const a=await fresh('schedule-a',1,12);expect((await writer.submitFreshAssigned('tenant-a',fence.publisherId,a.request,fence)).data.receipt.result).toBe('accepted');
      const op=await operation();await owner.enroll(op,key);const pin=await owner.acquire(op);
      expect(pin.validUntil).toBeLessThanOrEqual(boundary);expect(pin.validUntil).toBeGreaterThan(at);
      session=await alerts.startSession();session.startTransaction();wall.mockReturnValue(boundary);
      await expect(owner.consumeInSession(session,op,pin,key,()=>enqueue(session!))).rejects.toThrow('prepared_policy_operation_unavailable');
      await session.abortTransaction();wall.mockReturnValue(at);
      expect((await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a',ruleId:'queue-rule'}).lean())?.currentActionablePin).toBeDefined();
      expect(await jobs().countDocuments()).toBe(0);await owner.abort(op);await owner.release(op);
      expect((await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a',ruleId:'queue-rule'}).lean())?.currentActionablePin).toBeUndefined();
    }finally{wall.mockRestore();if(session){if(session.inTransaction())await session.abortTransaction();await session.endSession();}}
  },30000);
});

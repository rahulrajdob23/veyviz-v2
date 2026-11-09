/// <reference path="../../../alerts/src/nodemailer.d.ts" />
// Cloud replica only. Native writer/readback/capture/pin/purge owners are real; issuer/kernel and Alerts SOURCE/status transport are fixtures.
import {createHash,randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {of} from 'rxjs';
import {measurementWorkCanonical,type MeasurementWorkFence} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {RuleActionableOperationV1Schema,RuleActionableTimerOperationV1Schema,RuleActionableCutOperationV1Schema,ruleActionableOperationHash,ruleActionableTerminalHash,
  type RuleActionableOwnedOperationV1,type RuleActionableOwnedTerminalV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {verifyImmutableOccurrenceCut} from '@veyviz/contracts/dist/measurement-rule-immutable-cut-v1';
import {MeasurementConfigProjectionV2Schema,type MeasurementConfigProjectionV2} from '@veyviz/shared/dist/domain/measurement-v2';
import {RuleEpisodeOpenSchema,ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {MeasurementV2Service} from './measurement-v2.service';
import {MeasurementRuleReadback} from './measurement-v2-rule-readback';
import {MeasurementConfigProjectionService} from './measurement-config-projection.service';
import {MeasurementRuleImmutableCutReader} from './measurement-rule-immutable-cut';
import {MeasurementRuleImmutableCutController} from './measurement-rule-immutable-cut.module';
import {MEASUREMENT_V2_DURABLE_MODELS,MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema,MeasurementConfigHandoffReceiptEntity,MeasurementConfigHandoffReceiptSchema} from '../models/measurement-v2.model';
import {configuredHandoffOwnerFixture} from './__fixtures__/configured-handoff-owner.fixture';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
import {CONFIGURED_EVALUATION_CONTRACT,type ConfiguredEvaluationAuthorityPort} from './measurement-v2-configured-authority';
import {readKernelClockSample} from './capture-clock-sample';
import {NativePolicyEvidenceAdapter,type NativePolicyEvidencePorts,type NativePolicyOpening,type NativePolicyTimerEvidenceOwner} from '../../../alerts/src/notification-decisions/native-policy-evidence';
import {PreparedPolicyTimer} from '../../../alerts/src/notification-decisions/prepared-policy-timer';
import type {NotificationRuntime} from '../../../alerts/src/notification-decisions/notification-runtime';
import type {PreparedPolicyOperation} from '../../../alerts/src/notification-decisions/prepared-policy-operation';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from '../../../alerts/src/response-policy/response-policy.store';
import {ResponsePolicyService} from '../../../alerts/src/response-policy/response-policy.service';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../../../alerts/src/models/alert-triage.model';
import {AlertIncidentEntity,AlertIncidentSchema} from '../../../alerts/src/models/alert-incident.model';
import {AlertEntity,AlertSchema} from '../../../alerts/src/models/alert.model';
import {ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema} from '../../../alerts/src/workflow/alerts-outbox.store';
import {policy} from '../../../alerts/src/response-policy/response-policy.test-fixtures';
import {locationKey,PolicyFactSchema,policyHash,type CaseState,type PolicyAuthority} from '../../../alerts/src/response-policy/response-policy.contract';
import {evaluateResponsePolicy} from '../../../alerts/src/response-policy/response-policy-evaluator';
import {measurementPayloadHash} from './measurement-v2-episode';
import {recordRuleBoundary} from './measurement-v2-rule-boundaries';

jest.mock('./capture-clock-sample',()=>({...jest.requireActual('./capture-clock-sample'),readKernelClockSample:jest.fn()}));
const sampleClock=jest.mocked(readKernelClockSample),uri=process.env.ANALYTICS_V2_MONGO_URI;
(uri?describe:describe.skip)('native immutable closed occurrences — real writer/history and synthetic issuer/kernel/SOURCE binding',()=>{
  const dbName=`i3_immutable_${randomUUID().replaceAll('-','')}`,alertsName=`i3_immutable_alerts_${randomUUID().replaceAll('-','')}`,previousEnv={...process.env};
  let connection:Connection,alerts:Connection,writer:MeasurementV2Service,projector:MeasurementConfigProjectionService,reader:MeasurementRuleImmutableCutReader;
  let handoff:Awaited<ReturnType<typeof configuredHandoffOwnerFixture>>,projection:MeasurementConfigProjectionV2,fence:MeasurementWorkFence;
  let start:number,wall:number,sequence:number,dateClock:jest.SpyInstance;
  const model=(name:string)=>connection.model<Record<string,any>>(name);
  // Only the separate Alerts durable status/RPC is synthetic; acquire/authorization/history/markers/release are actual native owners.
  const statuses=new Map<string,{operation:RuleActionableOwnedOperationV1;status:'open'|'committed'|'aborted';terminal?:RuleActionableOwnedTerminalV1}>();
  function enroll(operation:RuleActionableOwnedOperationV1){statuses.set(operation.operationId,{operation,status:'open'});connectStatus();}
  function connectStatus(){Reflect.set(writer,'rulePinAlerts',{send:(_command:unknown,input:{operationId:string})=>of({data:statuses.get(input.operationId)??null}),close:()=>undefined});}
  function finish(operation:RuleActionableOwnedOperationV1,status:'committed'|'aborted'){
    const terminal:RuleActionableOwnedTerminalV1=status==='aborted'?{status,abortHash:'c'.repeat(64),terminalHash:'0'.repeat(64)}:
      'purpose' in operation?operation.purpose==='policy_timer'?{status,evaluationHash:'b'.repeat(64),terminalHash:'0'.repeat(64)}:
        {status,cutHash:'b'.repeat(64),terminalHash:'0'.repeat(64)}:{status,decisionHash:'b'.repeat(64),terminalHash:'0'.repeat(64)};
    statuses.set(operation.operationId,{operation,status,terminal:{...terminal,terminalHash:ruleActionableTerminalHash(operation,terminal)}});
  }
  const release=(operation:RuleActionableOwnedOperationV1,terminal:'committed'|'aborted')=>writer.releaseRuleActionablePin({tenantId:operation.tenantId,
    operationId:operation.operationId,inputHash:operation.inputHash,terminal});
  async function withdrawNative(){const session=await connection.startSession();try{await session.withTransaction(async()=>{
    const head=await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a',registryId:'resource-a',ruleId:'native-rule'}).session(session).lean();
    const at=new Date(wall).toISOString();await recordRuleBoundary(connection,session,head!,{occurredAt:at,committedAt:at,
      reason:'configuration_withdrawal',active:false,boundary:'configuration_withdrawal'});
  });}finally{await session.endSession();}}
  async function fourClosed(){await configure();const openings:NativePolicyOpening[]=[];
    for(let index=0;index<4;index++){await fresh(20+index*4000);openings.push(await original());await fresh(2020+index*4000,false);}
    return Promise.all(openings.map(opening=>reader.read(request(opening))));}
  function timerFor(immutableCuts:NonNullable<import('@veyviz/contracts/dist/measurement-rule-actionable-pin-v1').RuleActionableTimerOperationV1['immutableCuts']>,operationId=randomUUID()){
    const p=selected(),body={version:1 as const,purpose:'policy_timer' as const,tenantId:'tenant-a',operationId,inputHash:'0'.repeat(64),policyId:p.policyId,
      policyRevision:p.revision,policyHash:policyHash(p),caseId:'native-pin-case',caseVersion:1,timerGeneration:1,dueAt:wall,attemptGeneration:0,
      factSnapshotHash:'d'.repeat(64),heads:[],immutableCuts};return RuleActionableTimerOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});}
  const proof=()=>({contractVersion:CONFIGURED_EVALUATION_CONTRACT,capabilityVersion:1 as const,authorityRef:'fixture-issued',fence,
    calibrationVersion:1,projectionSeq:1,expiresAt:fence.expiresAt});
  const issuer:ConfiguredEvaluationAuthorityPort={issueForAssignment:async()=>proof(),resolveCurrent:async()=>proof()};
  const sample=(offset:number)=>({version:1 as const,state:'synchronized' as const,bootId:'11111111-2222-4333-8444-555555555555',
    realtimeNs:String(BigInt(start+offset)*1000000n),monotonicBeforeNs:String(BigInt(1000+offset)*1000000n),
    monotonicAfterNs:String(BigInt(1000+offset)*1000000n+1000n),maxErrorUs:500,precisionUs:1,resolutionNs:1000 as const});
  async function configure(combined=false){
    const raw=projectionFixture();projection=MeasurementConfigProjectionV2Schema.parse({...raw,
      bindings:raw.bindings.map(value=>({...value,currentAnalyticsEnabled:false,historyAnalyticsEnabled:false})),
      rules:[{...raw.rules[0],ruleId:'native-rule',ruleRevisionId:'native-revision',measurementBindingIds:combined?['crowd','queue']:['crowd'],
        condition:{operator:'all',predicates:[{predicate:'occupancy_count',purpose:'operational',comparison:'gte',value:10},
          ...(combined?[{predicate:'queue_depth',purpose:'operational',comparison:'gte',value:5}]:[])]},
        evaluationPolicy:{version:1,mode:'configured_affected_rules',maxAgeMs:10000,maxSkewMs:3000}}],geometryRevisionIdByRuleId:{'native-rule':'geometry-rev1'}});
    await projector.project('tenant-a',projection);
    fence={tenantId:'tenant-a',registryId:'resource-a',assignmentId:'native-assignment',measurementBindingIds:combined?['crowd','queue']:['crowd'],
      publisherId:'native-publisher',installationRef:'native-install',sessionEpoch:1,sourceInstanceId:'native-source',workGeneration:1,state:'active',
      expiresAt:new Date(start+1800000).toISOString()};
    const grant={authorityEventId:'native-grant',expectedGeneration:0,fence};
    await writer.installMeasurementWork({...grant,payloadHash:createHash('sha256').update(measurementWorkCanonical(grant)).digest('hex')});
    await model('MeasurementWorkFence').updateMany({tenantId:'tenant-a',kind:'binding'},{$set:{configuredEvaluationContract:CONFIGURED_EVALUATION_CONTRACT,configuredEvaluationAuthorityRef:'fixture-issued'}});
  }
  async function fresh(offset:number,positive=true){
    wall=start+offset+50;sequence++;const eventId=`native-${randomUUID()}`;
    sampleClock.mockResolvedValueOnce(sample(offset-10)).mockResolvedValueOnce(sample(offset+10));
    const challenge=await writer.issueCaptureChallenge('tenant-a',fence.publisherId,{version:1,eventId,registryId:'resource-a',measurementBindingIds:fence.measurementBindingIds},fence);
    const at=new Date(start+offset).toISOString(),frame={schemaVersion:2,eventId,sourceInstanceId:fence.sourceInstanceId,sequence,occurredAt:at,emittedAt:at,
      registryId:'resource-a',calibrationVersion:1,projectionSeq:1,deliveryMode:'live',ruleTargets:[],observations:[...fence.measurementBindingIds].reverse().map(id=>{
        const binding=projection.bindings.find(value=>value.measurementBindingId===id)!;
        return {geometryId:binding.geometryId,measurementBindingId:id,bindingRevisionId:binding.bindingRevisionId,bindingHash:binding.bindingHash,objectClass:'person',
          ...(id==='crowd'?{measurementKind:'occupancy',occupancy:positive?12:0}:{measurementKind:'queue_depth',queueDepth:positive?6:0})};})};
    expect((await writer.submitFreshAssigned('tenant-a',fence.publisherId,{version:1,nonce:challenge!.data.nonce,frame},fence)).data.receipt.result).toBe('accepted');
    return frame;
  }
  async function original():Promise<NativePolicyOpening>{
    const row=await model('AnalyticsBusinessOutbox').findOne({protocol:'rule_milestone_v1','payload.kind':'opened'}).sort({_id:-1}).lean();
    const decision=await model('MeasurementRuleDecision').findOne({decisionId:row?.payload.checkpoint.checkpointId}).lean();
    const payload=RuleEpisodeOpenSchema.parse(decision?.originalEffects.effects.find((value:any)=>value.operation==='open')?.legacyPayload);
    return {milestone:row!.payload,payload,payloadHash:ruleEpisodeHash(payload),incidentId:`fixture-incident:${payload.episodeId}`,severity:'low',sourceRevision:1};
  }
  const request=(opening:NativePolicyOpening)=>({tenantId:'tenant-a',registryId:'resource-a',ruleId:'native-rule',episodeId:opening.milestone.episodeId,
    streamGeneration:opening.milestone.streamGeneration,openingCheckpointHash:opening.milestone.checkpoint.payloadHash});
  const ports=():NativePolicyEvidencePorts=>{const native=new MeasurementRuleReadback(connection);return {
    readCheckpoint:value=>native.readCheckpoint(value),readEvidencePage:value=>native.readEvidencePage(value),readCountCut:value=>native.readCountCut(value),
    readMilestones:value=>native.readMilestones(value),readSources:value=>native.readSources(value),readCaptureClockReceipt:async()=>{throw new Error('current_work_clock_must_not_authorize_closed_history');},
    readImmutableOccurrence:value=>new MeasurementRuleImmutableCutController(reader).read({...value,internalToken:'fixture-token'}),
  };};
  function selected(){const p=policy();p.tenantId='tenant-a';p.effectiveFrom=start-1000;p.location={kind:'drawing',id:'geometry-a',siteId:'site-a',revision:'geometry-rev1'};
    p.selectors=[{id:'crowd',kind:'rule',sourceId:'native-rule',domainClass:'operational',registryIds:['resource-a'],ruleRevisions:['native-revision'],predicateIndex:0}];
    p.stages=[{id:'four',severity:'medium',requires:[],routeRefs:[],condition:{kind:'recurrences',selectorId:'crowd',minimum:4}}];return p;}
  beforeAll(async()=>{
    if(!uri||!process.env.BUILD_ID||!/^i3_immutable_[a-f0-9]{32}$/.test(dbName))throw new Error('owned_cloud_mongo_required');
    connection=await createConnection(uri,{dbName}).asPromise();const config=connection.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);
    alerts=await createConnection(process.env.ALERTS_INTEGRATION_MONGO_URI??uri,{dbName:alertsName}).asPromise();
    await alerts.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await alerts.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    await alerts.model(AlertIncidentEntity.name,AlertIncidentSchema).init();await alerts.model(AlertEntity.name,AlertSchema).init();
    await alerts.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema).init();
    await connection.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema).createIndexes();
    for(const {name,schema} of MEASUREMENT_V2_DURABLE_MODELS)await connection.model(name,schema).createIndexes();
    projector=new MeasurementConfigProjectionService(config);await projector.onModuleInit();handoff=await configuredHandoffOwnerFixture(uri,projector);
  });
  beforeEach(async()=>{
    for(const owned of [connection,alerts])for(const collection of Object.values(owned.collections))await collection.deleteMany({});await handoff.reset();
    start=Date.now()-1000;wall=start+50;sequence=0;dateClock=jest.spyOn(Date,'now').mockImplementation(()=>wall);sampleClock.mockReset();statuses.clear();
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED='true';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a';delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
    writer=new MeasurementV2Service(connection,issuer);reader=new MeasurementRuleImmutableCutReader(connection);
  });
  afterEach(async()=>{dateClock.mockRestore();await writer?.onModuleDestroy();});
  afterAll(async()=>{process.env=previousEnv;sampleClock.mockReset();const results=await Promise.allSettled([handoff?.close(),
    ...([[connection,dbName,/^i3_immutable_[a-f0-9]{32}$/],[alerts,alertsName,/^i3_immutable_alerts_[a-f0-9]{32}$/]] as const).map(async([owned,name,pattern])=>{
      if(owned){try{if(owned.name!==name||!pattern.test(name))throw new Error('fixture_cleanup_scope');await owned.dropDatabase();}finally{await owned.close();}}
    })]);const failed=results.find(result=>result.status==='rejected');if(failed?.status==='rejected')throw failed.reason;});

  it('retains authentic rule-only admission when Dashboard and history are disabled, and refuses mismatched retained binding proof',async()=>{
    await configure();await fresh(20);const opening=await original();await fresh(2020,false);
    expect(projection.bindings.every(value=>!value.currentAnalyticsEnabled&&!value.historyAnalyticsEnabled)).toBe(true);
    const source=opening.milestone.checkpoint.sources[0],inbox=await model('MeasurementInbox').findOne({tenantId:'tenant-a',eventId:source.eventId,publisherId:source.publisherId}).lean();
    expect(inbox!.bindingOutcomes).toEqual(expect.arrayContaining([expect.objectContaining({measurementBindingId:source.measurementBindingId,status:'not_applied',workGeneration:source.workGeneration})]));
    const action=await model('MeasurementConfiguredAction').findOne({actionId:inbox!.configuredActionId,receiptHash:inbox!.configuredActionHash}).lean();
    expect(action!.receipt.bindings).toEqual(expect.arrayContaining([expect.objectContaining({measurementBindingId:source.measurementBindingId,admitted:true,status:'not_applied',workGeneration:source.workGeneration,authorityEventId:source.workAuthorityEventId})]));
    expect((await reader.read(request(opening))).data.cut.episodeId).toBe(opening.milestone.episodeId);
    await model('MeasurementInbox').updateOne({_id:inbox!._id},{$set:{'bindingOutcomes.0.status':'history_only'}});
    await expect(reader.read(request(opening))).rejects.toThrow('measurement_immutable_occurrence_unavailable');
    await model('MeasurementInbox').updateOne({_id:inbox!._id},{$set:{bindingOutcomes:inbox!.bindingOutcomes}});
    expect((await reader.read(request(opening))).data.cut.episodeId).toBe(opening.milestone.episodeId);
  });

  it('counts four genuinely closed native episodes after owner restart and work revocation through the authenticated immutable-history transport',async()=>{
    await configure();const openings:NativePolicyOpening[]=[];
    for(let index=0;index<4;index++){await fresh(20+index*4000);openings.push(await original());await fresh(2020+index*4000,false);}
    expect(await model('RuleEpisode').countDocuments({active:true})).toBe(0);expect(await model('RuleEpisode').countDocuments({phase:'closed'})).toBe(4);
    const revoked={authorityEventId:'native-revoke',expectedGeneration:1,fence:{...fence,workGeneration:2,state:'revoked'}};
    await writer.installMeasurementWork({...revoked,payloadHash:createHash('sha256').update(measurementWorkCanonical(revoked)).digest('hex')});
    await writer.onModuleDestroy();writer=new MeasurementV2Service(connection,issuer);reader=new MeasurementRuleImmutableCutReader(connection);
    const p=selected(),evidence=await Promise.all(openings.map(opening=>new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare(p,projection,opening)));
    expect(evidence.every(value=>value.currentHeads.length===0&&value.closedCuts.length===1&&value.coverage.size===0)).toBe(true);
    // Named-location ownership is a separate trusted composition boundary; history never impersonates an active head.
    const named={...p,location:{kind:'named_location' as const,id:'east-exit',siteId:'site-a',revision:'owner-location-revision'}};
    const mapped=await new NativePolicyEvidenceAdapter({...ports(),resolveNamedLocation:async()=>named.location},()=>wall).prepare(named,projection,openings[0]);
    expect(mapped.inputs[0].fact.location).toEqual(named.location);expect(mapped.currentHeads).toEqual([]);expect(mapped.coverage.size).toBe(0);
    await expect(new NativePolicyEvidenceAdapter(ports(),()=>wall).prepare(named,projection,openings[0])).rejects.toThrow('native_policy_evidence_unavailable');
    const facts=evidence.flatMap(value=>value.inputs.map(input=>input.fact));
    const state:CaseState={id:'closed-native-case',tenantId:p.tenantId,policyId:p.policyId,revision:1,locationKey:locationKey(p.location),openedAt:start,
      updatedAt:wall,status:'active',version:1,facts,stages:{},registryIds:['resource-a'],acknowledged:false,timerGeneration:1,dueAt:wall};
    const first=evaluateResponsePolicy(p,state,wall);expect(first.decisions).toHaveLength(1);expect(first.decisions[0].factIds).toHaveLength(4);
    expect(first.state.facts.every(fact=>fact.status==='closed'&&fact.originalSeverity==='low')).toBe(true);
    expect(evaluateResponsePolicy(p,first.state,wall).decisions).toEqual([]);
    const three={...state,facts:facts.slice(0,3)};expect(evaluateResponsePolicy(p,three,wall).decisions).toEqual([]);
    const duplicated={...state,facts:[facts[0],{...facts[0],id:'transport-replay'},facts[1],facts[2]]};
    expect(evaluateResponsePolicy(p,duplicated,wall).decisions).toEqual([]);
    const unknown={...facts[3],status:'unknown' as const,roots:[]};expect(PolicyFactSchema.safeParse(unknown).success).toBe(true);
    expect(PolicyFactSchema.safeParse({...unknown,status:'active'}).success).toBe(false);
    expect(PolicyFactSchema.safeParse({...unknown,status:'closed'}).success).toBe(false);
    expect(PolicyFactSchema.safeParse({...unknown,kind:'external_alert'}).success).toBe(false);
    expect(evaluateResponsePolicy(p,{...state,facts:[...facts.slice(0,3),unknown]},wall).decisions).toEqual([]);
    // Persist the complete case and recreate both policy and timer owners. Actor/SOURCE/Alerts status transport remains an explicit fixture boundary.
    const authority:PolicyAuthority={verifyMilestone:async()=>null,verifyExternal:async()=>null,assertCurrent:async()=>false,authorizePolicy:async()=>true,validatePublication:async()=>true};
    const store=new MongoResponsePolicyStore(alerts);await new ResponsePolicyService(store,authority).savePolicy(p,0,'fixture-actor','publish');
    await store.transaction(p.tenantId,p.policyId,tx=>tx.put('case',state.id,state));
    // Alerts SOURCE is the declared fixture boundary; projection still reads the real same-owner records.
    for(const fact of facts){
      await alerts.model(AlertIncidentEntity.name).collection.insertOne({id:fact.incidentId,tenantId:p.tenantId,cameraId:fact.registryId,type:'native-rule',ruleName:'Occupancy rule',severity:fact.originalSeverity,status:'closed'});
      await alerts.model(AlertEntity.name).collection.insertOne({id:`fixture-alert:${fact.id}`,dedupeKey:`fixture-dedupe:${fact.id}`,ruleEpisodeSourceEventId:fact.openingSourceId,tenantId:p.tenantId,cameraId:fact.registryId,incidentId:fact.incidentId,type:'native-rule',typeLabel:'Occupancy rule',severity:fact.originalSeverity,ts:fact.firstSeenAt});
    }
    const restored=new MongoResponsePolicyStore(alerts),saved=await restored.transaction(p.tenantId,p.policyId,tx=>tx.get<CaseState>('case',state.id));
    expect(saved).toEqual(state);const captures=jest.fn(async()=>undefined);
    const owner:NativePolicyTimerEvidenceOwner={prepare:async()=>({policyHash:policyHash(p),factSnapshotHash:policyHash(state.facts),inputs:evidence.flatMap(value=>value.inputs),
        coverage:new Map(),currentHeads:[],closedCuts:evidence.flatMap(value=>value.closedCuts),validUntil:wall+5000}),
      withEvidence:async()=>{throw new Error('historical_cut_cannot_acquire_current_heads');},captureInSession:captures,
      bindOperation:()=>{throw new Error('historical_cut_cannot_bind_current_heads');},
      runInSession:async(tx,_evidence,work)=>work(tx),
      withImmutableTimer:async(input,work)=>{
        const body={version:1 as const,purpose:'policy_timer' as const,tenantId:p.tenantId,operationId:'closed-timer',inputHash:'0'.repeat(64),policyId:p.policyId,
          policyRevision:1,policyHash:policyHash(p),caseId:state.id,caseVersion:state.version,timerGeneration:state.timerGeneration,dueAt:state.dueAt!,attemptGeneration:0,
          factSnapshotHash:policyHash(state.facts),heads:[],immutableCuts:input.evidence.closedCuts};
        const operation=RuleActionableTimerOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});enroll(operation);
        const pin=(await writer.acquireRuleActionablePin(operation)).data;let terminal:'committed'|'aborted'='aborted';
        try{const result=await restored.transaction(p.tenantId,p.policyId,tx=>work(tx,operation as typeof operation&{immutableCuts:typeof input.evidence.closedCuts},async()=>
          pin.validUntil>wall&&!!await model('MeasurementRuleActionableOperation').exists({tenantId:p.tenantId,operationId:operation.operationId,state:'active','pin.pinHash':pin.pinHash})));
          terminal='committed';return result;
        }finally{finish(operation,terminal);await release(operation,terminal);}
      }};
    expect(p.followUp).toBeUndefined();
    const unavailableSource=jest.fn(async()=>{throw new Error('fixture_source_authority_unavailable');});
    const runtime={timerOwners:()=>({source:{readCurrentInSession:unavailableSource}})} as unknown as NotificationRuntime;
    const timer=new PreparedPolicyTimer(alerts,runtime,{} as PreparedPolicyOperation,owner);
    const expected={caseVersion:1,timerGeneration:1,dueAt:state.dueAt!,attemptGeneration:0};
    await timer.process(p.tenantId,p.policyId,state.id,expected);
    const actionables=await alerts.model(RESPONSE_POLICY_MODEL).find({tenantId:p.tenantId,policyId:p.policyId,kind:'actionable'}).lean();
    expect(actionables).toHaveLength(1);expect((actionables[0] as any).data.factIds).toHaveLength(4);expect(captures).toHaveBeenCalledTimes(1);expect(unavailableSource).not.toHaveBeenCalled();
    expect(await model('MeasurementRuleCheckpoint').countDocuments({currentActionablePin:{$exists:true}})).toBe(0);
    const native=await model('MeasurementRuleActionableOperation').findOne({operationId:'closed-timer'}).lean();
    expect(native).toMatchObject({state:'committed',operation:{heads:[],immutableCuts:expect.any(Array)},writerBarrierHeads:expect.any(Array)});
    expect(native!.operation.immutableCuts).toHaveLength(4);expect(native!.writerBarrierHeads).toHaveLength(1);
    await expect(timer.process(p.tenantId,p.policyId,state.id,expected)).rejects.toThrow('prepared_policy_timer_unavailable');
  },180000);

  it('uses each native source binding work fence in the actual current-pin authorizer for a multi-binding captured frame',async()=>{
    await configure(true);const frame=await fresh(20),head=await model('MeasurementRuleCheckpoint').findOne({ruleId:'native-rule'}).lean(),cp=head!.checkpoint;
    expect(frame.observations.map(value=>value.measurementBindingId)).toEqual(['queue','crowd']);
    expect(cp.sources.map((value:any)=>value.measurementBindingId)).toEqual(['crowd','queue']);
    const raw={version:1 as const,tenantId:'tenant-a',operationId:'actual-current-multi-binding',inputHash:'0'.repeat(64),sourceCausalActionId:'fixture-source',policyId:'fixture-policy',caseId:'fixture-case',notificationAttemptHash:'a'.repeat(64),
      heads:[{tenantId:'tenant-a',registryId:'resource-a',ruleId:'native-rule',episodeId:cp.episodeId,streamGeneration:cp.streamGeneration,decisionThrough:cp.decisionThrough,checkpointId:cp.checkpointId,checkpointHash:cp.payloadHash}]};
    const operation=RuleActionableOperationV1Schema.parse({...raw,inputHash:ruleActionableOperationHash(raw)});
    Reflect.set(writer,'rulePinAlerts',{send:()=>of({data:{operation,status:'open'}}),close:()=>undefined});
    const work=model('MeasurementWorkFence'),originalFind=work.findOne.bind(work),directLookups:string[]=[];
    const originalFence=Reflect.get(writer,'fenceMeasurementFrame') as (...args:unknown[])=>Promise<unknown>;let insideFrameFence=false;
    const fenceSpy=jest.spyOn(writer as any,'fenceMeasurementFrame').mockImplementation(async(...args:unknown[])=>{insideFrameFence=true;
      try{return await originalFence.apply(writer,args);}finally{insideFrameFence=false;}});
    const findSpy=jest.spyOn(work,'findOne').mockImplementation(((filter:Record<string,unknown>,...args:unknown[])=>{
      if(!insideFrameFence&&filter?.kind==='binding')directLookups.push(String(filter.measurementBindingId));return (originalFind as any)(filter,...args);
    }) as any);
    try{expect((await writer.acquireRuleActionablePin(operation)).data.heads).toHaveLength(1);
      expect(directLookups).toEqual(cp.sources.map((value:any)=>value.measurementBindingId));
    }finally{findSpy.mockRestore();fenceSpy.mockRestore();}
  });

  it('denies foreign scope, an unauthenticated transport, missing accepted capture and a changed immutable cut',async()=>{
    await configure();await fresh(20);const opening=await original();await fresh(2020,false);
    const result=await reader.read(request(opening)),controller=new MeasurementRuleImmutableCutController(reader);
    expect(()=>controller.read({...request(opening),internalToken:'wrong-token'})).toThrow();
    await expect(reader.read({...request(opening),tenantId:'other-tenant'})).rejects.toThrow();
    await expect(reader.read({...request(opening),expectedCut:{...result.data.cut,checkpointHash:'0'.repeat(64)}})).rejects.toThrow();
    const changed=structuredClone(result.data.closing);changed.checkpoint.ruleRevisionId='foreign-revision';
    const {payloadHash:_checkpoint,...checkpoint}=changed.checkpoint;changed.checkpoint.payloadHash=measurementPayloadHash(checkpoint);
    const {payloadHash:_milestone,...milestone}=changed;changed.payloadHash=measurementPayloadHash(milestone);
    expect(()=>verifyImmutableOccurrenceCut({...result.data.cut,checkpointHash:changed.checkpoint.payloadHash,closingMilestoneHash:changed.payloadHash},opening.milestone,changed)).toThrow();
    await model('MeasurementCaptureClock').deleteOne({tenantId:'tenant-a',eventId:opening.milestone.checkpoint.sources[0].eventId});
    await expect(reader.read(request(opening))).rejects.toThrow();
  });

  it('requires a complete retained native decision cut instead of accepting a closing header alone',async()=>{
    await configure();await fresh(20);const opening=await original();await fresh(1020);await fresh(2020,false);
    expect((await reader.read(request(opening))).data.retainedDecisions).toBe(3);
    await model('MeasurementRuleDecision').deleteOne({tenantId:'tenant-a',decisionSequence:opening.milestone.checkpoint.decisionThrough+1});
    await expect(reader.read(request(opening))).rejects.toThrow('measurement_immutable_occurrence_unavailable');
  });

  it('keeps the strict index metadata guard outside the native evidence transaction session',async()=>{
    await configure();await fresh(20);const opening=await original();await fresh(2020,false);
    const indexes=jest.spyOn(model('MeasurementRuleDecision').collection,'indexes');
    try{expect((await reader.read(request(opening))).data.cut.episodeId).toBe(opening.milestone.episodeId);
      expect(indexes).toHaveBeenCalledWith();
      expect(indexes.mock.calls.every(args=>args.length===0||!args[0]?.session)).toBe(true);
    }finally{indexes.mockRestore();}
  });

  it('holds the genuine closed rule writer barrier across restart and expiry, rejects tampering, and releases only a durable terminal before purge',async()=>{
    const saved=await fourClosed(),operation=timerFor(saved.map(value=>value.data.cut));enroll(operation);
    const pin=(await writer.acquireRuleActionablePin(operation)).data;
    expect(pin.heads).toEqual([]);expect(pin.immutableCuts).toHaveLength(4);
    const retained=await model('MeasurementRuleActionableOperation').findOne({operationId:operation.operationId}).lean();
    expect(retained!.writerBarrierHeads).toHaveLength(1);
    expect(await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a'}).lean()).toMatchObject({active:true,
      checkpoint:{episodeState:'closed'},currentActionablePin:{pinHash:pin.pinHash}});
    await writer.onModuleDestroy();writer=new MeasurementV2Service(connection,issuer);connectStatus();
    expect((await writer.acquireRuleActionablePin(operation)).data).toEqual(pin);
    await expect(withdrawNative()).rejects.toThrow('measurement_rule_checkpoint_pinned_or_changed');
    await expect(writer.purgeTenant('tenant-a')).rejects.toThrow('measurement_rule_actionable_pin_drain_required');
    await expect(release(operation,'aborted')).rejects.toThrow('measurement_rule_actionable_pin_unavailable');
    wall=pin.validUntil+1;
    await expect(writer.acquireRuleActionablePin(operation)).rejects.toThrow('measurement_rule_actionable_pin_unavailable');
    await expect(withdrawNative()).rejects.toThrow('measurement_rule_checkpoint_pinned_or_changed');
    await expect(writer.purgeTenant('tenant-a')).rejects.toThrow('measurement_rule_actionable_pin_drain_required');
    finish(operation,'aborted');
    await model('MeasurementRuleActionableOperation').updateOne({operationId:operation.operationId},{$set:{'writerBarrierHeads.0.checkpointHash':'0'.repeat(64)}});
    await expect(release(operation,'aborted')).rejects.toThrow('measurement_rule_actionable_pin_unavailable');
    expect(await model('MeasurementRuleCheckpoint').countDocuments({currentActionablePin:{$exists:true}})).toBe(1);
    await model('MeasurementRuleActionableOperation').updateOne({operationId:operation.operationId},{$set:{writerBarrierHeads:retained!.writerBarrierHeads}});
    const released=await release(operation,'aborted');expect(await release(operation,'aborted')).toEqual(released);
    expect(await model('MeasurementRuleCheckpoint').countDocuments({currentActionablePin:{$exists:true}})).toBe(0);
    await withdrawNative();enroll(operation);
    await expect(writer.acquireRuleActionablePin(operation)).rejects.toThrow('measurement_rule_actionable_pin_unavailable');
    await writer.purgeTenant('tenant-a');
    const delayed=timerFor(operation.immutableCuts!);enroll(delayed);
    await expect(writer.acquireRuleActionablePin(delayed)).rejects.toThrow('measurement_tenant_purged');
    expect(await model('MeasurementRuleActionableOperation').countDocuments({tenantId:'tenant-a'})).toBe(0);
  },180000);

  it('lets a native withdrawal that wins the transaction race invalidate the historical acquire instead of pinning an old configuration',async()=>{
    const saved=await fourClosed(),operation=timerFor(saved.map(value=>value.data.cut));enroll(operation);
    let reached!:()=>void,resume!:()=>void,first=true;
    const inside=new Promise<void>(resolve=>{reached=resolve;}),continueAcquire=new Promise<void>(resolve=>{resume=resolve;});
    const originalAuthorize=Reflect.get(writer,'authorizeRuleActionablePin') as (...args:unknown[])=>Promise<number>;
    const spy=jest.spyOn(writer as any,'authorizeRuleActionablePin').mockImplementation(async(...args:unknown[])=>{
      if(first){first=false;reached();await continueAcquire;}return originalAuthorize.apply(writer,args);
    });
    const pending=writer.acquireRuleActionablePin(operation),denied=expect(pending).rejects.toThrow('measurement_rule_actionable_pin_unavailable');
    try{await Promise.race([inside,pending.then(()=>{throw new Error('native_pin_race_gate_not_reached');})]);await withdrawNative();resume();await denied;
      expect(await model('MeasurementRuleActionableOperation').countDocuments()).toBe(0);
      expect(await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a'}).lean()).toMatchObject({active:false});
      expect(await model('MeasurementRuleCheckpoint').countDocuments({currentActionablePin:{$exists:true}})).toBe(0);
    }finally{resume();spy.mockRestore();}
  },180000);

  it('re-reads authentic history and current configuration for each exact cut, and keeps old bodies unchanged',async()=>{
    const saved=await fourClosed(),operation=timerFor(saved.map(value=>value.data.cut));
    expect(RuleActionableTimerOperationV1Schema.safeParse({...operation,immutableCuts:undefined}).success).toBe(false);
    expect(RuleActionableTimerOperationV1Schema.safeParse({...operation,immutableCuts:[operation.immutableCuts![0],operation.immutableCuts![0]]}).success).toBe(false);
    expect(RuleActionableTimerOperationV1Schema.safeParse({...operation,immutableCuts:[{...operation.immutableCuts![0],tenantId:'foreign'}]}).success).toBe(false);
    expect(RuleActionableTimerOperationV1Schema.safeParse({...operation,immutableCuts:Array.from({length:17},(_,index)=>({...operation.immutableCuts![0],episodeId:`bounded-${index}`}))}).success).toBe(false);
    expect(RuleActionableTimerOperationV1Schema.safeParse({...operation,immutableCuts:Array.from({length:16},(_,index)=>({...operation.immutableCuts![0],episodeId:`bounded-${index}`}))}).success).toBe(true);
    const cutBody={version:1 as const,purpose:'configured_cut' as const,tenantId:'tenant-a',operationId:'configured-closed',inputHash:'0'.repeat(64),occurrenceId:'fixture-occurrence',
      sourceCausalActionId:'fixture-source',triggerHash:'a'.repeat(64),sourceCompletionHash:'b'.repeat(64),candidateSetHash:'c'.repeat(64),progressSetHash:'d'.repeat(64),
      actionableSetHash:'e'.repeat(64),attemptGeneration:0,heads:[],immutableCuts:operation.immutableCuts};
    const configured=RuleActionableCutOperationV1Schema.parse({...cutBody,inputHash:ruleActionableOperationHash(cutBody)});enroll(configured);
    expect((await writer.acquireRuleActionablePin(configured)).data.immutableCuts).toHaveLength(4);finish(configured,'committed');await release(configured,'committed');
    const current=await model('MeasurementRuleCheckpoint').findOne({tenantId:'tenant-a'}).lean(),cp=current!.checkpoint;
    const oldBody={...operation,heads:[{tenantId:cp.tenantId,registryId:cp.registryId,ruleId:cp.ruleId,episodeId:cp.episodeId,streamGeneration:cp.streamGeneration,
      decisionThrough:cp.decisionThrough,checkpointId:cp.checkpointId,checkpointHash:cp.payloadHash}]};delete oldBody.immutableCuts;
    const legacy=RuleActionableTimerOperationV1Schema.parse(oldBody);expect(Object.prototype.hasOwnProperty.call(legacy,'immutableCuts')).toBe(false);
    const {inputHash:_hash,...body}=oldBody;expect(ruleActionableOperationHash(legacy)).toBe(ruleEpisodeHash(body));
    const oldAction={version:1,tenantId:'tenant-a',operationId:'old-action',inputHash:'0'.repeat(64),policyId:'policy-a',caseId:'case-a',
      sourceCausalActionId:'source',notificationAttemptHash:'a'.repeat(64),heads:oldBody.heads};
    expect(RuleActionableOperationV1Schema.safeParse(oldAction).success).toBe(true);
    expect(RuleActionableOperationV1Schema.safeParse({...oldAction,immutableCuts:operation.immutableCuts}).success).toBe(false);
    const changed=timerFor([{...operation.immutableCuts![0],checkpointHash:'0'.repeat(64)}]);enroll(changed);
    await expect(writer.acquireRuleActionablePin(changed)).rejects.toThrow('measurement_immutable_occurrence_unavailable');
    enroll(operation);
    const projectionRow=model(MeasurementConfigProjectionEntity.name);
    await projectionRow.updateOne({tenantId:'tenant-a',registryId:'resource-a'},{$set:{'projection.rules.0.enabled':false}});
    await expect(writer.acquireRuleActionablePin(operation)).rejects.toThrow('measurement_rule_actionable_configuration_unavailable');
    await projectionRow.updateOne({tenantId:'tenant-a',registryId:'resource-a'},{$set:{projection}});
    const changedGeometry='sha256:'+'0'.repeat(64);expect(changedGeometry).not.toBe(projection.geometries[0].geometryHash);
    const changedProjection=MeasurementConfigProjectionV2Schema.parse({...projection,geometries:projection.geometries.map((geometry,index)=>index===0?{...geometry,geometryHash:changedGeometry}:geometry)});
    await projectionRow.updateOne({tenantId:'tenant-a',registryId:'resource-a'},{$set:{projection:changedProjection}});
    await expect(writer.acquireRuleActionablePin(operation)).rejects.toThrow('measurement_rule_actionable_configuration_unavailable');
    await projectionRow.updateOne({tenantId:'tenant-a',registryId:'resource-a'},{$set:{projection}});
    const openingSource=saved[3].data.opening.checkpoint.sources[0];await model('MeasurementCaptureClock').deleteOne({tenantId:'tenant-a',eventId:openingSource.eventId});
    await expect(writer.acquireRuleActionablePin(operation)).rejects.toThrow();
    expect(await model('MeasurementRuleCheckpoint').countDocuments({currentActionablePin:{$exists:true}})).toBe(0);
  },180000);
});

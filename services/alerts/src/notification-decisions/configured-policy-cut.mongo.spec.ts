// Cloud-only fixture: actual AppService SOURCE and policy/timer owners; configured
// Analytics receipt and clock/work authority remain synthetic fixture inputs.
import {createHash,randomUUID} from 'node:crypto';
import {ruleActionableOperationHash,ruleActionablePinHash,RULE_ACTIONABLE_PIN_COMMANDS} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {createConnection,type ClientSession,type Connection} from 'mongoose';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {AlertEntity,AlertSchema} from '../models/alert.model';
import {DeliveryJobEntity,DeliveryJobSchema} from '../models/delivery-job.model';
import {AlertIncidentEntity,AlertIncidentSchema} from '../models/alert-incident.model';
import {AlertTypeEntity,AlertTypeSchema} from '../models/alert-type.model';
import {NotificationRoutingEntity,NotificationRoutingSchema} from '../models/notification-routing.model';
import {AlertsIncidentJournalEntity,AlertsIncidentJournalSchema,AlertsIncidentJournalCursorEntity,AlertsIncidentJournalCursorSchema} from '../models/alerts-incident-journal.model';
import {AlertsIncidentJournalService} from '../services/alerts-incident-journal.service';
import {NotificationRoutingService} from '../services/notification-routing.service';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,MongoResponsePolicyStore,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {fixture,policy,milestone,milestoneFacts,T0} from '../response-policy/response-policy.test-fixtures';
import {policyHash,locationKey,type PolicyStore} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {MongoNotificationDecisionStore} from './notification-decisions.store';
import {NotificationDecisionsService} from './notification-decisions.service';
import {NotificationActionableAuthority} from './notification-actionable-authority';
import {occurrenceId,occurrencePolicyId} from './notification-decisions.contract';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {ConfiguredPolicyProgress,type PolicyProgressIdentity} from './configured-policy-progress';
import {ConfiguredActionIntake} from './configured-action-intake';
import {ConfiguredActionJoin} from './configured-action-join';
import {configuredDetectionPolicyId} from './configured-action-intake';
import {PolicyActionableCapture} from './policy-actionable-capture';
import {PreparedPolicyOperation} from './prepared-policy-operation';
import {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {SOURCE_CONTROL_KIND,SOURCE_COMPLETION_KIND,sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import {AppService} from '../app.service';
import {CameraEntity,CameraSchema} from '../models/camera.model';
import {ZoneEntity,ZoneSchema} from '../models/zone.model';
import {AgentEntity,AgentSchema} from '../models/agent.model';
import {AlertsIncidentChangesService} from '../services/alerts-incident-changes.service';
import {AlertsIncidentChangeEntity,AlertsIncidentChangeSchema,AlertsIncidentChangeCursorEntity,AlertsIncidentChangeCursorSchema} from '../models/alerts-incident-change.model';
import {AlertsOutboxStore,ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema} from '../workflow/alerts-outbox.store';
import {AlertTypesService} from '../services/alert-types.service';
import {ruleEpisodeEventId,RuleEpisodeOpenSchema} from '../dto/rule-episode.dto';
import {of} from 'rxjs';
import {RuleMilestoneV1Schema} from '@veyviz/contracts/dist/rule-milestone-v1';
import {ConfiguredPolicyCut} from './configured-policy-cut';
import {PreparedPolicyMilestone} from './prepared-policy-milestone';
import {openPolicyFacts,prepareOpenClock} from './open-policy-clock';
import {policyCatalogFenceScope} from '../response-policy/response-policy.store';
import type {ConfiguredActionReceipt} from '@veyviz/contracts/dist/measurement-configured-action-v1';

const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?
  `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`:JSON.stringify(value)??'null';
const digest=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('I3 actual AppService SOURCE and reminder capture â€” synthetic configured authority',()=>{
  const dbName=`i4_configured_cut_${randomUUID().replaceAll('-','')}`,tenantId='tenant',registryId='camera-a';
  const open=RuleEpisodeOpenSchema.parse({tenantId,registryId,ruleId:'crowd-rule',episodeId:'episode',cameraId:'display-camera-a',siteId:'site',
    ruleRevisionId:'rule-rev',ruleHash:`sha256:${'c'.repeat(64)}`,calibrationVersion:1,geometryId:'geometry',geometryRevisionId:'geometry-rev',geometryHash:`sha256:${'c'.repeat(64)}`,
    alertTypeKey:'person_down',openedAt:new Date(T0).toISOString(),sourceEventId:'event-1',measurementBindingIds:['binding'],measuredEvidence:{occupancy:12}});
  const eventId=ruleEpisodeEventId(open,'open');let incidentId='';
  let connection:Connection,store:MongoResponsePolicyStore,source:MongoNotificationSourceOwner,capture:PolicyActionableCapture,identity:PolicyProgressIdentity,original:unknown;
  let clockProof:NonNullable<ReturnType<typeof prepareOpenClock>>,owner:ConfiguredPolicyCut,operations:PreparedPolicyOperation,prepared:PreparedPolicyMilestone;
  let wall:jest.SpyInstance;
  const priorToken=process.env.INTERNAL_SERVICE_TOKEN,priorFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const rows=()=>connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL),sourceScope=()=>({tenantId,policyId:sourceControlPolicyId(tenantId)});
  function caseMilestone(){
    const base=milestone(),{payloadHash:_checkpointHash,...checkpointBody}=base.checkpoint;
    const updated={...checkpointBody,ruleHash:open.ruleHash,geometry:{...checkpointBody.geometry,hash:open.geometryHash},
      sources:checkpointBody.sources.map(value=>({...value,bindingHash:open.ruleHash}))},checkpoint={...updated,payloadHash:policyHash(updated)};
    const {payloadHash:_milestoneHash,...body}=base,updatedMilestone={...body,checkpoint};
    return RuleMilestoneV1Schema.parse({...updatedMilestone,payloadHash:policyHash(updatedMilestone)});
  }

  async function transaction<T>(work:(session:ClientSession)=>Promise<T>){const session=await connection.startSession();try{
    const result=await session.withTransaction(async()=>({value:await work(session)}),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    if(!result)throw new Error('fixture_transaction_unconfirmed');return result.value;
  }finally{await session.endSession();}}
  beforeAll(async()=>{
    if(!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    connection=await createConnection(uri!,{dbName}).asPromise();
    await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    await connection.model(DeliveryJobEntity.name,DeliveryJobSchema).init();
    await connection.model(AlertEntity.name,AlertSchema).init();await connection.model(AlertIncidentEntity.name,AlertIncidentSchema).init();
    await connection.model(AlertTypeEntity.name,AlertTypeSchema).init();await connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema).init();
    await connection.model(AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema).init();
    await connection.model(AlertsIncidentJournalCursorEntity.name,AlertsIncidentJournalCursorSchema).init();
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(CameraEntity.name,CameraSchema).init();await connection.model(ZoneEntity.name,ZoneSchema).init();await connection.model(AgentEntity.name,AgentSchema).init();
    await connection.model(AlertsIncidentChangeEntity.name,AlertsIncidentChangeSchema).init();await connection.model(AlertsIncidentChangeCursorEntity.name,AlertsIncidentChangeCursorSchema).init();
    await connection.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema).init();
  });
  async function setup(acknowledgement: 'record_only'|'stop_reminders'='stop_reminders',sibling=false,pinned=false){
    for(const model of Object.values(connection.models))await model.deleteMany({});
    const routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
    const journal=new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never,connection.model(AlertsIncidentJournalCursorEntity.name) as never);
    store=new MongoResponsePolicyStore(connection);const authority=new NotificationActionableAuthority(undefined,undefined,{
      assertTriggerInSession:(tx,fact,trigger)=>source.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
    const notifications=new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),authority);
    source=new MongoNotificationSourceOwner(connection,routing,notifications);capture=new PolicyActionableCapture(connection,source);
    const selected=policy();selected.location={kind:'drawing',id:'geometry',siteId:'site',revision:'geometry-rev'};
    selected.acknowledgement=acknowledgement;selected.stages[0].condition={kind:'occurrence',selectorId:'crowd'};selected.stages[0].reminderMs=1000;
    await new ResponsePolicyService(store,fixture().authority,undefined,undefined,()=>T0).savePolicy(selected,0,'fixture-actor','fixture-publish');
    if(sibling)await new ResponsePolicyService(store,fixture().authority,undefined,undefined,()=>T0).savePolicy({...selected,policyId:'west-policy'},0,'fixture-actor','fixture-publish-sibling');
    if(pinned)await store.transaction(tenantId,selected.policyId,tx=>tx.put('case','pinned-case',{id:'pinned-case',tenantId,policyId:selected.policyId,
      revision:1,locationKey:locationKey(selected.location),openedAt:T0-1,updatedAt:T0-1,status:'active',version:1,facts:[],stages:{},registryIds:[registryId],acknowledged:false,timerGeneration:0}));
    const drain={version:1,tenantId,prepareId:'fixture-prepare',writerGeneration:7,throughJournalRevision:0,quiescedAt:T0-1000};
    await transaction(async session=>{await touchActiveAlertsTenant(connection,session,tenantId);
      await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true}},{session});
      await rows().create([{...sourceScope(),kind:SOURCE_CONTROL_KIND,key:'head',data:{version:2,writerGeneration:7,throughJournalRevision:0,
        prepareId:'fixture-prepare',drainReceiptHash:ruleEpisodeHash(drain),status:'active'}},{...sourceScope(),kind:'i4.cutover-drain',key:'fixture-prepare',data:drain}],{session,ordered:true});});
    await routing.setSettings(tenantId,{recipients:[]});
    await connection.model(AlertTypeEntity.name).create({tenantId,key:'person_down',label:'Fixture',category:'suspicious',defaultSeverity:'high',enabled:true});
    const model=(name:string)=>connection.model<Record<string,any>>(name),notify=jest.fn();
    const app=Object.assign(Object.create(AppService.prototype),{alertModel:model(AlertEntity.name),incidentModel:model(AlertIncidentEntity.name),
      triageGenerationModel:model(AlertTriageGenerationEntity.name),cameraModel:model(CameraEntity.name),zoneModel:model(ZoneEntity.name),agentModel:model(AgentEntity.name),
      alertTypes:new AlertTypesService(model(AlertTypeEntity.name) as never),incidentJournal:journal,
      incidentChanges:new AlertsIncidentChangesService(model(AlertsIncidentChangeEntity.name) as never,model(AlertsIncidentChangeCursorEntity.name) as never,model(AlertEntity.name) as never),
      alertsOutbox:new AlertsOutboxStore(model(ALERTS_OUTBOX_MODEL) as never),notificationSourceCapture:source,
      topologyClient:{send:(pattern:{cmd:string})=>of({tenantId,items:pattern.cmd==='cameras.registry'?[{id:registryId,tenantId,cameraId:'display-camera-a',agentId:'floor-a',siteId:'site',name:'Camera',permitted:true}]:pattern.cmd==='sites.list'?[{id:'site',tenantId,name:'Site'}]:pattern.cmd==='agents.list'?[{id:'floor-a',tenantId,siteId:'site',name:'Floor'}]:[]})},notifier:{notify},storage:{isEnabled:()=>false},watchlistEvents:{},redis:null,
      signedUrlCache:new Map(),logger:{log:jest.fn(),warn:jest.fn(),verbose:jest.fn()}}) as AppService;
    const opened=await app.openRuleEpisode(open);incidentId=opened.data.incidentId;expect(notify).not.toHaveBeenCalled();
    const actualAlert=await connection.model(AlertEntity.name).findOne({tenantId,id:eventId}).lean().exec();
    expect(actualAlert).toMatchObject({id:eventId,tenantId,cameraId:registryId,incidentId,ruleEpisodeOperation:'open',
      ruleEpisodeSourceEventId:open.sourceEventId,payload:{aiRule:{ruleId:open.ruleId,episodeId:open.episodeId}}});
    const sourceHead=await rows().findOne({...sourceScope(),kind:SOURCE_COMPLETION_KIND}).lean().exec();
    if(!sourceHead)throw new Error('fixture_real_source_unavailable');
    const causalActionId=sourceHead.key,m=caseMilestone(),rule={ruleId:'crowd-rule',ruleRevisionId:'rule-rev',ruleHash:`sha256:${'c'.repeat(64)}`};
    const body={version:1 as const,actionId:'fixture-action',tenantId,registryId,sourceInstanceId:'source',frameEventId:'event-1',framePayloadHash:'a'.repeat(64),projectionSeq:1,projectionHash:'b'.repeat(64),calibrationVersion:1,
      assignment:{tenantId,registryId,assignmentId:'assignment',measurementBindingIds:['binding'],publisherId:'publisher',installationRef:'installation',sessionEpoch:1,sourceInstanceId:'source',workGeneration:1,state:'active' as const,expiresAt:new Date(Date.now()+3600000).toISOString()},
      configuredAuthority:{contractVersion:'analytics.configured-rule-evaluation.v1' as const,capabilityVersion:1 as const,authorityRef:m.checkpoint.sources[0].configuredEvaluationAuthorityRef,expiresAt:new Date(Date.now()+3600000).toISOString()},
      bindings:[{measurementBindingId:'binding',authorityEventId:'authority-event',admitted:true,status:'current_applied' as const,workGeneration:1}],obligations:[rule],
      completions:[{...rule,decisionId:m.checkpoint.checkpointId,decisionHash:m.checkpoint.payloadHash,result:'true' as const,effectsHash:'e'.repeat(64)}],boundaryCompletions:[],effects:[{ruleId:rule.ruleId,decisionId:m.checkpoint.checkpointId,effectHash:'d'.repeat(64),operation:'open' as const}],policyEvaluation:'not_performed' as const};
    const projection=projectionFixture(),clock=clockFixture();body.projectionHash=digest(projection);clock.projectionHash=body.projectionHash;
    const receipt={...body,receiptHash:digest(body)},intakePolicy=`i4-configured-intake:${digest([tenantId,registryId,body.actionId])}`;
    clockProof=prepareOpenClock(receipt,m,projection,[clock],Date.now())!;expect(clockProof).not.toBeNull();
    identity={tenantId,registryId,causalActionId,policyId:'east-policy',actionId:body.actionId,receiptHash:receipt.receiptHash,decisionId:m.checkpoint.checkpointId,decisionHash:m.checkpoint.payloadHash,milestoneId:m.milestoneId,milestoneHash:m.payloadHash};
    // The owner transport below is synthetic; intake and SOURCE join are actual Alerts owners.
    const effect={version:1,tenantId,registryId,ruleId:open.ruleId,episodeId:open.episodeId,streamGeneration:1,
      decisionId:identity.decisionId,decisionHash:identity.decisionHash,operation:'open' as const,effectHash:'d'.repeat(64),
      legacyPayloadHash:ruleEpisodeHash(open),detectionId:eventId};
    const transport={send:(pattern:{cmd:string})=>pattern.cmd==='analytics.measurements.configured-action.effect.read.v1'?
      of({data:{effect,sourceEventId:open.sourceEventId}}):of({data:receipt}),close:()=>undefined};
    const intake=new ConfiguredActionIntake(connection),join=new ConfiguredActionJoin(connection,source);
    Reflect.set(intake,'client',transport);Reflect.set(join,'client',transport);
    try{
      await intake.accept(receipt);
      const candidate=await rows().findOne({tenantId,policyId:configuredDetectionPolicyId(tenantId,registryId,eventId),kind:'i4.configured-effect-pending'}).lean().exec();
      if(!candidate)throw new Error('fixture_candidate_unavailable');
      expect(await join.reconcile(tenantId,candidate.policyId,candidate.key)).toBe('joined');
    }finally{intake.onModuleDestroy();join.onModuleDestroy();}
    await rows().create({tenantId,policyId:intakePolicy,kind:'i4.configured-policy-decision',key:digest([identity.decisionId,causalActionId]),
      data:{actionId:body.actionId,receiptHash:receipt.receiptHash,decisionId:identity.decisionId,decisionHash:identity.decisionHash,result:'true'}});
    original=(await rows().findOne({...sourceScope(),kind:'i4.policy-candidates',key:causalActionId}).lean().exec())?.data;
    const configScope=policyCatalogFenceScope(tenantId);
    await rows().create({tenantId,policyId:configScope.policyId,kind:'i4.config-head',key:registryId,data:{phase:'final',state:'enabled',projectionSeq:1,calibrationVersion:1}});
    // External work/clock/Analytics transports are synthetic. The consume callback
    // still uses the actual issued-evidence lease, local SOURCE and policy owners.
    const work={prepare:async()=>({}),withPreparedWork:async(_proof:unknown,_operation:unknown,callback:any)=>{
      let bound:ClientSession|undefined,active=true;
      try{return await callback(async(session:ClientSession)=>{
        if(!active||!session.inTransaction()||(bound&&bound!==session))throw new Error('fixture_work_lease_scope');bound??=session;
        const config=await rows().findOne({tenantId,policyId:configScope.policyId,kind:'i4.config-head',key:registryId}).session(session).lean().exec();
        if(config?.data?.state!=='enabled'||config.data.projectionSeq!==1)return false;
        await rows().updateOne({_id:config._id,data:config.data},{$inc:{fence:1}},{session}).exec();return true;
      });}finally{active=false;}
    }};
    prepared=new PreparedPolicyMilestone(connection,work as never,source);
    Reflect.set(prepared,'client',{send:({cmd}:{cmd:string})=>of({data:cmd==='analytics.measurements.configured-action.milestone.read.v1'?m:clock}),close:()=>undefined});
    Reflect.set(prepared,'topology',{send:()=>of({data:projection}),close:()=>undefined});
    operations=new PreparedPolicyOperation(connection);
    Reflect.set(operations,'client',{send:({cmd}:{cmd:string},payload:any)=>{
      if(cmd===RULE_ACTIONABLE_PIN_COMMANDS.release)return of({data:{version:1,tenantId:payload.tenantId,operationId:payload.operationId,inputHash:payload.inputHash,terminal:payload.terminal}});
      const operation=payload.operation,issuedAt=Date.now(),pin={version:1 as const,tenantId,operationId:operation.operationId,inputHash:operation.inputHash,
        heads:operation.heads,issuedAt,validUntil:issuedAt+60000,pinHash:'0'.repeat(64)};
      return of({data:{...pin,pinHash:ruleActionablePinHash(pin)}});
    },close:()=>undefined});
    owner=new ConfiguredPolicyCut(connection,source,prepared,operations);
  }
  beforeEach(async()=>{wall=jest.spyOn(Date,'now').mockReturnValue(T0+2000);await setup();});
  afterEach(()=>{operations?.onModuleDestroy();prepared?.onModuleDestroy();wall.mockRestore();});
  afterAll(async()=>{if(priorToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=priorToken;
    if(priorFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=priorFile;
    if(connection){try{if(connection.name!==dbName||!/^i4_configured_cut_[a-f0-9]{32}$/.test(dbName)||!connection.db||connection.db.databaseName!==dbName)throw new Error('fixture_cleanup_scope');
      await connection.db.dropDatabase();}finally{await connection.close();}}});
  function service(policyId='east-policy'){const progress=new ConfiguredPolicyProgress(connection),base=fixture().authority,selectedIdentity={...identity,policyId},
    testAuthority={...base,verifyMilestone:async(input:ReturnType<typeof milestone>,selected:ReturnType<typeof policy>)=>
      openPolicyFacts(clockProof,input,selected,open,ruleEpisodeHash(open),incidentId,'high',1)};
    const scoped:PolicyStore={transaction:(tenant,policyId,work)=>store.transaction(tenant,policyId,tx=>progress.run(tx,selectedIdentity,original as never,work))};
    return new ResponsePolicyService(scoped,testAuthority,undefined,undefined,()=>T0,(tx,fact)=>capture.capture(tx,selectedIdentity,fact));
  }
  function projectionFixture(){
    const at=new Date(T0).toISOString(),h=open.ruleHash,scope={tenantId,siteId:'site',registryId,cameraId:open.cameraId,calibrationVersion:1};
    const geometry={...scope,geometryId:'geometry',geometryRevisionId:'geometry-rev',geometryHash:h,geometryType:'polygon',points:[{x:0,y:0},{x:1,y:0},{x:1,y:1}],createdBy:'fixture',createdAt:at};
    const binding={...scope,geometryId:'geometry',measurementBindingId:'binding',measurementKind:'occupancy',intent:'queue_zone',objectClass:'person',requiredCapabilities:[],currentAnalyticsEnabled:true,historyAnalyticsEnabled:false,siteOccupancyContribution:false,freshnessThresholdSeconds:60,enabled:true,bindingRevisionId:'binding-rev',bindingHash:h,createdBy:'fixture',createdAt:at,updatedBy:'fixture',updatedAt:at};
    const {siteId:_site,...ruleScope}=scope;
    const rule={...ruleScope,ruleId:'crowd-rule',ruleRevisionId:'rule-rev',ruleHash:h,name:'Crowd',geometryId:'geometry',measurementBindingIds:['binding'],condition:{operator:'any',predicates:[{predicate:'occupancy_count',purpose:'operational',comparison:'gte',value:10}]},schedule:{mode:'always_active',timezone:'UTC',windows:[]},alertTypeKey:'person_down',episodePolicy:{clearDurationSeconds:0,cooldownSeconds:0,evidenceLossGraceSeconds:0},enabled:true,active:true,reviewStatus:'approved',updatedBy:'fixture',updatedAt:at};
    return {...scope,projectionSeq:1,projectedAt:at,geometries:[geometry],bindings:[binding],rules:[rule],geometryRevisionIdByMeasurementBindingId:{binding:'geometry-rev'},geometryRevisionIdByRuleId:{'crowd-rule':'geometry-rev'}};
  }
  function clockFixture(){return {version:1,eventId:'event-1',tenantId,publisherId:'publisher',registryId,nonceHash:'a'.repeat(64),framePayloadHash:'a'.repeat(64),
    workIdentityHash:'b'.repeat(64),projectionSeq:1,projectionHash:'0'.repeat(64),calibrationVersion:1,capturedAt:T0,lowerAt:T0-1,upperAt:T0+1,errorMs:1,receiptHash:'c'.repeat(64)};}
  const trigger=()=>({version:1 as const,tenantId,causalActionId:identity.causalActionId,kind:'source_event' as const,triggerEventId:eventId,registryIds:[registryId]});
  async function evaluate(){expect((await service().acceptMilestone('east-policy',caseMilestone(),T0)).data.status).toBe('accepted');}
  const cutRows=()=>rows().find({tenantId,kind:'i4.configured-cut'}).lean().exec();
  it('reconstructs every original candidate/progress/actionable and commits a cut without a decision or fake job',async()=>{
    await evaluate();const prepared=await owner.prepare(trigger());
    expect(prepared.cut.reasons.some(reason=>'actionable' in reason)).toBe(true);
    expect(prepared.cut.reasons.some(reason=>'sourceActionable' in reason)).toBe(true);
    const origin=await rows().findOne({tenantId,kind:'i4.policy-actionable-origin'}).lean().exec();
    if(!origin?.data?.source)throw new Error('fixture_stage_origin_missing');
    await rows().updateOne({_id:origin._id},{$unset:{'data.source':1}});
    await expect(owner.prepare(trigger())).rejects.toThrow('configured_policy_cut_unavailable');
    expect(await cutRows()).toHaveLength(0);
    expect(await rows().countDocuments({tenantId,kind:'i4.decision'})).toBe(0);
    await rows().updateOne({_id:origin._id},{$set:{'data.source':origin.data.source}});
    expect(await rows().countDocuments({tenantId,kind:'i4.decision'})).toBe(0);
    await owner.consume(prepared,async()=>true);
    expect(await cutRows()).toHaveLength(1);expect((await operations.status(prepared.operation)).data?.terminal).toMatchObject({status:'committed',cutHash:ruleEpisodeHash(prepared.cut)});
    expect(await rows().countDocuments({tenantId,kind:'i4.decision'})).toBe(0);
    expect(await rows().countDocuments({tenantId,kind:'i4.route'})).toBe(0);
    expect(await connection.model(DeliveryJobEntity.name).countDocuments()).toBe(0);
  });
  it('routes resolve through the configured owner before atomically creating its actual decision',async()=>{
    await evaluate();
    const recipients={resolve:async(cut:any)=>{
      const values=[{tenantId,recipientKey:'fixture-recipient',recipientRef:'fixture-directory-consent',revision:1,channel:'email',
        eligibleReasonIds:cut.reasons.map((reason:any)=>reason.id),allowedRegistryIds:[registryId],validUntil:T0+60000,authorityRef:'fixture-recipient-authority',
        consent:'opted_in',optOut:false,typeEligible:true,severityEligible:true,purposeEligible:true,watchlistEligible:true,scopeEligible:true,quietHours:'open'}];
      return {version:1,tenantId,occurrenceId:occurrenceId(cut.trigger),ownerRef:'fixture-consent-owner',revision:1,expectedCount:1,digest:ruleEpisodeHash(values),validUntil:T0+60000,recipients:values};
    },current:async()=>null,assertResolutionInSession:async()=>true,assertInSession:async()=>true};
    const configured=new ConfiguredPolicyCut(connection,source,prepared,operations,recipients);
    const notifications=new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),undefined,undefined,undefined,configured);
    expect((await notifications.resolve(trigger())).status).toBe('resolved');
    expect(await cutRows()).toHaveLength(1);expect(await rows().countDocuments({tenantId,kind:'i4.decision'})).toBe(1);
    expect(await rows().countDocuments({tenantId,kind:'i4.route'})).toBe(1);
    expect((await notifications.resolve(trigger())).status).toBe('resolved');
    expect(await rows().countDocuments({tenantId,kind:'i4.decision'})).toBe(1);
    expect(await rows().countDocuments({tenantId,kind:'i4.actionable-operation'})).toBe(1);
    expect(await connection.model(DeliveryJobEntity.name).countDocuments()).toBe(0);
  });
  it('requires the complete sibling candidate set and includes both original evaluator results',async()=>{
    operations.onModuleDestroy();prepared.onModuleDestroy();await setup('stop_reminders',true);
    await evaluate();await expect(owner.prepare(trigger())).rejects.toThrow();
    expect((await service('west-policy').acceptMilestone('west-policy',caseMilestone(),T0)).data.status).toBe('accepted');
    const value=await owner.prepare(trigger());expect(value.cut.reasons.filter(reason=>'actionable' in reason)).toHaveLength(2);
    await owner.consume(value,async()=>true);expect(await cutRows()).toHaveLength(1);
  });
  it('retains an original pinned case as a required evaluation obligation',async()=>{
    operations.onModuleDestroy();prepared.onModuleDestroy();await setup('stop_reminders',false,true);await evaluate();
    const value=await owner.prepare(trigger());expect(value.cut.reasons.some(reason=>'actionable' in reason&&reason.actionable.caseId==='pinned-case')).toBe(true);
    await owner.consume(value,async()=>true);expect(await cutRows()).toHaveLength(1);
  });
  it.each(['missing_result','missing_actionable','foreign_origin','extra_reference','extra_candidate'] as const)('holds an incomplete or foreign retained set: %s',async change=>{
    await evaluate();
    if(change==='missing_result')await rows().deleteOne({...sourceScope(),kind:'i4.policy-progress-result'});
    if(change==='missing_actionable')await rows().deleteOne({tenantId,policyId:'east-policy',kind:'actionable'});
    if(change==='foreign_origin')await rows().updateOne({tenantId,policyId:'east-policy',kind:'i4.policy-actionable-origin'},{$set:{'data.identity.tenantId':'foreign'}});
    if(change==='extra_reference')await rows().updateOne({tenantId,policyId:occurrencePolicyId(occurrenceId(trigger())),kind:'i4.intent'},{$push:{'data.references':{kind:'i3_actionable',tenantId:'foreign',policyId:'foreign',id:'foreign',hash:'a'.repeat(64)}}});
    if(change==='extra_candidate')await rows().updateOne({...sourceScope(),kind:'i4.policy-candidates'},{$push:{'data.candidates':{policyId:'missing-policy',revision:1,policyHash:'a'.repeat(64),ruleIds:['crowd-rule']}}});
    await expect(owner.prepare(trigger())).rejects.toThrow();expect(await cutRows()).toHaveLength(0);
  });
  it.each(['withdrawal','case','work','source'] as const)('rejects a current %s change after preparation and aborts/releases its exact attempt',async change=>{
    await evaluate();const value=await owner.prepare(trigger());
    if(change==='withdrawal')await rows().updateOne({tenantId,policyId:'east-policy',kind:'head'},{$set:{'data.enabled':false,'data.withdrawnThroughRevision':1}});
    if(change==='case')await rows().updateOne({tenantId,policyId:'east-policy',kind:'case'},{$inc:{'data.version':1}});
    if(change==='work')await rows().updateOne({tenantId,kind:'i4.config-head'},{$set:{'data.state':'disabled'}});
    if(change==='source')await rows().updateOne({...sourceScope(),kind:SOURCE_COMPLETION_KIND},{$set:{'data.captureHash':'a'.repeat(64)}});
    await expect(owner.consume(value,async()=>true)).rejects.toThrow();
    expect(await cutRows()).toHaveLength(0);
    expect((await operations.status(value.operation)).data?.status).toBe('aborted');
    const slot=await rows().findOne({tenantId,policyId:occurrencePolicyId(value.operation.occurrenceId),kind:'i4.configured-cut-slot'}).lean().exec();
    expect(slot?.data?.attemptGeneration).toBe(1);expect(slot?.data?.operation).toBeUndefined();
  });
  it('rolls back the seal and decision together, then uses the next durable slot without reopening the aborted operation',async()=>{
    await evaluate();const first=await owner.prepare(trigger());
    await expect(owner.consume(first,async tx=>{await tx.append('i4.decision','fixture',{status:'pending'});throw new Error('fixture_after_resolution');})).rejects.toThrow('fixture_after_resolution');
    expect(await cutRows()).toHaveLength(0);expect(await rows().countDocuments({tenantId,kind:'i4.decision'})).toBe(0);
    expect((await operations.status(first.operation)).data?.status).toBe('aborted');
    const second=await owner.prepare(trigger());expect(second.operation.attemptGeneration).toBe(1);
    expect(second.operation.operationId).not.toBe(first.operation.operationId);await owner.consume(second,async()=>true);
    expect((await operations.status(first.operation)).data?.status).toBe('aborted');expect(await cutRows()).toHaveLength(1);
  });
  it('rejects a cloned issued object and reusing a consumed invocation',async()=>{
    await evaluate();const value=await owner.prepare(trigger());
    await expect(owner.consume({...value},async()=>true)).rejects.toThrow();
    await owner.consume(value,async()=>true);await expect(owner.consume(value,async()=>true)).rejects.toThrow();
  });
  it('requires fresh clock evidence and cannot enroll a foreign exact attempt slot',async()=>{
    await evaluate();const value=await owner.prepare(trigger());
    const foreign={...value.operation,tenantId:'foreign',heads:value.operation.heads.map(head=>({...head,tenantId:'foreign'}))};
    await expect(operations.enrollCut({...foreign,inputHash:ruleActionableOperationHash(foreign)})).rejects.toThrow();
    wall.mockReturnValue(T0+8000);await expect(owner.consume(value,async()=>true)).rejects.toThrow();
    expect(await cutRows()).toHaveLength(0);expect((await operations.status(value.operation)).data?.status).toBe('aborted');
  });
  it('rejects pin consumption outside its issued invocation lease and on a second session',async()=>{
    await evaluate();const value=await owner.prepare(trigger()),pin=await operations.acquire(value.operation);
    const first=await connection.startSession(),second=await connection.startSession();
    try{
      await expect(first.withTransaction(()=>operations.consumeCutInSession(first,value.operation,pin,async()=>value.cut))).rejects.toThrow();
      await operations.withCutPin(value.operation,pin,async()=>{
        await expect(first.withTransaction(()=>operations.consumeCutInSession(first,value.operation,pin,async()=>{throw new Error('fixture_first_session');}))).rejects.toThrow('fixture_first_session');
        await expect(second.withTransaction(()=>operations.consumeCutInSession(second,value.operation,pin,async()=>value.cut))).rejects.toThrow();
      });
      expect(await cutRows()).toHaveLength(0);
    }finally{await first.endSession();await second.endSession();await operations.abort(value.operation);await operations.release(value.operation);await operations.advanceCutSlot(value.operation);}
  });
  it('reuses one invocation and session across a real Mongo write-conflict retry',async()=>{
    await evaluate();const value=await owner.prepare(trigger()),holder=await connection.startSession();
    const generations=connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name),originalUpdate=generations.findOneAndUpdate.bind(generations);
    let conflict=false,attempts=0;
    const spy=jest.spyOn(generations,'findOneAndUpdate').mockImplementation(((...args:unknown[])=>{
      const query=Reflect.apply(originalUpdate,generations,args),execute=query.exec.bind(query);
      query.exec=async(...execArgs:unknown[])=>{attempts++;try{return await Reflect.apply(execute,query,execArgs);}catch(error){
        const failure=error as {code?:number;hasErrorLabel?:(label:string)=>boolean};
        if(!conflict&&failure.code===112&&failure.hasErrorLabel?.('TransientTransactionError')){conflict=true;await holder.commitTransaction();}throw error;
      }};return query;
    }) as never);
    try{holder.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      await generations.updateOne({tenantId},{$inc:{concurrencyVersion:1}},{session:holder});
      await owner.consume(value,async()=>true);expect(conflict).toBe(true);expect(attempts).toBeGreaterThanOrEqual(2);expect(await cutRows()).toHaveLength(1);
    }finally{spy.mockRestore();if(holder.inTransaction())await holder.abortTransaction();await holder.endSession();}
  },30000);
  it('extends real timer writes in the original progress chain and seals the distinct reminder through its persisted parent',async()=>{
    await evaluate();const state=(await rows().findOne({tenantId,policyId:'east-policy',kind:'case'}).lean().exec())!.data;
    const fact=state.facts[0],cp=fact.checkpoint,raw={version:1 as const,purpose:'policy_timer' as const,tenantId,operationId:'fixture-timer',inputHash:'0'.repeat(64),
      policyId:'east-policy',policyRevision:state.revision,policyHash:policyHash((await rows().findOne({tenantId,policyId:'east-policy',kind:'revision',key:'1'}).lean().exec())!.data),
      caseId:state.id,caseVersion:state.version,timerGeneration:state.timerGeneration,dueAt:state.dueAt,attemptGeneration:0,factSnapshotHash:policyHash(state.facts),
      heads:[{tenantId,registryId,ruleId:fact.sourceId,episodeId:fact.episodeId,streamGeneration:cp.streamGeneration,decisionThrough:cp.decisionThrough,checkpointId:cp.id,checkpointHash:cp.hash}]};
    const operation={...raw,inputHash:ruleActionableOperationHash(raw)};await operations.enrollTimer(operation);const pin=await operations.acquire(operation);
    const oldResult=(await rows().findOne({...sourceScope(),kind:'i4.policy-progress-result'}).lean().exec())!.data;
    await transaction(session=>operations.consumeTimerInSession(session,operation,pin,async tx=>{
      const selected=(await tx.get('revision','1')) as ReturnType<typeof policy>;
      const inputs=openPolicyFacts(clockProof,caseMilestone(),selected,open,ruleEpisodeHash(open),incidentId,'high',1)!;
      await new ResponsePolicyService(store,fixture().authority,undefined,undefined,()=>T0+1000,(inner,fact)=>capture.captureReminder(inner,fact)).runPreparedTimerInSession(tx,operation,inputs,T0+1000);
    }));
    expect(await rows().countDocuments({...sourceScope(),kind:'i4.policy-progress-entry'})).toBe(2);
    expect((await rows().findOne({...sourceScope(),kind:'i4.policy-progress-result'}).lean().exec())?.data).toEqual(oldResult);
    const reminder=(await rows().findOne({tenantId,policyId:'east-policy',kind:'actionable','data.kind':'reminder'}).lean().exec())!.data;
    const transitionId=`policy-reminder:${ruleEpisodeHash([tenantId,reminder.id])}`,reminderTrigger={version:1 as const,tenantId,causalActionId:transitionId,kind:'reminder' as const,transitionId,registryIds:[registryId]};
    const value=await owner.prepare(reminderTrigger);expect(value.operation.sourceCausalActionId).toBe(identity.causalActionId);
    expect(value.operation.sourceCausalActionId).not.toBe(transitionId);expect(value.cut.reasons).toHaveLength(1);
    await owner.consume(value,async()=>true);expect(await cutRows()).toHaveLength(1);
  });
});

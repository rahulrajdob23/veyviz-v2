// Cloud-only fixture: actual AppService SOURCE and policy/timer owners; configured
// Analytics receipt and clock/work authority remain synthetic fixture inputs.
import {createHash,randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {ruleActionableOperationHash,ruleActionablePinHash,RULE_ACTIONABLE_PIN_COMMANDS} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {createConnection,type ClientSession,type Connection} from 'mongoose';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema,AlertTriageReceiptEntity,AlertTriageReceiptSchema} from '../models/alert-triage.model';
import {AlertPreferenceEntity,AlertPreferenceSchema,AlertPreferenceReceiptEntity,AlertPreferenceReceiptSchema} from '../models/alert-preference.model';
import {AlertsWorkspaceStore} from '../services/alerts-workspace.store';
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
import {of,throwError,map,isObservable} from 'rxjs';
import {RuleMilestoneV1Schema} from '@veyviz/contracts/dist/rule-milestone-v1';
import {ConfiguredPolicyCut} from './configured-policy-cut';
import {PreparedPolicyMilestone} from './prepared-policy-milestone';
import {openPolicyFacts,prepareOpenClock} from './open-policy-clock';
import {policyCatalogFenceScope} from '../response-policy/response-policy.store';
import type {ConfiguredActionReceipt} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {PolicyNotificationRoutes,policyRouteRef,type PolicyNotificationRoute} from './policy-notification-routes';
import {NotificationRecipientAuthority} from './notification-recipient-authority';
import {RuntimeSourceRecipients} from './notification-runtime-recipient';
import {ConfiguredCurrentAuthority} from './configured-current-authority';
import {RuntimeConfiguredOutbox} from './notification-configured-outbox';
import {NotificationService} from '../notification.service';
import {DeliveryOutboxService} from '../services/delivery-outbox.service';
import {DeliveryAttemptEntity,DeliveryAttemptSchema} from '../models/delivery-attempt.model';
import {NotificationActionableAuthority as SourceAuthority} from './notification-actionable-authority';
import {MongoSourceOnlyCut} from './source-owner/notification-source-only-cut';
import {ResponsePolicyTopologyScope} from '../response-policy/response-policy.topology-scope';
import {ConfiguredProviderExecution} from './configured-provider-execution';
import {DeliveryProviderError} from '@veyviz/shared/dist/domain/delivery-outbox';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-pending-owner';

const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?
  `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`:JSON.stringify(value)??'null';
const digest=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
// Real Mongo cases include several durable owner transactions; fixture budget only.
// Keep the admission watchdog at 5s and the separate stress cases at 30s.
const MONGO_INTEGRATION_CASE_MS=15000;
(uri?describe:describe.skip)('I3 actual AppService SOURCE and reminder capture â€” synthetic configured authority',()=>{
  const dbName=`i4_provider_execution_${randomUUID().replaceAll('-','')}`,tenantId='tenant',registryId='camera-a';
  const open=RuleEpisodeOpenSchema.parse({tenantId,registryId,ruleId:'crowd-rule',episodeId:'episode',cameraId:'display-camera-a',siteId:'site',
    ruleRevisionId:'rule-rev',ruleHash:`sha256:${'c'.repeat(64)}`,calibrationVersion:1,geometryId:'geometry',geometryRevisionId:'geometry-rev',geometryHash:`sha256:${'c'.repeat(64)}`,
    alertTypeKey:'person_down',openedAt:new Date(T0).toISOString(),sourceEventId:'event-1',measurementBindingIds:['binding'],measuredEvidence:{occupancy:12}});
  const eventId=ruleEpisodeEventId(open,'open');let incidentId='';
  let connection:Connection,store:MongoResponsePolicyStore,source:MongoNotificationSourceOwner,capture:PolicyActionableCapture,identity:PolicyProgressIdentity,original:unknown;
  let clockProof:NonNullable<ReturnType<typeof prepareOpenClock>>,owner:ConfiguredPolicyCut,operations:PreparedPolicyOperation,prepared:PreparedPolicyMilestone;
  let wall:jest.SpyInstance;
  let routes:PolicyNotificationRoutes,routing:NotificationRoutingService,iam:NotificationRecipientAuthority,notifications:NotificationDecisionsService,nativeOutbox:DeliveryOutboxService,current:ConfiguredCurrentAuthority;
  let allowed=['camera-a'];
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
    await connection.model(AlertTriageReceiptEntity.name,AlertTriageReceiptSchema).init();
    await connection.model(AlertPreferenceEntity.name,AlertPreferenceSchema).init();await connection.model(AlertPreferenceReceiptEntity.name,AlertPreferenceReceiptSchema).init();
    await connection.model(DeliveryJobEntity.name,DeliveryJobSchema).init();
    await connection.model(DeliveryAttemptEntity.name,DeliveryAttemptSchema).init();
    await connection.model(AlertEntity.name,AlertSchema).init();await connection.model(AlertIncidentEntity.name,AlertIncidentSchema).init();
    await connection.model(AlertTypeEntity.name,AlertTypeSchema).init();await connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema).init();
    await connection.model(AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema).init();
    await connection.model(AlertsIncidentJournalCursorEntity.name,AlertsIncidentJournalCursorSchema).init();
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(RESPONSE_POLICY_MODEL).collection.createIndex(I4_PENDING_INDEX_KEYS,{name:I4_PENDING_INDEX,partialFilterExpression:I4_PENDING_INDEX_PARTIAL});
    await connection.model(CameraEntity.name,CameraSchema).init();await connection.model(ZoneEntity.name,ZoneSchema).init();await connection.model(AgentEntity.name,AgentSchema).init();
    await connection.model(AlertsIncidentChangeEntity.name,AlertsIncidentChangeSchema).init();await connection.model(AlertsIncidentChangeCursorEntity.name,AlertsIncidentChangeCursorSchema).init();
    await connection.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema).init();
  });
  async function setup(acknowledgement: 'record_only'|'stop_reminders'='stop_reminders',sibling=false,pinned=false){
    for(const model of Object.values(connection.models))await model.deleteMany({});
    routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
    const journal=new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never,connection.model(AlertsIncidentJournalCursorEntity.name) as never);
    store=new MongoResponsePolicyStore(connection);const authority=new NotificationActionableAuthority(undefined,undefined,{
      assertTriggerInSession:(tx,fact,trigger)=>source.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
    const sourceNotifications=new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),authority);
    source=new MongoNotificationSourceOwner(connection,routing,sourceNotifications);capture=new PolicyActionableCapture(connection,source);
    const selected=policy();selected.location={kind:'drawing',id:'geometry',siteId:'site',revision:'geometry-rev'};
    selected.acknowledgement=acknowledgement;selected.stages[0].condition={kind:'occurrence',selectorId:'crowd'};selected.stages[0].reminderMs=1000;
    selected.stages[0].routeRefs=[policyRouteRef(tenantId,selected.policyId,selected.stages[0].id,'recipient')];
    await new ResponsePolicyService(store,fixture().authority,undefined,undefined,()=>T0).savePolicy(selected,0,'fixture-actor','fixture-publish');
    if(sibling)await new ResponsePolicyService(store,fixture().authority,undefined,undefined,()=>T0).savePolicy({...selected,policyId:'west-policy'},0,'fixture-actor','fixture-publish-sibling');
    if(pinned)await store.transaction(tenantId,selected.policyId,tx=>tx.put('case','pinned-case',{id:'pinned-case',tenantId,policyId:selected.policyId,
      revision:1,locationKey:locationKey(selected.location),openedAt:T0-1,updatedAt:T0-1,status:'active',version:0,facts:[],stages:{},registryIds:[registryId],acknowledged:false,timerGeneration:0}));
    const drain={version:1,tenantId,prepareId:'fixture-prepare',writerGeneration:7,throughJournalRevision:0,quiescedAt:T0-1000};
    await transaction(async session=>{await touchActiveAlertsTenant(connection,session,tenantId);
      await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true}},{session});
      await rows().create([{...sourceScope(),kind:SOURCE_CONTROL_KIND,key:'head',data:{version:2,writerGeneration:7,throughJournalRevision:0,
        prepareId:'fixture-prepare',drainReceiptHash:ruleEpisodeHash(drain),status:'active'}},{...sourceScope(),kind:'i4.cutover-drain',key:'fixture-prepare',data:drain}],{session,ordered:true});});
    await routing.setSettings(tenantId,{recipients:[{id:'recipient',channel:'email',contact:'qa-only@example.invalid',label:'Fixture recipient'}]});
    await routing.setI4Binding(tenantId,{recipientId:'recipient',principalId:'principal',consent:'opted_in',subscriptions:{groupOpen:true,eventTypes:['person_down']},expectedRevision:1,commandId:'fixture-binding'},'fixture-admin');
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
    const retainedPins=new Map<string,unknown>();
    Reflect.set(operations,'client',{send:({cmd}:{cmd:string},payload:any)=>{
      if(cmd===RULE_ACTIONABLE_PIN_COMMANDS.release){retainedPins.delete(payload.operationId);return of({data:{version:1,tenantId:payload.tenantId,operationId:payload.operationId,inputHash:payload.inputHash,terminal:payload.terminal}});}
      const operation=payload.operation,prior=retainedPins.get(operation.operationId);
      if(payload.expectedExistingPinHash!==undefined&&(!prior||Reflect.get(prior as object,'pinHash')!==payload.expectedExistingPinHash))return throwError(()=>new Error('fixture_existing_pin_missing'));
      if(prior)return of({data:prior});
      const issuedAt=Date.now(),pin={version:1 as const,tenantId,operationId:operation.operationId,inputHash:operation.inputHash,
        heads:operation.heads,issuedAt,validUntil:issuedAt+60000,pinHash:'0'.repeat(64)},issued={...pin,pinHash:ruleActionablePinHash(pin)};
      retainedPins.set(operation.operationId,issued);return of({data:issued});
    },close:()=>undefined});
    owner=new ConfiguredPolicyCut(connection,source,prepared,operations);
    iam=new NotificationRecipientAuthority(routing);allowed=[registryId];
    Reflect.set(iam,'client',{send:()=>of({data:allowed}),close:()=>undefined});
    const sourceRecipients=new RuntimeSourceRecipients(routing,iam,source);
    routes=new PolicyNotificationRoutes(connection,routing,iam,source,sourceRecipients);
    owner=new ConfiguredPolicyCut(connection,source,prepared,operations,routes);
    const decisionStore=new MongoNotificationDecisionStore(connection),sourceCut=new MongoSourceOnlyCut(connection,decisionStore,source);
    current=new ConfiguredCurrentAuthority(owner,operations,new SourceAuthority(undefined,sourceCut,sourceCut,source),actual=>decisionStore.transaction(actual.tenantId,occurrenceId(actual),async tx=>(await tx.get<any>('i4.intent','head'))?.cut??null));
    nativeOutbox=new DeliveryOutboxService(connection.model(DeliveryJobEntity.name) as never,connection.model(DeliveryAttemptEntity.name) as never);
    // Disable implicit drains before enqueue can schedule a competing fixture worker.
    Reflect.set(nativeOutbox,'requestDrain',()=>undefined);
    const renderer=Object.assign(Object.create(NotificationService.prototype),{mailer:{},emailConfig:{from:'fixture@example.invalid'},waConfig:{enabled:false}}) as NotificationService;
    const delivery=new RuntimeConfiguredOutbox(connection.model(DeliveryJobEntity.name),nativeOutbox,routing,source,renderer,current,routes);
    notifications=new NotificationDecisionsService(decisionStore,current,routes,delivery,owner);
  }
  beforeEach(async()=>{wall=jest.spyOn(Date,'now').mockReturnValue(T0+2000);await setup();});
  afterEach(()=>{nativeOutbox?.onModuleDestroy();operations?.onModuleDestroy();prepared?.onModuleDestroy();iam?.onModuleDestroy();wall.mockRestore();});
  afterAll(async()=>{if(priorToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=priorToken;
    if(priorFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=priorFile;
    if(connection){try{const db=connection.db;
      if(connection.name!==dbName||db?.databaseName!==dbName||!/^i4_provider_execution_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');
      // The restored real clock can make Mongoose's mocked-heartbeat check report a false disconnect.
      const mongooseReady=connection.readyState===1,ping=await db.command({ping:1});
      console.log('fixture_cleanup_connection',JSON.stringify({mongooseReady,driverPing:ping.ok===1,ownedDatabase:true}));
      if(ping.ok!==1)throw new Error('fixture_cleanup_driver_unavailable');await db.dropDatabase();}finally{await connection.close();}}});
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
  function route(overrides:Partial<PolicyNotificationRoute>={}):PolicyNotificationRoute{
    const stageId=policy().stages[0].id;
    return {version:1,tenantId,policyId:'east-policy',stageId,routeRef:policyRouteRef(tenantId,'east-policy',stageId,'recipient'),recipientId:'recipient',principalId:'principal',
      revision:1,consent:'opted_in',enabled:true,registryIds:[registryId],typeKeys:['person_down'],severities:['low','medium','high','critical'],purposes:['operational'],
      quietHours:{timezone:'UTC',blocked:[]},...overrides};
  }
  async function authorizeRoute(overrides:Partial<PolicyNotificationRoute>={}){
    return routes.save({tenantId,internalToken:'fixture-token',actorId:'fixture-admin',actorType:'user',permissionId:'alerts.response_policies.configure',allowedCameraIds:[registryId]},route(overrides),0);
  }
  async function queued(){
    const trace=phaseTrace('queued');let phase='evaluate';
    try{
      trace(phase);await evaluate();trace(phase,true);
      phase='authorize';trace(phase);await authorizeRoute();trace(phase,true);
      phase='resolve';trace(phase);expect((await notifications.resolve(trigger())).status).toBe('resolved');trace(phase,true);
      phase='dispatch';trace(phase);await notifications.dispatch(trigger());trace(phase,true);
      phase='queued job assertion';trace(phase);
      const job=await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findOne({tenantId}).lean().exec();expect(job?.status).toBe('queued');
      trace(phase,true);return job!;
    }catch(error){trace(phase,false,true);throw error;}
  }
  function provider(send=jest.fn(async()=>({providerMessageId:'synthetic-provider-message'})),supportsProviderIdempotency=false){
    const execution=new ConfiguredProviderExecution(connection,current,routes,routing,operations);
    nativeOutbox.registerI4ProviderExecutionOwner(execution);nativeOutbox.registerI4AttemptGuard(job=>execution.assess(job));
    // Register the real adapter contract but drive its worker explicitly in Cloud.
    Reflect.set(nativeOutbox,'requestDrain',()=>undefined);
    nativeOutbox.registerAdapter({channel:'email',provider:'smtp',send,...(supportsProviderIdempotency?{sendWithIdempotencyKey:async()=>send()}:{})},{supportsProviderIdempotency});return {execution,send};
  }
  const physicalRows=()=>rows().find({tenantId,kind:'i4.actionable-operation','data.providerExecution':{$exists:true}}).lean().exec();
  function workspace(){return new AlertsWorkspaceStore(connection.model(AlertTriageGenerationEntity.name) as never,connection.model(AlertIncidentEntity.name) as never,
    connection.model(AlertTriageReceiptEntity.name) as never,connection.model(AlertPreferenceEntity.name) as never,connection.model(AlertPreferenceReceiptEntity.name) as never,
    connection.model(ALERTS_OUTBOX_MODEL) as never);}
  function phaseTrace(scenario:string){
    const started=performance.now();let lastCompleted='fixture setup';
    return (phase:string,complete=false,failed=false)=>{
      if(complete)lastCompleted=phase;
      console.log('fixture_provider_phase',JSON.stringify({scenario,phase,lastCompleted,complete,failed,elapsedMs:Math.round(performance.now()-started)}));
    };
  }
  async function adapterAdmission(admitted:Promise<void>,worker:Promise<unknown>){
    const started=performance.now();let watchdog:ReturnType<typeof setTimeout>|undefined;
    try{
      await Promise.race([admitted,worker.then(()=>{throw new Error('fixture_worker_completed_before_adapter_admission');}),
        new Promise<never>((_resolve,reject)=>{watchdog=setTimeout(()=>reject(new Error(`fixture_adapter_admission_timeout elapsedMs=${Math.round(performance.now()-started)}`)),5000);})]);
    }finally{if(watchdog!==undefined)clearTimeout(watchdog);}
  }
  it('reports early worker completion instead of waiting forever for adapter admission',async()=>{
    await expect(adapterAdmission(new Promise<void>(()=>undefined),Promise.resolve({processed:0}))).rejects.toThrow('fixture_worker_completed_before_adapter_admission');
  });
  it('preserves an early worker rejection instead of masking it as an admission timeout',async()=>{
    const failure=new Error('fixture_controlled_worker_rejection');
    await expect(adapterAdmission(new Promise<void>(()=>undefined),Promise.reject(failure))).rejects.toBe(failure);
  });
  it('quiesces new work while an already admitted provider request can settle and release before byte deletion',async()=>{
    const trace=phaseTrace('quiesce');trace('queue preparation');await queued();trace('queue preparation',true);let entered!:()=>void,finish!:()=>void;
    const invoked=new Promise<void>(resolve=>{entered=resolve;}),returned=new Promise<void>(resolve=>{finish=resolve;});
    const {send}=provider(jest.fn(async()=>{entered();await returned;return {providerMessageId:'synthetic-quiesced-return'};}));
    const running=nativeOutbox.processDueJobs(new Date());
    let failed=false;
    try{
      trace('worker admission');await adapterAdmission(invoked,running);trace('worker admission',true);
      trace('quiesce and blocked drain');
      await workspace().beginPurge(tenantId);
      await expect(workspace().assertPurgeDrained(tenantId,session=>operations.requireDrained(session,tenantId))).rejects.toThrow('drain_required');
      await expect(transaction(session=>touchActiveAlertsTenant(connection,session,tenantId))).rejects.toThrow('quiescing');
      trace('quiesce and blocked drain',true);
    }catch(error){failed=true;throw error;}
    finally{
      finish();trace('worker settlement');
      try{await running;trace('worker settlement',true);}catch(error){trace('worker rejected');if(!failed)throw error;}
    }
    expect(send).toHaveBeenCalledTimes(1);
    expect((await physicalRows())[0].data).toMatchObject({state:'committed',releasePending:false,status:'complete',providerExecution:{phase:'returned',outcome:'accepted'}});
    trace('final purge drain');await workspace().assertPurgeDrained(tenantId,session=>operations.requireDrained(session,tenantId));
    await workspace().purgeTenant(tenantId,session=>operations.requireDrained(session,tenantId));
    trace('final purge drain',true);
  },MONGO_INTEGRATION_CASE_MS);
  it('uses fresh current evidence and one actual guarded adapter request, then commits the authentic physical terminal',async()=>{
    const job=await queued(),spy=jest.spyOn(prepared,'prepareTimerEvidence'),revalidated=jest.spyOn(operations,'revalidateExistingPin'),{send}=provider();spy.mockClear();
    await nativeOutbox.processDueJobs(new Date());
    const saved=await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findById(job._id).lean().exec(),physical=await physicalRows();
    expect(send).toHaveBeenCalledTimes(1);expect(spy).toHaveBeenCalledTimes(1);expect(revalidated).toHaveBeenCalledTimes(1);expect(saved).toMatchObject({status:'sent',providerAcceptanceState:'accepted',i4Execution:{state:'returned',outcome:'accepted'}});
    expect(saved?.expiresAt).toEqual(job.expiresAt);expect(physical).toHaveLength(1);
    expect(physical[0].data).toMatchObject({state:'committed',releasePending:false,providerExecution:{phase:'returned',outcome:'accepted'}});
    expect(physical[0].data.providerExecution.binding.jobId).toBe(String(job._id));
    expect(physical[0].data.operation.notificationAttemptHash).toBe(ruleEpisodeHash(physical[0].data.providerExecution.binding));
    expect(JSON.stringify(physical)).not.toMatch(/qa-only@example|fixture@example|https?:|snapshotUrl/);
    await nativeOutbox.processDueJobs(new Date(Date.now()+3600000));expect(send).toHaveBeenCalledTimes(1);
    await transaction(session=>operations.requireDrained(session,tenantId));spy.mockRestore();
  },MONGO_INTEGRATION_CASE_MS);
  it.each(['unknown','different_pin'] as const)('holds before provider begin when retained-pin verification is %s',async fault=>{
    const job=await queued(),{send}=provider(),client=Reflect.get(operations,'client'),original=Reflect.get(client,'send'),descriptor=Object.getOwnPropertyDescriptor(client,'send');let acquires=0;
    Reflect.set(client,'send',(pattern:{cmd:string},payload:unknown)=>{
      if(pattern.cmd===RULE_ACTIONABLE_PIN_COMMANDS.acquire&&++acquires===2){
        if(fault==='unknown')return throwError(()=>new Error('fixture_unknown_pin_reply'));
        const observed=Reflect.apply(original,client,[pattern,payload]);if(!isObservable(observed))throw new Error('fixture_pin_response_not_observable');
        return observed.pipe(map((response:any)=>{const pin={...response.data,issuedAt:response.data.issuedAt+1};return {data:{...pin,pinHash:ruleActionablePinHash(pin)}};}));
      }
      return Reflect.apply(original,client,[pattern,payload]);
    });
    try{await nativeOutbox.processDueJobs(new Date());}finally{if(descriptor)Object.defineProperty(client,'send',descriptor);else Reflect.deleteProperty(client,'send');}
    expect(acquires).toBe(2);expect(send).not.toHaveBeenCalled();
    expect(await connection.model(DeliveryAttemptEntity.name).countDocuments({tenantId,deliveryJobId:String(job._id)})).toBe(0);
    const after=await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findById(job._id).lean().exec();expect(Reflect.get(after??{},'i4Execution')).toBeUndefined();
  },MONGO_INTEGRATION_CASE_MS);
  it.each([null, [], {policyExecutionVersion:1,recipientKey:'recipient',occurrenceId:'occurrence',payloadHash:'invalid'}])('holds a malformed configured payload without a physical request: %j',async malformed=>{
    const shape=malformed===null?'null':Array.isArray(malformed)?'array':'object',trace=phaseTrace(`malformed_${shape}`);let phase='queue preparation';
    try{
      trace(phase);const job=await queued();
      expect(job.payload?.notificationDecision).toMatchObject({policyExecutionVersion:1,payloadHash:expect.stringMatching(/^[a-f0-9]{64}$/)});trace(phase,true);
      const {send}=provider();phase='payload corruption';trace(phase);
      await connection.model(DeliveryJobEntity.name).updateOne({_id:job._id},{$set:{'payload.notificationDecision':malformed}});trace(phase,true);
      phase='worker return';trace(phase);await nativeOutbox.processDueJobs(new Date());trace(phase,true);
      phase='no request or physical operation';trace(phase);
      expect(send).not.toHaveBeenCalled();expect(await physicalRows()).toHaveLength(0);trace(phase,true);
    }catch(error){trace(phase,false,true);throw error;}
  },MONGO_INTEGRATION_CASE_MS);
  it('gives the genuine parent-attributed reminder its own fresh physical lease and exactly one further provider request',async()=>{
    const firstJob=await queued();let count=0;const {send}=provider(jest.fn(async()=>({providerMessageId:`synthetic-causal-message-${++count}`}))),now=new Date();
    await nativeOutbox.processDueJobs(now);expect(send).toHaveBeenCalledTimes(1);
    const state=(await rows().findOne({tenantId,policyId:'east-policy',kind:'case'}).lean().exec())!.data,fact=state.facts[0],cp=fact.checkpoint;
    const selected=(await rows().findOne({tenantId,policyId:'east-policy',kind:'revision',key:'1'}).lean().exec())!.data as ReturnType<typeof policy>;
    const raw={version:1 as const,purpose:'policy_timer' as const,tenantId,operationId:'provider-reminder-timer',inputHash:'0'.repeat(64),policyId:'east-policy',policyRevision:state.revision,
      policyHash:policyHash(selected),caseId:state.id,caseVersion:state.version,timerGeneration:state.timerGeneration,dueAt:state.dueAt,attemptGeneration:0,factSnapshotHash:policyHash(state.facts),
      heads:[{tenantId,registryId,ruleId:fact.sourceId,episodeId:fact.episodeId,streamGeneration:cp.streamGeneration,decisionThrough:cp.decisionThrough,checkpointId:cp.id,checkpointHash:cp.hash}]};
    const operation={...raw,inputHash:ruleActionableOperationHash(raw)};await operations.enrollTimer(operation);const pin=await operations.acquire(operation);
    await transaction(session=>operations.consumeTimerInSession(session,operation,pin,async tx=>{
      const inputs=openPolicyFacts(clockProof,caseMilestone(),selected,open,ruleEpisodeHash(open),incidentId,'high',1)!;
      await new ResponsePolicyService(store,fixture().authority,undefined,undefined,()=>T0+1000,(inner,fact)=>capture.captureReminder(inner,fact)).runPreparedTimerInSession(tx,operation,inputs,T0+1000);
    }));await operations.release(operation);
    const reminder=(await rows().findOne({tenantId,kind:'actionable','data.kind':'reminder'}).lean().exec())!.data,
      transitionId=`policy-reminder:${ruleEpisodeHash([tenantId,reminder.id])}`,actual={version:1 as const,tenantId,causalActionId:transitionId,kind:'reminder' as const,transitionId,registryIds:[registryId]};
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);
    const reminderJob=await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findOne({tenantId,'payload.notificationDecision.occurrenceId':occurrenceId(actual)}).lean().exec();
    expect(reminderJob).toMatchObject({status:'queued'});expect(String(reminderJob!._id)).not.toBe(String(firstJob._id));expect(reminderJob!.retryAfter).toBeInstanceOf(Date);
    await nativeOutbox.processDueJobs(reminderJob!.retryAfter!);
    expect(send).toHaveBeenCalledTimes(2);const physical=await physicalRows();expect(physical).toHaveLength(2);
    expect(new Set(physical.map(row=>row.data.providerExecution.binding.occurrenceId)).size).toBe(2);
    expect(new Set(physical.map(row=>row.data.operation.sourceCausalActionId))).toEqual(new Set([identity.causalActionId,transitionId]));
  },30000); // Two real guarded dispatches plus timer capture; matches adjacent Mongo stress-case budget.
  for(const gate of ['consent','iam','quiet_hours','withdrawal'] as const){
  it(`holds a real queued job after current ${gate} revocation, without an attempt/request`,async()=>{
    const trace=gate==='quiet_hours'?phaseTrace('quiet_hours'):(_phase:string,_complete=false)=>undefined;
    trace('queue preparation');await queued();trace('queue preparation',true);trace('current revocation');
    if(gate==='consent')await rows().updateOne({tenantId,kind:'i4.policy-route'},{$set:{'data.consent':'opted_out'},$inc:{'data.revision':1}});
    if(gate==='iam')allowed=[];
    if(gate==='quiet_hours')await rows().updateOne({tenantId,kind:'i4.policy-route'},{$set:{'data.quietHours.blocked':Array.from({length:7},(_,day)=>({day,startMinute:0,endMinute:1440}))}});
    if(gate==='withdrawal')await rows().updateOne({tenantId,policyId:'east-policy',kind:'head'},{$set:{'data.enabled':false,'data.withdrawnThroughRevision':1}});
    trace('current revocation',true);const {send}=provider();trace('revoked worker return');await nativeOutbox.processDueJobs(new Date());trace('revoked worker return',true);expect(send).not.toHaveBeenCalled();
    expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
    expect(await rows().countDocuments({tenantId,kind:'i4.actionable-operation','data.providerExecution.phase':'executing'})).toBe(0);
    trace('no attempt or provider execution',true);
  },MONGO_INTEGRATION_CASE_MS);
  }
  it('repeats the route fence after native acquisition, rolling authorization back on a pre-provider consent change',async()=>{
    await queued();const {send}=provider(),original=Reflect.get(current,'withProviderCurrent');
    Reflect.set(current,'withProviderCurrent',async(token:object,operation:unknown,work:()=>Promise<unknown>)=>Reflect.apply(original,current,[token,operation,async()=>{
      await rows().updateOne({tenantId,kind:'i4.policy-route'},{$set:{'data.consent':'opted_out'},$inc:{'data.revision':1}});return work();
    }]));
    try{await nativeOutbox.processDueJobs(new Date());}finally{Reflect.set(current,'withProviderCurrent',original);}
    expect(send).not.toHaveBeenCalled();expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
    expect((await physicalRows())[0].data).toMatchObject({state:'aborted',releasePending:false});
  },MONGO_INTEGRATION_CASE_MS);
  it('consumes the private permit at the adapter boundary and renews an expired pre-call proof before a later request',async()=>{
    const trace=phaseTrace('expired_pre_call_permit');trace('queue preparation');await queued();trace('queue preparation',true);const {send}=provider(),attempts=connection.model(DeliveryAttemptEntity.name),create=attempts.create.bind(attempts);
    const spy=jest.spyOn(attempts,'create').mockImplementationOnce((async(...args:unknown[])=>{
      const value=await Reflect.apply(create,attempts,args);wall.mockReturnValue(T0+8000);return value;
    }) as never),now=new Date();
    trace('first permit attempt');try{await nativeOutbox.processDueJobs(now);trace('first permit attempt',true);}finally{spy.mockRestore();}
    expect(send).not.toHaveBeenCalled();expect((await physicalRows())[0].data.providerExecution.outcome).toBe('not_invoked');
    trace('second permit attempt');await nativeOutbox.processDueJobs(new Date(now.getTime()+3600000));trace('second permit attempt',true);expect(send).toHaveBeenCalledTimes(1);
    expect(await physicalRows()).toHaveLength(2);
    trace('one request across two physical leases',true);
  },MONGO_INTEGRATION_CASE_MS);
  it('retains one private logical lease and one provider request across an actual Mongo authorization write conflict',async()=>{
    await queued();const {execution,send}=provider(),holder=await connection.startSession(),generations=connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
    const originalUpdate=generations.findOneAndUpdate.bind(generations),originalLease=Reflect.get(current,'withProviderCurrent');let conflict=false,checks=0,phase='outside';
    const phases:Record<string,{entered:number;succeeded:number;failed:number;errors:unknown[]}>={},conflicts:Record<string,number>={},preparedBeforeLease:number[]=[],restores:Array<()=>void>=[];
    const safeError=(error:unknown)=>{const e=error as {code?:unknown;message?:unknown;hasErrorLabel?:(label:string)=>boolean};
      const allowed=['notification_provider_execution_unavailable','notification_provider_current_unavailable','notification_current_dispatch_changed','prepared_policy_operation_unavailable'];
      return {code:typeof e?.code==='number'?e.code:null,category:typeof e?.message==='string'&&allowed.includes(e.message)?e.message:'other',transient:e?.hasErrorLabel?.('TransientTransactionError')===true,unknownCommit:e?.hasErrorLabel?.('UnknownTransactionCommitResult')===true};};
    for(const name of ['prepare','begin']){const original=Reflect.get(execution,name);phases[name]={entered:0,succeeded:0,failed:0,errors:[]};
      Reflect.set(execution,name,async(...args:unknown[])=>{const prior=phase;phase=name;phases[name].entered++;
        try{if(name==='begin'&&!conflict){
          holder.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
          await generations.updateOne({tenantId},{$inc:{concurrencyVersion:1}},{session:holder});
        }
        const result=await Reflect.apply(original,execution,args);phases[name].succeeded++;return result;}
        catch(error){phases[name].failed++;phases[name].errors.push(safeError(error));throw error;}finally{phase=prior;}});
      restores.push(()=>{Reflect.set(execution,name,original);});}
    const originalBefore=execution.beforeProviderCall.bind(execution);phases.beforeProviderCall={entered:0,succeeded:0,failed:0,errors:[]};
    const beforeSpy=jest.spyOn(execution,'beforeProviderCall').mockImplementation(raw=>{const prior=phase;phase='beforeProviderCall';phases.beforeProviderCall.entered++;
      try{originalBefore(raw);phases.beforeProviderCall.succeeded++;}catch(error){phases.beforeProviderCall.failed++;phases.beforeProviderCall.errors.push(safeError(error));throw error;}finally{phase=prior;}});
    const acquire=jest.spyOn(operations,'acquire');
    const spy=jest.spyOn(generations,'findOneAndUpdate').mockImplementation(((...args:unknown[])=>{
      const query=Reflect.apply(originalUpdate,generations,args),execute=query.exec.bind(query);query.exec=async(...execArgs:unknown[])=>{
        checks++;try{return await Reflect.apply(execute,query,execArgs);}catch(error){const failure=error as {code?:number;hasErrorLabel?:(label:string)=>boolean};
          if(failure.code===112&&failure.hasErrorLabel?.('TransientTransactionError')){conflicts[phase]=(conflicts[phase]??0)+1;
            if(phase==='begin'&&!conflict&&holder.inTransaction()){conflict=true;await holder.commitTransaction();}}throw error;
        }};return query;
    }) as never);
    phases.leaseCallback={entered:0,succeeded:0,failed:0,errors:[]};
    Reflect.set(current,'withProviderCurrent',async(token:object,operation:unknown,work:()=>Promise<unknown>)=>Reflect.apply(originalLease,current,[token,operation,async()=>{
      const prior=phase;phase='leaseCallback';phases.leaseCallback.entered++;
      try{preparedBeforeLease.push((await physicalRows()).filter(row=>row.data.providerExecution?.phase==='prepared').length);
        const result=await work();phases.leaseCallback.succeeded++;return result;
      }catch(error){phases.leaseCallback.failed++;phases.leaseCallback.errors.push(safeError(error));throw error;}finally{phase=prior;}
    }]));
    try{await nativeOutbox.processDueJobs(new Date());expect(conflict).toBe(true);expect(checks).toBeGreaterThan(1);
      expect(conflicts.begin).toBe(1);expect(preparedBeforeLease).toEqual([1]);expect(acquire).toHaveBeenCalledTimes(1);expect(send).toHaveBeenCalledTimes(1);
    }catch(error){const jobs=await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).find({tenantId}).lean().exec(),all=await rows().find({tenantId,kind:'i4.actionable-operation'}).lean().exec(),groups:Record<string,number>={};
      for(const row of all){const key=JSON.stringify({state:row.data?.state,providerExecution:row.data?.providerExecution!==undefined});groups[key]=(groups[key]??0)+1;}
      console.log('fixture_conflict_phase_diagnostic',JSON.stringify({phases,conflicts,preparedBeforeLease,acquisitions:acquire.mock.calls.length,holderInTransaction:holder.inTransaction(),jobs:jobs.map(job=>({status:job.status,attemptCount:job.attemptCount,providerAcceptanceState:job.providerAcceptanceState,failureReason:['i4_provider_execution_unavailable','i4_provider_authority_unavailable'].includes(String(Reflect.get(job,'failureReason')))?Reflect.get(job,'failureReason'):'other'})),operationGroups:groups,attempts:await connection.model(DeliveryAttemptEntity.name).countDocuments({tenantId})}));throw error;
    }finally{spy.mockRestore();beforeSpy.mockRestore();acquire.mockRestore();for(const restore of restores)restore();Reflect.set(current,'withProviderCurrent',originalLease);if(holder.inTransaction())await holder.abortTransaction();await holder.endSession();}
  },30000);
  it('never expiry-aborts a live execution; cold owner and ordinary stale recovery cannot resend or purge it',async()=>{
    const job=await queued();let entered!:()=>void,leave!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{leave=resolve;});
    const {execution,send}=provider(jest.fn(async()=>{entered();await gate;return {providerMessageId:'synthetic-one-request'};}));
    const running=nativeOutbox.processDueJobs(new Date());let failed=false;
    try{
      await adapterAdmission(started,running);
      wall.mockReturnValue(T0+120000);
      const physical=(await physicalRows())[0],operation=physical.data.operation;
      const currentJob=await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findById(job._id).lean().exec(),again=jest.fn(async()=>undefined);
      expect(await execution.execute(currentJob!,again)).toBe('reconcile');expect(again).not.toHaveBeenCalled();
      await expect(operations.abort(operation)).rejects.toThrow();await expect(operations.recover(operation)).rejects.toThrow();
      const cold=new ConfiguredProviderExecution(connection,current,routes,routing,operations);expect(await cold.recover(operation)).toBe(false);
      await expect(transaction(session=>operations.requireDrained(session,tenantId))).rejects.toThrow('drain');
      await expect(workspace().purgeTenant(tenantId,session=>operations.requireDrained(session,tenantId))).rejects.toThrow('drain');
      expect(await connection.model(AlertIncidentEntity.name).countDocuments({tenantId})).toBe(1);
      await connection.model(DeliveryJobEntity.name).updateOne({_id:job._id},{$set:{claimExpiresAt:new Date(0)}});
      const other=new DeliveryOutboxService(connection.model(DeliveryJobEntity.name) as never,connection.model(DeliveryAttemptEntity.name) as never);
      Reflect.set(other,'requestDrain',()=>undefined);other.registerI4ProviderExecutionOwner(cold);other.registerI4AttemptGuard(value=>cold.assess(value));other.registerAdapter({provider:'smtp',channel:'email',send});
      try{await other.processDueJobs(new Date());}finally{other.onModuleDestroy();}
      expect(send).toHaveBeenCalledTimes(1);expect((await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findById(job._id).lean().exec())?.status).toBe('sending');
      expect((await operations.status(operation)).data?.status).toBe('open');expect(await execution.recover(operation)).toBe(false);
    }catch(error){failed=true;throw error;}
    finally{leave();try{await running;}catch(error){if(!failed)throw error;}}
    expect(send).toHaveBeenCalledTimes(1);expect((await physicalRows())[0].data.state).toBe('committed');
  },30000);
  it('uses a new private current proof and operation for a known-rejected retry, preserving one request per claim',async()=>{
    await queued();let count=0;const send=jest.fn(async()=>{if(count++===0)throw new DeliveryProviderError('synthetic rejection',{retryable:true});return {providerMessageId:'synthetic-second-claim'};});
    const {execution}=provider(send),spy=jest.spyOn(prepared,'prepareTimerEvidence');spy.mockClear();const now=new Date();
    await nativeOutbox.processDueJobs(now);expect(send).toHaveBeenCalledTimes(1);
    await nativeOutbox.processDueJobs(new Date(now.getTime()+3600000));expect(send).toHaveBeenCalledTimes(2);expect(spy).toHaveBeenCalledTimes(2);
    const physical=await physicalRows();expect(physical).toHaveLength(2);
    expect(new Set(physical.map(row=>row.data.operation.operationId)).size).toBe(2);
    expect(new Set(physical.map(row=>row.data.providerExecution.binding.claimToken)).size).toBe(2);
    expect(physical.map(row=>row.data.providerExecution.binding.attemptNumber).sort()).toEqual([1,2]);
    expect(await execution.recoverPage()).toBe(false);spy.mockRestore();
  },MONGO_INTEGRATION_CASE_MS);
  it('retains actual indeterminate acceptance as reconciliation, blocks repeat request/drain, and never infers no effect from expiry',async()=>{
    const job=await queued(),{send}=provider(jest.fn(async()=>{throw new DeliveryProviderError('synthetic lost acceptance',{retryable:true,acceptanceIndeterminate:true});}),true);
    await nativeOutbox.processDueJobs(new Date());expect(send).toHaveBeenCalledTimes(1);
    const physical=(await physicalRows())[0];expect(physical.data).toMatchObject({state:'committed',status:'reconciliation',providerExecution:{outcome:'indeterminate'}});
    const cold=new ConfiguredProviderExecution(connection,current,routes,routing,operations);expect(await cold.recover(physical.data.operation)).toBe(false);
    await expect(transaction(session=>operations.requireDrained(session,tenantId))).rejects.toThrow('drain');
    await expect(workspace().purgeTenant(tenantId,session=>operations.requireDrained(session,tenantId))).rejects.toThrow('drain');
    await nativeOutbox.processDueJobs(new Date(new Date().getTime()+86400000));expect(send).toHaveBeenCalledTimes(1);
    // Even missing marker metadata cannot turn retained unknown acceptance into a fresh pending claim.
    await connection.model(DeliveryJobEntity.name).updateOne({_id:job._id},{$unset:{i4Execution:1}});
    await nativeOutbox.processDueJobs(new Date(new Date().getTime()+86400000));expect(send).toHaveBeenCalledTimes(1);
    expect((await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findById(job._id).lean().exec())?.providerAcceptanceState).toBe('indeterminate');
    // Simulate the existing private-data TTL outcome; absence is not a no-effect receipt.
    await connection.model(DeliveryJobEntity.name).deleteOne({_id:job._id});await connection.model(DeliveryAttemptEntity.name).deleteMany({deliveryJobId:String(job._id)});
    expect(await cold.recover(physical.data.operation)).toBe(false);expect(send).toHaveBeenCalledTimes(1);
    await expect(transaction(session=>operations.requireDrained(session,tenantId))).rejects.toThrow('drain');
  },MONGO_INTEGRATION_CASE_MS);
  it('recovers a crash after genuine owner acceptance persistence without invoking the provider again',async()=>{
    await queued();const {execution,send}=provider(),finish=Reflect.get(execution,'finish');
    Reflect.set(execution,'finish',async()=>{throw new Error('synthetic crash before lease terminal');});
    try{await nativeOutbox.processDueJobs(new Date());}finally{Reflect.set(execution,'finish',finish);}
    expect(send).toHaveBeenCalledTimes(1);const physical=(await physicalRows())[0];expect(physical.data.state).toBe('open');
    const cold=new ConfiguredProviderExecution(connection,current,routes,routing,operations);expect(await cold.recover(physical.data.operation)).toBe(true);
    expect((await operations.status(physical.data.operation)).data?.status).toBe('committed');expect(send).toHaveBeenCalledTimes(1);expect(finish).toBeDefined();
  },MONGO_INTEGRATION_CASE_MS);
  it('drains a completed local generic terminal but refuses a conflicting or indeterminate one',async()=>{
    // Seeded owner records exercise the drain guard only; this does not claim provider delivery.
    const binding={tenantId,jobId:'fixture-job',claimToken:'fixture-claim'},base={version:2,kind:'generic_provider',tenantId,operationId:'generic-provider:fixture',cutHash:'a'.repeat(64),registryIds:['camera']};
    const operation={...base,inputHash:ruleEpisodeHash({...base,binding})},terminalBody={version:1,tenantId,operationId:base.operationId,inputHash:operation.inputHash,bindingHash:ruleEpisodeHash(binding),outcome:'accepted'};
    const [row]=await rows().create([{tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.generic-provider-operation',key:base.operationId,
      data:{operation,state:'committed',status:'complete',releasePending:false,providerExecution:{phase:'returned',binding,bindingHash:ruleEpisodeHash(binding),cutHash:base.cutHash,outcome:'accepted'},
        localTerminal:{...terminalBody,terminalHash:ruleEpisodeHash(terminalBody)}}}]);
    await transaction(session=>operations.requireDrained(session,tenantId));
    await rows().updateOne({_id:row._id},{$set:{'data.localTerminal.inputHash':'f'.repeat(64)}});
    await expect(transaction(session=>operations.requireDrained(session,tenantId))).rejects.toThrow('drain');
    await rows().updateOne({_id:row._id},{$set:{'data.localTerminal.inputHash':operation.inputHash,'data.providerExecution.outcome':'indeterminate'}});
    await expect(transaction(session=>operations.requireDrained(session,tenantId))).rejects.toThrow('drain');
  },MONGO_INTEGRATION_CASE_MS);
  it('holds a corrupt marker without making it automatically claimable or purgeable',async()=>{
    const job=await queued(),{send}=provider();await connection.model(DeliveryJobEntity.name).updateOne({_id:job._id},{$set:{i4Execution:{version:1,state:'corrupt',operationId:'foreign',inputHash:'a'.repeat(64),claimToken:'foreign'}}});
    await nativeOutbox.processDueJobs(new Date());expect(send).not.toHaveBeenCalled();expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
    expect(await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findById(job._id).lean().exec()).toMatchObject({status:'queued',attemptCount:0});
    await expect(transaction(session=>operations.requireDrained(session,tenantId))).rejects.toThrow('drain');
  },MONGO_INTEGRATION_CASE_MS);
});

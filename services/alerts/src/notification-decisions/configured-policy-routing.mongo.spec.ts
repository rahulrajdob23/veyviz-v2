import {PolicyNotificationTypes} from './policy-notification-types';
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

const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?
  `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`:JSON.stringify(value)??'null';
const digest=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('I3 actual AppService SOURCE and reminder capture â€” synthetic configured authority',()=>{
  const dbName=`i4_configured_route_${randomUUID().replaceAll('-','')}`,tenantId='tenant',registryId='camera-a';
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
    await connection.model(DeliveryJobEntity.name,DeliveryJobSchema).init();
    await connection.model(DeliveryAttemptEntity.name,DeliveryAttemptSchema).init();
    await connection.model(AlertEntity.name,AlertSchema).init();await connection.model(AlertIncidentEntity.name,AlertIncidentSchema).init();
    await connection.model(AlertTypeEntity.name,AlertTypeSchema).init();await connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema).init();
    await connection.model(AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema).init();
    await connection.model(AlertsIncidentJournalCursorEntity.name,AlertsIncidentJournalCursorSchema).init();
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(CameraEntity.name,CameraSchema).init();await connection.model(ZoneEntity.name,ZoneSchema).init();await connection.model(AgentEntity.name,AgentSchema).init();
    await connection.model(AlertsIncidentChangeEntity.name,AlertsIncidentChangeSchema).init();await connection.model(AlertsIncidentChangeCursorEntity.name,AlertsIncidentChangeCursorSchema).init();
    await connection.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema).init();
  });
  async function setup(acknowledgement: 'record_only'|'stop_reminders'='stop_reminders',sibling=false,pinned=false,notification?:ReturnType<typeof policy>['notifications']){
    for(const model of Object.values(connection.models))await model.deleteMany({});
    routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
    const journal=new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never,connection.model(AlertsIncidentJournalCursorEntity.name) as never);
    store=new MongoResponsePolicyStore(connection);const authority=new NotificationActionableAuthority(undefined,undefined,{
      assertTriggerInSession:(tx,fact,trigger)=>source.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
    const sourceNotifications=new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),authority);
    source=new MongoNotificationSourceOwner(connection,routing,sourceNotifications);capture=new PolicyActionableCapture(connection,source);
    const selected=policy();selected.location={kind:'drawing',id:'geometry',siteId:'site',revision:'geometry-rev'};
    if(notification)selected.notifications=notification;selected.acknowledgement=acknowledgement;selected.stages[0].condition={kind:'occurrence',selectorId:'crowd'};selected.stages[0].reminderMs=1000;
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
    await connection.model(AlertTypeEntity.name).create({tenantId,key:'person_down',label:'Fixture',category:'suspicious',defaultSeverity:'high',enabled:true,notifications:{email:['qa-only@example.invalid'],notifyOnSeverities:['medium','high','critical']}});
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
    iam=new NotificationRecipientAuthority(routing);allowed=[registryId];
    Reflect.set(iam,'client',{send:()=>of({data:allowed}),close:()=>undefined});
    const sourceRecipients=new RuntimeSourceRecipients(routing,iam,source);
    routes=new PolicyNotificationRoutes(connection,routing,iam,source,sourceRecipients,new PolicyNotificationTypes(connection,{currentCameraContext:async(tenantId,registryId)=>({tenantId,registryId,cameraId:'display-camera-a',agentId:'floor-a',siteId:'site'})}));
    owner=new ConfiguredPolicyCut(connection,source,prepared,operations,routes);
    const decisionStore=new MongoNotificationDecisionStore(connection),sourceCut=new MongoSourceOnlyCut(connection,decisionStore,source);
    current=new ConfiguredCurrentAuthority(owner,operations,new SourceAuthority(undefined,sourceCut,sourceCut,source),actual=>decisionStore.transaction(actual.tenantId,occurrenceId(actual),async tx=>(await tx.get<any>('i4.intent','head'))?.cut??null));
    nativeOutbox=new DeliveryOutboxService(connection.model(DeliveryJobEntity.name) as never,connection.model(DeliveryAttemptEntity.name) as never);
    const renderer=Object.assign(Object.create(NotificationService.prototype),{mailer:{},emailConfig:{from:'fixture@example.invalid'},waConfig:{enabled:false}}) as NotificationService;
    const delivery=new RuntimeConfiguredOutbox(connection.model(DeliveryJobEntity.name),nativeOutbox,routing,source,renderer,current,routes);
    notifications=new NotificationDecisionsService(decisionStore,current,routes,delivery,owner);
  }
  beforeEach(async()=>{wall=jest.spyOn(Date,'now').mockReturnValue(T0+2000);await setup();});
  afterEach(()=>{operations?.onModuleDestroy();prepared?.onModuleDestroy();iam?.onModuleDestroy();wall.mockRestore();});
  afterAll(async()=>{if(priorToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=priorToken;
    if(priorFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=priorFile;
    if(connection){
      try{
        if(connection.name!==dbName||!/^i4_configured_route_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');
        // Date.now is restored before teardown; Mongoose's heartbeat-based readyState can be stale.
        // Verify and use the same native client against the strictly owned database.
        const db=connection.getClient().db(dbName);
        expect(db.databaseName).toBe(dbName);
        expect((await db.command({ping:1})).ok).toBe(1);
        expect(await db.dropDatabase()).toBe(true);
      }finally{await connection.close();}
    }});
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
  it('requires a separate explicit policy route; SOURCE subscriptions authorize only SOURCE reasons',async()=>{
    await evaluate();await authorizeRoute({consent:'opted_out'});
    expect((await notifications.resolve(trigger())).status).toBe('resolved');
    const decision=(await rows().findOne({tenantId,kind:'i4.decision'}).lean().exec())!.data;
    const policyFact=(await rows().findOne({tenantId,policyId:'east-policy',kind:'actionable'}).lean().exec())!.data;
    expect(decision.payload.reasonIds).not.toContain(policyFact.id);
    expect(decision.recipient.eligibleReasonIds).not.toContain(policyFact.id);
    expect(await connection.model(DeliveryJobEntity.name).countDocuments()).toBe(0);
  });
  it('resolves the exact route and admits one actual guarded job under a current native dispatch pin, without a provider attempt',async()=>{
    await evaluate();await authorizeRoute();expect((await notifications.resolve(trigger())).status).toBe('resolved');
    const decision=(await rows().findOne({tenantId,kind:'i4.decision'}).lean().exec())!.data;
    const selected=(await rows().findOne({tenantId,policyId:'east-policy',kind:'actionable'}).lean().exec())!.data;
    expect(decision.payload.reasonIds).toContain(selected.id);
    await notifications.dispatch(trigger());
    const job=await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findOne({tenantId,sourceId:decision.key}).lean().exec();
    expect(job).toMatchObject({status:'queued',providerAcceptanceState:'not_started',i4Reference:{decisionKey:decision.key,recipientId:'recipient',principalId:'principal'}});
    expect(job?.idempotencyKey).not.toBe(decision.key);expect(job?.payload).toMatchObject({subject:'Response policy notification'});
    expect(JSON.stringify(job?.payload)).not.toMatch(/https?:|snapshotUrl|mediaUrl|person_down/);
    expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
    expect(await rows().countDocuments({tenantId,kind:'i4.actionable-operation','data.state':'committed'})).toBe(2);
    await notifications.dispatch(trigger());expect(await connection.model(DeliveryJobEntity.name).countDocuments()).toBe(1);
    expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
    const publicRows=await rows().find({tenantId,kind:{$in:['i4.configured-cut','i4.receipt']}}).lean().exec();
    expect(JSON.stringify(publicRows)).not.toMatch(/qa-only@example|https?:|mediaUrl|snapshotUrl/);
  });
  it.each(['type','severity','purpose','quiet_hours','camera','consent'] as const)('keeps SOURCE eligible but excludes a policy reason denied by %s',async gate=>{
    await evaluate();const selected=route();
    if(gate==='type')selected.typeKeys=['other-type'];if(gate==='severity')selected.severities=[] as never;
    if(gate==='purpose')selected.purposes=['security'];if(gate==='camera')selected.registryIds=['foreign-camera'];if(gate==='consent')selected.consent='opted_out';
    if(gate==='quiet_hours')selected.quietHours.blocked=Array.from({length:7},(_,day)=>({day,startMinute:0,endMinute:1440}));
    if(gate==='severity')selected.severities=['critical'];
    // Camera mismatch is an independently corrupted owner row, not an authorized admin save.
    if(gate==='camera'){await authorizeRoute();await rows().updateOne({tenantId,kind:'i4.policy-route'},{$set:{'data.registryIds':['foreign-camera']}});}
    else await authorizeRoute(selected);
    expect((await notifications.resolve(trigger())).status).toBe('resolved');
    const fact=(await rows().findOne({tenantId,kind:'actionable'}).lean().exec())!.data;
    expect((await rows().findOne({tenantId,kind:'i4.decision'}).lean().exec())?.data?.payload?.reasonIds).not.toContain(fact.id);
  });
  it('denies a foreign route ref or unverified configuration actor and returns only opaque readonly choices',async()=>{
    await expect(routes.save({tenantId,internalToken:'fixture-token',actorId:'machine',actorType:'device',permissionId:'alerts.response_policies.configure',allowedCameraIds:[registryId]},route(),0)).rejects.toThrow();
    await authorizeRoute();const choices=await routes.choices(tenantId,'east-policy',route().stageId,new Set([registryId]));
    expect(choices).toEqual([{routeRef:route().routeRef,channel:'email',revision:1}]);expect(JSON.stringify(choices)).not.toMatch(/qa-only|principal|https?:/);
    expect(await routes.choices(tenantId,'east-policy',route().stageId,new Set(['foreign']))).toEqual([]);
    const selected=policy();selected.stages[0].routeRefs=[route().routeRef];
    expect(await routes.allows(selected,new Set([registryId]))).toBe(true);
    selected.stages[0].routeRefs=[policyRouteRef('foreign','east-policy',route().stageId,'recipient')];expect(await routes.allows(selected,new Set([registryId]))).toBe(false);
  });
  it('rejects foreign completion metadata before the route resolver can read another tenant source',async()=>{
    await evaluate();await authorizeRoute();const value=await owner.prepare(trigger()),spy=jest.spyOn(source,'readCurrentInSession');spy.mockClear();
    try{
      await rows().updateOne({...sourceScope(),kind:SOURCE_COMPLETION_KIND},{$set:{'data.tenantId':'foreign'}});
      await expect(routes.resolve(value.cut,Date.now())).rejects.toThrow();expect(spy).not.toHaveBeenCalled();
    }finally{spy.mockRestore();await operations.abort(value.operation);await operations.release(value.operation);await operations.advanceCutSlot(value.operation);}
  });
  it('allows routeRefs only through the explicit readonly owner and still requires the current drawing/rule scope',async()=>{
    await authorizeRoute();const selected=policy();selected.location={kind:'drawing',id:'geometry',siteId:'site',revision:'geometry-rev'};
    selected.selectors[0].ruleRevisions=['rule-rev'];selected.stages[0].routeRefs=[route().routeRef];
    const scope=new ResponsePolicyTopologyScope(routes);
    Reflect.set(scope,'client',{send:()=>of({data:projectionFixture()}),close:()=>undefined});
    expect(await scope.allows(selected,new Set([registryId]),true)).toBe(true);
    expect(await new ResponsePolicyTopologyScope().allows(selected,new Set([registryId]),true)).toBe(false);
    expect(await scope.allows({...selected,location:{...selected.location,revision:'foreign-revision'}},new Set([registryId]),true)).toBe(false);
    await scope.onModuleDestroy();
  });
  it('rechecks route revision, consent, IAM and quiet hours at dispatch and cancels a queued job after revocation',async()=>{
    await evaluate();await authorizeRoute();await notifications.resolve(trigger());await notifications.dispatch(trigger());
    expect(await connection.model(DeliveryJobEntity.name).countDocuments({status:'queued'})).toBe(1);
    allowed=[];await notifications.dispatch(trigger());
    expect(await connection.model(DeliveryJobEntity.name).countDocuments({status:'queued'})).toBe(0);
    expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
  });
  it('fences a policy-route change between recipient preflight and the native consume transaction',async()=>{
    await evaluate();await authorizeRoute();await notifications.resolve(trigger());
    const original=current.prepareDispatch.bind(current),spy=jest.spyOn(current,'prepareDispatch').mockImplementationOnce(async(...args)=>{
      const token=await original(...args);await rows().updateOne({tenantId,kind:'i4.policy-route'},{$inc:{'data.revision':1},$set:{'data.consent':'opted_out'}});return token;
    });
    try{await notifications.dispatch(trigger());}finally{spy.mockRestore();}
    expect(await connection.model(DeliveryJobEntity.name).countDocuments()).toBe(0);
    expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
    expect(await rows().countDocuments({tenantId,kind:'i4.actionable-operation','data.state':'aborted'})).toBe(1);
  });
  it('rolls native queued admission and decision back together, then retries without another logical decision',async()=>{
    await evaluate();await authorizeRoute();await notifications.resolve(trigger());
    const original=nativeOutbox.enqueueI4IntentInSession.bind(nativeOutbox);
    const spy=jest.spyOn(nativeOutbox,'enqueueI4IntentInSession').mockImplementationOnce(async(...args)=>{await original(...args);throw new Error('fixture_after_native_enqueue');});
    try{await notifications.dispatch(trigger());}finally{spy.mockRestore();}
    expect(await connection.model(DeliveryJobEntity.name).countDocuments()).toBe(0);
    expect(await rows().countDocuments({tenantId,kind:'i4.decision'})).toBe(1);
    await notifications.dispatch(trigger());expect(await connection.model(DeliveryJobEntity.name).countDocuments()).toBe(1);
    expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
  });
  it('uses the original policy route and parent origin for a distinct reminder, with neutral reminder rendering',async()=>{
    await evaluate();await authorizeRoute();await notifications.resolve(trigger());await notifications.dispatch(trigger());
    expect(await connection.model(DeliveryJobEntity.name).countDocuments()).toBe(1);
    const state=(await rows().findOne({tenantId,policyId:'east-policy',kind:'case'}).lean().exec())!.data,fact=state.facts[0],cp=fact.checkpoint;
    const selected=(await rows().findOne({tenantId,policyId:'east-policy',kind:'revision',key:'1'}).lean().exec())!.data as ReturnType<typeof policy>;
    const raw={version:1 as const,purpose:'policy_timer' as const,tenantId,operationId:'route-reminder-timer',inputHash:'0'.repeat(64),policyId:'east-policy',policyRevision:state.revision,
      policyHash:policyHash(selected),caseId:state.id,caseVersion:state.version,timerGeneration:state.timerGeneration,dueAt:state.dueAt,attemptGeneration:0,factSnapshotHash:policyHash(state.facts),
      heads:[{tenantId,registryId,ruleId:fact.sourceId,episodeId:fact.episodeId,streamGeneration:cp.streamGeneration,decisionThrough:cp.decisionThrough,checkpointId:cp.id,checkpointHash:cp.hash}]};
    const operation={...raw,inputHash:ruleActionableOperationHash(raw)};await operations.enrollTimer(operation);const pin=await operations.acquire(operation);
    await transaction(session=>operations.consumeTimerInSession(session,operation,pin,async tx=>{
      const inputs=openPolicyFacts(clockProof,caseMilestone(),selected,open,ruleEpisodeHash(open),incidentId,'high',1)!;
      await new ResponsePolicyService(store,fixture().authority,undefined,undefined,()=>T0+1000,(inner,fact)=>capture.captureReminder(inner,fact)).runPreparedTimerInSession(tx,operation,inputs,T0+1000);
    }));await operations.release(operation);
    const reminder=(await rows().findOne({tenantId,kind:'actionable','data.kind':'reminder'}).lean().exec())!.data;
    const transitionId=`policy-reminder:${ruleEpisodeHash([tenantId,reminder.id])}`,actual={version:1 as const,tenantId,causalActionId:transitionId,kind:'reminder' as const,transitionId,registryIds:[registryId]};
    expect((await notifications.resolve(actual)).status).toBe('resolved');await notifications.dispatch(actual);
    const job=await connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findOne({tenantId,'payload.notificationDecision.occurrenceId':occurrenceId(actual)}).lean().exec();
    expect(job?.payload).toMatchObject({subject:'Response policy reminder'});expect(job?.status).toBe('queued');
    await notifications.dispatch(trigger());expect(await connection.model(DeliveryJobEntity.name).countDocuments({status:'queued'})).toBe(2);
    expect(await connection.model(DeliveryAttemptEntity.name).countDocuments()).toBe(0);
  });
  it('inherits only an explicit current type mode with selected initial occasion and no saved route',async()=>{
    await setup('stop_reminders',false,false,{mode:'alert_type_defaults',responseTypeKey:'person_down',occasions:['initial']});
    await evaluate();expect(await rows().countDocuments({tenantId,kind:'i4.policy-route'})).toBe(0);
    expect((await notifications.resolve(trigger())).status).toBe('resolved');
    const fact=(await rows().findOne({tenantId,kind:'actionable'}).lean().exec())!.data;
    expect((await rows().findOne({tenantId,kind:'i4.decision'}).lean().exec())?.data?.payload?.reasonIds).toContain(fact.id);
  });
  it.each(['disabled','unselected_initial'] as const)('keeps original SOURCE independent while omitting policy sends for %s',async mode=>{
    await setup('stop_reminders',false,false,{mode:mode==='disabled'?'disabled':'alert_type_defaults',responseTypeKey:'person_down',occasions:mode==='disabled'?['initial']:['reminder']});
    await evaluate();await authorizeRoute();expect((await notifications.resolve(trigger())).status).toBe('resolved');
    const fact=(await rows().findOne({tenantId,kind:'actionable'}).lean().exec())!.data;
    expect((await rows().findOne({tenantId,kind:'i4.decision'}).lean().exec())?.data?.payload?.reasonIds).not.toContain(fact.id);
  });

});

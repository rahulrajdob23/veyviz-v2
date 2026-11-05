// Cloud-only fixture: actual AppService SOURCE and policy/timer owners; configured
// Analytics receipt and clock/work authority remain synthetic fixture inputs.
import {createHash,randomUUID} from 'node:crypto';
import {ruleActionableOperationHash,ruleActionablePinHash,RULE_ACTIONABLE_PIN_COMMANDS} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {createConnection,type ClientSession,type Connection} from 'mongoose';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {AlertEntity,AlertSchema} from '../models/alert.model';
import {AlertIncidentEntity,AlertIncidentSchema} from '../models/alert-incident.model';
import {AlertTypeEntity,AlertTypeSchema} from '../models/alert-type.model';
import {NotificationRoutingEntity,NotificationRoutingSchema} from '../models/notification-routing.model';
import {AlertsIncidentJournalEntity,AlertsIncidentJournalSchema,AlertsIncidentJournalCursorEntity,AlertsIncidentJournalCursorSchema} from '../models/alerts-incident-journal.model';
import {AlertsIncidentJournalService} from '../services/alerts-incident-journal.service';
import {NotificationRoutingService} from '../services/notification-routing.service';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema,MongoResponsePolicyStore,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {fixture,policy,milestone,milestoneFacts,T0} from '../response-policy/response-policy.test-fixtures';
import {policyHash,type PolicyStore} from '../response-policy/response-policy.contract';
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

const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?
  `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`:JSON.stringify(value)??'null';
const digest=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('I3 actual AppService SOURCE and reminder capture — synthetic configured authority',()=>{
  const dbName=`i3_real_source_${randomUUID().replaceAll('-','')}`,tenantId='tenant',registryId='camera-a';
  const open=RuleEpisodeOpenSchema.parse({tenantId,registryId,ruleId:'crowd-rule',episodeId:'episode',cameraId:'display-camera-a',siteId:'site',
    ruleRevisionId:'rule-rev',ruleHash:`sha256:${'c'.repeat(64)}`,calibrationVersion:1,geometryId:'geometry',geometryRevisionId:'geometry-rev',geometryHash:'geometry-hash',
    alertTypeKey:'person_down',openedAt:new Date(T0).toISOString(),sourceEventId:'event-1',measurementBindingIds:['binding'],measuredEvidence:{occupancy:12}});
  const eventId=ruleEpisodeEventId(open,'open');let incidentId='';
  let connection:Connection,store:MongoResponsePolicyStore,source:MongoNotificationSourceOwner,capture:PolicyActionableCapture,identity:PolicyProgressIdentity,original:unknown;
  const priorToken=process.env.INTERNAL_SERVICE_TOKEN,priorFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const rows=()=>connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL),sourceScope=()=>({tenantId,policyId:sourceControlPolicyId(tenantId)});
  function caseMilestone(){
    const base=milestone(),{payloadHash:_checkpointHash,...checkpointBody}=base.checkpoint;
    const updated={...checkpointBody,ruleHash:open.ruleHash},checkpoint={...updated,payloadHash:policyHash(updated)};
    const {payloadHash:_milestoneHash,...body}=base,updatedMilestone={...body,checkpoint};
    return RuleMilestoneV1Schema.parse({...updatedMilestone,payloadHash:policyHash(updatedMilestone)});
  }

  async function transaction<T>(work:(session:ClientSession)=>Promise<T>){const session=await connection.startSession();try{
    const result=await session.withTransaction(async()=>({value:await work(session)}),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    if(!result)throw new Error('fixture_transaction_unconfirmed');return result.value;
  }finally{await session.endSession();}}
  beforeAll(async()=>{
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    connection=await createConnection(uri!,{dbName}).asPromise();
    await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    await connection.model(AlertEntity.name,AlertSchema).init();await connection.model(AlertIncidentEntity.name,AlertIncidentSchema).init();
    await connection.model(AlertTypeEntity.name,AlertTypeSchema).init();await connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema).init();
    await connection.model(AlertsIncidentJournalEntity.name,AlertsIncidentJournalSchema).init();
    await connection.model(AlertsIncidentJournalCursorEntity.name,AlertsIncidentJournalCursorSchema).init();
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(CameraEntity.name,CameraSchema).init();await connection.model(ZoneEntity.name,ZoneSchema).init();await connection.model(AgentEntity.name,AgentSchema).init();
    await connection.model(AlertsIncidentChangeEntity.name,AlertsIncidentChangeSchema).init();await connection.model(AlertsIncidentChangeCursorEntity.name,AlertsIncidentChangeCursorSchema).init();
    await connection.model(ALERTS_OUTBOX_MODEL,AlertsWorkflowOutboxSchema).init();
  });
  async function setup(acknowledgement: 'record_only'|'stop_reminders'='stop_reminders'){
    for(const model of Object.values(connection.models))await model.deleteMany({});
    const routing=new NotificationRoutingService(connection.model(NotificationRoutingEntity.name) as never,connection.model(AlertTypeEntity.name) as never);
    const journal=new AlertsIncidentJournalService(connection.model(AlertsIncidentJournalEntity.name) as never,connection.model(AlertsIncidentJournalCursorEntity.name) as never);
    store=new MongoResponsePolicyStore(connection);const authority=new NotificationActionableAuthority(undefined,undefined,{
      assertTriggerInSession:(tx,fact,trigger)=>source.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
    const notifications=new NotificationDecisionsService(new MongoNotificationDecisionStore(connection),authority);
    source=new MongoNotificationSourceOwner(connection,routing,notifications);capture=new PolicyActionableCapture(connection,source);
    const selected=policy();selected.acknowledgement=acknowledgement;selected.stages[0].condition={kind:'occurrence',selectorId:'crowd'};selected.stages[0].reminderMs=1000;
    await new ResponsePolicyService(store,fixture().authority,undefined,undefined,()=>T0).savePolicy(selected,0,'fixture-actor','fixture-publish');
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
      configuredAuthority:{contractVersion:'analytics.configured-rule-evaluation.v1' as const,capabilityVersion:1 as const,authorityRef:'fixture',expiresAt:new Date(Date.now()+3600000).toISOString()},
      bindings:[{measurementBindingId:'binding',authorityEventId:'authority-event',admitted:true,status:'current_applied' as const,workGeneration:1}],obligations:[rule],
      completions:[{...rule,decisionId:m.checkpoint.checkpointId,decisionHash:m.checkpoint.payloadHash,result:'true' as const,effectsHash:'e'.repeat(64)}],boundaryCompletions:[],effects:[{ruleId:rule.ruleId,decisionId:m.checkpoint.checkpointId,effectHash:'d'.repeat(64),operation:'open' as const}],policyEvaluation:'not_performed' as const};
    const receipt={...body,receiptHash:digest(body)},intakePolicy=`i4-configured-intake:${digest([tenantId,registryId,body.actionId])}`;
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
  }
  beforeEach(async()=>setup());
  afterAll(async()=>{if(priorToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=priorToken;
    if(priorFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=priorFile;
    if(connection){try{if(connection.name!==dbName||!/^i3_real_source_[a-f0-9]{32}$/.test(dbName))throw new Error('fixture_cleanup_scope');await connection.dropDatabase();}finally{await connection.close();}}});
  function service(){const progress=new ConfiguredPolicyProgress(connection),base=fixture().authority,
    testAuthority={...base,verifyMilestone:async(input:ReturnType<typeof milestone>,selected:ReturnType<typeof policy>)=>
      milestoneFacts(input,selected).map(value=>({...value,fact:{...value.fact,incidentId}}))};
    const scoped:PolicyStore={transaction:(tenant,policyId,work)=>store.transaction(tenant,policyId,tx=>progress.run(tx,identity,original as never,work))};
    return new ResponsePolicyService(scoped,testAuthority,undefined,undefined,()=>T0,(tx,fact)=>capture.capture(tx,identity,fact));
  }
  it('atomically enrolls the evaluator actionable on the original SOURCE and replays without duplication',async()=>{
    expect(eventId).not.toBe(caseMilestone().checkpoint.sources[0].eventId);
    expect(await rows().countDocuments({tenantId,policyId:'east-policy',kind:'case'})).toBe(0);
    const originalTrigger={version:1 as const,tenantId,causalActionId:identity.causalActionId,kind:'source_event' as const,triggerEventId:eventId,registryIds:[registryId]};
    const worker=service(),result=await worker.acceptMilestone('east-policy',caseMilestone(),T0);
    expect(result.data.status).toBe('accepted');const action=await rows().findOne({tenantId,policyId:'east-policy',kind:'actionable'}).lean().exec();
    const head=await rows().findOne({tenantId,policyId:occurrencePolicyId(occurrenceId({version:1,tenantId,causalActionId:identity.causalActionId,kind:'source_event',triggerEventId:eventId,registryIds:[registryId]})),kind:'i4.intent',key:'head'}).lean().exec();
    expect(head?.data?.trigger).toEqual(originalTrigger);
    expect(head?.data?.references.filter((ref:{kind:string;id:string})=>ref.kind==='i3_actionable'&&ref.id===action?.key)).toHaveLength(1);
    expect(head?.data?.status).toBe('collecting');expect(head?.data?.cut).toBeUndefined();
    expect((await service().acceptMilestone('east-policy',caseMilestone(),T0)).data.status).toBe('duplicate');
    expect(await rows().countDocuments({tenantId,policyId:'east-policy',kind:'actionable'})).toBe(1);
  });
  it('rolls back policy and I4 together after capture failure, then retries once',async()=>{
    const sourceOccurrence=occurrencePolicyId(occurrenceId({version:1,tenantId,causalActionId:identity.causalActionId,kind:'source_event',triggerEventId:eventId,registryIds:[registryId]}));
    const before=await rows().findOne({tenantId,policyId:sourceOccurrence,kind:'i4.intent',key:'head'}).lean().exec();
    expect(await rows().countDocuments({tenantId,policyId:'east-policy',kind:'case'})).toBe(0);
    const originalCapture=capture.capture.bind(capture),spy=jest.spyOn(capture,'capture').mockImplementationOnce(async(...args)=>{await originalCapture(...args);throw new Error('fixture_after_capture');});
    try{await expect(service().acceptMilestone('east-policy',caseMilestone(),T0)).rejects.toThrow('fixture_after_capture');}finally{spy.mockRestore();}
    expect(await rows().countDocuments({tenantId,policyId:'east-policy',kind:'actionable'})).toBe(0);
    expect(await rows().countDocuments({tenantId,policyId:'east-policy',kind:'case'})).toBe(0);
    expect(await rows().countDocuments({tenantId,kind:'i4.policy-progress-result'})).toBe(0);
    expect((await rows().findOne({tenantId,policyId:sourceOccurrence,kind:'i4.intent',key:'head'}).lean().exec())?.data).toEqual(before?.data);
    expect(await rows().countDocuments({...sourceScope(),kind:SOURCE_COMPLETION_KIND,key:identity.causalActionId})).toBe(1);
    expect(await rows().countDocuments({tenantId,kind:'i4.trigger','data.kind':'i3_actionable'})).toBe(0);
    expect((await service().acceptMilestone('east-policy',caseMilestone(),T0)).data.status).toBe('accepted');
    expect(await rows().countDocuments({tenantId,kind:'i4.trigger','data.kind':'i3_actionable'})).toBe(1);
  });
  it('captures distinct timer slots from the original stage without inventing a SOURCE event',async()=>{
    await service().acceptMilestone('east-policy',caseMilestone(),T0);
    const authority={...fixture().authority,verifyCheckpoint:async(_checkpoint:unknown,selected:ReturnType<typeof policy>)=>milestoneFacts(caseMilestone(),selected).map(value=>({...value,fact:{...value.fact,incidentId}}))};
    const timer=new ResponsePolicyService(store,authority,undefined,{current:async()=>caseMilestone().checkpoint},()=>T0+1000,
      (tx,fact)=>capture.captureReminder(tx,fact));
    await timer.runDue(tenantId,'east-policy',T0+1000);
    const reminder=await rows().findOne({tenantId,policyId:'east-policy',kind:'actionable','data.kind':'reminder'}).lean().exec();
    expect(reminder?.data?.occurredAt).toBe(T0+1000);
    const transitionId=`policy-reminder:${ruleEpisodeHash([tenantId,reminder?.key])}`;
    const trigger={version:1 as const,tenantId,causalActionId:transitionId,kind:'reminder' as const,transitionId,registryIds:[registryId]};
    const head=await rows().findOne({tenantId,policyId:occurrencePolicyId(occurrenceId(trigger)),kind:'i4.intent',key:'head'}).lean().exec();
    expect(head?.data?.references).toHaveLength(1);expect(head?.data?.references[0].kind).toBe('i3_actionable');
    expect(head?.data?.status).toBe('collecting');expect(head?.data?.cut).toBeUndefined();
    await timer.runDue(tenantId,'east-policy',T0+1000);
    expect(await rows().countDocuments({tenantId,policyId:'east-policy',kind:'actionable','data.kind':'reminder'})).toBe(1);
    await timer.runDue(tenantId,'east-policy',T0+2000);
    expect(await rows().countDocuments({tenantId,policyId:'east-policy',kind:'actionable','data.kind':'reminder'})).toBe(2);
  });

  it('holds the timer transaction when the durable stage lineage is missing',async()=>{
    await service().acceptMilestone('east-policy',caseMilestone(),T0);
    await rows().deleteOne({tenantId,policyId:'east-policy',kind:'i4.policy-actionable-origin'});
    const authority={...fixture().authority,verifyCheckpoint:async(_checkpoint:unknown,selected:ReturnType<typeof policy>)=>milestoneFacts(caseMilestone(),selected).map(value=>({...value,fact:{...value.fact,incidentId}}))};
    const timer=new ResponsePolicyService(store,authority,undefined,{current:async()=>caseMilestone().checkpoint},()=>T0+1000,
      (tx,fact)=>capture.captureReminder(tx,fact));
    await expect(timer.runDue(tenantId,'east-policy',T0+1000)).rejects.toThrow('policy_actionable_capture_unavailable');
    expect(await rows().countDocuments({tenantId,policyId:'east-policy',kind:'actionable','data.kind':'reminder'})).toBe(0);
  });
  it('suppresses reminders after acknowledgement when configured to stop them',async()=>{
    await service().acceptMilestone('east-policy',caseMilestone(),T0);
    const current=await rows().findOne({tenantId,policyId:'east-policy',kind:'case'}).lean().exec();
    const authority={...fixture().authority,verifyCheckpoint:async(_checkpoint:unknown,selected:ReturnType<typeof policy>)=>milestoneFacts(caseMilestone(),selected).map(value=>({...value,fact:{...value.fact,incidentId}}))};
    const timer=new ResponsePolicyService(store,authority,undefined,{current:async()=>caseMilestone().checkpoint},()=>T0+1000,
      (tx,fact)=>capture.captureReminder(tx,fact));
    await timer.humanAction(tenantId,'east-policy',current!.key,'fixture-actor','acknowledge',current!.data.version,'fixture-ack',T0+1);
    await timer.runDue(tenantId,'east-policy',T0+1000);
    expect(await rows().countDocuments({tenantId,policyId:'east-policy',kind:'actionable','data.kind':'reminder'})).toBe(0);
  });

  it('does not create reminders after withdrawal from an unacknowledged case',async()=>{
    await service().acceptMilestone('east-policy',caseMilestone(),T0);
    const authority={...fixture().authority,verifyCheckpoint:async(_checkpoint:unknown,selected:ReturnType<typeof policy>)=>milestoneFacts(caseMilestone(),selected).map(value=>({...value,fact:{...value.fact,incidentId}}))};
    const timer=new ResponsePolicyService(store,authority,undefined,{current:async()=>caseMilestone().checkpoint},()=>T0+1000,
      (tx,fact)=>capture.captureReminder(tx,fact));
    await timer.withdraw(tenantId,'east-policy','fixture-actor',1);
    await timer.runDue(tenantId,'east-policy',T0+1000);
    expect(await rows().countDocuments({tenantId,policyId:'east-policy',kind:'actionable','data.kind':'reminder'})).toBe(0);
  });

  it('captures an acknowledged reminder when the pinned policy records acknowledgement only',async()=>{
    await setup('record_only');
    await service().acceptMilestone('east-policy',caseMilestone(),T0);
    const current=await rows().findOne({tenantId,policyId:'east-policy',kind:'case'}).lean().exec();
    const authority={...fixture().authority,verifyCheckpoint:async(_checkpoint:unknown,selected:ReturnType<typeof policy>)=>milestoneFacts(caseMilestone(),selected).map(value=>({...value,fact:{...value.fact,incidentId}}))};
    const timer=new ResponsePolicyService(store,authority,undefined,{current:async()=>caseMilestone().checkpoint},()=>T0+1000,
      (tx,fact)=>capture.captureReminder(tx,fact));
    await timer.humanAction(tenantId,'east-policy',current!.key,'fixture-actor','acknowledge',current!.data.version,'fixture-ack',T0+1);
    await timer.runDue(tenantId,'east-policy',T0+1000);
    const reminder=await rows().findOne({tenantId,policyId:'east-policy',kind:'actionable','data.kind':'reminder'}).lean().exec();
    expect(reminder?.data?.occurredAt).toBe(T0+1000);
    const transitionId=`policy-reminder:${ruleEpisodeHash([tenantId,reminder?.key])}`;
    const trigger={version:1 as const,tenantId,causalActionId:transitionId,kind:'reminder' as const,transitionId,registryIds:[registryId]};
    const head=await rows().findOne({tenantId,policyId:occurrencePolicyId(occurrenceId(trigger)),kind:'i4.intent',key:'head'}).lean().exec();
    expect(head?.data?.references).toHaveLength(1);expect(head?.data?.status).toBe('collecting');expect(head?.data?.cut).toBeUndefined();
  });

  it('retries a released abort in the next durable slot and captures one reminder',async()=>{
    const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const owner=new PreparedPolicyOperation(connection);
    try{
      await service().acceptMilestone('east-policy',caseMilestone(),T0);
      const caseRow=await rows().findOne({tenantId,policyId:'east-policy',kind:'case'}).lean().exec();
      const state=caseRow!.data as import('../response-policy/response-policy.contract').CaseState;
      const revision=await rows().findOne({tenantId,policyId:'east-policy',kind:'revision',key:String(state.revision)}).lean().exec();
      const fact=state.facts[0],cut=fact.checkpoint!,dueAt=state.dueAt!;
      const head={tenantId,registryId:fact.registryId,ruleId:fact.sourceId,episodeId:fact.episodeId,streamGeneration:cut.streamGeneration,
        decisionThrough:cut.decisionThrough,checkpointId:cut.id,checkpointHash:cut.hash};
      const raw={version:1 as const,purpose:'policy_timer' as const,tenantId,operationId:'timer-slot-zero',inputHash:'0'.repeat(64),policyId:'east-policy',
        policyRevision:state.revision,policyHash:policyHash(revision!.data),caseId:state.id,caseVersion:state.version,
        timerGeneration:state.timerGeneration,dueAt,attemptGeneration:0,factSnapshotHash:policyHash(state.facts),heads:[head]};
      const first={...raw,inputHash:ruleActionableOperationHash(raw)};
      await owner.enrollTimer(first);await owner.abort(first);
      await expect(owner.advanceTimerSlot(first)).rejects.toThrow('prepared_policy_operation_unavailable');
      Reflect.set(owner,'client',{send:({cmd}:{cmd:string},payload:{operation?:typeof first;tenantId:string;operationId:string;inputHash:string;terminal:string})=>{
        if(cmd===RULE_ACTIONABLE_PIN_COMMANDS.release)return of({data:{version:1,tenantId:payload.tenantId,operationId:payload.operationId,inputHash:payload.inputHash,terminal:payload.terminal}});
        const operation=payload.operation!,issuedAt=Date.now(),value={version:1 as const,tenantId:operation.tenantId,operationId:operation.operationId,
          inputHash:operation.inputHash,heads:operation.heads,issuedAt,validUntil:issuedAt+60000,pinHash:'0'.repeat(64)};
        return of({data:{...value,pinHash:ruleActionablePinHash(value)}});
      },close:()=>undefined});
      await owner.release(first);await owner.advanceTimerSlot(first);await owner.advanceTimerSlot(first);
      const next={...raw,operationId:'timer-slot-one',attemptGeneration:1},operation={...next,inputHash:ruleActionableOperationHash(next)};
      await owner.enrollTimer(operation);const pin=await owner.acquire(operation),session=await connection.startSession();
      const selected=policy();selected.stages[0].condition={kind:'occurrence',selectorId:'crowd'};selected.stages[0].reminderMs=1000;
      const inputs=milestoneFacts(caseMilestone(),selected).map(value=>({...value,fact:{...value.fact,incidentId}})),authority=fixture().authority;
      try{await session.withTransaction(async()=>owner.consumeTimerInSession(session,operation,pin,async tx=>{
        const evaluator=new ResponsePolicyService(store,authority,undefined,undefined,()=>T0+1000,(inner,fact)=>capture.captureReminder(inner,fact));
        await evaluator.runPreparedTimerInSession(tx,operation,inputs,T0+1000);
      }));}finally{await session.endSession();}
      expect((await owner.status(operation)).data?.status).toBe('committed');
      expect(await rows().countDocuments({tenantId,policyId:'east-policy',kind:'actionable','data.kind':'reminder'})).toBe(1);
      expect(await rows().countDocuments({tenantId,kind:'i4.intent','data.trigger.kind':'reminder'})).toBe(1);
    }finally{owner.onModuleDestroy();if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;
      if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
  });

});

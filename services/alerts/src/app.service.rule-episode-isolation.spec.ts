import {measurementWorkCanonical} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {milestone as policyMilestone,policy as fixturePolicy} from './response-policy/response-policy.test-fixtures';
import {policyCatalogFenceScope} from './response-policy/response-policy.store';
import {workHeadKey} from './notification-decisions/alerts-work-current-projection';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-decisions/notification-pending-owner';
import {ConfigService} from '@nestjs/config';
import {DeliveryJobEntity,DeliveryJobSchema} from './models/delivery-job.model';
import {DeliveryAttemptEntity,DeliveryAttemptSchema} from './models/delivery-attempt.model';
import {DeliveryOutboxService} from './services/delivery-outbox.service';
import {NotificationRecipientAuthority} from './notification-decisions/notification-recipient-authority';
import {NotificationRuntime} from './notification-decisions/notification-runtime';
import {NotificationService} from './notification.service';
import {touchActiveAlertsTenant} from './notification-decisions/alerts-tenant-fence';
import {createHash} from 'node:crypto';
import {NotificationRoutingEntity,NotificationRoutingSchema} from './models/notification-routing.model';
import {NotificationRoutingService} from './services/notification-routing.service';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from './response-policy/response-policy.store';
import {MongoNotificationDecisionStore} from './notification-decisions/notification-decisions.store';
import {NotificationDecisionsService} from './notification-decisions/notification-decisions.service';
import {NotificationActionableAuthority} from './notification-decisions/notification-actionable-authority';
import {MongoNotificationSourceOwner} from './notification-decisions/source-owner/notification-source-owner';
import {sourceControlPolicyId,SOURCE_CONTROL_KIND} from './notification-decisions/source-owner/notification-source-owner.contract';
import {ConfiguredActionIntake} from './notification-decisions/configured-action-intake';
import {ConfiguredActionJoin} from './notification-decisions/configured-action-join';
import { AlertsWorkspaceStore } from './services/alerts-workspace.store';
import { AlertsLedgerFactsService } from './services/alerts-ledger-facts.service';
import { AlertsTriageService } from './services/alerts-triage.service';
// Cloud Build isolated transactional Mongo only; no provider effects or staging database access.
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { from, of } from 'rxjs';
import { AppService } from './app.service';
import { AlertEntity, AlertSchema } from './models/alert.model';
import { AlertTypeEntity, AlertTypeSchema } from './models/alert-type.model';
import { CameraEntity, CameraSchema } from './models/camera.model';
import { ZoneEntity, ZoneSchema } from './models/zone.model';
import { AgentEntity, AgentSchema } from './models/agent.model';
import { AlertIncidentEntity, AlertIncidentSchema } from './models/alert-incident.model';
import { AlertsIncidentJournalEntity, AlertsIncidentJournalSchema, AlertsIncidentJournalCursorEntity, AlertsIncidentJournalCursorSchema } from './models/alerts-incident-journal.model';
import { AlertsIncidentChangeEntity, AlertsIncidentChangeSchema, AlertsIncidentChangeCursorEntity, AlertsIncidentChangeCursorSchema } from './models/alerts-incident-change.model';
import { AlertTriageGenerationEntity, AlertTriageGenerationSchema, AlertTriageReceiptEntity, AlertTriageReceiptSchema } from './models/alert-triage.model';
import { LedgerFactDispatcher } from '../../operations-ledger/src/services/ledger-fact-dispatcher';
import { AlertsTriageProjectionService } from '../../operations-ledger/src/alerts-triage-projection.service';
import { OperationsLedgerService } from '../../operations-ledger/src/operations-ledger.service';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from '../../operations-ledger/src/models/operations-alert-triage-tenant-fence.model';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from '../../operations-ledger/src/models/operations-ledger-outbox-event.model';
import { OperationsAlertTriageTransitionEntity, OperationsAlertTriageTransitionSchema } from '../../operations-ledger/src/models/operations-alert-triage-transition.model';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALERTS_OUTBOX_MODEL, AlertsOutboxStore, AlertsWorkflowOutboxSchema } from './workflow/alerts-outbox.store';
import { AlertsIncidentJournalService } from './services/alerts-incident-journal.service';
import { AlertsIncidentChangesService } from './services/alerts-incident-changes.service';
import { AlertTypesService } from './services/alert-types.service';
import { RuleEpisodeOpenSchema, ruleEpisodeEventId, ruleEpisodeHash } from './dto/rule-episode.dto';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri ? describe : describe.skip)('I1 canonical camera episode owner isolation', () => {
  const dbName = `i1_episode_${randomUUID().replaceAll('-', '')}`;
  let connection: Connection, owner: AppService;
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  const notify = jest.fn().mockResolvedValue(undefined);
  const model = (name: string) => connection.model<Record<string, any>>(name);
  const opening = (registryId = 'registry-a', tenantId = 'tenant-a') => RuleEpisodeOpenSchema.parse({
    tenantId, registryId, ruleId: 'shared-rule', episodeId: `ep-camera-${registryId}`, cameraId: `display-${registryId}`,
    siteId: 'site-a', ruleRevisionId: 'original-revision', ruleHash: 'original-hash', calibrationVersion: 1,
    geometryId: 'geometry-a', geometryRevisionId: 'geometry-revision', geometryHash: 'geometry-hash',
    alertTypeKey: 'i1-fixture', openedAt: new Date(Date.now() - 5000).toISOString(), sourceEventId: `open-${registryId}`,
    measurementBindingIds: ['count'], measuredEvidence: { occupancy: 10 },
  });
  const observation = (input: ReturnType<typeof opening>, registryId: string | undefined = input.registryId) => ({
    tenantId: input.tenantId, ruleId: input.ruleId, episodeId: input.episodeId,
    ...(registryId === undefined ? {} : { registryId }), sourceEventId: `observe-${input.registryId}`,
    occurredAt: new Date(Date.parse(input.openedAt) + 1000).toISOString(), measuredEvidence: { occupancy: 12 },
  });
  const closing = (input: ReturnType<typeof opening>) => ({ tenantId: input.tenantId,
    registryId: input.registryId, ruleId: input.ruleId, episodeId: input.episodeId,
    closedAt: new Date(Date.parse(input.openedAt) + 2000).toISOString(), reason: 'condition_cleared' as const,
    sourceEventId: `close-${input.registryId}` });
  const makeOwner = () => Object.assign(Object.create(AppService.prototype), {
    alertModel: model(AlertEntity.name), incidentModel: model(AlertIncidentEntity.name),
    triageGenerationModel: model(AlertTriageGenerationEntity.name), cameraModel: model(CameraEntity.name),
    zoneModel: model(ZoneEntity.name), agentModel: model(AgentEntity.name),
    alertTypes: new AlertTypesService(model(AlertTypeEntity.name) as never),
    incidentJournal: new AlertsIncidentJournalService(model(AlertsIncidentJournalEntity.name) as never, model(AlertsIncidentJournalCursorEntity.name) as never),
    incidentChanges: new AlertsIncidentChangesService(model(AlertsIncidentChangeEntity.name) as never,
      model(AlertsIncidentChangeCursorEntity.name) as never, model(AlertEntity.name) as never),
    alertsOutbox: new AlertsOutboxStore(model(ALERTS_OUTBOX_MODEL) as never),
    topologyClient: { send: (pattern: { cmd: string }, payload: { tenantId: string }) => of({ tenantId: payload.tenantId,
      items: pattern.cmd === 'cameras.registry' ? ['registry-a', 'registry-b'].map(id => ({ id,
        tenantId: payload.tenantId, cameraId: `display-${id}`, agentId: 'floor-a', siteId: 'site-a', name: id, permitted: true })) :
        pattern.cmd === 'sites.list' ? [{ id: 'site-a', tenantId: payload.tenantId, name: 'Site' }] :
          pattern.cmd === 'agents.list' ? [{ id: 'floor-a', tenantId: payload.tenantId, siteId: 'site-a', name: 'Floor' }] : [] }) },
    notifier: { notify }, storage: { isEnabled: () => false }, watchlistEvents: {}, redis: null,
    signedUrlCache: new Map(), logger: { log: jest.fn(), warn: jest.fn(), verbose: jest.fn() },
  }) as AppService;

  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('I1 requires transactional Mongo');
    connection.model(DeliveryJobEntity.name,DeliveryJobSchema);
    connection.model(DeliveryAttemptEntity.name,DeliveryAttemptSchema);
    connection.model(AlertEntity.name, AlertSchema);
    connection.model(AlertTypeEntity.name, AlertTypeSchema);
    connection.model(NotificationRoutingEntity.name,NotificationRoutingSchema);
    connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema);
    connection.model(CameraEntity.name, CameraSchema);
    connection.model(ZoneEntity.name, ZoneSchema);
    connection.model(AgentEntity.name, AgentSchema);
    connection.model(AlertIncidentEntity.name, AlertIncidentSchema);
    connection.model(AlertsIncidentJournalEntity.name, AlertsIncidentJournalSchema);
    connection.model(AlertsIncidentJournalCursorEntity.name, AlertsIncidentJournalCursorSchema);
    connection.model(AlertsIncidentChangeEntity.name, AlertsIncidentChangeSchema);
    connection.model(AlertsIncidentChangeCursorEntity.name, AlertsIncidentChangeCursorSchema);
    connection.model(AlertTriageGenerationEntity.name, AlertTriageGenerationSchema);
    connection.model(AlertTriageReceiptEntity.name, AlertTriageReceiptSchema);
    connection.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
    connection.model(OperationsAlertTriageTenantFenceEntity.name, OperationsAlertTriageTenantFenceSchema);
    connection.model(OperationsAlertTriageTransitionEntity.name, OperationsAlertTriageTransitionSchema);
    connection.model(ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxSchema);
    await Promise.all(Object.values(connection.models).map(value => value.init()));
    process.env.INTERNAL_SERVICE_TOKEN = 'synthetic-i1-fixture';
  }, 30000);
  beforeEach(async () => {
    notify.mockClear();
    await Promise.all(Object.values(connection.models).map(value => value.deleteMany({})));
    await connection.collection('alerts_daily').deleteMany({});
    await model(AlertTypeEntity.name).create(['tenant-a', 'tenant-b'].map(tenantId => ({ tenantId,
      key: 'i1-fixture', label: 'I1 fixture', category: 'suspicious', defaultSeverity: 'high', enabled: true })));
    owner = makeOwner();
  });
  afterAll(async () => {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    if (connection) {
      if (connection.name !== dbName || !/^i1_episode_[a-f0-9]{32}$/.test(dbName)) throw new Error('Foreign fixture cleanup refused');
      await connection.dropDatabase(); await connection.close();
    }
  });

  it.each([['receipt-first','false'],['source-first','unknown'],['receipt-first','true'],['source-first','true']] as const)('recovers joined native SOURCE decisions in %s order with sibling %s held',async (order,siblingResult)=>{
    const routing=new NotificationRoutingService(model(NotificationRoutingEntity.name) as never,model(AlertTypeEntity.name) as never);
    await routing.setSettings('tenant-a',{recipients:[]});
    const activation=await connection.startSession();try{await activation.withTransaction(async()=>{
      await touchActiveAlertsTenant(connection,activation,'tenant-a');
      await model(AlertTriageGenerationEntity.name).updateOne({tenantId:'tenant-a'},{$set:{i4EverAdmitted:true}},{session:activation});
      const drain={version:1,tenantId:'tenant-a',prepareId:'fixture-prepare',writerGeneration:7,throughJournalRevision:0,quiescedAt:1};
      await model(RESPONSE_POLICY_MODEL).create([{tenantId:'tenant-a',policyId:sourceControlPolicyId('tenant-a'),kind:SOURCE_CONTROL_KIND,key:'head',
        data:{version:2,writerGeneration:7,throughJournalRevision:0,prepareId:'fixture-prepare',drainReceiptHash:ruleEpisodeHash(drain),status:'active'}},
        {tenantId:'tenant-a',policyId:sourceControlPolicyId('tenant-a'),kind:'i4.cutover-drain',key:'fixture-prepare',data:drain}],{session:activation,ordered:true});
    });}finally{await activation.endSession();}
    const store=new MongoNotificationDecisionStore(connection);let source!:MongoNotificationSourceOwner;
    const authority=new NotificationActionableAuthority(undefined,undefined,{assertTriggerInSession:(tx,fact,trigger)=>source.assertTriggerInSession(tx,fact,trigger),assertCutInSession:async()=>false});
    const decisions=new NotificationDecisionsService(store,authority);source=new MongoNotificationSourceOwner(connection,routing,decisions);
    Object.assign(owner,{notificationSourceCapture:source});
    const open={...opening(),ruleHash:`sha256:${'c'.repeat(64)}`},observe=observation(open),detectionId=ruleEpisodeEventId(observe,'observe',observe.sourceEventId);
    const otherOpen={...open,ruleId:'other-rule',episodeId:'other-episode',sourceEventId:'open-other'},otherObserve=observation(otherOpen);
    const otherDetectionId=ruleEpisodeEventId(otherObserve,'observe',otherObserve.sourceEventId),otherEffectHash='8'.repeat(64);
    const effectHash='f'.repeat(64),legacyPayloadHash=ruleEpisodeHash(observe);
    const ruleHash=`sha256:${'c'.repeat(64)}`;
    // The policy rows are fixture setup; the recovery below uses the actual SOURCE snapshot and policy owner.
    const sample=fixturePolicy();
    const configuredPolicy={...sample,tenantId:open.tenantId,policyId:'fixture-policy',location:{...sample.location,siteId:open.siteId},
      selectors:sample.selectors.map(selector=>({...selector,sourceId:open.ruleId,registryIds:[open.registryId]}))};
    await model(RESPONSE_POLICY_MODEL).create([
      {tenantId:open.tenantId,policyId:configuredPolicy.policyId,kind:'head',key:'head',data:{revision:1,publishedRevision:1,enabled:true}},
      {tenantId:open.tenantId,policyId:configuredPolicy.policyId,kind:'revision',key:'1',data:configuredPolicy},
    ]);
    const checkpoint=(decisionId:string,ruleId:string,result:'true'|'false'|'unknown')=>{
      const original=policyMilestone(result==='true'?1:2,Date.parse(observe.occurredAt),result).checkpoint;
      const {payloadHash:_hash,episodeId:_episode,...rest}=original;
      const content={...rest,checkpointId:decisionId,tenantId:open.tenantId,registryId:open.registryId,siteId:open.siteId,ruleId,
        ruleRevisionId:open.ruleRevisionId,ruleHash,episodeState:result==='true'?'active' as const:'none' as const,
        ...(result==='true'?{episodeId:ruleId===open.ruleId?open.episodeId:otherOpen.episodeId}:{}),
        geometry:{...original.geometry,id:open.geometryId,revisionId:open.geometryRevisionId,hash:open.geometryHash,projectionSeq:1,calibrationVersion:1},condition:{...original.condition,result},
        sources:original.sources.map(source=>({...source,measurementBindingId:'binding-a',eventId:observe.sourceEventId,publisherId:'publisher-a',sourceInstanceId:'source-a'})),
        predicates:original.predicates.map(predicate=>({...predicate,bindingIds:['binding-a']}))};
      const canonical=(v:unknown):string=>Array.isArray(v)?`[${v.map(canonical).join(',')}]`:v&&typeof v==='object'?
        `{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canonical((v as Record<string,unknown>)[k])}`).join(',')}}`:JSON.stringify(v)??'null';
      return {...content,payloadHash:createHash('sha256').update(canonical(content)).digest('hex')};
    };
    const positive=checkpoint('decision-a',open.ruleId,'true'),negative=checkpoint('decision-b','other-rule',siblingResult);
    const decisionHash=positive.payloadHash;
    const effect={version:1,tenantId:open.tenantId,registryId:open.registryId,ruleId:open.ruleId,episodeId:open.episodeId,streamGeneration:1,
      decisionId:'decision-a',decisionHash,operation:'observe' as const,effectHash,legacyPayloadHash,detectionId};
    const otherEffect={version:1,tenantId:otherOpen.tenantId,registryId:otherOpen.registryId,ruleId:otherOpen.ruleId,episodeId:otherOpen.episodeId,streamGeneration:1,
      decisionId:'decision-b',decisionHash:negative.payloadHash,operation:'observe' as const,effectHash:otherEffectHash,legacyPayloadHash:ruleEpisodeHash(otherObserve),detectionId:otherDetectionId};
    const rule={ruleId:open.ruleId,ruleRevisionId:open.ruleRevisionId,ruleHash},otherRule={ruleId:'other-rule',ruleRevisionId:open.ruleRevisionId,ruleHash};
    const body={version:1 as const,actionId:'action-a',tenantId:open.tenantId,registryId:open.registryId,sourceInstanceId:'source-a',frameEventId:observe.sourceEventId,
      framePayloadHash:'a'.repeat(64),projectionSeq:1,projectionHash:'b'.repeat(64),calibrationVersion:1,
      assignment:{tenantId:open.tenantId,registryId:open.registryId,assignmentId:'assignment-a',measurementBindingIds:['binding-a'],publisherId:'publisher-a',installationRef:'installation-a',sessionEpoch:1,sourceInstanceId:'source-a',workGeneration:1,state:'active' as const,expiresAt:new Date(Date.now()+3600000).toISOString()},
      configuredAuthority:{contractVersion:'analytics.configured-rule-evaluation.v1' as const,capabilityVersion:1 as const,authorityRef:'configured-a',expiresAt:new Date(Date.now()+3600000).toISOString()},
      bindings:[{measurementBindingId:'binding-a',authorityEventId:'work-a',admitted:true,status:'current_applied' as const,workGeneration:1}],obligations:[rule,otherRule],
      completions:[{...rule,decisionId:'decision-a',decisionHash,result:'true' as const,effectsHash:'e'.repeat(64)},
        {...otherRule,decisionId:'decision-b',decisionHash:negative.payloadHash,result:siblingResult,effectsHash:'9'.repeat(64)}],boundaryCompletions:[],
      effects:[{ruleId:open.ruleId,decisionId:'decision-a',effectHash,operation:'observe' as const},...(siblingResult==='true'?[{ruleId:otherOpen.ruleId,decisionId:'decision-b',effectHash:otherEffectHash,operation:'observe' as const}]:[])],policyEvaluation:'not_performed' as const};
    const canonical=(v:unknown):string=>Array.isArray(v)?`[${v.map(canonical).join(',')}]`:v&&typeof v==='object'?
      `{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canonical((v as Record<string,unknown>)[k])}`).join(',')}}`:JSON.stringify(v)??'null';
    const receipt={...body,receiptHash:createHash('sha256').update(canonical(body)).digest('hex')};
    const originalMilestone=policyMilestone(1,Date.parse(observe.occurredAt),'true');
    const {payloadHash:_milestoneHash,...originalMilestoneFields}=originalMilestone;
    const milestoneId=`rule-milestone:${createHash('sha256').update(canonical([open.tenantId,open.registryId,open.ruleId,open.episodeId,positive.streamGeneration,positive.milestoneThrough])).digest('hex')}`;
    const milestoneFields={...originalMilestoneFields,milestoneId,tenantId:open.tenantId,registryId:open.registryId,ruleId:open.ruleId,
      episodeId:open.episodeId,streamGeneration:positive.streamGeneration,checkpoint:positive};
    const verifiedMilestone={...milestoneFields,payloadHash:createHash('sha256').update(canonical(milestoneFields)).digest('hex')};
    let tamperSiblingEffect=false;
    const fakeOwner={send:(pattern:{cmd:string},query:{decisionId?:string;effectHash?:string})=>pattern.cmd==='analytics.measurements.configured-action.effect.read.v1'?
      of({data:{effect:query.effectHash===otherEffectHash?(tamperSiblingEffect?{...otherEffect,legacyPayloadHash:'0'.repeat(64)}:otherEffect):effect,sourceEventId:observe.sourceEventId}}):pattern.cmd==='analytics.measurements.configured-action.milestone.read.v1'?
      of({data:verifiedMilestone}):pattern.cmd==='analytics.measurements.configured-action.decision.read.v1'?
        of({data:{decisionKind:'current',decisionId:query.decisionId,decisionHash:query.decisionId==='decision-a'?positive.payloadHash:negative.payloadHash,
          sourceEventId:observe.sourceEventId,checkpoint:query.decisionId==='decision-a'?positive:negative,sourceEvidence:'verified_retained'}}):of({data:receipt}),close:()=>undefined};
    const intake=new ConfiguredActionIntake(connection),join=new ConfiguredActionJoin(connection,source);
    Reflect.set(intake,'client',fakeOwner);Reflect.set(join,'client',fakeOwner);
    if(order==='receipt-first'){await intake.accept(receipt);
      expect(await model(RESPONSE_POLICY_MODEL).countDocuments({tenantId:open.tenantId,kind:'i4.configured-policy-pending'})).toBe(0);
      expect(await model(RESPONSE_POLICY_MODEL).countDocuments({tenantId:open.tenantId,kind:'i4.configured-policy-decision'})).toBe(0);}
    await owner.openRuleEpisode(open);await owner.observeRuleEpisode(observe);
    expect(notify).not.toHaveBeenCalled();
    expect((await owner.openRuleEpisode(open)).data.status).toBe('duplicate');expect(notify).not.toHaveBeenCalled();
    if(order==='source-first')await intake.accept(receipt);
    const candidate=await model(RESPONSE_POLICY_MODEL).findOne({tenantId:open.tenantId,kind:'i4.configured-effect-pending','data.candidate.effectHash':effectHash}).lean();
    expect(await join.reconcile(open.tenantId,candidate!.policyId,candidate!.key)).toBe('joined');
    expect(await join.reconcile(open.tenantId,candidate!.policyId,candidate!.key)).toBe('joined');
    expect(await join.reconcile('other-tenant',candidate!.policyId,candidate!.key)).toBe('held');
    expect((await model(RESPONSE_POLICY_MODEL).findOne({_id:candidate!._id}).lean())?.data).toMatchObject({status:'joined',join:{detectionId,effectHash}});
    expect((await model(RESPONSE_POLICY_MODEL).findOne({tenantId:open.tenantId,kind:'i4.configured-action-intake'}).lean())?.data).toMatchObject({status:'awaiting_source_owner',receipt:{policyEvaluation:'not_performed'}});
    const records=model(RESPONSE_POLICY_MODEL),pendingKey={tenantId:open.tenantId,policyId:candidate!.policyId,kind:'i4.configured-policy-pending',key:candidate!.key};
    expect(await records.countDocuments({kind:'i4.configured-policy-decision'})).toBe(0);
    await records.collection.createIndex(I4_PENDING_INDEX_KEYS,{name:I4_PENDING_INDEX,partialFilterExpression:I4_PENDING_INDEX_PARTIAL});
    const ownerScope=policyCatalogFenceScope(open.tenantId),scope={tenantId:open.tenantId,policyId:ownerScope.policyId};
    const hash=(value:unknown)=>createHash('sha256').update(measurementWorkCanonical(value)).digest('hex');
    const planBody={version:1 as const,authorityEventId:'plan-a',expectedGeneration:0,fence:{tenantId:open.tenantId,planGeneration:1,state:'enabled' as const,
      decision:{version:1 as const,tenantId:open.tenantId,status:'eligible' as const,reason:'plan_includes_ai' as const,planId:'premium',planRevision:1,entitlementRevision:1},sourceOperationId:'plan-op',actorId:'admin'}};
    const plan={...planBody,payloadHash:hash(planBody)},commercialAuthority={version:1 as const,planGeneration:1,authorityEventId:plan.authorityEventId,payloadHash:plan.payloadHash};
    const workBody={version:2 as const,authorityEventId:'work-a',expectedGeneration:0,fence:receipt.assignment,commercialAuthority};
    await records.create([{...scope,kind:'i4.plan-head',key:'head',data:plan},
      {...scope,kind:'i4.config-head',key:open.registryId,data:{tenantId:open.tenantId,registryId:open.registryId,projectionSeq:1,calibrationVersion:1,payloadHash:receipt.projectionHash,state:'enabled',phase:'final'}},
      {...scope,kind:'i4.admission-epoch',key:'head',data:{},fence:1},
      {...scope,kind:'i4.work-head',key:workHeadKey(open.registryId,'binding-a'),data:{...workBody,payloadHash:hash(workBody)}}]);
    const oldDid=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN,oldDidFile=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
    const jobs=model(DeliveryJobEntity.name),attempts=model(DeliveryAttemptEntity.name),outbox=new DeliveryOutboxService(jobs as never,attempts as never);
    const iam=new NotificationRecipientAuthority(routing),notification=new NotificationService(new ConfigService({}));
    const attach=(runtime:NotificationRuntime)=>{
      Reflect.set(Reflect.get(runtime,'policyDecision'),'client',fakeOwner);
      Reflect.set(Reflect.get(runtime,'preparedPolicy'),'client',fakeOwner);
      Reflect.set(Reflect.get(runtime,'policyWork'),'client',{send:()=>of({data:{fence:receipt.assignment,authorityEventId:'work-a',projectionSeq:1,calibrationVersion:1}}),close:()=>undefined});
    };
    const firstRuntime=new NotificationRuntime(connection,routing,iam,outbox,notification,jobs);attach(firstRuntime);
    try{
      process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN='fixture-did-token';delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
      await records.updateOne({...scope,kind:'i4.config-head',key:open.registryId},{$set:{'data.phase':'hold','data.state':'disabled'}});
      await records.updateOne(pendingKey,{$set:{'data.nextAttemptAt':0}});await firstRuntime.recoverPolicy();
      expect(await records.countDocuments({kind:'i4.configured-policy-decision'})).toBe(0);
      await records.updateOne({...scope,kind:'i4.config-head',key:open.registryId},{$set:{'data.phase':'final','data.state':'enabled'}});
      await records.updateOne(pendingKey,{$set:{'data.nextAttemptAt':0}});
      await firstRuntime.recoverPolicy();expect(await records.countDocuments({kind:'i4.configured-policy-decision'})).toBe(1);
      firstRuntime.onModuleDestroy();const restarted=new NotificationRuntime(connection,routing,iam,outbox,notification,jobs);attach(restarted);
      try{
        if(siblingResult==='true'){
          // The action receipt alone cannot authorize a second detection before its native SOURCE is joined.
          await records.updateOne(pendingKey,{$set:{'data.nextAttemptAt':0}});await restarted.recoverPolicy();
          expect((await records.findOne(pendingKey).lean())?.data).toMatchObject({status:'pending',nextIndex:1});
          expect(await records.countDocuments({kind:'i4.configured-policy-decision'})).toBe(1);
          await owner.openRuleEpisode(otherOpen);await owner.observeRuleEpisode(otherObserve);
          const otherCandidate=await records.findOne({tenantId:open.tenantId,kind:'i4.configured-effect-pending','data.candidate.effectHash':otherEffectHash}).lean();
          expect(await join.reconcile('other-tenant',otherCandidate!.policyId,otherCandidate!.key)).toBe('held');
          expect(await join.reconcile(open.tenantId,otherCandidate!.policyId,otherCandidate!.key)).toBe('joined');
          tamperSiblingEffect=true;await records.updateOne(pendingKey,{$set:{'data.nextAttemptAt':0}});await restarted.recoverPolicy();
          expect((await records.findOne(pendingKey).lean())?.data).toMatchObject({status:'pending',nextIndex:1});tamperSiblingEffect=false;
          const joinedOther=await records.findOne({_id:otherCandidate!._id}).lean(),originalHash=joinedOther!.data.join.sourceCompletionHash;
          await records.updateOne({_id:otherCandidate!._id},{$set:{'data.join.sourceCompletionHash':'0'.repeat(64)}});
          await records.updateOne(pendingKey,{$set:{'data.nextAttemptAt':0}});await restarted.recoverPolicy();
          expect((await records.findOne(pendingKey).lean())?.data).toMatchObject({status:'pending',nextIndex:1});
          await records.updateOne({_id:otherCandidate!._id},{$set:{'data.join.sourceCompletionHash':originalHash}});
        }
        await records.updateOne(pendingKey,{$set:{'data.nextAttemptAt':0}});await restarted.recoverPolicy();
        const work=Reflect.get(restarted,'policyWork'),prepare=work.prepare.bind(work);
        const headKey={tenantId:open.tenantId,policyId:configuredPolicy.policyId,kind:'head',key:'head'};
        const head=await records.findOne(headKey).lean();
        const prepareSpy=jest.spyOn(work,'prepare').mockImplementationOnce(async (assignment:unknown)=>{
          const proof=await prepare(assignment);
          await records.updateOne(headKey,{$set:{'data.revision':2}});
          return proof;
        });
        await records.updateOne(pendingKey,{$set:{'data.nextAttemptAt':0}});await restarted.recoverPolicy();
        expect(await records.countDocuments({tenantId:open.tenantId,policyId:configuredPolicy.policyId,kind:'receipt',key:milestoneId})).toBe(0);
        expect((await records.findOne(pendingKey).lean())?.data).toMatchObject({status:'pending',policyIndex:0});
        await records.updateOne(headKey,{$set:{data:head!.data}});
        await records.updateOne(pendingKey,{$set:{'data.nextAttemptAt':0}});await restarted.recoverPolicy();
        expect(prepareSpy).toHaveBeenCalledTimes(2);prepareSpy.mockRestore();
        const decisions=await records.find({tenantId:open.tenantId,kind:'i4.configured-policy-decision'}).lean();
        expect(decisions.map(row=>row.data.result).sort()).toEqual(['true',siblingResult].sort());
        expect((await records.findOne(pendingKey).lean())?.data).toMatchObject({status:'pending',nextIndex:2,policyIndex:0,retryCount:1,
          reason:siblingResult==='unknown'?'configured_rule_result_unknown':'capture_coverage_and_clock_authority_unavailable'});
        expect((await records.findOne({tenantId:open.tenantId,policyId:configuredPolicy.policyId,kind:'receipt',key:milestoneId}).lean())?.data).toMatchObject({status:'held',reason:'current_owner_authority_unavailable'});
        // A later recovery obtains a new owner preflight; missing clock proof stays held.
        await records.updateOne({...scope,kind:'i4.config-head',key:open.registryId},{$set:{'data.phase':'hold','data.state':'disabled'}});
        await records.updateOne(pendingKey,{$set:{'data.nextAttemptAt':0}});await restarted.recoverPolicy();
        expect((await records.findOne(pendingKey).lean())?.data).toMatchObject({status:'pending',retryCount:1});
        await records.updateOne({...scope,kind:'i4.config-head',key:open.registryId},{$set:{'data.phase':'final','data.state':'enabled'}});
        await records.updateOne(pendingKey,{$set:{'data.nextAttemptAt':0}});await restarted.recoverPolicy();
        expect((await records.findOne(pendingKey).lean())?.data).toMatchObject({status:'pending',retryCount:2});
        const prepared=Reflect.get(restarted,'preparedPolicy'),runSpy=jest.spyOn(prepared,'run');
        const ownerSpy=jest.spyOn(fakeOwner,'send');
        for(let attempt=3;attempt<=6;attempt++){
          await records.updateOne(pendingKey,{$set:{'data.nextAttemptAt':0}});await restarted.recoverPolicy();
          expect((await records.findOne(pendingKey).lean())?.data).toMatchObject({status:attempt===6?'held':'pending',retryCount:attempt});
        }
        const parked=await records.findOne(pendingKey).lean();expect(parked?.data?.nextAttemptAt).toBeUndefined();
        const targetCalls=()=>runSpy.mock.calls.filter(call=>(call[2] as {key:string}).key===candidate!.key).length;
        expect(targetCalls()).toBe(4);const beforeOwner=ownerSpy.mock.calls.length;
        await restarted.recoverPolicy();expect(targetCalls()).toBe(4);
        if(siblingResult!=='true')expect(ownerSpy).toHaveBeenCalledTimes(beforeOwner);
        runSpy.mockRestore();ownerSpy.mockRestore();
        expect((await records.findOne({tenantId:open.tenantId,policyId:configuredPolicy.policyId,kind:'receipt',key:milestoneId}).lean())?.data).toMatchObject({status:'held',reason:'current_owner_authority_unavailable'});
        expect(await records.countDocuments({kind:'actionable'})).toBe(0);expect(await jobs.countDocuments({tenantId:open.tenantId})).toBe(0);
      }finally{restarted.onModuleDestroy();}
    }finally{firstRuntime.onModuleDestroy();iam.onModuleDestroy();outbox.onModuleDestroy();
      if(oldDid===undefined)delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN=oldDid;
      if(oldDidFile===undefined)delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE=oldDidFile;}
    await model(RESPONSE_POLICY_MODEL).deleteOne({tenantId:open.tenantId,kind:SOURCE_CONTROL_KIND,key:'head'});
    await expect(owner.openRuleEpisode(open)).rejects.toThrow('notification_source_replay_unavailable');expect(notify).not.toHaveBeenCalled();
    intake.onModuleDestroy();join.onModuleDestroy();
  },30000);

  it('keeps one native episode and one opening delivery through 300 distinct observations',async()=>{
    const tenantId='tenant-a',routing=new NotificationRoutingService(model(NotificationRoutingEntity.name) as never,model(AlertTypeEntity.name) as never);
    const contacts={email:['qa@example.invalid'],notifyOnSeverities:['high']};
    await model(AlertTypeEntity.name).updateOne({tenantId,key:'i1-fixture'},{$set:{notifications:contacts}});
    await routing.setSettings(tenantId,{recipients:[{id:'operator',label:'Operator',channel:'email',contact:'qa@example.invalid'}]});
    await routing.setI4Binding(tenantId,{recipientId:'operator',principalId:'principal-a',consent:'opted_in',
      subscriptions:{groupOpen:true,eventTypes:['i1-fixture']},expectedRevision:1,commandId:'native-binding'},'admin');
    const session=await connection.startSession();try{await session.withTransaction(async()=>{
      await touchActiveAlertsTenant(connection,session,tenantId);
      await model(AlertTriageGenerationEntity.name).updateOne({tenantId},{$set:{i4EverAdmitted:true}},{session});
      const drain={version:1,tenantId,prepareId:'native-prepare',writerGeneration:7,throughJournalRevision:0,quiescedAt:1};
      await model(RESPONSE_POLICY_MODEL).create([{tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head',
        data:{version:2,writerGeneration:7,throughJournalRevision:0,prepareId:'native-prepare',drainReceiptHash:ruleEpisodeHash(drain),status:'active'}},
        {tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.cutover-drain',key:'native-prepare',data:drain}],{session,ordered:true});
    });}finally{await session.endSession();}
    const jobs=model(DeliveryJobEntity.name),attempts=model(DeliveryAttemptEntity.name),outbox=new DeliveryOutboxService(jobs as never,attempts as never);
    const iam=new NotificationRecipientAuthority(routing);jest.spyOn(iam,'assess').mockResolvedValue('eligible'); // Fixture IAM boundary only.
    const notification=new NotificationService(new ConfigService({ALERTS_EMAIL_ENABLED:'true',SMTP_HOST:'fixture.invalid',SMTP_USER:'fixture',SMTP_FROM:'alerts@example.invalid'}));
    const runtime=new NotificationRuntime(connection,routing,iam,outbox,notification,jobs);Object.assign(owner,{notificationSourceCapture:runtime});
    const startedAt=Date.now(),statuses:Record<string,number>={};let restarted:NotificationRuntime|undefined;
    const progress=(stage:'native'|'replay'|'restart'|'assertions'|'cleanup',index:number)=>{
      // Fixed stage/count diagnostics preserve the original 300-event and 180-second oracle.
      console.info(JSON.stringify({case:'native300',stage,index,elapsedMs:Date.now()-startedAt,statuses}));
    };
    const counted=async (target:NotificationRuntime,trigger:unknown)=>{
      const result=await target.process(trigger);
      const allowed=['resolved','submitted','held','suppressed','unavailable','pending','unknown','delivered','duplicate','failed','not_started','dispatched'];
      const status=result&&typeof result==='object'&&'status' in result&&allowed.includes(String(result.status))?String(result.status):'other';
      statuses[status]=(statuses[status]??0)+1;
    };
    try{
      const open=opening();progress('native',0);await owner.openRuleEpisode(open);
      for(let index=0;index<300;index++){
        await owner.observeRuleEpisode({...observation(open),sourceEventId:`native-observe-${index}`});
        if((index+1)%25===0)progress('native',index+1);
      }
      const intents=await model(RESPONSE_POLICY_MODEL).find({tenantId,kind:'i4.intent',key:'head'}).lean();
      progress('replay',0);
      for(let index=0;index<intents.length;index++){
        await counted(runtime,intents[index].data.trigger);if((index+1)%25===0)progress('replay',index+1);
      }
      restarted=new NotificationRuntime(connection,routing,iam,outbox,notification,jobs);progress('restart',0);
      for(let index=0;index<intents.length;index++){
        await counted(restarted,intents[index].data.trigger);if((index+1)%25===0)progress('restart',index+1);
      }
      progress('assertions',intents.length);
      expect(await model(AlertIncidentEntity.name).countDocuments({tenantId,ruleId:open.ruleId,episodeId:open.episodeId})).toBe(1);
      expect(await jobs.countDocuments({tenantId,channel:'email'})).toBe(1);
      expect(await attempts.countDocuments({tenantId})).toBe(0);expect(notify).not.toHaveBeenCalled();
    }finally{progress('cleanup',0);restarted?.onModuleDestroy();runtime.onModuleDestroy();iam.onModuleDestroy();outbox.onModuleDestroy();}
  },180000);
  it('keeps A open with only A evidence after both open, restart/lost ACK, B observe and B close', async () => {
    const a = opening(), b = opening('registry-b');
    const aReceipt = await owner.openRuleEpisode(a), bReceipt = await owner.openRuleEpisode(b);
    expect(aReceipt.data.incidentId).not.toBe(bReceipt.data.incidentId);
    const restarted = makeOwner();
    expect((await restarted.openRuleEpisode(a)).data).toMatchObject({ status: 'duplicate', incidentId: aReceipt.data.incidentId });
    const { registryId: _registry, ...compatibleObserve } = observation(a);
    await restarted.observeRuleEpisode(compatibleObserve);
    expect((await restarted.observeRuleEpisode(compatibleObserve)).data.status).toBe('duplicate');
    await restarted.observeRuleEpisode(observation(b));
    await restarted.closeRuleEpisode(closing(b));
    expect(await model(AlertIncidentEntity.name).findOne({ id: aReceipt.data.incidentId }).lean()).toMatchObject({
      status: 'active', cameraId: 'registry-a', registryId: 'registry-a', detectionCount: 2, ruleVersion: 'original-revision' });
    expect(await model(AlertIncidentEntity.name).findOne({ id: bReceipt.data.incidentId }).lean()).toMatchObject({ status: 'closed', detectionCount: 2 });
    expect(await model(AlertEntity.name).countDocuments({ incidentId: aReceipt.data.incidentId, cameraId: { $ne: 'registry-a' } })).toBe(0);
    await expect(owner.getIncidentDetail(aReceipt.data.incidentId, 'tenant-a', ['registry-b'])).rejects.toThrow();
    await expect(owner.getIncidentDetail(aReceipt.data.incidentId, 'tenant-b', ['registry-a'])).rejects.toThrow();
  });

  it('captures the actual source and opening edge in the original transaction; failed routing capture rolls every fact back', async () => {
    let fail = true;
    const captured: Array<{ eventId: string; incidentId: string; groupOpened: boolean }> = [];
    Object.assign(owner, { notificationSourceCapture: {
      // This callback-port fixture classifies replay only from its own committed intent.
      classifyReplay: async (tenantId:string,eventId:string,registryId:string) => {
        const alert=await model(AlertEntity.name).findOne({tenantId,id:eventId,cameraId:registryId}).lean();
        const intent=await model(ALERTS_OUTBOX_MODEL).findOne({tenantId,eventType:'i4.source-capture.fixture',aggregateId:eventId}).lean();
        return alert&&intent?{status:'captured' as const}:{status:'unavailable' as const};
      },
      captureInSession: async (session: import('mongoose').ClientSession, input: {
        tenantId: string; eventId: string; incidentId: string; groupOpened: boolean;
      }) => {
        expect(session.inTransaction()).toBe(true);
        const row = await model(AlertEntity.name).findOne({ tenantId: input.tenantId, id: input.eventId }).session(session).lean();
        expect(row).toMatchObject({ incidentId: input.incidentId, cameraId: 'registry-a' });
        expect(Number.isSafeInteger(row!.incidentJournalRevision) && row!.incidentJournalRevision > 0).toBe(true);
        await model(ALERTS_OUTBOX_MODEL).create([{ tenantId: input.tenantId, eventType: 'i4.source-capture.fixture',
          aggregateId: input.eventId, payload: input }], { session });
        if (fail) throw new Error('fixture failure after source routing intent');
        captured.push(input);
      },
    } });
    const source = opening();
    await expect(owner.openRuleEpisode(source)).rejects.toThrow('fixture failure after source routing intent');
    for (const name of [AlertEntity.name, AlertIncidentEntity.name, AlertsIncidentJournalEntity.name, ALERTS_OUTBOX_MODEL])
      expect(await model(name).countDocuments()).toBe(0);
    expect(await connection.collection('alerts_daily').countDocuments()).toBe(0);
    expect(notify).not.toHaveBeenCalled();
    fail = false;
    await owner.openRuleEpisode(source);
    await owner.openRuleEpisode(source);
    await owner.observeRuleEpisode(observation(source));
    expect(captured).toHaveLength(2);
    expect(captured.map(value => value.groupOpened)).toEqual([true, false]);
    expect(captured[0].incidentId).toBe(captured[1].incidentId);
    expect(captured[0].eventId).not.toBe(captured[1].eventId);
    expect(await model(ALERTS_OUTBOX_MODEL).countDocuments({ eventType: 'i4.source-capture.fixture' })).toBe(2);
  });

  it('commits and replays one owner-verified Ledger journal fact, refusing cross-camera and altered replay', async () => {
    const a = opening(); const opened = await owner.openRuleEpisode(a);
    const reference = await owner.verifiedRuleEpisodeOpening({ tenantId: a.tenantId, ruleId: a.ruleId, episodeId: a.episodeId, registryId: a.registryId, sourceEventId: a.sourceEventId });
    const journal = new AlertsIncidentJournalService(model(AlertsIncidentJournalEntity.name) as never, model(AlertsIncidentJournalCursorEntity.name) as never);
    const workspace = new AlertsWorkspaceStore(model(AlertTriageGenerationEntity.name) as never,
      model(AlertIncidentEntity.name) as never, model(AlertIncidentEntity.name) as never,
      model(AlertIncidentEntity.name) as never, model(AlertIncidentEntity.name) as never, model(ALERTS_OUTBOX_MODEL) as never);
    const facts = new AlertsLedgerFactsService(owner, journal, workspace);
    const input = { tenantId: a.tenantId, factId: 'fact-i5', incidentId: opened.data.incidentId,
      opening: { ruleId: a.ruleId, episodeId: a.episodeId, registryId: a.registryId, openingAlertId: reference.openingAlertId, sourceEventId: a.sourceEventId },
      registryId: a.registryId, cameraId: 'display-camera-a', eventId: 'ledger-event', sourceEventIds: [a.sourceEventId], taskVersion: 3, eventType: 'operations.ledger.task.transition.v1',
      actorId: 'operator-a', occurredAt: Date.now(), action: 'resolve', evidenceRefs: { recordingId: 'recording-a' } };
    const first = await facts.accept(input);
    expect(await facts.accept(input)).toEqual(first);
    await expect(facts.accept({ ...input, registryId: 'registry-b' })).rejects.toThrow('LEDGER_FACT_CAMERA_CONFLICT');
    await expect(facts.accept({ ...input, actorId: 'different-actor' })).rejects.toThrow('LEDGER_FACT_JOURNAL_CONFLICT');
    const rows = await model(AlertsIncidentJournalEntity.name).find({ tenantId: a.tenantId, type: input.eventType }).lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ incidentId: opened.data.incidentId, cameraId: a.registryId, actorId: 'operator-a', action: 'resolve' });
    await journal.append({ tenantId: a.tenantId, sourceEventId: 'unverified-lookalike', incidentId: opened.data.incidentId,
      cameraId: a.registryId, occurredAt: Date.now(), type: input.eventType, severity: 'high' });
    const visible = await journal.readIncidentLedgerFacts(a.tenantId, opened.data.incidentId, a.registryId);
    expect(visible).toHaveLength(1);
    expect(visible[0]).toMatchObject({ actorId: 'operator-a', action: 'resolve', ledgerCameraId: 'display-camera-a', hasEvidence: true });
    expect(await journal.readIncidentLedgerFacts(a.tenantId, opened.data.incidentId, 'registry-b')).toEqual([]);

  });

  it('blocks a late Ledger projection and rejects an ambiguous actual owner opening', async () => {
    const a = opening(); const opened = await owner.openRuleEpisode(a);
    const incidents = model(AlertIncidentEntity.name), receipts = model(AlertTriageReceiptEntity.name);
    const generations = model(AlertTriageGenerationEntity.name), workflow = model(ALERTS_OUTBOX_MODEL);
    const workspace = new AlertsWorkspaceStore(generations as never, incidents as never, receipts as never,
      incidents as never, incidents as never, workflow as never);
    const triage = new AlertsTriageService(incidents as never, receipts as never, generations as never, workflow as never, workspace, owner);
    const scope = { tenantId: a.tenantId, incidentId: opened.data.incidentId, actorId: 'operator-a', allowedCameraIds: [a.registryId] };
    await triage.transition({ ...scope, targetStatus: 'acknowledged', expectedVersion: 0, idempotencyKey: 'ack-i5' });
    await triage.transition({ ...scope, targetStatus: 'resolved', expectedVersion: 1, idempotencyKey: 'resolve-i5' });
    const events = await receipts.find({ tenantId: a.tenantId }).sort({ triageVersion: 1 }).lean();
    expect(events).toHaveLength(2);
    expect(events[0].event.opening).toEqual(events[1].event.opening);
    const projections = model(OperationsAlertTriageTransitionEntity.name), outbox = model(OperationsLedgerOutboxEventEntity.name);
    for (const row of events) await projections.create({ tenantId: a.tenantId, transitionId: row.transitionId,
      incidentId: opened.data.incidentId, cameraId: a.registryId, triageVersion: row.triageVersion,
      occurredAt: row.event.occurredAt, payloadDigest: row.transitionId, event: row.event });
    const factType = 'operations.ledger.task.transition.v1';
    await outbox.create({ id: 'race-i5', tenantId: a.tenantId, eventId: 'race-i5', eventType: factType,
      sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey: 'race-i5', status: 'pending',
      availableAt: new Date(0), envelope: { tenantId: a.tenantId, eventId: 'race-i5', eventType: factType,
        cameraId: a.registryId, sourceEventIds: [a.sourceEventId], actorId: 'operator-a', taskVersion: 2, action: 'resolve', occurredAt: Date.now() } });
    const journal = new AlertsIncidentJournalService(model(AlertsIncidentJournalEntity.name) as never, model(AlertsIncidentJournalCursorEntity.name) as never);
    const facts = new AlertsLedgerFactsService(owner, journal, workspace);
    let sent: any; const attempts: any[] = [];
    let release!: () => void, remoteFinished!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const remoteDone = new Promise<void>(resolve => { remoteFinished = resolve; });
    const projection = new AlertsTriageProjectionService(projections as never, model(OperationsAlertTriageTenantFenceEntity.name) as never, new OperationsLedgerService({} as never));
    const directory = mkdtempSync(join(tmpdir(), 'i5-owner-')); const token = join(directory, 'token');
    const previous = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE;
    const previousInternal = process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const previousEnabled = process.env.LEDGER_FACT_RESERVATIONS_ENABLED;
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.LEDGER_FACT_RESERVATIONS_ENABLED = 'true';
    writeFileSync(token, 'fixture-token'); process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE = token;
    try {
      const dispatcher = new LedgerFactDispatcher(outbox as never, projections as never) as any;
      dispatcher.client = { send: (_pattern: unknown, request: any) => from((async () => {
        sent = request.body; attempts.push(request.body);
        await expect(projection.project({ tenantId: a.tenantId, internalToken: 'synthetic-i1-fixture', body: {
          ...events[0].event, transitionId: 'late-conflict', incidentId: 'other-incident',
          opening: { ...events[0].event.opening, episodeId: 'other-episode' },
        } })).rejects.toBeDefined();
        await expect(projection.purgeTenant(a.tenantId)).rejects.toThrow('alert_triage_purge_delivery_unresolved');
        if (attempts.length === 1) await held;
        const receipt = await facts.accept(request.body);
        if (attempts.length === 1) remoteFinished();
        return receipt;
      })()) };
      const now = new Date();
      expect(await dispatcher.dispatchOne(now)).toBe(false);
      expect((await outbox.findOne({ tenantId: a.tenantId }).lean())?.ledgerFactDelivery.state).toBe('reserved');
      process.env.LEDGER_FACT_RESERVATIONS_ENABLED = 'false';
      release(); await remoteDone;
      expect(await dispatcher.dispatchOne(new Date(now.getTime() + 61000))).toBe(true);
      expect(attempts).toHaveLength(2); expect(attempts[1]).toEqual(attempts[0]);
      expect(await facts.accept(sent)).toMatchObject({ accepted: true, factId: 'race-i5' });
      expect(await model(AlertsIncidentJournalEntity.name).countDocuments({ tenantId: a.tenantId, type: factType })).toBe(1);
      const stored = await model(AlertEntity.name).findOne({ id: ruleEpisodeEventId(a, 'open') }).lean();
      const { _id: _originalId, ...copy } = stored!;
      await model(AlertEntity.name).create({ ...copy, id: 'ambiguous-opening', dedupeKey: 'ambiguous-opening' });
      await expect(facts.accept({ ...sent, factId: 'after-owner-conflict' })).rejects.toThrow(/ambiguous/);
      expect(await model(AlertsIncidentJournalEntity.name).countDocuments({ tenantId: a.tenantId, type: factType })).toBe(1);
    } finally {
      if (previous === undefined) delete process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE; else process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE = previous;
      if (previousInternal === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousInternal;
      if (previousEnabled === undefined) delete process.env.LEDGER_FACT_RESERVATIONS_ENABLED; else process.env.LEDGER_FACT_RESERVATIONS_ENABLED = previousEnabled;
      rmSync(directory, { recursive: true, force: true });
    }
  }, 60000);

  it('returns an opening reference only after validating the owner provenance and source', async () => {
    const a = opening(); const receipt = await owner.openRuleEpisode(a);
    const reference = { tenantId: a.tenantId, ruleId: a.ruleId, episodeId: a.episodeId,
      registryId: a.registryId, sourceEventId: a.sourceEventId };
    await expect(owner.verifiedRuleEpisodeOpening(reference)).resolves.toMatchObject({
      incidentId: receipt.data.incidentId, cameraId: a.registryId, sourceEventId: a.sourceEventId });
    await expect(owner.verifiedRuleEpisodeOpening({ ...reference, sourceEventId: 'unrelated' })).rejects.toThrow(/source does not match/);
    await expect(owner.verifiedRuleEpisodeOpening({ ...reference, registryId: 'registry-b' })).rejects.toThrow(/provenance conflicts/);
    await expect(owner.verifiedRuleEpisodeOpening({ ...reference, tenantId: 'tenant-b' })).rejects.toThrow();
  });

  it('denies mismatched camera, tenant and immutable content before adding evidence or closing', async () => {
    const a = opening(); await owner.openRuleEpisode(a);
    await expect(owner.observeRuleEpisode(observation(a, 'registry-b'))).rejects.toThrow(/provenance conflicts/);
    await expect(owner.closeRuleEpisode({ ...closing(a), registryId: 'registry-b' })).rejects.toThrow(/provenance conflicts/);
    await expect(owner.observeRuleEpisode({ ...observation(a), tenantId: 'tenant-b' })).rejects.toThrow(/not known/);
    await expect(owner.openRuleEpisode({ ...a, measuredEvidence: { occupancy: 11 } })).rejects.toThrow(/conflicts/);
    const first = observation(a); await owner.observeRuleEpisode(first);
    expect((await owner.observeRuleEpisode(first)).data.status).toBe('duplicate');
    await expect(owner.observeRuleEpisode({ ...first, measuredEvidence: { occupancy: 13 } })).rejects.toThrow(/conflicts/);
    await owner.closeRuleEpisode(closing(a));
    expect((await owner.closeRuleEpisode(closing(a))).data.status).toBe('duplicate');
    await expect(owner.closeRuleEpisode({ ...closing(a), sourceEventId: 'changed' })).rejects.toThrow(/conflicts/);
    expect(await model(AlertEntity.name).countDocuments({})).toBe(2);
  });

  it('replays committed legacy namespaces and hashes without backfill; quarantines unverified openings', async () => {
    const a = { ...opening(), episodeId: 'legacy-episode' }; const receipt = await owner.openRuleEpisode(a);
    const legacyIdentity = { tenantId: a.tenantId, ruleId: a.ruleId, episodeId: a.episodeId };
    const oldId = ruleEpisodeEventId(legacyIdentity, 'open');
    await model(AlertIncidentEntity.name).updateOne({ id: receipt.data.incidentId }, { $unset: { registryId: 1 }, $set: { sourceEventIds: [oldId] } });
    expect((await owner.openRuleEpisode(a)).data.status).toBe('duplicate');
    const { registryId: _registry, ...legacyObserve } = observation(a);
    await owner.observeRuleEpisode(legacyObserve);
    expect((await makeOwner().observeRuleEpisode(legacyObserve)).data.status).toBe('duplicate');
    expect(await model(AlertEntity.name).findOne({ id: ruleEpisodeEventId(legacyIdentity, 'observe', legacyObserve.sourceEventId) }).lean()).toMatchObject({ ruleEpisodePayloadHash: ruleEpisodeHash(legacyObserve) });
    const { registryId: _closeRegistry, ...legacyClose } = closing(a);
    await owner.closeRuleEpisode(legacyClose);
    expect((await owner.closeRuleEpisode(legacyClose)).data.status).toBe('duplicate');
    await model(AlertEntity.name).updateOne({ id: oldId }, { $set: { ruleEpisodePayloadHash: 'unverified' } });
    const calls = notify.mock.calls.length;
    await expect(owner.observeRuleEpisode({ ...legacyObserve, sourceEventId: 'unverified' })).rejects.toThrow(/provenance conflicts/);
    expect(notify).toHaveBeenCalledTimes(calls);
  });

  it('refuses ambiguous committed owner openings without emitting effects', async () => {
    const a = opening(); await owner.openRuleEpisode(a);
    const stored = await model(AlertEntity.name).findOne({ id: ruleEpisodeEventId(a, 'open') }).lean();
    const { _id: _originalId, ...copy } = stored!;
    await model(AlertEntity.name).create({ ...copy, id: 'ambiguous-opening', dedupeKey: 'ambiguous-opening' });
    const calls = notify.mock.calls.length;
    await expect(owner.observeRuleEpisode(observation(a))).rejects.toThrow(/ambiguous/);
    await expect(owner.closeRuleEpisode(closing(a))).rejects.toThrow(/ambiguous/);
    expect(notify).toHaveBeenCalledTimes(calls);
  });

  it('keeps repeated camera/rule/episode/source IDs in separate tenants', async () => {
    const a = opening(), b = { ...a, tenantId: 'tenant-b' };
    const first = await owner.openRuleEpisode(a), other = await owner.openRuleEpisode(b);
    expect(first.data.incidentId).not.toBe(other.data.incidentId);
    await owner.closeRuleEpisode(closing(b));
    expect(await model(AlertIncidentEntity.name).findOne({ id: first.data.incidentId }).lean()).toMatchObject({ tenantId: 'tenant-a', status: 'active' });
    expect(await model(AlertIncidentEntity.name).findOne({ id: other.data.incidentId }).lean()).toMatchObject({ tenantId: 'tenant-b', status: 'closed' });
  });
});

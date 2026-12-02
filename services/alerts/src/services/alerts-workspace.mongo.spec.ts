import {ResponsePolicyTaskClosureOwner} from '../response-policy/response-policy-task-closure.owner';
// Run only in the Cloud Build isolated replica-set fixture, never against staging/customer Mongo.
import { randomUUID } from 'node:crypto';
import { createConnection, type ClientSession, type Connection, type Model } from 'mongoose';
import { of } from 'rxjs';
import { TICKET_TRANSITION_EVENT_V3 } from '@veyviz/contracts/dist/incident-task-context-v3';
import { AppService } from '../app.service';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import { AlertTypeEntity, AlertTypeSchema, type AlertTypeDocument } from '../models/alert-type.model';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import { ZoneEntity, ZoneSchema } from '../models/zone.model';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { AlertsIncidentJournalEntity, AlertsIncidentJournalSchema, AlertsIncidentJournalCursorEntity, AlertsIncidentJournalCursorSchema } from '../models/alerts-incident-journal.model';
import { AlertsIncidentChangeEntity, AlertsIncidentChangeSchema, AlertsIncidentChangeCursorEntity, AlertsIncidentChangeCursorSchema } from '../models/alerts-incident-change.model';
import { RuleEpisodeOpenSchema } from '../dto/rule-episode.dto';
import { AlertIncidentEntity, AlertIncidentSchema } from '../models/alert-incident.model';
import { AlertTriageGenerationEntity, AlertTriageGenerationSchema, AlertTriageReceiptEntity, AlertTriageReceiptSchema } from '../models/alert-triage.model';
import { AlertPreferenceEntity, AlertPreferenceSchema, AlertPreferenceReceiptEntity, AlertPreferenceReceiptSchema } from '../models/alert-preference.model';
import { ALERTS_OUTBOX_MODEL, AlertsOutboxStore, AlertsWorkflowOutboxEntity, AlertsWorkflowOutboxSchema } from '../workflow/alerts-outbox.store';
import { AlertsTriageService } from './alerts-triage.service';
import { AlertsPreferencesService } from './alerts-preferences.service';
import { AlertsIncidentJournalService } from './alerts-incident-journal.service';
import { AlertsIncidentChangesService } from './alerts-incident-changes.service';
import { AlertTypesService } from './alert-types.service';
import { ALERT_TRIAGE_EVENT } from '@veyviz/contracts/dist/alerts-workspace';
import { TENANT_PURGE_OWNED_COLLECTIONS } from '@veyviz/contracts';
import { AlertsDomainService } from '../domains/alerts/alerts.service';
import { TaxonomyOperationEntity, TaxonomyOperationSchema } from '../models/taxonomy-operation.model';
import { TaxonomyOperationService } from './taxonomy-operation.service';
import { AlertsLedgerFactsService } from './alerts-ledger-facts.service';
import { AlertsWorkspaceStore } from './alerts-workspace.store';
import { RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema } from '../response-policy/response-policy.store';
import {PreparedPolicyOperation} from '../notification-decisions/prepared-policy-operation';
import {RuleActionableOperationV1Schema,ruleActionableOperationHash} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {decisionKey,occurrenceId,occurrencePolicyId,TriggerSchema} from '../notification-decisions/notification-decisions.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

(uri ? describe : describe.skip)('AR-TRIAGE/PREFS isolated Mongo atomicity and durable retries', () => {
  const dbName = `alerts_workspace_${randomUUID().replaceAll('-', '')}`;
  let connection: Connection;
  let incidents: Model<AlertIncidentEntity>;
  let receipts: Model<AlertTriageReceiptEntity>;
  let generations: Model<AlertTriageGenerationEntity>;
  let outbox: Model<AlertsWorkflowOutboxEntity>;
  let preferences: Model<AlertPreferenceEntity>;
  let preferenceReceipts: Model<AlertPreferenceReceiptEntity>;
  let triage: AlertsTriageService;
  let prefs: AlertsPreferencesService;
  let workspace: AlertsWorkspaceStore;
  const previousInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const command = { tenantId: 'tenant-a', actorId: 'operator-a', allowedCameraIds: ['cam-a'],
    incidentId: 'incident-a', targetStatus: 'resolved' as const, expectedVersion: 0, idempotencyKey: 'resolve-once' };
  const scope = { tenantId: 'tenant-a', principalId: 'operator-a' };
  const preferenceCommand = { expectedRevision: 0, idempotencyKey: 'pin-once', operations: [
    { op: 'saveView' as const, view: { id: 'view-a', label: 'Camera A', filters: { cameraId: 'cam-a', windowMs: 7200_000 } } },
    { op: 'pinType' as const, type: 'intrusion' },
    { op: 'pinTopology' as const, topology: { kind: 'camera' as const, id: 'cam-a' } },
  ] };

  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName }).asPromise();
    connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema);
    const hello = await connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('AR-TRIAGE/PREFS requires a transactional fixture');
    incidents = connection.model<AlertIncidentEntity>(AlertIncidentEntity.name, AlertIncidentSchema);
    receipts = connection.model<AlertTriageReceiptEntity>(AlertTriageReceiptEntity.name, AlertTriageReceiptSchema);
    generations = connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name, AlertTriageGenerationSchema);
    outbox = connection.model<AlertsWorkflowOutboxEntity>(ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxSchema);
    preferences = connection.model<AlertPreferenceEntity>(AlertPreferenceEntity.name, AlertPreferenceSchema);
    preferenceReceipts = connection.model<AlertPreferenceReceiptEntity>(AlertPreferenceReceiptEntity.name, AlertPreferenceReceiptSchema);
    connection.model<AlertEntity>(AlertEntity.name, AlertSchema);
    connection.model<AlertTypeEntity>(AlertTypeEntity.name, AlertTypeSchema);
    connection.model<TaxonomyOperationEntity>(TaxonomyOperationEntity.name, TaxonomyOperationSchema);
    connection.model<CameraEntity>(CameraEntity.name, CameraSchema);
    connection.model<ZoneEntity>(ZoneEntity.name, ZoneSchema);
    connection.model<AgentEntity>(AgentEntity.name, AgentSchema);
    connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name, AlertsIncidentJournalSchema);
    connection.model<AlertsIncidentJournalCursorEntity>(AlertsIncidentJournalCursorEntity.name, AlertsIncidentJournalCursorSchema);
    connection.model<AlertsIncidentChangeEntity>(AlertsIncidentChangeEntity.name, AlertsIncidentChangeSchema);
    connection.model<AlertsIncidentChangeCursorEntity>(AlertsIncidentChangeCursorEntity.name, AlertsIncidentChangeCursorSchema);
    await Promise.all(Object.values(connection.models).map(model => model.init()));
    workspace = new AlertsWorkspaceStore(generations, incidents, receipts, preferences, preferenceReceipts, outbox);
    triage = new AlertsTriageService(incidents, receipts, generations, outbox, workspace);
    prefs = new AlertsPreferencesService(preferences, preferenceReceipts, workspace);
    process.env.INTERNAL_SERVICE_TOKEN = 'synthetic-alerts-workspace-fixture';
  }, 30000);

  beforeEach(async () => {
    jest.restoreAllMocks();
    await Promise.all(Object.values(connection.models).map(model => model.deleteMany({})));
    await connection.collection('alerts_daily').deleteMany({});
    await incidents.create({ id: 'incident-a', tenantId: 'tenant-a', activeMatchKey: 'match-a', cameraId: 'cam-a',
      status: 'active', severity: 'critical', type: 'intrusion', ruleId: 'rule-a', firstSeenAt: Date.now(), lastSeenAt: Date.now() });
  });

  it('resolves the exact linked incident once from a committed ticket Close', async () => {
    const tenantId = 'tenant-a', incidentId = 'incident-a', siteId = 'site-a', registryId = 'cam-a';
    const openingAlertId = 'ticket-alert';
    await incidents.updateOne({ tenantId, id: incidentId }, { $set: { siteId, sourceEventIds: [openingAlertId] } });
    await connection.model<AlertEntity>(AlertEntity.name).collection.insertOne({
      tenantId, id: openingAlertId, incidentId, siteId, cameraId: registryId,
    } as AlertEntity);
    const fact = { version: 3, eventType: TICKET_TRANSITION_EVENT_V3, tenantId, incidentId, siteId, registryId,
      openingAlertId, sourceEventId: openingAlertId, eventId: 'ticket-a', cycleId: 'open-a', eventVersion: 4,
      commandId: 'close-a', actorId: 'operator-a', occurredAt: Date.now(), action: 'resolve', state: 'resolved',
      severity: 'critical', assignedGroupId: 'group-a', staffGroupRevision: 1, assigneeId: 'operator-a', policyRevision: 'r1' };

    await expect(triage.applyCommittedTicketResolution({ ...fact, openingAlertId: 'wrong-opening' })).rejects.toThrow('does not match');
    await expect(triage.applyCommittedTicketResolution({ ...fact, action: 'attend', state: 'attended' })).rejects.toThrow('Invalid');
    const receipt = { accepted: true, bodyHash: ruleEpisodeHash(fact) };
    await expect(triage.applyCommittedTicketResolution(fact)).resolves.toEqual(receipt);
    await expect(triage.applyCommittedTicketResolution(fact)).resolves.toEqual(receipt);
    expect(await incidents.findOne({ tenantId, id: incidentId }).lean()).toMatchObject({ triageStatus: 'resolved', triageVersion: 1 });
    expect(await receipts.countDocuments({ tenantId, incidentId })).toBe(1);
    expect(await outbox.countDocuments({ tenantId, aggregateId: incidentId })).toBe(1);
  });

  async function seedPinAttempt(tenantId:string){
    const trigger=TriggerSchema.parse({version:1,tenantId,causalActionId:'source-action',kind:'source_event',triggerEventId:'alert-a',registryIds:['cam-a']});
    const occurrence=occurrenceId(trigger),key=decisionKey(tenantId,occurrence,'recipient-a','email');
    const rows=connection.model(RESPONSE_POLICY_MODEL),base={tenantId,policyId:occurrencePolicyId(occurrence)};
    await rows.create([{...base,kind:'i4.intent',key:'head',data:{trigger,decisionKeys:[key]}},
      {...base,kind:'i4.decision',key,data:{tenantId,occurrenceId:occurrence,key,recipientKey:'recipient-a',channel:'email',payloadHash:'b'.repeat(64),status:'pending'}}]);
    const raw={version:1 as const,tenantId,operationId:'pin-operation',inputHash:'0'.repeat(64),sourceCausalActionId:trigger.causalActionId,
      policyId:'policy-a',caseId:'case-a',notificationAttemptHash:ruleEpisodeHash(['i4-current-actionable',tenantId,trigger.causalActionId,key]),
      heads:[{tenantId,registryId:'cam-a',ruleId:'rule-a',episodeId:'episode-a',streamGeneration:1,decisionThrough:1,checkpointId:'checkpoint-a',checkpointHash:'a'.repeat(64)}]};
    return {key,operation:RuleActionableOperationV1Schema.parse({...raw,inputHash:ruleActionableOperationHash(raw)})};
  }

  it('blocks tenant purge until the real operation is aborted and the owner acknowledges release',async()=>{
    const {key,operation}=await seedPinAttempt('tenant-a'),owner=new PreparedPolicyOperation(connection);
    await owner.enroll(operation,key);
    await expect(workspace.purgeTenant('tenant-a',session=>owner.requireDrained(session,'tenant-a'))).rejects.toThrow('prepared_policy_operation_drain_required');
    expect((await generations.findOne({tenantId:'tenant-a'}).lean())?.purgedAt).toBeUndefined();
    await owner.abort(operation);
    await expect(workspace.purgeTenant('tenant-a',session=>owner.requireDrained(session,'tenant-a'))).rejects.toThrow('prepared_policy_operation_drain_required');
    Reflect.set(owner,'client',{send:()=>of({data:{version:1,tenantId:'tenant-a',operationId:operation.operationId,inputHash:operation.inputHash,terminal:'aborted'}}),close:()=>undefined});
    const oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    try{await owner.release(operation);}finally{if(oldFile!==undefined)process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
    const rows=connection.model(RESPONSE_POLICY_MODEL),operationKey={tenantId:'tenant-a',kind:'i4.actionable-operation',key:operation.operationId};
    await rows.updateOne(operationKey,{$set:{'data.releaseAck.inputHash':'f'.repeat(64)}});
    await expect(workspace.purgeTenant('tenant-a',session=>owner.requireDrained(session,'tenant-a'))).rejects.toThrow('prepared_policy_operation_drain_required');
    await rows.updateOne(operationKey,{$set:{'data.releaseAck.inputHash':operation.inputHash}});
    await workspace.purgeTenant('tenant-a',session=>owner.requireDrained(session,'tenant-a'));
    expect((await generations.findOne({tenantId:'tenant-a'}).lean())?.purgedAt).toBeInstanceOf(Date);
    await expect(owner.enroll(operation,key)).rejects.toThrow('Alerts workspace has been purged');
  });

  it('serializes an actual pin enrollment racing the tenant purge fence',async()=>{
    const {key,operation}=await seedPinAttempt('tenant-a'),owner=new PreparedPolicyOperation(connection);
    const [enrolled,purged]=await Promise.allSettled([owner.enroll(operation,key),workspace.purgeTenant('tenant-a',session=>owner.requireDrained(session,'tenant-a'))]);
    expect(enrolled.status==='fulfilled'&&purged.status==='fulfilled').toBe(false);
    const fence=await generations.findOne({tenantId:'tenant-a'}).lean();
    if(enrolled.status==='fulfilled'){expect(purged.status).toBe('rejected');expect(fence?.purgedAt).toBeUndefined();}
    if(purged.status==='fulfilled'){expect(enrolled.status).toBe('rejected');expect(fence?.purgedAt).toBeInstanceOf(Date);}
    expect(enrolled.status==='fulfilled'||purged.status==='fulfilled').toBe(true);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (previousInternalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousInternalToken;
    if (connection) {
      if (connection.name !== dbName || !/^alerts_workspace_[a-f0-9]{32}$/.test(dbName)) throw new Error('Refusing foreign fixture cleanup');
      await connection.dropDatabase();
      await connection.close();
    }
  });

  it('retries a real conflicted tenant fence after releasing the losing session and preserves purge', async () => {
    await generations.create({ tenantId: 'tenant-a', generation: 0, concurrencyVersion: 0 });
    const holder = await connection.startSession();
    let releaseConflict!: (error: unknown) => void;
    const conflict = new Promise<unknown>(resolve => { releaseConflict = resolve; });
    const findAndUpdate = generations.findOneAndUpdate.bind(generations);
    const finder = jest.spyOn(generations, 'findOneAndUpdate').mockImplementation(((...args: unknown[]) => {
      const query = Reflect.apply(findAndUpdate, generations, args) as any;
      const exec = query.exec.bind(query);
      query.exec = async (...execArgs: unknown[]) => {
        try { return await exec(...execArgs); }
        catch (error) { releaseConflict(error); throw error; }
      };
      return query;
    }) as never);
    const timer = jest.spyOn(global, 'setTimeout');
    let purge: Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }> | undefined;
    try {
      holder.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      await generations.updateOne({ tenantId: 'tenant-a' }, { $inc: { concurrencyVersion: 1 } }, { session: holder });
      purge = workspace.purgeTenant('tenant-a').then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }));
      const error = await conflict as { code?: number; hasErrorLabel?: (label: string) => boolean };
      expect(error.code === 112 || error.hasErrorLabel?.('TransientTransactionError')).toBe(true);
      await holder.commitTransaction();
      expect((await purge).ok).toBe(true);
      expect(timer.mock.calls.some(([, ms]) => ms === 25)).toBe(true);
      expect(await generations.findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ generation: 1, purgedAt: expect.any(Date) });
      await expect(workspace.transaction('tenant-a', async () => true)).rejects.toThrow('Alerts workspace has been purged');
    } finally {
      try {
        if (holder.inTransaction()) await holder.abortTransaction();
        await holder.endSession();
        await purge;
      } finally { finder.mockRestore(); timer.mockRestore(); }
    }
  }, 30000);

  it('keeps operator resolve through actual episode open/observe/close and starts the next episode unreviewed', async () => {
    const alerts = connection.model<AlertEntity>(AlertEntity.name);
    const agents = connection.model<AgentEntity>(AgentEntity.name);
    const types = connection.model<AlertTypeDocument>(AlertTypeEntity.name);
    await agents.create({ id: 'floor-a', tenantId: 'tenant-a', name: 'Fixture floor', siteId: 'site-a', lastSeen: Date.now() });
    await types.create({ tenantId: 'tenant-a', key: 'workspace-intrusion', label: 'Fixture intrusion',
      category: 'suspicious', defaultSeverity: 'critical', enabled: true });
    const journal = new AlertsIncidentJournalService(connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name),
      connection.model<AlertsIncidentJournalCursorEntity>(AlertsIncidentJournalCursorEntity.name));
    const changes = new AlertsIncidentChangesService(connection.model<AlertsIncidentChangeEntity>(AlertsIncidentChangeEntity.name),
      connection.model<AlertsIncidentChangeCursorEntity>(AlertsIncidentChangeCursorEntity.name), alerts);
    const topologySend = jest.fn((pattern: { cmd: string }, payload: { tenantId: string; internalToken: string }) => {
      expect(payload.tenantId).toBe('tenant-a');
      expect(payload.internalToken).toBe('synthetic-alerts-workspace-fixture');
      const items = pattern.cmd === 'cameras.registry' ? [{ tenantId: 'tenant-a', id: 'cam-a', cameraId: 'source-camera-a',
        agentId: 'floor-a', siteId: 'site-a', name: 'Fixture camera', permitted: true }] :
        pattern.cmd === 'sites.list' ? [{ id: 'site-a', tenantId: 'tenant-a', name: 'Fixture site' }] :
          pattern.cmd === 'agents.list' ? [{ id: 'floor-a', tenantId: 'tenant-a', siteId: 'site-a', name: 'Fixture floor' }] : [];
      return of({ tenantId: 'tenant-a', items });
    });
    const notify = jest.fn().mockResolvedValue(undefined);
    // Actual AppService methods and persistence owners; only external topology/notification/media adapters are fixture inputs.
    // Avoid starting network clients: their deployed configuration/transport remains a separate staging assertion.
    const owner = Object.assign(Object.create(AppService.prototype), {
      alertModel: alerts, incidentModel: incidents, triageGenerationModel: generations,
      cameraModel: connection.model<CameraEntity>(CameraEntity.name), zoneModel: connection.model<ZoneEntity>(ZoneEntity.name), agentModel: agents,
      alertTypes: new AlertTypesService(types), incidentJournal: journal, incidentChanges: changes,
      alertsOutbox: new AlertsOutboxStore(outbox), topologyClient: { send: topologySend },
      notifier: { notify }, storage: { isEnabled: () => false }, watchlistEvents: {}, redis: null,
      signedUrlCache: new Map(), logger: { log: jest.fn(), warn: jest.fn(), verbose: jest.fn() },
    }) as AppService;
    const episodeTriage = new AlertsTriageService(incidents, receipts, generations, outbox, workspace, owner);
    const openedAt = Date.now() - 5000;
    const opening = RuleEpisodeOpenSchema.parse({ tenantId: 'tenant-a', ruleId: 'rule-owner-a', episodeId: 'episode-a',
      ruleRevisionId: 'revision-a', ruleHash: 'hash-a', registryId: 'cam-a', cameraId: 'source-camera-a', siteId: 'site-a',
      calibrationVersion: 1, geometryId: 'geometry-a', geometryRevisionId: 'geometry-revision-a', geometryHash: 'geometry-hash-a',
      alertTypeKey: 'workspace-intrusion', severityOverride: 'critical', openedAt: new Date(openedAt).toISOString(),
      sourceEventId: 'episode-open-a', measurementBindingIds: ['object-count'], measuredEvidence: { objectCount: 1 } });
    const opened = await owner.openRuleEpisode(opening);
    expect(opened.data.status).toBe('accepted');
    const incidentId = opened.data.incidentId;
    const receipt = await episodeTriage.transition({ ...command, incidentId });
    const observed = await owner.observeRuleEpisode({ tenantId: 'tenant-a', ruleId: opening.ruleId,
      episodeId: opening.episodeId, sourceEventId: 'episode-observe-a', occurredAt: new Date(openedAt + 1000).toISOString(),
      measuredEvidence: { objectCount: 2 } });
    expect(observed.data.incidentId).toBe(incidentId);
    expect(await owner.getIncidentDetail(incidentId, 'tenant-a', ['cam-a'])).toMatchObject({
      triageStatus: 'resolved', status: 'active', triageVersion: 1, detectionCount: 2, lastSeenAt: openedAt + 1000,
    });
    expect((await episodeTriage.history({ ...command, incidentId }))[0]).toMatchObject({ transitionId: receipt.transitionId, triageStatus: 'resolved' });
    await owner.closeRuleEpisode({ tenantId: 'tenant-a', ruleId: opening.ruleId, episodeId: opening.episodeId,
      closedAt: new Date(openedAt + 2000).toISOString(), reason: 'condition_cleared', sourceEventId: 'episode-close-a' });
    expect(await owner.getIncidentDetail(incidentId, 'tenant-a', ['cam-a'])).toMatchObject({ triageStatus: 'resolved', status: 'closed' });
    const next = await owner.openRuleEpisode({ ...opening, episodeId: 'episode-b', sourceEventId: 'episode-open-b',
      openedAt: new Date(openedAt + 3000).toISOString() });
    expect(next.data.incidentId).not.toBe(incidentId);
    expect(await owner.getIncidentDetail(next.data.incidentId, 'tenant-a', ['cam-a'])).toMatchObject({
      triageStatus: 'new', triageVersion: 0, status: 'active', detectionCount: 1,
    });
    expect(await receipts.countDocuments({ tenantId: 'tenant-a', incidentId })).toBe(1);
    expect(await alerts.countDocuments({ tenantId: 'tenant-a', incidentId })).toBe(2);
    expect(topologySend).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(2);

    const reference = await owner.verifiedRuleEpisodeOpening({ tenantId: opening.tenantId, ruleId: opening.ruleId,
      episodeId: opening.episodeId, registryId: opening.registryId, sourceEventId: opening.sourceEventId });
    const facts = new AlertsLedgerFactsService(owner, journal, workspace);
    const fact = { tenantId: opening.tenantId, factId: 'purge-race-fact', incidentId, cameraId: opening.registryId,
      opening: { ruleId: opening.ruleId, episodeId: opening.episodeId, registryId: opening.registryId,
        openingAlertId: reference.openingAlertId, sourceEventId: opening.sourceEventId }, eventId: 'ledger-event',
      sourceEventIds: [opening.sourceEventId], taskVersion: 2, eventType: 'operations.ledger.task.transition.v1',
      actorId: 'operator-a', occurredAt: Date.now(), action: 'resolve', evidenceRefs: { recordingId: 'recording-a' } };
    await expect(facts.accept({ ...fact, tenantId: 'tenant-b' })).rejects.toThrow();
    const outcomes = await Promise.allSettled([facts.accept(fact), workspace.purgeTenant('tenant-a')]);
    if (outcomes[1].status === 'rejected') throw outcomes[1].reason;
    expect(outcomes[1].status).toBe('fulfilled');
    const rows = await connection.model(AlertsIncidentJournalEntity.name).countDocuments({ tenantId: 'tenant-a', type: fact.eventType });
    expect(rows).toBe(outcomes[0].status === 'fulfilled' ? 1 : 0);
    await expect(facts.accept(fact)).rejects.toThrow('Alerts workspace has been purged');
    expect(await connection.model(AlertsIncidentJournalEntity.name).countDocuments({ tenantId: 'tenant-a', type: fact.eventType })).toBe(rows);
  }, 30000);

  it('commits a verified occurrence and pending retry while its assignment is unavailable, but rolls back unexpected closure failures',async()=>{
    // Original opening authentication is synthetic here; journal, tenant fence, receipt and outbox are real Mongo owners.
    const opening={ruleId:'rule-a',episodeId:'episode-a',registryId:'cam-a',openingAlertId:'opening-a',sourceEventId:'source-a'};
    const app={ruleEpisodeSharesConnection:()=>true,verifiedRuleEpisodeForTriage:async()=>({...opening,severity:'critical',siteId:'site-a'})};
    const journal=new AlertsIncidentJournalService(connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name),connection.model<AlertsIncidentJournalCursorEntity>(AlertsIncidentJournalCursorEntity.name));
    const pending={acceptInSession:jest.fn(async()=>{throw new Error('response_policy_task_assignment_pending');})};
    const service=new AlertsLedgerFactsService(app as never,journal,workspace,pending);
    const fact={tenantId:'tenant-a',factId:'verified-awaiting-assignment',incidentId:'incident-a',cameraId:'cam-a',opening,eventId:'task-event-a',
      sourceEventIds:['source-a'],taskVersion:5,eventType:'operations.ledger.task.transition.v1',actorId:'verifier-a',occurredAt:Date.now(),action:'verify',
      evidenceRefs:{},taskTransition:{taskCycleId:'task-cycle-a',commandId:'verify-a'}};
    const accepted=await service.accept(fact);expect(accepted.accepted).toBe(true);expect(await service.accept(fact)).toEqual(accepted);
    expect(pending.acceptInSession).toHaveBeenCalledTimes(2);
    expect(await outbox.countDocuments({tenantId:'tenant-a',eventType:'alerts.response-policy.ledger-verify.v1',status:'pending'})).toBe(1);
    expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({tenantId:'tenant-a',kind:'i3.ledger-task-transition-receipt'})).toBe(1);
    expect(await connection.model(AlertsIncidentJournalEntity.name).countDocuments({tenantId:'tenant-a',type:fact.eventType})).toBe(1);
    pending.acceptInSession.mockRejectedValueOnce(new Error('closure-proof-corrupt'));
    await expect(service.accept({...fact,factId:'other-verified-occurrence',eventId:'task-event-b',taskVersion:6})).rejects.toThrow('closure-proof-corrupt');
    expect(await outbox.countDocuments({tenantId:'tenant-a',eventType:'alerts.response-policy.ledger-verify.v1'})).toBe(1);
    expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({tenantId:'tenant-a',kind:'i3.ledger-task-transition-receipt'})).toBe(1);
    expect(await connection.model(AlertsIncidentJournalEntity.name).countDocuments({tenantId:'tenant-a',type:fact.eventType})).toBe(1);
  },30000);

  it('returns an earlier exact receipt before stale-version validation without duplicate audit or effects', async () => {
    const acknowledge = { ...command, targetStatus: 'acknowledged' as const, idempotencyKey: 'ack-once' };
    const original = await triage.transition(acknowledge);
    await triage.transition({ ...command, expectedVersion: 1 });
    expect(await triage.transition(acknowledge)).toEqual(original);
    expect(await receipts.countDocuments({ tenantId: 'tenant-a' })).toBe(2);
    expect(await outbox.countDocuments({ tenantId: 'tenant-a' })).toBe(2);
    expect(await triage.getGeneration('tenant-a')).toBe(2);
    await expect(triage.transition({ ...acknowledge, note: 'different command' })).rejects.toThrow();
  });

  it('allows one of two concurrent version-zero transitions and keeps one committed event', async () => {
    const results = await Promise.allSettled([triage.transition(command), triage.transition({ ...command,
      targetStatus: 'acknowledged', idempotencyKey: 'other-command' })]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(await receipts.countDocuments({})).toBe(1);
    expect(await outbox.countDocuments({})).toBe(1);
    expect(await triage.getGeneration('tenant-a')).toBe(1);
  });

  it('rolls back state, history and generation when the outbox write fails', async () => {
    jest.spyOn(outbox, 'create').mockRejectedValueOnce(new Error('fixture outbox write failure') as never);
    await expect(triage.transition(command)).rejects.toThrow('fixture outbox write failure');
    expect((await incidents.findOne({ id: 'incident-a' }).lean())?.triageVersion ?? 0).toBe(0);
    expect(await receipts.countDocuments({})).toBe(0);
    expect(await generations.countDocuments({})).toBe(0);
    expect(await outbox.countDocuments({})).toBe(0);
  });

  it('denies foreign camera/tenant history and retries even when a receipt exists', async () => {
    await triage.transition(command);
    await expect(triage.transition({ ...command, allowedCameraIds: ['foreign-camera'] })).rejects.toThrow('Incident not found');
    await expect(triage.history({ ...command, tenantId: 'tenant-b' })).rejects.toThrow('Incident not found');
    expect(await receipts.countDocuments({})).toBe(1);
  });

  it('derives projection status only from the tenant, incident and transition-bound published event without changing history facts', async () => {
    const original = await triage.transition(command);
    const stored = await receipts.findOne({ tenantId: 'tenant-a', transitionId: original.transitionId }).lean();
    await outbox.create([
      { tenantId: 'tenant-b', aggregateId: 'incident-a', idempotencyKey: original.transitionId,
        eventType: ALERT_TRIAGE_EVENT, status: 'published', payload: { tenantId: 'tenant-b', incidentId: 'incident-a', transitionId: original.transitionId } },
      { tenantId: 'tenant-a', aggregateId: 'other-incident', idempotencyKey: 'other-transition',
        eventType: ALERT_TRIAGE_EVENT, status: 'published', payload: { tenantId: 'tenant-a', incidentId: 'other-incident', transitionId: original.transitionId } },
      { tenantId: 'tenant-a', aggregateId: 'incident-a', idempotencyKey: 'wrong-key',
        eventType: ALERT_TRIAGE_EVENT, status: 'published', payload: { tenantId: 'tenant-a', incidentId: 'incident-a', transitionId: original.transitionId } },
    ]);
    expect((await triage.history(command))[0].projectionStatus).toBe('pending');
    const store = new AlertsOutboxStore(outbox);
    const [claimed] = await store.claimDueByEventType(ALERT_TRIAGE_EVENT);
    expect(claimed.tenantId).toBe('tenant-a');
    expect(claimed.aggregateId).toBe('incident-a');
    await store.markPublished(claimed);
    expect((await triage.history(command))[0].projectionStatus).toBe('projected');
    expect(await receipts.findOne({ tenantId: 'tenant-a', transitionId: original.transitionId }).lean()).toEqual(stored);
    expect(await triage.transition(command)).toEqual(original);
  });

  it('reads saved filters on another device while isolating other accounts and tenants', async () => {
    const saved = await prefs.patch(scope, preferenceCommand);
    const secondDevice = new AlertsPreferencesService(preferences, preferenceReceipts, workspace);
    expect(await secondDevice.get(scope)).toEqual(saved);
    expect((await secondDevice.get({ ...scope, principalId: 'other-user' })).savedViews).toEqual([]);
    expect((await secondDevice.get({ ...scope, tenantId: 'tenant-b' })).typePins).toEqual([]);
    expect(await prefs.patch(scope, preferenceCommand)).toEqual(saved);
    expect(await preferenceReceipts.countDocuments({})).toBe(1);
    await expect(prefs.patch(scope, { ...preferenceCommand, operations: [{ op: 'unpinType', type: 'intrusion' }] })).rejects.toThrow();
    await expect(prefs.patch(scope, { ...preferenceCommand, idempotencyKey: 'stale-edit' })).rejects.toThrow();
    expect(await prefs.get(scope)).toEqual(saved);
  });

  it('rolls back preferences if saving the immutable retry receipt fails', async () => {
    jest.spyOn(preferenceReceipts, 'create').mockRejectedValueOnce(new Error('fixture receipt failure') as never);
    await expect(prefs.patch(scope, preferenceCommand)).rejects.toThrow('fixture receipt failure');
    expect((await prefs.get(scope)).revision).toBe(0);
    expect(await preferences.countDocuments({})).toBe(0);
  });

  it('applies unpin, remove and restore operations durably and detects concurrent account edits', async () => {
    await prefs.patch(scope, preferenceCommand);
    const results = await Promise.allSettled([prefs.patch(scope, { expectedRevision: 1, idempotencyKey: 'edit-a',
      operations: [{ op: 'unpinType', type: 'intrusion' }, { op: 'unpinTopology', topology: { kind: 'camera', id: 'cam-a' } },
        { op: 'removeView', id: 'view-a' }] }), prefs.patch(scope, { expectedRevision: 1, idempotencyKey: 'edit-b',
      operations: [{ op: 'removeView', id: 'view-b' }] })]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const current = await prefs.get(scope);
    expect(current.revision).toBe(2);
    const restored = await prefs.patch(scope, { expectedRevision: 2, idempotencyKey: 'restore', operations: [{ op: 'restoreDefaultViews' }] });
    expect(restored.savedViews).toEqual([]);
    expect(restored.removedDefaultViewIds).toEqual([]);
  });

  it('purges all new collections and the workflow outbox through the actual handler, retaining another tenant', async () => {
    await triage.transition(command);
    await prefs.patch(scope, preferenceCommand);
    await incidents.create({ id: 'foreign-incident', tenantId: 'tenant-b', activeMatchKey: 'foreign-match', cameraId: 'cam-b',
      status: 'active', severity: 'critical', type: 'intrusion', ruleId: 'foreign-rule', firstSeenAt: Date.now(), lastSeenAt: Date.now() });
    await triage.transition({ ...command, tenantId: 'tenant-b', allowedCameraIds: ['cam-b'], incidentId: 'foreign-incident' });
    const foreignPreferences = await prefs.patch({ ...scope, tenantId: 'tenant-b' }, preferenceCommand);
    const alerts = connection.model<AlertEntity>(AlertEntity.name);
    const types = connection.model<AlertTypeEntity>(AlertTypeEntity.name);
    const typeDocuments = connection.model<AlertTypeDocument>(AlertTypeEntity.name);
    const taxonomyOperations = new TaxonomyOperationService(connection.model<TaxonomyOperationEntity>(TaxonomyOperationEntity.name), typeDocuments);
    const changes = new AlertsIncidentChangesService(connection.model<AlertsIncidentChangeEntity>(AlertsIncidentChangeEntity.name),
      connection.model<AlertsIncidentChangeCursorEntity>(AlertsIncidentChangeCursorEntity.name), alerts);
    const domain = new AlertsDomainService({} as never, new AlertTypesService(typeDocuments, taxonomyOperations),
      {} as never, {} as never, {} as never, undefined, new AlertsOutboxStore(outbox), alerts, types, changes, triage, prefs, workspace);
    Object.assign(domain,{preparedPolicyOperation:new PreparedPolicyOperation(connection)});
    const purge = { internalToken: 'synthetic-alerts-workspace-fixture', tenantId: 'tenant-a', purgeId: 'purge-fixture' };
    const incidentBefore = await incidents.findOne({ tenantId: 'tenant-a', id: 'incident-a' }).lean();
    await connection.model(RESPONSE_POLICY_MODEL).create([
      {tenantId:'tenant-a',policyId:'policy-a',kind:'receipt',key:'owned',data:{status:'held'}},
      {tenantId:'tenant-b',policyId:'policy-b',kind:'receipt',key:'foreign',data:{status:'held'}},
    ]);
    const foreignBefore = await Promise.all(Object.values(connection.models).map(model => model.find({ tenantId: 'tenant-b' }).sort({ _id: 1 }).lean().exec()));
    const purgedWorkspace = jest.spyOn(workspace, 'purgeTenant');
    const result = await domain.purgeTenant(purge);
    expect(await purgedWorkspace.mock.results[0].value).toMatchObject({ alertIncidentTriageCleared: 1,
      alertTriageReceipts: 1, alertPreferences: 1, alertPreferenceReceipts: 1, triageWorkflowOutboxDeleted: 1 });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('Actual owner purge failed');
    expect(Object.keys(result.deleted).sort()).toEqual([...TENANT_PURGE_OWNED_COLLECTIONS['alerts.tenant.purge']].sort());
    expect(result.deleted).toMatchObject({ alertTriageReceipts: 1,
      alertPreferences: 1, alertPreferenceReceipts: 1, alertsWorkflowOutbox: 1,alertsResponsePolicyRecords:1 });
    expect(result.deleted).not.toHaveProperty('alertTriageGenerations');
    const firstFence = await generations.findOne({ tenantId: 'tenant-a' }).lean();
    expect(firstFence).toMatchObject({ generation: 2, purgedAt: expect.any(Date) });
    const retried = await domain.purgeTenant(purge);
    expect(retried.ok && Object.values(retried.deleted).every(count => count === 0)).toBe(true);
    const repeatedFence = await generations.findOne({ tenantId: 'tenant-a' }).lean();
    expect(repeatedFence?.generation).toBe(3);
    expect(repeatedFence?.purgedAt).toEqual(firstFence?.purgedAt);
    await expect(triage.getGeneration('tenant-a')).rejects.toThrow('Alerts workspace has been purged');
    await expect(triage.history(command)).rejects.toThrow('Alerts workspace has been purged');
    await expect(prefs.get(scope)).rejects.toThrow('Alerts workspace has been purged');
    await expect(triage.transition(command)).rejects.toThrow('Alerts workspace has been purged');
    await expect(prefs.patch(scope, preferenceCommand)).rejects.toThrow('Alerts workspace has been purged');
    expect(await receipts.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
    expect(await preferenceReceipts.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
    expect(await receipts.countDocuments({ tenantId: 'tenant-b' })).toBe(1);
    expect(await triage.getGeneration('tenant-b')).toBe(1);
    expect(await prefs.get({ ...scope, tenantId: 'tenant-b' })).toEqual(foreignPreferences);
    expect(await outbox.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
    expect(await outbox.countDocuments({ tenantId: 'tenant-b' })).toBe(1);
    const expectedIncident = { ...incidentBefore };
    for (const field of ['triageStatus', 'triageVersion', 'triageUpdatedAt', 'triageUpdatedBy', 'lastTriageTransitionId'] as const) delete expectedIncident[field];
    expect(await incidents.findOne({ tenantId: 'tenant-a', id: 'incident-a' }).lean()).toEqual(expectedIncident);
    expect(await Promise.all(Object.values(connection.models).map(model => model.find({ tenantId: 'tenant-b' }).sort({ _id: 1 }).lean().exec()))).toEqual(foreignBefore);
  });

  it('purges resolution, task proof and pending work without resurrecting a stale resumed owner',async()=>{
    const kinds=['i4.resolution-closure','i4.ledger-closure-evidence','ledger-case-closure','i3.ledger-task-transition-receipt',
      'i3.ledger-task-transition-head','staff-follow-up-attempt','staff-follow-up-receipt','actionable','case','trace','human-audit',
      'i4.policy-actionable-origin','i4.intent','i4.configured-cut','i4.decision'];
    const rows=connection.model(RESPONSE_POLICY_MODEL);
    await rows.create(['tenant-a','tenant-b'].flatMap(tenantId=>kinds.map((kind,index)=>({tenantId,policyId:`policy-${tenantId}`,kind,key:`key-${index}`,
      data:{tenantId,privateProof:`proof-${tenantId}-${index}`}}))));
    await outbox.create(['tenant-a','tenant-b'].map(tenantId=>({tenantId,eventType:'alerts.response-policy.ledger-verify.v1',aggregateId:`incident-${tenantId}`,
      idempotencyKey:`verify-${tenantId}`,payload:{tenantId,factId:`fact-${tenantId}`,bodyHash:'a'.repeat(64)},status:'pending',nextAttemptAt:new Date(Date.now()+(tenantId==='tenant-a'?-1000:1000))})));
    await outbox.create({tenantId:'tenant-a',eventType:'alerts.response-policy.ledger-verify.v1',aggregateId:'incident-a',idempotencyKey:'verify-a-pending',
      payload:{tenantId:'tenant-a',factId:'pending-a',bodyHash:'b'.repeat(64)},status:'pending',nextAttemptAt:new Date(Date.now()+60000)});
    const outboxOwner=new AlertsOutboxStore(outbox),claimed=await outboxOwner.claimDueByEventType('alerts.response-policy.ledger-verify.v1',1,new Date());
    expect(claimed).toHaveLength(1);expect(claimed[0].tenantId).toBe('tenant-a');
    const foreignRows=await rows.find({tenantId:'tenant-b'}).sort({kind:1}).lean().exec(),foreignOutbox=await outbox.find({tenantId:'tenant-b'}).lean().exec();
    const alerts=connection.model<AlertEntity>(AlertEntity.name),types=connection.model<AlertTypeEntity>(AlertTypeEntity.name),typeDocuments=connection.model<AlertTypeDocument>(AlertTypeEntity.name);
    const taxonomy=new TaxonomyOperationService(connection.model<TaxonomyOperationEntity>(TaxonomyOperationEntity.name),typeDocuments);
    const changes=new AlertsIncidentChangesService(connection.model<AlertsIncidentChangeEntity>(AlertsIncidentChangeEntity.name),connection.model<AlertsIncidentChangeCursorEntity>(AlertsIncidentChangeCursorEntity.name),alerts);
    const domain=new AlertsDomainService({} as never,new AlertTypesService(typeDocuments,taxonomy),{} as never,{} as never,{} as never,undefined,new AlertsOutboxStore(outbox),alerts,types,changes,triage,prefs,workspace);
    Object.assign(domain,{preparedPolicyOperation:new PreparedPolicyOperation(connection)});
    const owner=new ResponsePolicyTaskClosureOwner(connection,{} as never),ready=signal(),resume=signal(),start=connection.startSession.bind(connection);
    const session=jest.spyOn(connection,'startSession').mockImplementationOnce(async()=>{ready.resolve();await resume.promise;return start();});
    const stale=owner.resume('tenant-a','fact-tenant-a','a'.repeat(64)),rejected=expect(stale).rejects.toThrow('Alerts workspace has been purged');await ready.promise;
    try{const result=await domain.purgeTenant({internalToken:'synthetic-alerts-workspace-fixture',tenantId:'tenant-a',purgeId:'resolution-purge'});expect(result.ok).toBe(true);}
    finally{resume.resolve();session.mockRestore();}
    await rejected;
    expect(await rows.countDocuments({tenantId:'tenant-a'})).toBe(0);expect(await outbox.countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect((await outboxOwner.deferClaim(claimed[0],new Date())).matchedCount).toBe(0);expect(await outbox.countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect(await rows.find({tenantId:'tenant-b'}).sort({kind:1}).lean().exec()).toEqual(foreignRows);
    expect(await outbox.find({tenantId:'tenant-b'}).lean().exec()).toEqual(foreignOutbox);
    expect(await generations.findOne({tenantId:'tenant-a'}).lean().exec()).toMatchObject({purgedAt:expect.any(Date)});
  },120000);

  it('blocks an already authorized triage request resumed after a purge commits', async () => {
    const ready = signal(), resume = signal();
    const seam = triage as unknown as { authorizedIncident: (tenantId: string, incidentId: string, cameras: string[], session?: ClientSession) => Promise<AlertIncidentEntity> };
    const authorize = seam.authorizedIncident.bind(triage);
    let paused = false;
    jest.spyOn(seam, 'authorizedIncident').mockImplementation(async (...args) => {
      const incident = await authorize(...args);
      if (!args[3] && !paused) { paused = true; ready.resolve(); await resume.promise; }
      return incident;
    });
    const pending = triage.transition(command);
    await ready.promise;
    try { await workspace.purgeTenant('tenant-a'); }
    finally { resume.resolve(); }
    await expect(pending).rejects.toThrow('Alerts workspace has been purged');
    expect(await receipts.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
    expect(await outbox.countDocuments({ tenantId: 'tenant-a', eventType: ALERT_TRIAGE_EVENT })).toBe(0);
    expect((await incidents.findOne({ tenantId: 'tenant-a', id: 'incident-a' }).lean())?.triageStatus).toBeUndefined();
  });

  it('blocks an authenticated preference request paused before its first fence write until after purge', async () => {
    const ready = signal(), resume = signal();
    const seam = workspace as unknown as { transaction: (tenantId: string, operation: (session: ClientSession) => Promise<unknown>, purge?: boolean) => Promise<unknown> };
    const transaction = seam.transaction.bind(workspace);
    let paused = false;
    jest.spyOn(seam, 'transaction').mockImplementation(async (...args) => {
      if (!args[2] && !paused) { paused = true; ready.resolve(); await resume.promise; }
      return transaction(...args);
    });
    const pending = prefs.patch(scope, preferenceCommand);
    await ready.promise;
    try { await workspace.purgeTenant('tenant-a'); }
    finally { resume.resolve(); }
    await expect(pending).rejects.toThrow('Alerts workspace has been purged');
    expect(await preferences.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
    expect(await preferenceReceipts.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
  });

  it('serializes a purge racing the first preference write when no generation fence exists yet', async () => {
    expect(await generations.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
    const results = await Promise.allSettled([workspace.purgeTenant('tenant-a'), prefs.patch(scope, preferenceCommand)]);
    expect(results[0].status).toBe('fulfilled');
    expect(await generations.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
    expect((await generations.findOne({ tenantId: 'tenant-a' }).lean())?.purgedAt).toBeInstanceOf(Date);
    expect(await preferences.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
    expect(await preferenceReceipts.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
    await expect(prefs.patch(scope, preferenceCommand)).rejects.toThrow('Alerts workspace has been purged');
  });

  it.each(['triage', 'preferences'] as const)('reconciles a lost successful %s commit reply only inside the next fenced transaction', async (kind) => {
    const startSession = connection.startSession.bind(connection);
    let loseReply = true;
    jest.spyOn(connection, 'startSession').mockImplementation(async (...args) => {
      const session = await startSession(...args);
      const commit = session.commitTransaction.bind(session);
      jest.spyOn(session, 'commitTransaction').mockImplementation(async () => {
        await commit();
        if (loseReply) {
          loseReply = false;
          throw Object.assign(new Error('fixture lost commit reply'), { hasErrorLabel: (label: string) => label === 'UnknownTransactionCommitResult' });
        }
      });
      return session;
    });
    if (kind === 'triage') {
      const original = await triage.transition(command);
      expect(await triage.transition(command)).toEqual(original);
      expect(await receipts.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
      expect(await outbox.countDocuments({ tenantId: 'tenant-a', eventType: ALERT_TRIAGE_EVENT })).toBe(1);
      expect(await triage.getGeneration('tenant-a')).toBe(1);
    } else {
      const original = await prefs.patch(scope, preferenceCommand);
      expect(await prefs.patch(scope, preferenceCommand)).toEqual(original);
      expect(await preferenceReceipts.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
      expect((await prefs.get(scope)).revision).toBe(1);
    }
    expect(loseReply).toBe(false);
  });

  it.each(['confirmed', 'exhausted', 'different_error'] as const)(
    'keeps purge in its original transaction after an actual lost commit reply: %s', async (mode) => {
      await triage.transition(command);
      await prefs.patch(scope, preferenceCommand);
      const before = (await generations.findOne({ tenantId: 'tenant-a' }).lean())!.generation;
      const startSession = connection.startSession.bind(connection);
      const deletes = jest.spyOn(receipts, 'deleteMany');
      const clears = jest.spyOn(incidents, 'updateMany');
      const sessions: ClientSession[] = [];
      const commits: ClientSession[] = [];
      const aborts: Array<jest.SpyInstance> = [];
      const starts = jest.spyOn(connection, 'startSession').mockImplementation(async (...args) => {
        const session = await startSession(...args);
        sessions.push(session);
        aborts.push(jest.spyOn(session, 'abortTransaction'));
        const commit = session.commitTransaction.bind(session);
        jest.spyOn(session, 'commitTransaction').mockImplementation(async () => {
          commits.push(session);
          await commit();
          if (commits.length === 1 || mode === 'exhausted')
            throw Object.assign(new Error('fixture lost actual purge commit reply'), {
              hasErrorLabel: (label: string) => label === 'UnknownTransactionCommitResult' });
          if (mode === 'different_error')
            throw Object.assign(new Error('fixture later error cannot establish earlier outcome'), { code: 112 });
        });
        return session;
      });
      let result: unknown;
      let failure: unknown;
      try { result = await workspace.purgeTenant('tenant-a'); } catch (error) { failure = error; }
      if (mode === 'confirmed') {
        expect(failure).toBeUndefined();
        expect(result).toEqual({ alertTriageReceipts: 1, alertIncidentTriageCleared: 1,
          alertPreferences: 1, alertPreferenceReceipts: 1, triageWorkflowOutboxDeleted: 1 });
      } else {
        expect((failure as { getResponse(): unknown }).getResponse()).toMatchObject({
          code: 'ALERTS_WORKSPACE_COMMIT_UNCONFIRMED', phase: 'commit', outcome: 'unknown',
          commitAttempts: mode === 'exhausted' ? 3 : 2 });
      }
      expect(starts).toHaveBeenCalledTimes(1);
      expect(deletes).toHaveBeenCalledTimes(1);
      expect(clears).toHaveBeenCalledTimes(1);
      expect(commits).toHaveLength(mode === 'exhausted' ? 3 : 2);
      expect(commits.every(session => session === sessions[0])).toBe(true);
      expect(aborts.every(abort => abort.mock.calls.length === 0)).toBe(true);
      expect(await generations.findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ generation: before + 1, purgedAt: expect.any(Date) });
      expect(await receipts.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
      expect(await preferences.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
      expect(await preferenceReceipts.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
      expect(await outbox.countDocuments({ tenantId: 'tenant-a', eventType: ALERT_TRIAGE_EVENT })).toBe(0);
      await expect(workspace.transaction('tenant-a', async () => true)).rejects.toThrow('Alerts workspace has been purged');
    });

  it('rolls the fence, incident field clearing and deletes back if workspace purge fails', async () => {
    await triage.transition(command);
    await prefs.patch(scope, preferenceCommand);
    const before = await incidents.findOne({ tenantId: 'tenant-a', id: 'incident-a' }).lean();
    jest.spyOn(preferences, 'deleteMany').mockReturnValue({ session: jest.fn().mockReturnThis(), maxTimeMS: jest.fn().mockReturnThis(),
      exec: jest.fn().mockRejectedValue(new Error('fixture workspace purge failure')) } as never);
    await expect(workspace.purgeTenant('tenant-a')).rejects.toThrow('fixture workspace purge failure');
    expect((await generations.findOne({ tenantId: 'tenant-a' }).lean())?.purgedAt).toBeUndefined();
    expect(await incidents.findOne({ tenantId: 'tenant-a', id: 'incident-a' }).lean()).toEqual(before);
    expect(await receipts.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
    expect(await outbox.countDocuments({ tenantId: 'tenant-a', eventType: ALERT_TRIAGE_EVENT })).toBe(1);
    expect(await preferenceReceipts.countDocuments({ tenantId: 'tenant-a' })).toBe(1);
  });
});

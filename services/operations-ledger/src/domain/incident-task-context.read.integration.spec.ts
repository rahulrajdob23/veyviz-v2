import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { OperationsLedgerDomainService } from './operations-ledger-domain.service';
import { OperationsLedgerEventEntity, OperationsLedgerEventSchema } from '../models/operations-ledger-event.model';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from '../models/operations-ledger-outbox-event.model';
import { OperationsLedgerSettingsEntity, OperationsLedgerSettingsSchema } from '../models/operations-ledger-settings.model';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from '../models/operations-alert-triage-tenant-fence.model';
import { IncidentTaskCommittedTransitionSchema } from '@veyviz/contracts/dist/incident-task-context-v1';
import { computeOperationsEvidenceHealth } from './operations-ledger-evidence';
import {OperationsTaskWorkflowEntity,OperationsTaskWorkflowSchema} from '../models/operations-task-workflow.model';
import {OperationsAuditLogEntity,OperationsAuditLogSchema} from '../models/operations-audit-log.model';
import {readAlertsIncidentTaskOpening,readAlertsGenericIncidentTaskOpening} from '../services/incident-task-opening.client';
jest.mock('../services/incident-task-opening.client',()=>({readAlertsIncidentTaskOpening:jest.fn(),readAlertsGenericIncidentTaskOpening:jest.fn()}));

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const databaseName = `veyviz_i5_reader_${randomUUID().replace(/-/g, '')}`;
const ownedDatabase = /^veyviz_i5_reader_[a-f0-9]{32}$/;
const collections = ['operations_ledger_events', 'operations_ledger_outbox_events', 'operations_ledger_settings', 'operations_alert_triage_tenant_fences','operations_task_workflows','operations_audit_logs'];
const opening = { version: 1 as const, tenantId: 'tenant', incidentId: 'incident', siteId: 'site', registryId: 'registry',
  ruleId: 'alert-rule', episodeId: 'episode', openingAlertId: 'alert', sourceEventId: 'source',
  openedAt: '2026-11-08T00:00:00.000Z', openingHash: 'a'.repeat(64), workspaceGeneration: 1 };
const type = 'operations.ledger.task.transition.v1';
const latch = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; };

// Replica-set Mongo is supplied only by the Cloud qualification job. The accepted row is seeded,
// so this test exercises the real reader and transactions, not the Alerts RPC acceptance path.
(uri ? describe : describe.skip)('committed incident task reader — real Mongo', () => {
  let connection: Connection, events: Model<OperationsLedgerEventEntity>, outbox: Model<OperationsLedgerOutboxEventEntity>;
  let settings: Model<OperationsLedgerSettingsEntity>, fences: Model<OperationsAlertTriageTenantFenceEntity>, workflows:Model<OperationsTaskWorkflowEntity>,audit:Model<OperationsAuditLogEntity>;
  let service: OperationsLedgerDomainService;
  let hold: { entered: ReturnType<typeof latch>; release: ReturnType<typeof latch> } | undefined;
  const read = () => service.readCommittedIncidentTask({ tenantId: 'tenant', opening, allowedCameraIds: ['registry'] });
  const envelope = () => ({ tenantId: 'tenant', eventId: 'event', eventType: type, cameraId: 'camera', registryId: 'registry',
    sourceEventIds: ['source'], action: 'assign', actorId: 'actor', commandId: 'command', taskCycleId: 'cycle',
    taskVersion: 2, occurredAt: new Date('2026-11-08T00:00:00.000Z'), evidenceRefs: {} });
  const row = () => ({ id: 'fact', tenantId: 'tenant', eventId: 'event', eventType: type, sourceService: 'operations-ledger',
    direction: 'outbound', idempotencyKey: 'fact', status: 'processed', attempts: 1, availableAt: new Date(0), envelope: envelope(),
    ledgerFactDelivery: { state: 'accepted', body: { tenantId: 'tenant', factId: 'fact', incidentId: 'incident', cameraId: 'camera', registryId: 'registry',
      opening: { ruleId: 'alert-rule', episodeId: 'episode', registryId: 'registry', openingAlertId: 'alert', sourceEventId: 'source' },
      eventId: 'event', sourceEventIds: ['source'], taskVersion: 2, eventType: type, actorId: 'actor', occurredAt: Date.parse('2026-11-08T00:00:00.000Z'),
      action: 'assign', evidenceRefs: {}, taskTransition: { taskCycleId: 'cycle', commandId: 'command' } } } });
  beforeAll(async () => {
    if (!ownedDatabase.test(databaseName)) throw new Error('Refusing non-fixture Ledger database');
    connection = await createConnection(uri!, { dbName: databaseName, autoIndex: false, autoCreate: false }).asPromise();
    const fenceSchema = OperationsAlertTriageTenantFenceSchema.clone();
    fenceSchema.pre('findOneAndUpdate', async () => { if (hold) { hold.entered.release(); await hold.release.promise; } });
    fences = connection.model(OperationsAlertTriageTenantFenceEntity.name, fenceSchema);
    events = connection.model(OperationsLedgerEventEntity.name, OperationsLedgerEventSchema);
    outbox = connection.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
    settings = connection.model(OperationsLedgerSettingsEntity.name, OperationsLedgerSettingsSchema);
    workflows=connection.model(OperationsTaskWorkflowEntity.name,OperationsTaskWorkflowSchema);
    audit=connection.model(OperationsAuditLogEntity.name,OperationsAuditLogSchema);
    for (const model of [fences, events, outbox, settings,workflows,audit] as Model<any>[]) {
      if (!collections.includes(model.collection.name)) throw new Error('Unowned fixture collection');
      await model.createCollection(); await model.createIndexes();
    }
    service = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(service, { eventModel: events, outboxModel: outbox, settingsModel: settings, workflows, auditModel: audit });
  }, 60000);
  beforeEach(async () => {
    for (const model of [fences, events, outbox, settings,workflows,audit] as Model<any>[]) await model.deleteMany({});
    await fences.create({ _id: 'tenant', version: 1 });
    await settings.create({ tenantId: 'tenant', enabled: true, enabledSiteIds: [], updatedBy: 'fixture' });
    await events.create({ tenantId: 'tenant', id: 'event', siteId: 'site', areaId: 'area', ruleId: 'operations-rule', rulePackId: 'pack',
      title: 'title', plainLanguageIssue: 'issue', limitation: 'limit', status: 'open', occurredAt: new Date(), cameraId: 'camera', registryId: 'registry',
      idempotencyKey: 'fixture-event', evidenceHealth: computeOperationsEvidenceHealth({
        cameraOnline: false, streamStable: false, clipAvailable: false, snapshotAvailable: false,
        calibrationMatched: false, aiWorkerCurrent: false, frameDark: false, frameBlurred: false,
        lensBlocked: false, cameraMovedAfterCalibration: false, warningPeriod: false, timestampDrift: false,
      }), financialBasisStatus: 'unknown', sourceEventIds: ['source'], version: 3,
      task: { state: 'assigned', workflowId: 'saved', policyRevision: 'revision', cycleId: 'cycle' } });
    const proof = row();
    await outbox.create({ ...proof, ledgerFactDelivery: undefined });
    // The dispatcher reserves Mixed delivery with $set; document save minimizes empty evidenceRefs.
    const reserved = await outbox.updateOne({ tenantId: 'tenant', id: 'fact', ledgerFactDelivery: { $exists: false } },
      { $set: { ledgerFactDelivery: { state: 'reserved', body: proof.ledgerFactDelivery.body } } });
    expect(reserved.matchedCount).toBe(1); expect(reserved.modifiedCount).toBe(1);
    const accepted = await outbox.updateOne({ tenantId: 'tenant', id: 'fact', 'ledgerFactDelivery.state': 'reserved' },
      { $set: { 'ledgerFactDelivery.state': 'accepted' } });
    expect(accepted.matchedCount).toBe(1); expect(accepted.modifiedCount).toBe(1);
    const persisted = await outbox.findOne({ tenantId: 'tenant', id: 'fact' }).lean();
    expect(persisted?.ledgerFactDelivery?.state).toBe('accepted');
    const body = persisted?.ledgerFactDelivery?.body;
    expect(Object.prototype.hasOwnProperty.call(body, 'evidenceRefs')).toBe(true);
    expect(body?.evidenceRefs).toEqual({});
    expect(IncidentTaskCommittedTransitionSchema.parse(body)).toEqual(body);
    expect(body).toEqual(proof.ledgerFactDelivery.body);
  });
  afterEach(() => { hold?.release.release(); hold = undefined; });
  afterAll(async () => {
    try {
      if (connection?.db && ownedDatabase.test(connection.name)) {
        const actual = (await connection.db.listCollections({}, { nameOnly: true }).toArray()).map(item => item.name);
        if (actual.some(name => !collections.includes(name))) throw new Error('Unexpected collection in fixture; refusing broad cleanup');
        for (const name of actual) await connection.db.dropCollection(name);
        expect(await connection.db.listCollections({}, { nameOnly: true }).toArray()).toEqual([]);
      }
    } finally { await connection?.close(); }
  }, 60000);

  it('binds status and actions to the proven current cycle, allowing later same-cycle versions',async()=>{
    jest.mocked(readAlertsIncidentTaskOpening).mockResolvedValue(opening);
    const names=['assign','accept','attend','resolve','verify','reopen'];
    const policy={revision:'revision',attendanceDueMs:60000,escalationRoleId:'staff',transitionRoles:Object.fromEntries(names.map(name=>[name,['staff']])),evidenceKinds:Object.fromEntries(names.map(name=>[name,[]]))};
    await workflows.create({tenantId:'tenant',workflowId:'saved',name:'saved',cameraIds:['registry'],policy,updatedBy:'fixture'});
    await events.updateOne({tenantId:'tenant',id:'event'},{$set:{'task.assigneeId':'actor','task.state':'accepted',version:4}});
    const body={incidentId:'incident',commandId:'status',actorId:'actor',roles:['staff'],expectedEventId:'event',expectedRegistryId:'registry',expectedWorkflowId:'saved',expectedPolicyRevision:'revision',expectedEventVersion:4};
    const query={tenantId:'tenant',allowedCameraIds:['registry'],body};
    await expect(service.resolveIncidentTaskStatusV2(query)).resolves.toMatchObject({available:true,eventId:'event',task:{cycleId:'cycle',eventVersion:4,state:'accepted'},actions:[{action:'assign'},{action:'attend'}]});
    await events.updateOne({tenantId:'tenant',id:'event'},{$set:{'task.cycleId':'new-cycle',version:5}});
    await expect(service.resolveIncidentTaskStatusV2({...query,body:{...body,expectedEventVersion:5}})).resolves.toEqual({available:false});
    await expect(service.resolveIncidentTaskStatusV2({...query,allowedCameraIds:['foreign']})).resolves.toEqual({available:false});
  });

  it('returns the current reopen policy separately from the verified task revision',async()=>{
    jest.mocked(readAlertsIncidentTaskOpening).mockResolvedValue(opening);
    const names=['assign','accept','attend','resolve','verify','reopen'],policy={revision:'revision-b',attendanceDueMs:60000,escalationRoleId:'staff',transitionRoles:Object.fromEntries(names.map(name=>[name,['staff']])),evidenceKinds:Object.fromEntries(names.map(name=>[name,[]]))};
    await workflows.create({tenantId:'tenant',workflowId:'saved',name:'saved',cameraIds:['registry'],policy,updatedBy:'fixture'});
    await events.updateOne({tenantId:'tenant',id:'event'},{$set:{'task.assigneeId':'actor','task.state':'verified','task.policyRevision':'revision-a',version:4}});
    const body={incidentId:'incident',commandId:'status',actorId:'actor',roles:['staff'],expectedEventId:'event',expectedRegistryId:'registry',expectedWorkflowId:'saved',expectedPolicyRevision:'revision-b',expectedEventVersion:4};
    const query={tenantId:'tenant',allowedCameraIds:['registry'],body};
    await expect(service.resolveIncidentTaskStatusV2(query)).resolves.toMatchObject({available:true,expectedPolicyRevision:'revision-b',task:{cycleId:'cycle',policyRevision:'revision-a'},actions:[{action:'reopen'}]});
    const command={tenantId:'tenant',eventId:'event',commandId:'reopen',expectedVersion:4,action:'reopen' as const,actorId:'actor',actorRole:'staff',allowedCameraIds:['registry']};
    await expect(service.taskAction({...command,expectedPolicyRevision:'revision-a'})).rejects.toThrow('LEDGER_TASK_POLICY_VERSION_CONFLICT');
    await expect(service.taskAction({...command,expectedPolicyRevision:'revision-b'})).resolves.toMatchObject({version:5,task:{state:'assigned',cycleId:'reopen',policyRevision:'revision-b'}});
    await expect(service.resolveIncidentTaskStatusV2({...query,body:{...body,expectedEventVersion:5}})).resolves.toEqual({available:false});
    // Controlled fixture acceptance of the actual persisted reopen outbox envelope; no live Alerts receiver is claimed.
    const pending=await outbox.findOne({tenantId:'tenant',eventId:'event','envelope.commandId':'reopen'}).lean().exec();
    expect(pending).toBeTruthy();const envelope=pending!.envelope;
    const acceptedBody={tenantId:'tenant',factId:pending!.idempotencyKey,incidentId:'incident',cameraId:envelope.cameraId,registryId:envelope.registryId,
      opening:{ruleId:'alert-rule',episodeId:'episode',registryId:'registry',openingAlertId:'alert',sourceEventId:'source'},eventId:'event',sourceEventIds:envelope.sourceEventIds,
      taskVersion:envelope.taskVersion,eventType:type,actorId:envelope.actorId,occurredAt:new Date(envelope.occurredAt as string|Date).getTime(),action:'reopen',evidenceRefs:envelope.evidenceRefs??{},
      taskTransition:{taskCycleId:envelope.taskCycleId,commandId:envelope.commandId}};
    await outbox.updateOne({_id:pending!._id},{$set:{status:'processed',ledgerFactDelivery:{state:'accepted',body:acceptedBody}}});
    await expect(service.resolveIncidentTaskStatusV2({...query,body:{...body,expectedEventVersion:5}})).resolves.toMatchObject({available:true,task:{cycleId:'reopen',eventVersion:5}});
  });

  it('withholds the status when the task changes before the owner snapshot is acquired',async()=>{
    jest.mocked(readAlertsIncidentTaskOpening).mockResolvedValue(opening);
    const names=['assign','accept','attend','resolve','verify','reopen'],policy={revision:'revision',attendanceDueMs:60000,escalationRoleId:'staff',transitionRoles:Object.fromEntries(names.map(name=>[name,['staff']])),evidenceKinds:Object.fromEntries(names.map(name=>[name,[]]))};
    await workflows.create({tenantId:'tenant',workflowId:'saved',name:'saved',cameraIds:['registry'],policy,updatedBy:'fixture'});
    await events.updateOne({tenantId:'tenant',id:'event'},{$set:{'task.assigneeId':'actor',version:4}});
    const request={tenantId:'tenant',allowedCameraIds:['registry'],body:{incidentId:'incident',commandId:'status',actorId:'actor',roles:['staff'],expectedEventId:'event',expectedRegistryId:'registry',expectedWorkflowId:'saved',expectedPolicyRevision:'revision',expectedEventVersion:4}};
    hold={entered:latch(),release:latch()};const pending=service.resolveIncidentTaskStatusV2(request);await hold.entered.promise;
    // Fixture-only race injection; the live task owner uses its normal fenced transaction.
    await events.updateOne({tenantId:'tenant',id:'event'},{$set:{'task.cycleId':'new-cycle',version:5}});hold.release.release();
    await expect(pending).resolves.toEqual({available:false});
  });

  it('uses the same owner snapshot for a generic source and refuses a changed cycle',async()=>{
    jest.mocked(readAlertsIncidentTaskOpening).mockRejectedValue(new Error('not native'));
    const genericSource={incidentId:'incident',openingAlertId:'source',sourceEventId:'source',sourceActionableId:'actionable',sourceActionableHash:'a'.repeat(64),admissionDigest:'b'.repeat(64),catalogBindingDigest:'c'.repeat(64)};
    const genericOpening={sourceKind:'generic_alert' as const,siteId:'site',registryId:'registry',...genericSource};
    jest.mocked(readAlertsGenericIncidentTaskOpening).mockResolvedValue({version:1,tenantId:'tenant',workspaceGeneration:1,opening:genericOpening,display:{typeKey:'custom',typeLabel:'Custom',category:'operational',severity:'medium',occurredAtMs:1,receivedAtMs:1,timeAssurance:'unverified'},evidence:{available:false,reason:'source_media_unavailable'}});
    const names=['assign','accept','attend','resolve','verify','reopen'],policy={revision:'revision',attendanceDueMs:60000,escalationRoleId:'staff',transitionRoles:Object.fromEntries(names.map(name=>[name,['staff']])),evidenceKinds:Object.fromEntries(names.map(name=>[name,[]]))};
    await workflows.create({tenantId:'tenant',workflowId:'saved',name:'saved',cameraIds:['registry'],policy,updatedBy:'fixture'});
    await events.updateOne({tenantId:'tenant',id:'event'},{$set:{sourceKind:'generic_alert',genericSource,cameraId:'registry','task.assigneeId':'actor','task.state':'accepted',version:4},$unset:{areaId:1,ruleId:1,rulePackId:1}});
    const env={...envelope(),cameraId:'registry',sourceKind:'generic_alert'},body={tenantId:'tenant',factId:'fact',eventId:'event',incidentId:'incident',cameraId:'registry',registryId:'registry',opening:genericOpening,sourceEventIds:['source'],taskVersion:2,eventType:type,actorId:'actor',occurredAt:env.occurredAt.getTime(),action:'assign',evidenceRefs:{},taskTransition:{taskCycleId:'cycle',commandId:'command'}};
    await outbox.updateOne({tenantId:'tenant',id:'fact'},{$set:{envelope:env,ledgerFactDelivery:{state:'accepted',body}}});
    const request={tenantId:'tenant',allowedCameraIds:['registry'],body:{incidentId:'incident',commandId:'status',actorId:'actor',roles:['staff'],expectedEventId:'event',expectedRegistryId:'registry',expectedWorkflowId:'saved',expectedPolicyRevision:'revision',expectedEventVersion:4}};
    await expect(service.resolveIncidentTaskStatusV2(request)).resolves.toMatchObject({available:true,task:{cycleId:'cycle',eventVersion:4}});
    await events.updateOne({tenantId:'tenant',id:'event'},{$set:{'task.cycleId':'new-cycle',version:5}});
    await expect(service.resolveIncidentTaskStatusV2({...request,body:{...request.body,expectedEventVersion:5}})).resolves.toEqual({available:false});
  });

  it('reads accepted current proof while ordinary deadline and inbound rows coexist without business writes', async () => {
    const base = row();
    await outbox.create({ ...base, id: 'deadline', idempotencyKey: 'deadline', eventType: 'operations.ledger.action.overdue.v1', ledgerFactDelivery: undefined });
    await outbox.create({ ...base, id: 'inbound', idempotencyKey: 'inbound', direction: 'inbound', ledgerFactDelivery: undefined });
    const before = await Promise.all([events.find({}).lean(), outbox.find({}).lean(), settings.find({}).lean()]);
    await expect(read()).resolves.toBe('event');
    expect(await Promise.all([events.find({}).lean(), outbox.find({}).lean(), settings.find({}).lean()])).toEqual(before);
    expect((await fences.findById('tenant').lean())?.version).toBe(2);
  });
  it('returns unavailable and rolls back the fence for two matching current events', async () => {
    const first: any = await events.findOne({ id: 'event' }).lean(); delete first._id; first.id = 'other';
    first.idempotencyKey = 'fixture-other-event';
    await events.create(first);
    expect(await events.countDocuments({ tenantId: 'tenant', sourceEventIds: 'source', $or: [
      { registryId: 'registry' }, { registryId: { $exists: false }, cameraId: 'registry' },
    ] })).toBe(2);
    await expect(read()).resolves.toBeNull();
    expect((await fences.findById('tenant').lean())?.version).toBe(1);
  });
  it('rejects a conflicting pending tuple and rolls back the fence', async () => {
    const pending = row(); pending.id = 'pending'; pending.idempotencyKey = 'other-fact'; pending.status = 'pending';
    (pending as any).ledgerFactDelivery = undefined; await outbox.create(pending);
    await expect(read()).resolves.toBeNull(); expect((await fences.findById('tenant').lean())?.version).toBe(1);
  });
  it('never creates a missing fence and does not change a purged fence', async () => {
    await fences.deleteOne({ _id: 'tenant' }); await expect(read()).resolves.toBeNull(); expect(await fences.countDocuments({})).toBe(0);
    await fences.create({ _id: 'tenant', version: 4, purgedAt: new Date('2026-11-08T00:00:00Z') });
    await expect(read()).resolves.toBeNull(); expect((await fences.findById('tenant').lean())?.version).toBe(4);
  });
  it('observes purge committed before the held reader fence acquisition', async () => {
    hold = { entered: latch(), release: latch() }; const pending = read(); await hold.entered.promise;
    await connection.db!.collection<OperationsAlertTriageTenantFenceEntity>(fences.collection.name)
      .updateOne({ _id: 'tenant' }, { $set: { purgedAt: new Date('2026-11-08T00:00:00Z') } });
    hold.release.release(); await expect(pending).resolves.toBeNull();
    expect((await fences.findById('tenant').lean())?.version).toBe(1);
  }, 60000);
  it('records the actual unhinted reader candidate and reservation query plans', async () => {
    const camera = (prefix: string) => ({ $or: [{ [`${prefix}registryId`]: 'registry' },
      { [`${prefix}registryId`]: { $exists: false }, [`${prefix}cameraId`]: 'registry' }] });
    const candidate: any = await events.find({ tenantId: 'tenant', sourceEventIds: 'source', ...camera('') }).limit(2).maxTimeMS(5000).explain('executionStats');
    const related: any = await outbox.find({ tenantId: 'tenant', direction: 'outbound', eventType: type, $or: [
      { 'envelope.sourceEventIds': 'source', ...camera('envelope.') },
      { 'ledgerFactDelivery.body.sourceEventIds': 'source', ...camera('ledgerFactDelivery.body.') },
    ] }).limit(501).maxTimeMS(5000).explain('executionStats');
    expect(candidate.executionStats.nReturned).toBe(1); expect(related.executionStats.nReturned).toBe(1);
    console.log('i5_reader_query_plans', JSON.stringify({ candidate: candidate.queryPlanner.winningPlan,
      candidateStats: candidate.executionStats, related: related.queryPlanner.winningPlan, relatedStats: related.executionStats }));
  }, 60000);
});

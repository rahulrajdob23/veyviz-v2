import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { OperationsLedgerDomainService } from './operations-ledger-domain.service';
import { OperationsLedgerEventEntity, OperationsLedgerEventSchema } from '../models/operations-ledger-event.model';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from '../models/operations-ledger-outbox-event.model';
import { OperationsLedgerSettingsEntity, OperationsLedgerSettingsSchema } from '../models/operations-ledger-settings.model';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from '../models/operations-alert-triage-tenant-fence.model';
import { IncidentTaskCommittedTransitionSchema } from '@veyviz/contracts/dist/incident-task-context-v1';
import { computeOperationsEvidenceHealth } from './operations-ledger-evidence';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const databaseName = `veyviz_i5_reader_${randomUUID().replace(/-/g, '')}`;
const ownedDatabase = /^veyviz_i5_reader_[a-f0-9]{32}$/;
const collections = ['operations_ledger_events', 'operations_ledger_outbox_events', 'operations_ledger_settings', 'operations_alert_triage_tenant_fences'];
const opening = { version: 1 as const, tenantId: 'tenant', incidentId: 'incident', siteId: 'site', registryId: 'registry',
  ruleId: 'alert-rule', episodeId: 'episode', openingAlertId: 'alert', sourceEventId: 'source',
  openedAt: '2026-11-08T00:00:00.000Z', openingHash: 'a'.repeat(64), workspaceGeneration: 1 };
const type = 'operations.ledger.task.transition.v1';
const latch = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; };

// Replica-set Mongo is supplied only by the Cloud qualification job. The accepted row is seeded,
// so this test exercises the real reader and transactions, not the Alerts RPC acceptance path.
(uri ? describe : describe.skip)('committed incident task reader — real Mongo', () => {
  let connection: Connection, events: Model<OperationsLedgerEventEntity>, outbox: Model<OperationsLedgerOutboxEventEntity>;
  let settings: Model<OperationsLedgerSettingsEntity>, fences: Model<OperationsAlertTriageTenantFenceEntity>;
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
    for (const model of [fences, events, outbox, settings] as Model<any>[]) {
      if (!collections.includes(model.collection.name)) throw new Error('Unowned fixture collection');
      await model.createCollection(); await model.createIndexes();
    }
    service = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(service, { eventModel: events, outboxModel: outbox, settingsModel: settings, auditModel: { db: connection } });
  }, 60000);
  beforeEach(async () => {
    for (const model of [fences, events, outbox, settings] as Model<any>[]) await model.deleteMany({});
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

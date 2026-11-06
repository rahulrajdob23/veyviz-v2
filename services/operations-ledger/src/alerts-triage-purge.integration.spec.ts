import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { from, of } from 'rxjs';
import { createConnection, type Connection, type Model } from 'mongoose';
import { ALERT_TRIAGE_EVENT, type AlertTriageEvent } from '@veyviz/contracts';
import { AlertsTriageProjectionService } from './alerts-triage-projection.service';
import { OperationsLedgerService } from './operations-ledger.service';
import { LedgerFactDispatcher } from './services/ledger-fact-dispatcher';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from './models/operations-ledger-outbox-event.model';
import { OperationsLedgerTenantPurgeService } from './domain/tenant-purge.service';
import { OperationsAlertTriageTransitionEntity, OperationsAlertTriageTransitionSchema } from './models/operations-alert-triage-transition.model';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from './models/operations-alert-triage-tenant-fence.model';
import { OperationsLedgerEventEntity, OperationsLedgerEventSchema } from './models/operations-ledger-event.model';
import { OperationsRuleEntity, OperationsRuleSchema } from './models/operations-rule.model';
import { OperationsContextEntity, OperationsContextSchema } from './models/operations-context.model';
import { OperationsEvidenceHealthSnapshotEntity, OperationsEvidenceHealthSnapshotSchema } from './models/operations-evidence-health-snapshot.model';
import { OperationsReportEntity, OperationsReportSchema } from './models/operations-report.model';
import { OperationsTaskWorkflowEntity, OperationsTaskWorkflowSchema } from './models/operations-task-workflow.model';
import { OperationsVisitEntity, OperationsVisitSchema } from './models/operations-visit.model';
import { ALERTS_OUTBOX_MODEL, AlertsOutboxStore, AlertsWorkflowOutboxSchema } from '../../alerts/src/workflow/alerts-outbox.store';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const databaseName = `veyviz_alerts_workspace_ledger_${randomUUID().replace(/-/g, '')}`;
const ownedDatabase = /^veyviz_alerts_workspace_ledger_[a-f0-9]{32}$/;
const collections = [
  'operations_alert_triage_tenant_fences', 'operations_alert_triage_transitions', 'alerts_workflow_outbox',
  'operations_ledger_events', 'operations_rules', 'operations_contexts',
  'operations_evidence_health_snapshots', 'operations_reports', 'operations_ledger_outbox_events',
  'operations_task_workflows', 'operations_visits',
] as const;

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
type Hold = {
  tenantId: string; role: 'project' | 'purge'; phase: 'before' | 'after';
  reached: ReturnType<typeof latch>; release: ReturnType<typeof latch>;
  used: boolean; peerDone?: Promise<unknown>; conflicts: number[];
};

// Real Mongo replica-set fixture, supplied only by the Cloud Build qualification job.
(uri ? describe : describe.skip)('Alerts triage Ledger purge fence — real Mongo', () => {
  let connection: Connection;
  let transitions: Model<OperationsAlertTriageTransitionEntity>;
  let fences: Model<OperationsAlertTriageTenantFenceEntity>;
  let projection: AlertsTriageProjectionService;
  let purge: OperationsLedgerTenantPurgeService;
  let outbox: AlertsOutboxStore;
  let ledgerOutbox: Model<OperationsLedgerOutboxEventEntity>;
  let tokenDirectory: string;
  let hold: Hold | undefined;
  let createdFenceIndex: string, repeatedFenceIndex: string;
  let nativeFenceIndexes: unknown[], replayedFenceIndexes: unknown[];
  const saved = { ...process.env };

  const event = (tenantId: string, triageVersion = 1): AlertTriageEvent => ({
    tenantId, incidentId: 'incident-a', cameraId: 'camera-a',
    transitionId: `transition-${triageVersion}`, triageVersion,
    triageStatus: triageVersion === 1 ? 'acknowledged' : 'resolved',
    previousTriageStatus: triageVersion === 1 ? 'new' : 'acknowledged',
    occurredAt: 1000 + triageVersion, actorId: 'operator-a',
  });
  const project = (body: AlertTriageEvent) => projection.project({ tenantId: body.tenantId, internalToken: 'fixture-token', body });
  const block = async (query: any, phase: Hold['phase']) => {
    const role = Array.isArray(query.getUpdate()) ? 'purge' : 'project';
    if (hold && !hold.used && hold.phase === phase && hold.tenantId === query.getFilter()._id && hold.role === role) {
      hold.used = true; hold.reached.resolve(); await hold.release.promise;
    }
  };

  beforeAll(async () => {
    if (!ownedDatabase.test(databaseName)) throw new Error('Refusing non-fixture Ledger database');
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = 'fixture-token';
    process.env.LEDGER_FACT_RESERVATIONS_ENABLED = 'true';
    tokenDirectory = mkdtempSync(join(tmpdir(), 'veyviz-ledger-fact-'));
    const tokenPath = join(tokenDirectory, 'token');
    writeFileSync(tokenPath, 'fixture-token');
    process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE = tokenPath;
    connection = await createConnection(uri!, { dbName: databaseName, autoIndex: false, autoCreate: false }).asPromise();
    const fenceCollection = collections[0];
    expect(await connection.db!.listCollections({ name: fenceCollection }, { nameOnly: true }).toArray()).toEqual([]);
    // Exact native migration command: no model initialization, createCollection or unique option.
    const nativeFence = connection.db!.collection(fenceCollection);
    createdFenceIndex = await nativeFence.createIndex({ _id: 1 }, { name: '_id_' });
    expect(await connection.db!.listCollections({ name: fenceCollection }, { nameOnly: true }).toArray()).toHaveLength(1);
    nativeFenceIndexes = await nativeFence.listIndexes().toArray();
    repeatedFenceIndex = await nativeFence.createIndex({ _id: 1 }, { name: '_id_' });
    replayedFenceIndexes = await nativeFence.listIndexes().toArray();
    const fenceSchema = OperationsAlertTriageTenantFenceSchema.clone();
    fenceSchema.pre('findOneAndUpdate', async function () { await block(this, 'before'); });
    fenceSchema.post('findOneAndUpdate', async function () { await block(this, 'after'); });
    // On a real conflict, release the first writer and wait for its commit before retrying.
    // No Mongo error is fabricated; this makes the intended interleaving deterministic.
    (fenceSchema as any).post('findOneAndUpdate', async function (this: any, error: any, _document: unknown, next: (error: unknown) => void) {
      const role = Array.isArray(this.getUpdate()) ? 'purge' : 'project';
      if (hold && hold.used && hold.tenantId === this.getFilter()._id && role !== hold.role &&
          ([11000, 112, 244, 251].includes(error?.code) || error?.hasErrorLabel?.('TransientTransactionError'))) {
        hold.conflicts.push(error.code ?? 0);
        hold.release.resolve();
        await hold.peerDone;
      }
      next(error);
    });
    fences = connection.model(OperationsAlertTriageTenantFenceEntity.name, fenceSchema);
    transitions = connection.model(OperationsAlertTriageTransitionEntity.name, OperationsAlertTriageTransitionSchema);
    const ledgerEvents = connection.model(OperationsLedgerEventEntity.name, OperationsLedgerEventSchema);
    const rules = connection.model(OperationsRuleEntity.name, OperationsRuleSchema);
    const contexts = connection.model(OperationsContextEntity.name, OperationsContextSchema);
    const evidenceHealth = connection.model(OperationsEvidenceHealthSnapshotEntity.name, OperationsEvidenceHealthSnapshotSchema);
    const reports = connection.model(OperationsReportEntity.name, OperationsReportSchema);
    const taskWorkflows = connection.model(OperationsTaskWorkflowEntity.name, OperationsTaskWorkflowSchema);
    const visits = connection.model(OperationsVisitEntity.name, OperationsVisitSchema);
    const workflow = connection.model(ALERTS_OUTBOX_MODEL, AlertsWorkflowOutboxSchema);
    ledgerOutbox = connection.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
    for (const model of [fences, transitions, ledgerEvents, rules, contexts, evidenceHealth, reports, taskWorkflows, visits, workflow, ledgerOutbox] as Model<any>[]) {
      if (!(collections as readonly string[]).includes(model.collection.name)) throw new Error('Unowned fixture collection');
      if (model !== fences) await model.createCollection();
      await model.createIndexes();
    }
    projection = new AlertsTriageProjectionService(transitions, fences, new OperationsLedgerService({} as never));
    purge = new OperationsLedgerTenantPurgeService(ledgerEvents, rules, contexts, evidenceHealth, reports, projection, taskWorkflows);
    outbox = new AlertsOutboxStore(workflow);
  }, 60000);

  it('dispatches repeated rows for one opening and refuses a later conflicting identity', async () => {
    const tenantId = `fact-${randomUUID()}`;
    const opening = { ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'camera-a', openingAlertId: 'alert-a', sourceEventId: 'source-a' };
    for (const version of [1, 2, 3]) await project({ ...event(tenantId, version), opening });

    const factType = 'operations.ledger.task.transition.v1';
    const enqueue = (id: string) => ledgerOutbox.create({ id, tenantId, eventId: id, eventType: factType,
      sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey: id, status: 'pending',
      availableAt: new Date(0), envelope: { tenantId, eventId: id, eventType: factType, cameraId: 'camera-a',
        sourceEventIds: ['source-a'], actorId: 'operator-a', taskVersion: 2, action: 'resolve', occurredAt: 1000 } });
    const send = jest.fn((_pattern: unknown, request: any) => of({ accepted: true, tenantId, factId: request.body.factId,
      incidentId: 'incident-a', revision: 1 }));
    const dispatcher = new LedgerFactDispatcher(ledgerOutbox, transitions) as any;
    dispatcher.client = { send };
    const first = await enqueue('fact-first');
    expect(await dispatcher.dispatchOne()).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect((await ledgerOutbox.findById(first._id).lean())?.status).toBe('processed');

    await expect(project({ ...event(tenantId), incidentId: 'incident-b', transitionId: 'conflict',
      opening: { ...opening, episodeId: 'episode-b' } })).rejects.toBeDefined();
    expect(send).toHaveBeenCalledTimes(1);

  }, 60000);

  it('reserves the exact opening before delivery and refuses a late conflicting projection', async () => {
    const tenantId = `race-${randomUUID()}`;
    const opening = { ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'camera-a', openingAlertId: 'alert-a', sourceEventId: 'source-a' };
    await project({ ...event(tenantId), opening });
    const factType = 'operations.ledger.task.transition.v1';
    await ledgerOutbox.create({ id: tenantId, tenantId, eventId: tenantId, eventType: factType,
      sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey: tenantId, status: 'pending',
      availableAt: new Date(0), envelope: { tenantId, eventId: tenantId, eventType: factType, cameraId: 'camera-a',
        sourceEventIds: ['source-a'], actorId: 'operator-a', taskVersion: 2, action: 'resolve', occurredAt: 1000 } });
    const send = jest.fn((_pattern: unknown, request: any) => from((async () => {
      await expect(project({ ...event(tenantId), incidentId: 'incident-b', transitionId: 'race-conflict',
        opening: { ...opening, episodeId: 'episode-b' } })).rejects.toBeDefined();
      await expect(projection.purgeTenant(tenantId)).rejects.toThrow('alert_triage_purge_delivery_unresolved');
      return { accepted: true, tenantId, factId: request.body.factId, incidentId: 'incident-a', revision: 1 };
    })()));
    const dispatcher = new LedgerFactDispatcher(ledgerOutbox, transitions) as any;
    dispatcher.client = { send };
    expect(await dispatcher.dispatchOne()).toBe(true);
    expect(await transitions.countDocuments({ tenantId })).toBe(1);
    expect((await ledgerOutbox.findOne({ tenantId }).lean())?.ledgerFactDelivery?.state).toBe('accepted');
    expect(send).toHaveBeenCalledTimes(1);
  }, 60000);

  it('refuses an existing conflict and refuses dispatch after tenant purge', async () => {
    const tenantId = `before-race-${randomUUID()}`;
    const opening = { ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'camera-a', openingAlertId: 'alert-a', sourceEventId: 'source-a' };
    await project({ ...event(tenantId), opening });
    await project({ ...event(tenantId), incidentId: 'incident-b', transitionId: 'other-opening', opening: { ...opening, episodeId: 'episode-b' } });
    const factType = 'operations.ledger.task.transition.v1';
    const row = await ledgerOutbox.create({ id: tenantId, tenantId, eventId: tenantId, eventType: factType,
      sourceService: 'operations-ledger', direction: 'outbound', idempotencyKey: tenantId, status: 'pending',
      availableAt: new Date(0), envelope: { tenantId, eventId: tenantId, eventType: factType, cameraId: 'camera-a',
        sourceEventIds: ['source-a'], actorId: 'operator-a', taskVersion: 2, action: 'resolve', occurredAt: 1000 } });
    const send = jest.fn(); const dispatcher = new LedgerFactDispatcher(ledgerOutbox, transitions) as any;
    dispatcher.client = { send }; const now = new Date();
    expect(await dispatcher.dispatchOne(now)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(await projection.purgeTenant(tenantId)).toBe(2);
    expect(await dispatcher.dispatchOne(new Date(now.getTime() + 61000))).toBe(false);
    expect(send).not.toHaveBeenCalled();
    await ledgerOutbox.deleteOne({ _id: row._id });
  }, 60000);

  it('records the conflict query cost on a bounded synthetic camera history', async () => {
    const tenantId = `budget-${randomUUID()}`;
    const opening = { ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'camera-a', openingAlertId: 'alert-a', sourceEventId: 'source-a' };
    await transitions.insertMany(Array.from({ length: 1000 }, (_, i) => ({ tenantId, transitionId: `budget-${i}`,
      incidentId: i === 999 ? 'incident-a' : `incident-${i}`, cameraId: 'camera-a', triageVersion: 1, occurredAt: i, payloadDigest: `digest-${i}`,
      event: { ...event(tenantId), opening: { ...opening, sourceEventId: i === 999 ? 'source-a' : `source-${i}` } } })));
    const match = { tenantId, cameraId: 'camera-a', 'event.opening.sourceEventId': { $in: ['source-a'] },
      $or: [{ incidentId: { $ne: 'incident-a' } }, ...Object.entries(opening).map(([field, value]) => ({ [`event.opening.${field}`]: { $ne: value } }))] };
    const stats: any = await transitions.findOne(match).maxTimeMS(5000).explain('executionStats');
    console.log('ledger_conflict_query_budget', JSON.stringify({ syntheticRows: 1000, executionStats: stats.executionStats }));
    expect(stats.executionStats.executionTimeMillis).toBeLessThan(5000);
    await ledgerOutbox.insertMany(Array.from({ length: 1000 }, (_, i) => ({ id: `budget-${i}`, tenantId,
      eventId: `budget-${i}`, eventType: 'operations.ledger.task.transition.v1', sourceService: 'operations-ledger',
      direction: 'outbound', idempotencyKey: `budget-${i}`, status: 'processed', availableAt: new Date(0), envelope: {},
      ledgerFactDelivery: { state: 'accepted', body: { cameraId: 'camera-a', incidentId: `incident-${i}`,
        sourceEventIds: [`source-${i}`], opening } } })));
    const reservationStats: any = await ledgerOutbox.findOne({ tenantId, 'ledgerFactDelivery.body.cameraId': 'camera-a',
      'ledgerFactDelivery.body.sourceEventIds': 'source-999', 'ledgerFactDelivery.body.incidentId': { $ne: 'incident-999' } })
      .hint('operations_ledger_fact_reservation_lookup').maxTimeMS(5000).explain('executionStats');
    const purgeStats: any = await ledgerOutbox.findOne({ tenantId, 'ledgerFactDelivery.state': 'reserved' })
      .hint('operations_ledger_fact_reservation_state').maxTimeMS(5000).explain('executionStats');
    console.log('ledger_reservation_query_budget', JSON.stringify({ syntheticRows: 1000,
      reservation: reservationStats.executionStats, purge: purgeStats.executionStats }));
    expect(reservationStats.executionStats.executionTimeMillis).toBeLessThan(5000);
    expect(purgeStats.executionStats.executionTimeMillis).toBeLessThan(5000);
  }, 60000);

  it('creates an absent fence collection with the exact native _id migration and replays it unchanged', () => {
    expect(createdFenceIndex).toBe('_id_');
    expect(repeatedFenceIndex).toBe('_id_');
    expect(nativeFenceIndexes).toEqual([expect.objectContaining({ key: { _id: 1 }, name: '_id_' })]);
    expect(nativeFenceIndexes[0]).not.toHaveProperty('unique');
    expect(replayedFenceIndexes).toEqual(nativeFenceIndexes);
  });

  afterEach(() => { hold?.release.resolve(); hold = undefined; });
  afterAll(async () => {
    try {
      if (connection?.db && ownedDatabase.test(connection.name)) {
        const actual = (await connection.db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name);
        if (actual.some(name => !(collections as readonly string[]).includes(name))) throw new Error('Unexpected collection in fixture; refusing broad cleanup');
        for (const name of actual) await connection.db.dropCollection(name);
        expect(await connection.db.listCollections({}, { nameOnly: true }).toArray()).toEqual([]);
      }
    } finally {
      await connection?.close();
      if (tokenDirectory) rmSync(tokenDirectory, { recursive: true, force: true });
      process.env = { ...saved };
    }
  }, 60000);

  it.each([false, true])('holds projection before fence while purge wins (existing fence=%p)', async existing => {
    const tenantId = `before-${randomUUID()}`;
    if (existing) await project(event(tenantId));
    hold = { tenantId, role: 'project', phase: 'before', reached: latch(), release: latch(), used: false, conflicts: [] };
    const pending = project(event(tenantId, 2));
    await hold.reached.promise;
    const result = await purge.purgeTenant(tenantId);
    hold.release.resolve();
    expect(result.ok).toBe(true);
    expect(await pending).toMatchObject({ accepted: true, ignored: 'tenant_purged' });
    expect(await transitions.countDocuments({ tenantId })).toBe(0);
    expect((await fences.findById(tenantId).lean())?.purgedAt).toBeInstanceOf(Date);
  }, 60000);

  it.each([false, true])('serializes an actual project-first write conflict (existing fence=%p)', async existing => {
    const tenantId = `project-first-${randomUUID()}`;
    if (existing) await project(event(tenantId));
    hold = { tenantId, role: 'project', phase: 'after', reached: latch(), release: latch(), used: false, conflicts: [] };
    const pending = project(event(tenantId, 2));
    hold.peerDone = pending;
    await hold.reached.promise;
    const result = await purge.purgeTenant(tenantId);
    expect(result.ok).toBe(true);
    expect(await pending).not.toHaveProperty('ignored');
    expect(hold.conflicts.length).toBeGreaterThan(0);
    expect(await transitions.countDocuments({ tenantId })).toBe(0);
    expect((await fences.findById(tenantId).lean())?.purgedAt).toBeInstanceOf(Date);
  }, 60000);

  it.each([false, true])('serializes an actual purge-first write conflict (existing fence=%p)', async existing => {
    const tenantId = `purge-first-${randomUUID()}`;
    if (existing) await project(event(tenantId));
    hold = { tenantId, role: 'purge', phase: 'after', reached: latch(), release: latch(), used: false, conflicts: [] };
    const pending = purge.purgeTenant(tenantId);
    hold.peerDone = pending;
    await hold.reached.promise;
    expect(await project(event(tenantId, 2))).toMatchObject({ accepted: true, ignored: 'tenant_purged' });
    expect((await pending).ok).toBe(true);
    expect(hold.conflicts.length).toBeGreaterThan(0);
    expect(await transitions.countDocuments({ tenantId })).toBe(0);
  }, 60000);

  it('handles claim → Alerts delete → Ledger purge → held delivery and retains repeated-purge metadata', async () => {
    const tenantId = `claimed-${randomUUID()}`, foreign = `foreign-${randomUUID()}`;
    const body = event(tenantId, 2);
    await outbox.enqueue({ tenantId, eventType: ALERT_TRIAGE_EVENT, aggregateId: body.incidentId, payload: body });
    const claimed = await outbox.claimDueByEventType(ALERT_TRIAGE_EVENT, 1);
    expect(claimed).toHaveLength(1);
    expect((await outbox.purgeTenant(tenantId)).deletedCount).toBe(1);
    await project(event(foreign));
    expect((await purge.purgeTenant(tenantId)).ok).toBe(true);
    const fence = await fences.findById(tenantId).lean();
    expect(Object.keys(fence ?? {}).sort()).toEqual(['_id', 'purgedAt', 'version']);
    expect(await project(claimed[0].payload as AlertTriageEvent)).toMatchObject({
      accepted: true, ignored: 'tenant_purged', tenantId,
      incidentId: body.incidentId, transitionId: body.transitionId, triageVersion: body.triageVersion,
    });
    expect((await purge.purgeTenant(tenantId)).ok).toBe(true);
    expect((await fences.findById(tenantId).lean())?.purgedAt).toEqual(fence?.purgedAt);
    expect(await transitions.countDocuments({ tenantId })).toBe(0);
    expect(await transitions.countDocuments({ tenantId: foreign })).toBe(1);
    expect((await project(event(foreign, 2))).accepted).toBe(true);
  }, 60000);
});

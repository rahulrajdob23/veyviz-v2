import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { OperationsLedgerDomainService } from './operations-ledger-domain.service';
import { OperationsAuditLogEntity, OperationsAuditLogSchema } from '../models/operations-audit-log.model';
import { OperationsLedgerEventEntity, OperationsLedgerEventSchema } from '../models/operations-ledger-event.model';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from '../models/operations-ledger-outbox-event.model';
import { OperationsLedgerSettingsEntity, OperationsLedgerSettingsSchema } from '../models/operations-ledger-settings.model';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const databaseName = `veyviz_i5_ledger_${randomUUID().replace(/-/g, '')}`;
const ownedDatabase = /^veyviz_i5_ledger_[a-f0-9]{32}$/;
const collections = ['operations_audit_logs', 'operations_ledger_events', 'operations_ledger_outbox_events', 'operations_ledger_settings'];
const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
const policy = { revision: 'current', attendanceDueMs: 60000,
  transitionRoles: Object.fromEntries(actions.map(action => [action, ['supervisor']])),
  evidenceKinds: Object.fromEntries(actions.map(action => [action, ['recordingId']])) };

(uri ? describe : describe.skip)('Ledger decisions and overdue facts — real Mongo', () => {
  let connection: Connection;
  let events: Model<OperationsLedgerEventEntity>;
  let audits: Model<OperationsAuditLogEntity>;
  let outbox: Model<OperationsLedgerOutboxEventEntity>;
  let settings: Model<OperationsLedgerSettingsEntity>;
  let domain: OperationsLedgerDomainService;

  beforeAll(async () => {
    if (!ownedDatabase.test(databaseName)) throw new Error('Refusing non-fixture Ledger database');
    connection = await createConnection(uri!, { dbName: databaseName, autoIndex: false, autoCreate: false }).asPromise();
    const auditSchema = OperationsAuditLogSchema.clone();
    auditSchema.pre('save', function () {
      if (this.actorId === 'fixture-audit-failure') throw new Error('fixture_audit_failure');
    });
    events = connection.model(OperationsLedgerEventEntity.name, OperationsLedgerEventSchema);
    audits = connection.model(OperationsAuditLogEntity.name, auditSchema);
    outbox = connection.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
    settings = connection.model(OperationsLedgerSettingsEntity.name, OperationsLedgerSettingsSchema);
    for (const model of [events, audits, outbox, settings] as Model<any>[]) {
      if (!collections.includes(model.collection.name)) throw new Error('Unowned fixture collection');
      await model.createCollection();
      await model.createIndexes();
    }
    domain = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(domain, { eventModel: events, auditModel: audits, outboxModel: outbox, settingsModel: settings });
  }, 60000);

  beforeEach(async () => {
    await Promise.all([events.deleteMany({}), audits.deleteMany({}), outbox.deleteMany({}), settings.deleteMany({})]);
    await settings.create({ tenantId: 'tenant', enabled: true, enabledSiteIds: [], rulePacks: [], updatedBy: 'fixture', taskPolicy: policy });
  });

  afterAll(async () => {
    try {
      if (connection?.db && ownedDatabase.test(connection.name)) {
        const actual = (await connection.db.listCollections({}, { nameOnly: true }).toArray()).map(row => row.name);
        if (actual.some(name => !collections.includes(name))) throw new Error('Unexpected collection in fixture; refusing broad cleanup');
        for (const name of actual) await connection.db.dropCollection(name);
      }
    } finally { await connection?.close(); }
  }, 60000);

  async function seed(id: string, task?: Record<string, unknown>) {
    await events.collection.insertOne({ id, idempotencyKey: `seed-${id}`, tenantId: 'tenant', siteId: 'site', areaId: 'area',
      ruleId: 'rule', rulePackId: 'rule-pack', title: 'fixture', plainLanguageIssue: 'fixture', limitation: 'fixture',
      status: 'open', occurredAt: new Date(0), cameraId: 'camera', evidenceHealth: {}, evidenceRefs: { recordingId: 'recording' },
      financialBasisStatus: 'unknown', priority: 'medium', version: 1, incidentLocked: false, ...(task ? { task } : {}) } as any);
  }

  it('commits one of two concurrent decisions and replays only its identical command', async () => {
    await seed('decision');
    const base = { tenantId: 'tenant', eventId: 'decision', actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'], expectedVersion: 1 };
    const commands = [{ ...base, commandId: 'one', status: 'reviewing' as const }, { ...base, commandId: 'two', status: 'resolved' as const }];
    const results = await Promise.allSettled(commands.map(command => domain.reviewEvent(command)));
    const winners = results.map((result, index) => ({ result, index })).filter(item => item.result.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    const loser = results.find(result => result.status === 'rejected') as PromiseRejectedResult;
    expect(loser.reason).toMatchObject({ status: 409 });
    const winner = commands[winners[0].index];
    const saved = await events.findOne({ tenantId: 'tenant', id: 'decision' }).lean().exec();
    expect(saved).toMatchObject({ status: winner.status, version: 2 });
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(1);
    expect(await domain.reviewEvent(winner)).toMatchObject({ status: winner.status, version: 2 });
    await expect(domain.reviewEvent({ ...winner, status: winner.status === 'reviewing' ? 'resolved' : 'reviewing' })).rejects.toThrow('LEDGER_COMMAND_CONFLICT');
    expect(await domain.reviewEvent({ ...winner, allowedCameraIds: [] })).toBeNull();
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(1);
  }, 30000);

  it('aborts the event update if the audit write fails', async () => {
    await seed('rollback');
    await expect(domain.reviewEvent({ tenantId: 'tenant', eventId: 'rollback', status: 'resolved', actorId: 'fixture-audit-failure',
      actorRole: 'supervisor', allowedCameraIds: ['camera'], commandId: 'rollback-command', expectedVersion: 1 })).rejects.toThrow('fixture_audit_failure');
    expect(await events.findOne({ tenantId: 'tenant', id: 'rollback' }).lean().exec()).toMatchObject({ status: 'open', version: 1 });
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(0);
  });

  it('processes current-policy work behind more than a batch of old-policy tasks', async () => {
    for (let i = 0; i < 3; i += 1) await seed(`old-${i}`, { state: 'assigned', cycleId: `old-${i}`, policyRevision: 'old', dueAt: new Date(0) });
    await seed('current', { state: 'accepted', cycleId: 'current-cycle', policyRevision: 'current', dueAt: new Date(1) });
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 2 })).toEqual({ scanned: 1, emitted: 1, reconciliationPending: true });
    expect(await events.countDocuments({ tenantId: 'tenant', id: /^old-/, version: 1, 'task.overdueAt': { $exists: false } })).toBe(3);
    expect(await events.findOne({ tenantId: 'tenant', id: 'current' }).lean().exec()).toMatchObject({ version: 2, task: { policyRevision: 'current' } });
    expect(await outbox.countDocuments({ tenantId: 'tenant', eventType: 'operations.ledger.action.overdue.v1', direction: 'outbound' })).toBe(1);
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 2 })).toEqual({ scanned: 0, emitted: 0, reconciliationPending: true });
    expect(await outbox.countDocuments({ tenantId: 'tenant' })).toBe(1);
  });
});

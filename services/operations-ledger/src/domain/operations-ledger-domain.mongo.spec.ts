import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { OperationsLedgerDomainService } from './operations-ledger-domain.service';
import { OperationsAuditLogEntity, OperationsAuditLogSchema } from '../models/operations-audit-log.model';
import { OperationsLedgerEventEntity, OperationsLedgerEventSchema } from '../models/operations-ledger-event.model';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from '../models/operations-ledger-outbox-event.model';
import { OperationsLedgerSettingsEntity, OperationsLedgerSettingsSchema } from '../models/operations-ledger-settings.model';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from '../models/operations-alert-triage-tenant-fence.model';
import { OperationsEscalationEntity, OperationsEscalationSchema } from '../models/operations-escalation.model';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const databaseName = `veyviz_i5_ledger_${randomUUID().replace(/-/g, '')}`;
const ownedDatabase = /^veyviz_i5_ledger_[a-f0-9]{32}$/;
const collections = ['operations_audit_logs', 'operations_ledger_events', 'operations_ledger_outbox_events', 'operations_ledger_settings', 'operations_escalations', 'operations_alert_triage_tenant_fences'];
const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
const policy = { revision: 'current', attendanceDueMs: 60000, escalationRoleId: 'role-supervisor',
  transitionRoles: Object.fromEntries(actions.map(action => [action, ['supervisor']])),
  evidenceKinds: Object.fromEntries(actions.map(action => [action, ['recordingId']])) };

(uri ? describe : describe.skip)('Ledger decisions and overdue facts — real Mongo', () => {
  let connection: Connection;
  let events: Model<OperationsLedgerEventEntity>;
  let audits: Model<OperationsAuditLogEntity>;
  let outbox: Model<OperationsLedgerOutboxEventEntity>;
  let settings: Model<OperationsLedgerSettingsEntity>;
  let escalations: Model<OperationsEscalationEntity>;
  let domain: OperationsLedgerDomainService;

  beforeAll(async () => {
    if (!ownedDatabase.test(databaseName)) throw new Error('Refusing non-fixture Ledger database');
    connection = await createConnection(uri!, { dbName: databaseName, autoIndex: false, autoCreate: false }).asPromise();
    const auditSchema = OperationsAuditLogSchema.clone();
    auditSchema.pre('save', function () {
      if (this.actorId === 'fixture-audit-failure') throw new Error('fixture_audit_failure');
    });
    const tenantFence = connection.model(OperationsAlertTriageTenantFenceEntity.name, OperationsAlertTriageTenantFenceSchema);
    await tenantFence.createCollection();
    events = connection.model(OperationsLedgerEventEntity.name, OperationsLedgerEventSchema);
    audits = connection.model(OperationsAuditLogEntity.name, auditSchema);
    outbox = connection.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
    settings = connection.model(OperationsLedgerSettingsEntity.name, OperationsLedgerSettingsSchema);
    const escalationSchema = OperationsEscalationSchema.clone();
    escalationSchema.pre('save', function () { if (this.target === 'fixture-failed-role') throw new Error('fixture_escalation_failure'); });
    escalations = connection.model(OperationsEscalationEntity.name, escalationSchema);
    for (const model of [events, audits, outbox, settings, escalations] as Model<any>[]) {
      if (!collections.includes(model.collection.name)) throw new Error('Unowned fixture collection');
      await model.createCollection();
      await model.createIndexes();
    }
    domain = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(domain, { eventModel: events, auditModel: audits, outboxModel: outbox, settingsModel: settings, escalationModel: escalations, escalationRoleActive: jest.fn().mockResolvedValue(true) });
  }, 60000);

  beforeEach(async () => {
    await connection.model(OperationsAlertTriageTenantFenceEntity.name).deleteMany({});
    await Promise.all([events.deleteMany({}), audits.deleteMany({}), outbox.deleteMany({}), settings.deleteMany({}), escalations.deleteMany({})]);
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

  it('keeps legacy reviews available only on unmanaged events and fences new ownership atomically', async () => {
    await seed('managed'); await seed('unmanaged');
    const common = { tenantId: 'tenant', actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'], status: 'reviewing' as const };
    const result = await domain.reviewEvent({ ...common, eventId: 'managed', commandId: 'v2', expectedVersion: 1 });
    expect(result).toMatchObject({ i5Managed: true, version: 2 });
    expect(await domain.reviewEvent({ ...common, eventId: 'managed' })).toBeNull();
    expect(await domain.reviewEvent({ ...common, eventId: 'unmanaged' })).toMatchObject({ version: 2 });
    expect(await audits.countDocuments({ entityId: 'managed' })).toBe(1);
    expect(await audits.countDocuments({ entityId: 'unmanaged' })).toBe(1);
  });

  it('serializes a legacy review against a versioned ownership claim', async () => {
    await seed('race');
    const base = { tenantId: 'tenant', eventId: 'race', actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'] };
    const results = await Promise.allSettled([
      domain.reviewEvent({ ...base, status: 'reviewing' }),
      domain.reviewEvent({ ...base, status: 'resolved', commandId: 'claim', expectedVersion: 1 }),
    ]);
    const event = await events.findOne({ id: 'race' }).lean();
    expect(event?.version).toBe(2);
    expect(await audits.countDocuments({ entityId: 'race' })).toBe(1);
    if (event?.i5Managed) {
      expect(event.status).toBe('resolved');
      expect(results[0]).toMatchObject({ status: 'fulfilled', value: null });
    } else {
      expect(event?.status).toBe('reviewing');
      expect(results[1]).toMatchObject({ status: 'rejected' });
    }
  });

  it('blocks all event and audit writes after the existing tenant purge fence is set', async () => {
    await seed('purged');
    await connection.model(OperationsAlertTriageTenantFenceEntity.name).create({ _id: 'tenant', version: 1, purgedAt: new Date() });
    await expect(domain.reviewEvent({ tenantId: 'tenant', eventId: 'purged', actorId: 'supervisor', actorRole: 'supervisor',
      allowedCameraIds: ['camera'], status: 'reviewing', commandId: 'after-purge', expectedVersion: 1 })).rejects.toThrow('operations_ledger_tenant_purged');
    expect(await audits.countDocuments({})).toBe(0);
    expect(await events.findOne({ id: 'purged' }).lean()).toMatchObject({ version: 1, status: 'open' });
  });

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

  it('updates a versioned policy once and rejects replacement with open cycles', async () => {
    const next = { ...policy, revision: 'next', attendanceDueMs: 120000 };
    const command = { tenantId: 'tenant', actorId: 'supervisor', actorRole: 'supervisor', commandId: 'policy-command', expectedRevision: 'current', policy: next };
    expect(await domain.writeTaskPolicy(command)).toEqual({ policy: next });
    expect(await domain.writeTaskPolicy(command)).toEqual({ policy: next });
    expect(await audits.countDocuments({ tenantId: 'tenant', commandId: 'policy-command' })).toBe(1);
    await seed('open-task', { state: 'accepted', cycleId: 'cycle', policyRevision: 'next', assigneeId: 'supervisor', dueAt: new Date(0) });
    await expect(domain.writeTaskPolicy({ ...command, commandId: 'next-policy', expectedRevision: 'next', policy: { ...next, revision: 'later' } })).rejects.toThrow('LEDGER_TASK_POLICY_OPEN_CYCLES');
    expect((await settings.findOne({ tenantId: 'tenant' }).lean().exec())?.taskPolicy?.revision).toBe('next');
    expect(await audits.countDocuments({ tenantId: 'tenant' })).toBe(1);
  });

  it('lists only same-tenant role escalations whose event camera is explicitly visible', async () => {
    await seed('visible'); await seed('hidden');
    await events.updateOne({ tenantId: 'tenant', id: 'hidden' }, { $set: { cameraId: 'camera-other' } });
    await events.collection.insertOne({ id: 'foreign', tenantId: 'tenant-b', cameraId: 'camera', version: 1 } as any);
    for (const [tenantId, eventId] of [['tenant', 'visible'], ['tenant', 'hidden'], ['tenant-b', 'foreign']])
      await escalations.create({ id: `queue-${eventId}`, tenantId, siteId: 'site', eventId, channel: 'role', target: 'role-supervisor', status: 'pending', createdAt: new Date() });
    const result = await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'role-supervisor', allowedCameraIds: ['camera'] });
    expect(result.items.map(item => item.id)).toEqual(['queue-visible']);
    expect(await domain.listRoleEscalations({ tenantId: 'tenant', roleId: 'role-supervisor', allowedCameraIds: [] })).toEqual({ items: [], hasMore: false });
  });

  it('acknowledges a scoped role escalation once and replays the original receipt', async () => {
    await seed('queue-event', { state: 'accepted', cycleId: 'cycle', policyRevision: 'current', assigneeId: 'worker', dueAt: new Date(0) });
    await escalations.create({ id: 'queue-id', tenantId: 'tenant', siteId: 'site', eventId: 'queue-event', channel: 'role', target: 'role-supervisor', status: 'pending', reason: 'attendance_overdue', createdAt: new Date() });
    const input = { tenantId: 'tenant', eventId: 'queue-event', escalationId: 'queue-id', roleId: 'role-supervisor', actorId: 'supervisor', commandId: 'ack-one', expectedVersion: 1, allowedCameraIds: ['camera'] };
    expect(await domain.acknowledgeRoleEscalation({ ...input, allowedCameraIds: ['other'] })).toBeNull();
    const result = await domain.acknowledgeRoleEscalation(input);
    expect(result).toEqual({ id: 'queue-id', eventId: 'queue-event', status: 'acknowledged', version: 2 });
    expect(await domain.acknowledgeRoleEscalation(input)).toEqual(result);
    await expect(domain.acknowledgeRoleEscalation({ ...input, commandId: 'ack-two', expectedVersion: 2 })).rejects.toThrow('LEDGER_ROLE_ACK_CONFLICT');
    expect(await audits.countDocuments({ tenantId: 'tenant', action: 'role-escalation.ack' })).toBe(1);
  });

  it('processes current-policy work behind more than a batch of old-policy tasks', async () => {
    for (let i = 0; i < 3; i += 1) await seed(`old-${i}`, { state: 'assigned', cycleId: `old-${i}`, policyRevision: 'old', dueAt: new Date(0) });
    await seed('current', { state: 'accepted', cycleId: 'current-cycle', policyRevision: 'current', dueAt: new Date(1) });
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 2 })).toEqual({ scanned: 1, emitted: 1, reconciliationPending: true });
    expect(await events.countDocuments({ tenantId: 'tenant', id: /^old-/, version: 1, 'task.overdueAt': { $exists: false } })).toBe(3);
    expect(await events.findOne({ tenantId: 'tenant', id: 'current' }).lean().exec()).toMatchObject({ version: 2, task: { policyRevision: 'current' } });
    expect(await outbox.countDocuments({ tenantId: 'tenant', eventType: 'operations.ledger.action.overdue.v1', direction: 'outbound' })).toBe(1);
    expect(await escalations.find({ tenantId: 'tenant', eventId: 'current' }).lean().exec()).toEqual([expect.objectContaining({ channel: 'role', target: 'role-supervisor', status: 'pending', reason: 'attendance_overdue' })]);
    expect(await domain.runDueTasks({ tenantId: 'tenant', limit: 2 })).toEqual({ scanned: 0, emitted: 0, reconciliationPending: true });
    expect(await outbox.countDocuments({ tenantId: 'tenant' })).toBe(1);
    expect(await escalations.countDocuments({ tenantId: 'tenant', eventId: 'current' })).toBe(1);
  });

  it('rolls back overdue state and outbox when the role escalation cannot be recorded', async () => {
    await settings.updateOne({ tenantId: 'tenant' }, { $set: { 'taskPolicy.escalationRoleId': 'fixture-failed-role' } });
    await seed('due-failure', { state: 'assigned', cycleId: 'cycle', policyRevision: 'current', dueAt: new Date(0) });
    await expect(domain.runDueTasks({ tenantId: 'tenant', limit: 2 })).rejects.toThrow('fixture_escalation_failure');
    expect(await events.findOne({ tenantId: 'tenant', id: 'due-failure' }).lean().exec()).toMatchObject({ version: 1, task: { state: 'assigned' } });
    expect(await outbox.countDocuments({ tenantId: 'tenant' })).toBe(0);
    expect(await escalations.countDocuments({ tenantId: 'tenant' })).toBe(0);
  });
});

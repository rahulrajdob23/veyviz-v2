// The Cloud fixture materializes the complete, frozen 374 service import closure under test/i5-compat-floor/src.
// This copy is test-only and must never enter a native image.
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { OperationsLedgerDomainService as Current } from './operations-ledger-domain.service';
import { OperationsLedgerDomainService as Floor } from '../../test/i5-compat-floor/src/domain/operations-ledger-domain.service';
import { OperationsLedgerEventEntity as CurrentEvent, OperationsLedgerEventSchema as CurrentEventSchema } from '../models/operations-ledger-event.model';
import { OperationsAuditLogEntity as CurrentAudit, OperationsAuditLogSchema as CurrentAuditSchema } from '../models/operations-audit-log.model';
import { OperationsLedgerSettingsEntity as CurrentSettings, OperationsLedgerSettingsSchema as CurrentSettingsSchema } from '../models/operations-ledger-settings.model';
import { OperationsAlertTriageTenantFenceEntity as CurrentFence, OperationsAlertTriageTenantFenceSchema as CurrentFenceSchema } from '../models/operations-alert-triage-tenant-fence.model';
import { OperationsLedgerEventEntity as FloorEvent, OperationsLedgerEventSchema as FloorEventSchema } from '../../test/i5-compat-floor/src/models/operations-ledger-event.model';
import { OperationsAuditLogEntity as FloorAudit, OperationsAuditLogSchema as FloorAuditSchema } from '../../test/i5-compat-floor/src/models/operations-audit-log.model';
import { OperationsLedgerSettingsEntity as FloorSettings, OperationsLedgerSettingsSchema as FloorSettingsSchema } from '../../test/i5-compat-floor/src/models/operations-ledger-settings.model';
import { OperationsAlertTriageTenantFenceEntity as FloorFence, OperationsAlertTriageTenantFenceSchema as FloorFenceSchema } from '../../test/i5-compat-floor/src/models/operations-alert-triage-tenant-fence.model';
import { OperationsLedgerOutboxEventEntity as FloorOutbox, OperationsLedgerOutboxEventSchema as FloorOutboxSchema } from '../../test/i5-compat-floor/src/models/operations-ledger-outbox-event.model';
const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const dbName = `veyviz_i5_both_${randomUUID().replace(/-/g, '')}`;
(uri ? describe : describe.skip)('actual rollback floor and I5 child against one Mongo database', () => {
  let oldDb: Connection, newDb: Connection, events: Model<any>, audits: Model<any>, outbox: Model<any>, old: Floor, current: Current;
  beforeAll(async () => {
    if (!/^veyviz_i5_both_[a-f0-9]{32}$/.test(dbName)) throw new Error('foreign fixture');
    oldDb = await createConnection(uri!, { dbName, autoIndex: false, autoCreate: false }).asPromise();
    newDb = await createConnection(uri!, { dbName, autoIndex: false, autoCreate: false }).asPromise();
    const oldEvents = oldDb.model(FloorEvent.name, FloorEventSchema), oldAudits = oldDb.model(FloorAudit.name, FloorAuditSchema);
    const oldSettings = oldDb.model(FloorSettings.name, FloorSettingsSchema);
    oldDb.model(FloorFence.name, FloorFenceSchema);
    outbox = oldDb.model(FloorOutbox.name, FloorOutboxSchema);
    events = newDb.model(CurrentEvent.name, CurrentEventSchema); audits = newDb.model(CurrentAudit.name, CurrentAuditSchema);
    const settings = newDb.model(CurrentSettings.name, CurrentSettingsSchema); newDb.model(CurrentFence.name, CurrentFenceSchema);
    for (const model of [events, audits, settings, newDb.model(CurrentFence.name), outbox]) { await model.createCollection(); await model.createIndexes(); }
    old = Object.assign(Object.create(Floor.prototype), { eventModel: oldEvents, auditModel: oldAudits, settingsModel: oldSettings, outboxModel: outbox });
    current = Object.assign(Object.create(Current.prototype), { eventModel: events, auditModel: audits, settingsModel: settings });
  }, 60000);
  beforeEach(async () => {
    await Promise.all([events.deleteMany({}), audits.deleteMany({}), newDb.model(CurrentSettings.name).deleteMany({}), newDb.model(CurrentFence.name).deleteMany({}), outbox.deleteMany({})]);
    await newDb.model(CurrentSettings.name).create({ tenantId: 'tenant', enabled: true, enabledSiteIds: [], rulePacks: [], updatedBy: 'fixture' });
  });
  afterAll(async () => {
    if (newDb && oldDb) {
      if (newDb.name !== dbName || oldDb.name !== dbName || !/^veyviz_i5_both_[a-f0-9]{32}$/.test(dbName)) throw new Error('foreign fixture cleanup');
      await oldDb.close(); await newDb.dropDatabase(); await newDb.close();
    }
  });
  it('loads the floor contracts package from the old source fixture', () => {
    expect(Object.keys(require.cache).map(path => path.replaceAll('\\', '/'))
      .some(path => path.includes('/test/i5-compat-floor/libs/contracts/dist/index.js'))).toBe(true);
  });
  it('serializes actual floor review and actual v2 ownership into one version change and audit', async () => {
    await events.collection.insertOne({ id: 'event', tenantId: 'tenant', idempotencyKey: 'seed', siteId: 'site', areaId: 'area', ruleId: 'rule', rulePackId: 'pack', title: 'fixture', plainLanguageIssue: 'fixture', limitation: 'fixture', status: 'open', occurredAt: new Date(0), cameraId: 'camera', version: 1 });
    const common = { tenantId: 'tenant', eventId: 'event', actorId: 'actor', actorRole: 'supervisor', allowedCameraIds: ['camera'] };
    const outcomes = await Promise.allSettled([old.reviewEvent({ ...common, status: 'reviewing' }), current.reviewEvent({ ...common, status: 'resolved', commandId: 'v2', expectedVersion: 1 })]);
    const saved = await events.collection.findOne({ tenantId: 'tenant', id: 'event' });
    if (!saved) throw new Error('event missing after concurrent review');
    expect(saved.version).toBe(2); expect(await audits.countDocuments({ entityId: 'event' })).toBe(1);
    if (saved.i5Managed) { expect(saved.status).toBe('resolved'); expect(outcomes[0]).toMatchObject({ status: 'fulfilled', value: null }); }
    else { expect(saved.status).toBe('reviewing'); expect(outcomes[1]).toMatchObject({ status: 'rejected' }); }
  });
  it('preserves an unmanaged legacy event when policy creation races its review', async () => {
    await events.collection.insertOne({ id: 'event', tenantId: 'tenant', idempotencyKey: 'seed', siteId: 'site', areaId: 'area', ruleId: 'rule', rulePackId: 'pack', title: 'fixture', plainLanguageIssue: 'fixture', limitation: 'fixture', status: 'open', occurredAt: new Date(0), cameraId: 'camera', version: 1 });
    await newDb.model(CurrentFence.name).create({ _id: 'tenant', version: 1 });
    const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
    const policy = { revision: 'fixture-policy', attendanceDueMs: 60000, escalationRoleId: 'role-supervisor',
      transitionRoles: Object.fromEntries(actions.map(action => [action, ['supervisor']])),
      evidenceKinds: Object.fromEntries(actions.map(action => [action, ['recordingId']])) };
    const outcomes = await Promise.allSettled([
      old.reviewEvent({ tenantId: 'tenant', eventId: 'event', actorId: 'actor', actorRole: 'supervisor', allowedCameraIds: ['camera'], status: 'reviewing' }),
      current.writeTaskPolicy({ tenantId: 'tenant', actorId: 'admin', actorRole: 'supervisor', commandId: 'policy', expectedRevision: null, policy }),
    ]);
    expect(outcomes.map(outcome => outcome.status)).toEqual(['fulfilled', 'fulfilled']);
    const saved = await events.collection.findOne({ id: 'event' });
    if (!saved) throw new Error('event missing after policy race');
    expect(saved).toMatchObject({ status: 'reviewing', version: 2 }); expect(saved.i5Managed).toBeUndefined();
    expect(await audits.countDocuments({})).toBe(2);
  });

  it('uses actual floor selection and claim to reject a row changed to outbound after selection', async () => {
    await outbox.collection.insertOne({ id: 'race', tenantId: 'tenant', eventId: 'race', eventType: 'fixture', sourceService: 'fixture', idempotencyKey: 'race', status: 'pending', availableAt: new Date(0), envelope: { fixture: true } });
    const consume = jest.fn().mockResolvedValue({ deadLettered: false }); (old as any).consumeOperationsLedgerOutboxEnvelope = consume;
    const original = outbox.updateOne.bind(outbox); let intercepted = false;
    const spy = jest.spyOn(outbox, 'updateOne').mockImplementation(((filter: any, update: any, options: any) => {
      if (!intercepted && update?.$set?.status === 'processing') { intercepted = true;
        return (async () => { await outbox.collection.updateOne({ id: 'race' }, { $set: { direction: 'outbound' } }); return original(filter, update, options); })() as any; }
      return original(filter, update, options);
    }) as any);
    try { expect((await old.replayOperationsLedgerOutbox({ tenantId: 'tenant' })).processed).toBe(0); expect(intercepted).toBe(true); expect(consume).not.toHaveBeenCalled(); }
    finally { spy.mockRestore(); }
  });
});

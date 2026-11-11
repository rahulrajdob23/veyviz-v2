import { randomUUID } from 'node:crypto';
import * as clock from '@veyviz/shared/dist/domain/kernel-clock-sample';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from '../models/operations-ledger-outbox-event.model';
import { RpcException } from '@nestjs/microservices';
import { ManualGuestVisitSchema } from '@veyviz/contracts/dist/manual-guest-v1';
import { createConnection, type Connection, type Model } from 'mongoose';
import { OperationsLedgerDomainService } from './operations-ledger-domain.service';
import { OperationsLedgerService } from '../operations-ledger.service';
import { OperationsGuestIdentityEntity, OperationsGuestIdentitySchema } from '../models/operations-guest-identity.model';
import { OperationsGuestIdentityPolicyEntity, OperationsGuestIdentityPolicySchema } from '../models/operations-guest-identity-policy.model';
import { OperationsVisitEntity, OperationsVisitSchema } from '../models/operations-visit.model';
import { OperationsAreaEntity, OperationsAreaSchema } from '../models/operations-area.model';
import { OperationsAreaCameraMappingEntity, OperationsAreaCameraMappingSchema } from '../models/operations-area-camera-mapping.model';
import { OperationsAuditLogEntity, OperationsAuditLogSchema } from '../models/operations-audit-log.model';
import { OperationsLedgerEventEntity, OperationsLedgerEventSchema } from '../models/operations-ledger-event.model';
import { OperationsLedgerSettingsEntity, OperationsLedgerSettingsSchema } from '../models/operations-ledger-settings.model';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from '../models/operations-alert-triage-tenant-fence.model';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const dbName = `veyviz_j3_guestv2_${randomUUID().replace(/-/g, '')}`;
const oldBindingFlag=process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED;
const owned = /^veyviz_j3_guestv2_[a-f0-9]{32}$/;
(uri ? describe : describe.skip)('guest identity v2 — real Mongo owner commands', () => {
  let db: Connection, service: OperationsLedgerService, domain: OperationsLedgerDomainService, outbox: Model<OperationsLedgerOutboxEventEntity>, visits: Model<OperationsVisitEntity>, audits: Model<OperationsAuditLogEntity>;
  let mappings: Model<OperationsAreaCameraMappingEntity>;
  let areas: Model<OperationsAreaEntity>, settings: Model<OperationsLedgerSettingsEntity>;
  const oldFlag = process.env.OPERATIONS_MANUAL_VISITS_ENABLED, oldToken = process.env.INTERNAL_SERVICE_TOKEN,
    oldTokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  beforeAll(async () => {
    if (!owned.test(dbName)) throw new Error('Refusing non-fixture database');
    db = await createConnection(uri!, { dbName, autoIndex: false, autoCreate: false }).asPromise();
    const events = db.model(OperationsLedgerEventEntity.name, OperationsLedgerEventSchema);
    outbox = db.model(OperationsLedgerOutboxEventEntity.name, OperationsLedgerOutboxEventSchema);
    audits = db.model(OperationsAuditLogEntity.name, OperationsAuditLogSchema);
    visits = db.model(OperationsVisitEntity.name, OperationsVisitSchema);
    areas = db.model(OperationsAreaEntity.name, OperationsAreaSchema);
    mappings = db.model(OperationsAreaCameraMappingEntity.name, OperationsAreaCameraMappingSchema);
    settings = db.model(OperationsLedgerSettingsEntity.name, OperationsLedgerSettingsSchema);
    const identities = db.model(OperationsGuestIdentityEntity.name, OperationsGuestIdentitySchema);
    const policies = db.model(OperationsGuestIdentityPolicyEntity.name, OperationsGuestIdentityPolicySchema);
    const fence = db.model(OperationsAlertTriageTenantFenceEntity.name, OperationsAlertTriageTenantFenceSchema);
    for (const model of [events, audits, visits, areas, mappings, settings, fence, outbox, identities, policies]) { await model.createCollection(); await model.createIndexes(); }
    domain = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(domain, { eventModel: events, auditModel: audits, areaModel: areas, mappingModel: mappings, settingsModel: settings, outboxModel: outbox });
    service = new OperationsLedgerService(domain);
    await settings.create({ tenantId: 'tenant', enabled: true, enabledSiteIds: [], rulePacks: [], updatedBy: 'fixture' });
    await areas.collection.insertOne({ tenantId: 'tenant', siteId: 'site', id: 'area', name: 'Reception', enabled: true });
    await mappings.collection.insertOne({ id: 'mapping-one', tenantId: 'tenant', siteId: 'site', areaId: 'area', cameraId: 'camera', enabled: true });
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE; process.env.INTERNAL_SERVICE_TOKEN = 'fixture-token'; process.env.OPERATIONS_MANUAL_VISITS_ENABLED = 'true'; process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED='true';
  }, 60000);
  afterAll(async () => {
    if(oldBindingFlag===undefined)delete process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED;else process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED=oldBindingFlag;
    if (oldFlag === undefined) delete process.env.OPERATIONS_MANUAL_VISITS_ENABLED; else process.env.OPERATIONS_MANUAL_VISITS_ENABLED = oldFlag;
    if (oldToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = oldToken;
    if (oldTokenFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = oldTokenFile;
    try {
      if (db?.db && owned.test(db.name)) {
        const names = (await db.db.listCollections({}, { nameOnly: true }).toArray()).map(item => item.name);
        const allowed = ['operations_ledger_events', 'operations_audit_logs', 'operations_visits', 'operations_areas',
          'operations_area_camera_mappings', 'operations_ledger_settings', 'operations_alert_triage_tenant_fences', 'operations_ledger_outbox_events', 'operations_guest_identities', 'operations_guest_identity_policies'];
        if (names.some(name => !allowed.includes(name))) throw new Error('Unexpected fixture collection');
        for (const name of names) await db.db.dropCollection(name);
      }
    } finally { await db?.close(); }
  }, 60000);


  it('requires configured policy and retains a scoped staff-confirmed guest without PII in audit', async () => {
    const base = { tenantId: 'tenant', internalToken: 'fixture-token', allowedCameraIds: ['camera'] };
    const request = { siteId: 'site', areaId: 'area', commandId: 'v2-create', visitRef: `v_${'b'.repeat(32)}`,
      expectedFrom: new Date(Date.now() - 60000).toISOString(), expectedUntil: new Date(Date.now() + 60000).toISOString(),
      hostMode: 'current_staff', particulars: { displayName: 'Fixture Guest', phone: '123456' } };
    const input = { ...base, body: { actorId: 'staff', actorRole: 'guard', request } };
    await expect(service.handleCommand('operations.ledger.guest-visits.create.v2', input)).rejects.toThrow('GUEST_IDENTITY_CONFIGURE_FIRST');
    await service.handleCommand('operations.ledger.guest-identity-policy.write.v2', { tenantId: 'tenant', internalToken: 'fixture-token', body: {
      actorId: 'admin', actorRole: 'admin', commandId: 'policy-one', expectedRevision: 0,
      policy: { enabled: true, purpose: 'guest_visit', allowedParticulars: ['displayName', 'phone'], retentionDays: 3 } } });
    const first = await service.handleCommand('operations.ledger.guest-visits.create.v2', input) as { id: string };
    expect((await service.handleCommand('operations.ledger.guest-visits.create.v2', input) as { id: string }).id).toBe(first.id);
    await expect(service.handleCommand('operations.ledger.guest-visits.create.v2', { ...input, body: { ...input.body,
      request: { ...request, particulars: { displayName: 'Other Guest', phone: '123456' } } } })).rejects.toThrow('LEDGER_COMMAND_CONFLICT');
    const listing = { ...base, body: { siteId: 'site', areaId: 'area', limit: 10 } };
    const rows = await service.handleCommand('operations.ledger.guest-visits.list.v2', listing) as Array<{visitId:string; hostUserId:string; particulars:{displayName:string}}>;
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ visitId: first.id, hostUserId: 'staff', particulars: { displayName: 'Fixture Guest' },
      timeline: [expect.objectContaining({ action: 'create', provenance: 'staff_confirmed' })] });
    const identities = db.model<OperationsGuestIdentityEntity>(OperationsGuestIdentityEntity.name);
    const saved = await identities.findOne({ tenantId: 'tenant', visitId: first.id }).lean().exec();
    expect(saved).toBeTruthy();
    const { _id: _discarded, ...copy } = saved!;
    await identities.collection.insertOne({ ...copy, tenantId: 'another-tenant', displayName: 'Different Tenant' } as never);
    expect(JSON.stringify(await service.handleCommand('operations.ledger.guest-visits.list.v2', listing))).not.toContain('Different Tenant');
    await service.handleCommand('operations.ledger.guest-identity-policy.write.v2', { tenantId: 'tenant', internalToken: 'fixture-token', body: {
      actorId: 'admin', actorRole: 'admin', commandId: 'policy-restrict', expectedRevision: 1,
      policy: { enabled: true, purpose: 'guest_visit', allowedParticulars: ['phone'], retentionDays: 1 } } });
    const restricted = await service.handleCommand('operations.ledger.guest-visits.list.v2', listing) as Array<{ particulars: unknown; retentionUntil: string }>;
    expect(restricted[0].particulars).toEqual({ phone: '123456' });
    expect(restricted[0].retentionUntil).toBe(saved!.expiresAt.toISOString());
    await service.handleCommand('operations.ledger.guest-identity-policy.write.v2', { tenantId: 'tenant', internalToken: 'fixture-token', body: {
      actorId: 'admin', actorRole: 'admin', commandId: 'policy-disabled', expectedRevision: 2,
      policy: { enabled: false, purpose: 'guest_visit', allowedParticulars: [], retentionDays: 1 } } });
    expect(await service.handleCommand('operations.ledger.guest-visits.list.v2', listing)).toEqual([expect.objectContaining({ particulars: null, retentionUntil: null, timeline: expect.any(Array) })]);
    expect(await identities.countDocuments({ tenantId: 'tenant', visitId: first.id })).toBe(1);
    await service.handleCommand('operations.ledger.guest-identity-policy.write.v2', { tenantId: 'tenant', internalToken: 'fixture-token', body: {
      actorId: 'admin', actorRole: 'admin', commandId: 'policy-reenabled', expectedRevision: 3,
      policy: { enabled: true, purpose: 'guest_visit', allowedParticulars: ['displayName', 'phone'], retentionDays: 1 } } });
    const rawAudit = JSON.stringify(await audits.find({ entityType: 'operations-visit', entityId: first.id }).lean().exec());
    expect(rawAudit).not.toContain('Fixture Guest'); expect(rawAudit).not.toContain('123456');
    await expect(service.handleCommand('operations.ledger.guest-visits.list.v2', { ...listing, allowedCameraIds: ['other'] })).rejects.toThrow();
    const arrival = { ...base, body: { actorId: 'staff', actorRole: 'guard', siteId: 'site', areaId: 'area', visitId: first.id, expectedVersion: 1, commandId: 'v2-arrive-package', packagePresent: true } };
    await service.handleCommand('operations.ledger.guest-visits.arrive.v2', arrival);
    await service.handleCommand('operations.ledger.guest-visits.arrive.v2', arrival);
    await expect(service.handleCommand('operations.ledger.guest-visits.arrive.v2', { ...arrival, body: { ...arrival.body, packagePresent: false } })).rejects.toThrow('LEDGER_COMMAND_CONFLICT');
    expect(await service.handleCommand('operations.ledger.guest-visits.list.v2', listing)).toEqual([expect.objectContaining({ packagePresentAtArrival: true })]);
    for (const [action, expectedVersion] of [['admit', 2], ['depart', 3]] as const)
      await service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { actorId: 'staff', actorRole: 'guard', siteId: 'site', areaId: 'area', visitId: first.id, action, expectedVersion, commandId: `v2-${action}` } });
    await identities.updateOne({ tenantId: 'tenant', visitId: first.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } }).exec();
    expect(await service.handleCommand('operations.ledger.guest-visits.list.v2', listing)).toEqual([expect.objectContaining({ particulars: null, retentionUntil: null, timeline: expect.any(Array) })]);
    expect(await visits.countDocuments({ tenantId: 'tenant', id: first.id })).toBe(1);
  });
  it('refuses identity readback if either uniqueness guard is absent', async () => {
    const identity = db.model<OperationsGuestIdentityEntity>(OperationsGuestIdentityEntity.name);
    const policy = db.model<OperationsGuestIdentityPolicyEntity>(OperationsGuestIdentityPolicyEntity.name);
    const listing = { tenantId: 'tenant', internalToken: 'fixture-token', allowedCameraIds: ['camera'], body: { siteId: 'site', areaId: 'area', limit: 10 } };
    await identity.collection.dropIndex('guest_identity_tenant_visit');
    try { await expect(service.handleCommand('operations.ledger.guest-visits.list.v2', listing)).rejects.toThrow('GUEST_IDENTITY_UNAVAILABLE'); }
    finally { await identity.collection.createIndex({ tenantId: 1, visitId: 1 }, { unique: true, name: 'guest_identity_tenant_visit' }); }
    await policy.collection.dropIndex('guest_identity_policy_tenant');
    try { await expect(service.handleCommand('operations.ledger.guest-visits.list.v2', listing)).rejects.toThrow('GUEST_IDENTITY_UNAVAILABLE'); }
    finally { await policy.collection.createIndex({ tenantId: 1 }, { unique: true, name: 'guest_identity_policy_tenant' }); }
  });
});

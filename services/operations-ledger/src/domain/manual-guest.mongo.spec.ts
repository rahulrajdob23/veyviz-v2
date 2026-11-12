import { randomUUID } from 'node:crypto';
import * as clock from '@veyviz/shared/dist/domain/kernel-clock-sample';
import { OperationsLedgerOutboxEventEntity, OperationsLedgerOutboxEventSchema } from '../models/operations-ledger-outbox-event.model';
import { RpcException } from '@nestjs/microservices';
import { ManualGuestVisitSchema } from '@veyviz/contracts/dist/manual-guest-v1';
import { createConnection, type Connection, type Model } from 'mongoose';
import { OperationsLedgerDomainService } from './operations-ledger-domain.service';
import { OperationsLedgerService } from '../operations-ledger.service';
import { OperationsVisitEntity, OperationsVisitSchema } from '../models/operations-visit.model';
import { OperationsAreaEntity, OperationsAreaSchema } from '../models/operations-area.model';
import { OperationsAreaCameraMappingEntity, OperationsAreaCameraMappingSchema } from '../models/operations-area-camera-mapping.model';
import { OperationsAuditLogEntity, OperationsAuditLogSchema } from '../models/operations-audit-log.model';
import { OperationsLedgerEventEntity, OperationsLedgerEventSchema } from '../models/operations-ledger-event.model';
import { OperationsLedgerSettingsEntity, OperationsLedgerSettingsSchema } from '../models/operations-ledger-settings.model';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from '../models/operations-alert-triage-tenant-fence.model';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
const dbName = `veyviz_j3_visit_${randomUUID().replace(/-/g, '')}`;
const oldBindingFlag=process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED;
const owned = /^veyviz_j3_visit_[a-f0-9]{32}$/;
(uri ? describe : describe.skip)('manual guest desk — real Mongo owner commands', () => {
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
    const fence = db.model(OperationsAlertTriageTenantFenceEntity.name, OperationsAlertTriageTenantFenceSchema);
    for (const model of [events, audits, visits, areas, mappings, settings, fence, outbox]) { await model.createCollection(); await model.createIndexes(); }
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
          'operations_area_camera_mappings', 'operations_ledger_settings', 'operations_alert_triage_tenant_fences', 'operations_ledger_outbox_events'];
        if (names.some(name => !allowed.includes(name))) throw new Error('Unexpected fixture collection');
        for (const name of names) await db.db.dropCollection(name);
      }
    } finally { await db?.close(); }
  }, 60000);

  it('records expected, arrival, staff admission and departure once with scoped replay and audit', async () => {
    const base = { tenantId: 'tenant', internalToken: 'fixture-token', allowedCameraIds: ['camera'] };
    const common = { actorId: 'staff', actorRole: 'guard', siteId: 'site', areaId: 'area' };
    const create = { ...base, body: { ...common, visitRef: `v_${'a'.repeat(32)}`, hostRef: null, commandId: 'create', expectedVersion: 0,
      expectedFrom: new Date(Date.now() - 60000).toISOString(), expectedUntil: new Date(Date.now() + 60000).toISOString() } };
    process.env.OPERATIONS_MANUAL_VISITS_ENABLED = 'false';
    await expect(service.handleCommand('operations.ledger.visits.create.v1', create)).rejects.toThrow('MANUAL_VISITS_UNAVAILABLE');
    process.env.OPERATIONS_MANUAL_VISITS_ENABLED = 'true';
    await expect(service.handleCommand('operations.ledger.visits.create.v1', { ...create, body: {
      ...create.body, visitRef: `v_${'d'.repeat(32)}`, commandId: 'unknown-legacy-host', hostRef: `h_${'b'.repeat(32)}`,
    } })).rejects.toThrow('VISIT_HOST_IDENTITY_UNAVAILABLE');
    expect(await visits.countDocuments({ tenantId: 'tenant', visitRef: `v_${'d'.repeat(32)}` })).toBe(0);
    const first = await service.handleCommand('operations.ledger.visits.create.v1', create) as { id: string; state: string; version: number };
    expect(first.state).toBe('expected');
    const again = await service.handleCommand('operations.ledger.visits.create.v1', create) as { id: string; state: string; version: number };
    expect(again.id).toBe(first.id); expect(await visits.countDocuments({})).toBe(1);
    let duplicateError: unknown;
    try { await service.handleCommand('operations.ledger.visits.create.v1', { ...create, body: { ...create.body, commandId: 'different-command' } }); }
    catch (error) { duplicateError = error; }
    expect(duplicateError).toMatchObject({ message: 'VISIT_REFERENCE_CONFLICT' });
    expect((duplicateError as { getStatus: () => number }).getStatus()).toBe(409);
    expect(await visits.countDocuments({ tenantId: 'tenant', visitRef: create.body.visitRef })).toBe(1);
    expect(await audits.countDocuments({ tenantId: 'tenant', entityType: 'operations-visit', entityId: first.id })).toBe(1);
    const listed = await service.handleCommand('operations.ledger.visits.list.v1', { ...base, body: { ...common, limit: 10 } }) as OperationsVisitEntity[];
    expect(listed.map(item => item.id)).toEqual([first.id]);
    expect(ManualGuestVisitSchema.array().parse(JSON.parse(JSON.stringify(listed)))).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty('_id');
    expect(listed[0].hostRef).toBeNull();
    expect((await visits.findOne({ tenantId: 'tenant', id: first.id }).lean().exec())?.hostRef).toBeNull();
    await expect(service.handleCommand('operations.ledger.visits.list.v1', { ...base, allowedCameraIds: ['other'], body: { ...common, limit: 10 } })).rejects.toThrow('Operations scope does not allow this area.');
    for (const [action, expectedVersion, state] of [['arrive', 1, 'arrived'], ['admit', 2, 'admitted'], ['depart', 3, 'departed']] as const) {
      const value = await service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common,
        visitId: first.id, action, expectedVersion, commandId: action } }) as { id: string; state: string; version: number };
      expect(value.state).toBe(state);
    }
    expect(await audits.countDocuments({ entityType: 'operations-visit' })).toBe(4);
    await expect(service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common,
      visitId: first.id, action: 'depart', expectedVersion: 3, commandId: 'other' } })).rejects.toThrow('VISIT_TRANSITION_CONFLICT');
    await expect(service.handleCommand('operations.ledger.visits.create.v1', { ...create, allowedCameraIds: ['other'] })).rejects.toThrow('Operations scope does not allow this area.');
    let invalid: unknown;
    try { service.handleCommand('operations.ledger.visits.create.v1', { ...create, body: { ...create.body, visitRef: 'person-name' } }); }
    catch (error) { invalid = error; }
    expect(invalid).toBeInstanceOf(RpcException);
    expect((invalid as RpcException).getError()).toEqual({ statusCode: 400, error: 'INVALID_LEDGER_COMMAND' });
    const denied = await service.handleCommand('operations.ledger.visits.create.v1', { ...create,
      body: { ...create.body, visitRef: `v_${'c'.repeat(32)}`, commandId: 'create-denied' } }) as { id: string; state: string; version: number };
    await service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, visitId: denied.id, action: 'arrive', expectedVersion: 1, commandId: 'arrive-denied' } });
    await service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, visitId: denied.id, action: 'deny', expectedVersion: 2, commandId: 'deny' } });
    await expect(service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common,
      visitId: denied.id, action: 'depart', expectedVersion: 3, commandId: 'denied-depart' } })).rejects.toThrow('VISIT_TRANSITION_CONFLICT');
    const expired = await service.handleCommand('operations.ledger.visits.create.v1', { ...create, body: { ...create.body,
      visitRef: `v_${'d'.repeat(32)}`, commandId: 'create-expired', expectedFrom: new Date(Date.now() - 120000).toISOString(),
      expectedUntil: new Date(Date.now() - 60000).toISOString() } }) as { id: string; state: string; version: number };
    await service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, visitId: expired.id, action: 'arrive', expectedVersion: 1, commandId: 'arrive-expired' } });
    await expect(service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common,
      visitId: expired.id, action: 'admit', expectedVersion: 2, commandId: 'admit-expired' } })).rejects.toThrow('VISIT_TRANSITION_CONFLICT');
    expect((await visits.findOne({ id: expired.id }).lean().exec())?.state).toBe('arrived');
    await mappings.updateOne({ tenantId: 'tenant', areaId: 'area' }, { $set: { enabled: false } });
    await expect(service.handleCommand('operations.ledger.visits.create.v1', create)).rejects.toThrow('Operations scope does not allow this area.');
    expect(await audits.countDocuments({ entityType: 'operations-visit' })).toBe(9);
  });

  it('keeps equal visit references isolated by tenant and denies cross-tenant mutation', async () => {
    await mappings.updateOne({ tenantId: 'tenant', areaId: 'area' }, { $set: { enabled: true } });
    await settings.create({ tenantId: 'tenant-two', enabled: true, enabledSiteIds: [], rulePacks: [], updatedBy: 'fixture' });
    await areas.collection.insertOne({ tenantId: 'tenant-two', siteId: 'site', id: 'area', name: 'Other reception', enabled: true });
    await mappings.collection.insertOne({ id: 'mapping-two', tenantId: 'tenant-two', siteId: 'site', areaId: 'area', cameraId: 'camera', enabled: true });
    const body = { actorId: 'staff', actorRole: 'guard', siteId: 'site', areaId: 'area', visitRef: `v_${'e'.repeat(32)}`,
      hostRef: null, commandId: 'same-create', expectedVersion: 0,
      expectedFrom: new Date(Date.now() - 60000).toISOString(), expectedUntil: new Date(Date.now() + 60000).toISOString() };
    const payload = (tenantId: string) => ({ tenantId, internalToken: 'fixture-token', allowedCameraIds: ['camera'], body });
    const first = await service.handleCommand('operations.ledger.visits.create.v1', payload('tenant')) as { id: string };
    const second = await service.handleCommand('operations.ledger.visits.create.v1', payload('tenant-two')) as { id: string };
    expect(first.id).not.toBe(second.id);
    for (const [tenantId, expected] of [['tenant', first.id], ['tenant-two', second.id]] as const) {
      const rows = await service.handleCommand('operations.ledger.visits.list.v1', { ...payload(tenantId),
        body: { actorId: 'staff', actorRole: 'guard', siteId: 'site', areaId: 'area', limit: 100 } }) as OperationsVisitEntity[];
      expect(rows.filter(item => item.visitRef === body.visitRef).map(item => item.id)).toEqual([expected]);
    }
    await expect(service.handleCommand('operations.ledger.visits.transition.v1', { ...payload('tenant-two'), body: {
      actorId: 'staff', actorRole: 'guard', siteId: 'site', areaId: 'area', visitId: first.id,
      action: 'arrive', expectedVersion: 1, commandId: 'cross-tenant' } })).rejects.toThrow('VISIT_TRANSITION_CONFLICT');
    expect(await audits.countDocuments({ tenantId: 'tenant-two', commandId: 'cross-tenant' })).toBe(0);
    expect((await visits.findOne({ tenantId: 'tenant', id: first.id }).lean().exec())?.state).toBe('expected');
  });

  it('accepts one concurrent staff decision and audits only the winner', async () => {
    const base = { tenantId: 'tenant', internalToken: 'fixture-token', allowedCameraIds: ['camera'] };
    const common = { actorRole: 'guard', siteId: 'site', areaId: 'area' };
    const created = await service.handleCommand('operations.ledger.visits.create.v1', { ...base, body: { ...common, actorId: 'staff-a',
      visitRef: `v_${'f'.repeat(32)}`, hostRef: null, commandId: 'race-create', expectedVersion: 0,
      expectedFrom: new Date(Date.now() - 60000).toISOString(), expectedUntil: new Date(Date.now() + 60000).toISOString() } }) as { id: string };
    await service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, actorId: 'staff-a',
      visitId: created.id, action: 'arrive', expectedVersion: 1, commandId: 'race-arrive' } });
    const outcomes = await Promise.allSettled((['admit', 'deny'] as const).map((action, index) =>
      service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common,
        actorId: `staff-${index}`, visitId: created.id, action, expectedVersion: 2, commandId: `race-${action}` } })));
    expect(outcomes.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    const failures = outcomes.filter((item): item is PromiseRejectedResult => item.status === 'rejected');
    expect(failures).toHaveLength(1); expect(failures[0].reason.message).toContain('VISIT_TRANSITION_CONFLICT');
    expect(await audits.countDocuments({ tenantId: 'tenant', entityType: 'operations-visit', entityId: created.id })).toBe(3);
    expect(['admitted', 'denied']).toContain((await visits.findOne({ tenantId: 'tenant', id: created.id }).lean().exec())?.state);
  });

  it('pins an explicitly selected camera and requires both old and new scope to move it',async()=>{
    await mappings.collection.insertOne({id:'guest-second-camera',tenantId:'tenant',siteId:'site',areaId:'area',cameraId:'camera-b',enabled:true});
    const common={actorId:'staff',actorRole:'guard',siteId:'site',areaId:'area'},base={tenantId:'tenant',internalToken:'fixture-token',allowedCameraIds:['camera','camera-b']};
    const created=await service.handleCommand('operations.ledger.visits.create.v1',{...base,body:{...common,commandId:'bind-create',expectedVersion:0,visitRef:`v_${randomUUID().replace(/-/g, '')}`,hostRef:null,cameraRegistryId:'camera',expectedFrom:new Date(Date.now()-60000).toISOString(),expectedUntil:new Date(Date.now()+60000).toISOString()}}) as {id:string;version:number};
    const list=async(allowedCameraIds:string[])=>(await service.handleCommand('operations.ledger.visits.list.v1',{...base,allowedCameraIds,body:{...common,limit:100}})) as OperationsVisitEntity[];
    expect((await list(['camera'])).find(item=>item.id===created.id)?.cameraRegistryId).toBe('camera');
    expect((await list(['camera-b'])).some(item=>item.id===created.id)).toBe(false);
    const move={...base,body:{...common,visitId:created.id,commandId:'bind-move',expectedVersion:1,action:'bind_camera',cameraRegistryId:'camera-b'}};
    await expect(service.handleCommand('operations.ledger.visits.transition.v1',{...move,allowedCameraIds:['camera-b']})).rejects.toThrow();
    await expect(service.handleCommand('operations.ledger.visits.transition.v1',{...move,allowedCameraIds:['camera']})).rejects.toThrow();
    const moved=await service.handleCommand('operations.ledger.visits.transition.v1',move) as {state:string;version:number};expect(moved).toMatchObject({state:'expected',version:2});
    expect((await list(['camera'])).some(item=>item.id===created.id)).toBe(false);expect((await list(['camera-b'])).find(item=>item.id===created.id)?.cameraRegistryId).toBe('camera-b');
    await expect(service.handleCommand('operations.ledger.visits.transition.v1',{...move,allowedCameraIds:['camera']})).rejects.toThrow();
    await expect(service.handleCommand('operations.ledger.visits.transition.v1',{...move,body:{...move.body,commandId:'stale-move'}})).rejects.toThrow('VISIT_TRANSITION_CONFLICT');
    await expect(service.handleCommand('operations.ledger.visits.transition.v1',{...base,tenantId:'foreign',body:{...move.body,commandId:'foreign'}})).rejects.toThrow();
    process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED='false';
    await expect(service.handleCommand('operations.ledger.visits.create.v1',{...base,body:{...common,commandId:'off-create',expectedVersion:0,visitRef:`v_${'f'.repeat(32)}`,hostRef:null,cameraRegistryId:'camera',expectedFrom:new Date(Date.now()-60000).toISOString(),expectedUntil:new Date(Date.now()+60000).toISOString()}})).rejects.toThrow('VISIT_CAMERA_BINDING_UNAVAILABLE');
    await expect(service.handleCommand('operations.ledger.visits.transition.v1',{...base,body:{...move.body,expectedVersion:2,commandId:'off-move'}})).rejects.toThrow('VISIT_CAMERA_BINDING_UNAVAILABLE');
    expect((await list(['camera-b'])).find(item=>item.id===created.id)?.cameraRegistryId).toBe('camera-b');
    const arrived=await service.handleCommand('operations.ledger.visits.transition.v1',{...base,allowedCameraIds:['camera-b'],body:{...common,visitId:created.id,commandId:'bound-arrive',expectedVersion:2,action:'arrive'}}) as {state:string;version:number};
    expect(arrived).toMatchObject({state:'arrived',version:3});expect((await visits.findOne({tenantId:'tenant',id:created.id}).lean().exec())?.cameraRegistryId).toBe('camera-b');
    process.env.OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED='true';
  });

  it('lists only current named mapped areas with explicit truncation and trusted scoped commands', async () => {
    await mappings.updateOne({ tenantId: 'tenant', areaId: 'area' }, { $set: { enabled: true } });
    await areas.collection.insertMany([
      { tenantId: 'tenant', siteId: 'site', id: 'area-two', name: 'Gate', enabled: true },
      { tenantId: 'tenant', siteId: 'site', id: 'unmapped', name: 'Private', enabled: true },
      { tenantId: 'tenant', siteId: 'site', id: 'disabled', name: 'Closed', enabled: false },
      { tenantId: 'tenant', siteId: 'other-site', id: 'other-site', name: 'Elsewhere', enabled: true },
    ]);
    await mappings.collection.insertMany([
      { id: 'mapping-three', tenantId: 'tenant', siteId: 'site', areaId: 'area-two', cameraId: 'camera', enabled: true },
      { id: 'mapping-four', tenantId: 'tenant', siteId: 'site', areaId: 'area-two', cameraId: 'camera', enabled: true },
      { id: 'mapping-five', tenantId: 'tenant', siteId: 'site', areaId: 'unmapped', cameraId: 'other-camera', enabled: true },
      { id: 'mapping-six', tenantId: 'tenant', siteId: 'site', areaId: 'disabled', cameraId: 'camera', enabled: true },
      { id: 'mapping-seven', tenantId: 'tenant', siteId: 'other-site', areaId: 'other-site', cameraId: 'camera', enabled: true },
    ]);
    const payload = { tenantId: 'tenant', internalToken: 'fixture-token', allowedCameraIds: ['camera'],
      body: { actorId: 'staff', actorRole: 'guard', siteId: 'site', limit: 1 } };
    expect(() => service.handleCommand('operations.ledger.visits.choices.v1', { ...payload, internalToken: 'bad' })).toThrow();
    expect(() => service.handleCommand('operations.ledger.visits.choices.v1', { ...payload, allowedCameraIds: [] })).toThrow();
    expect(() => service.handleCommand('operations.ledger.visits.choices.v1', { ...payload, body: { ...payload.body, limit: 101 } })).toThrow();
    process.env.OPERATIONS_MANUAL_VISITS_ENABLED = 'false';
    await expect(service.handleCommand('operations.ledger.visits.choices.v1', payload)).rejects.toThrow('MANUAL_VISITS_UNAVAILABLE');
    process.env.OPERATIONS_MANUAL_VISITS_ENABLED = 'true';
    await expect(service.handleCommand('operations.ledger.visits.choices.v1', payload)).resolves.toEqual({
      choices: [{ siteId: 'site', areaId: 'area', label: 'Reception', cameraIds:['camera'] }], hasMore: true, cameraBindingAvailable:true });
    await expect(service.handleCommand('operations.ledger.visits.choices.v1', { ...payload, body: { ...payload.body, limit: 10 } })).resolves.toEqual({
      choices: [{ siteId: 'site', areaId: 'area', label: 'Reception', cameraIds:['camera'] }, { siteId: 'site', areaId: 'area-two', label: 'Gate', cameraIds:['camera'] }], hasMore: false, cameraBindingAvailable:true });
    await areas.updateOne({ tenantId: 'tenant', id: 'area-two' }, { $set: { name: '' } });
    await expect(service.handleCommand('operations.ledger.visits.choices.v1', { ...payload, body: { ...payload.body, limit: 10 } })).rejects.toThrow('MANUAL_VISITS_UNAVAILABLE');
  });

  it('fails closed for missing or hidden visit indexes and unexpected TTL options after a valid baseline', async () => {
    const request = { tenantId: 'tenant', internalToken: 'fixture-token', allowedCameraIds: ['camera'],
      body: { actorId: 'staff', actorRole: 'guard', siteId: 'site', areaId: 'area', limit: 10 } };
    const list = () => service.handleCommand('operations.ledger.visits.list.v1', request);
    await expect(list()).resolves.toBeDefined();
    const auditBefore = await audits.countDocuments({});
    const originalVisit = await visits.collection.indexes();
    const originalAudit = await audits.collection.indexes();
    try {
      await visits.collection.dropIndex('visit_scope_list');
      await expect(list()).rejects.toThrow('MANUAL_VISITS_UNAVAILABLE');
      await visits.collection.createIndex({ tenantId: 1, siteId: 1, areaId: 1, id: 1 }, { name: 'visit_scope_list', hidden: true });
      await expect(list()).rejects.toThrow('MANUAL_VISITS_UNAVAILABLE');
    } finally {
      await visits.collection.dropIndex('visit_scope_list').catch(() => undefined);
      await visits.collection.createIndex({ tenantId: 1, siteId: 1, areaId: 1, id: 1 }, { name: 'visit_scope_list' });
    }
    await expect(list()).resolves.toBeDefined();
    for (const name of ['visit_tenant_id', 'visit_tenant_ref', 'visit_scope_list']) {
      const spy = jest.spyOn(visits.collection, 'indexes').mockResolvedValueOnce(originalVisit.map(index => index.name === name
        ? { ...index, expireAfterSeconds: 0 } : index));
      await expect(list()).rejects.toThrow('MANUAL_VISITS_UNAVAILABLE');
      spy.mockRestore();
    }
    for (const changed of [{ hidden: true }, { expireAfterSeconds: 0 }]) {
      const spy = jest.spyOn(audits.collection, 'indexes').mockResolvedValueOnce(originalAudit.map(index =>
        index.key.tenantId === 1 && index.key.commandId === 1 ? { ...index, ...changed } : index));
      await expect(list()).rejects.toThrow('MANUAL_VISITS_UNAVAILABLE');
      spy.mockRestore();
    }
    expect(await audits.countDocuments({})).toBe(auditBefore);
  });
  it('requires an explicit qualified camera deadline, fulfills arrival, and records a proven missed cycle once', async () => {
    const previous = process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED;
    const sample = jest.spyOn(clock, 'readKernelClockSample');
    const bootId = randomUUID(), baseNs = BigInt(Date.now()) * 1000000n, monoBase = process.hrtime.bigint();
    const validSample = async () => { const mono = process.hrtime.bigint(); return { version: 1 as const, state: 'synchronized' as const, bootId, realtimeNs: (baseNs + mono - monoBase).toString(), monotonicBeforeNs: mono.toString(), monotonicAfterNs: mono.toString(), maxErrorUs: 10000, precisionUs: 1, resolutionNs: 1 as const }; };
    try {
      await areas.updateOne({ tenantId: 'tenant', id: 'area' }, { $set: { enabled: true } });
      await mappings.updateOne({ tenantId: 'tenant', areaId: 'area', cameraId: 'camera' }, { $set: { enabled: true } });
      const base = { tenantId: 'tenant', internalToken: 'fixture-token', allowedCameraIds: ['camera'] };
      const common = { actorId: 'staff', actorRole: 'guard', siteId: 'site', areaId: 'area' };
      const body = { ...common, visitRef: `v_${'9'.repeat(32)}`, hostRef: null, commandId: 'arrival-follow-up-create', expectedVersion: 0,
        expectedFrom: new Date(Date.now() - 60000).toISOString(), expectedUntil: new Date(Date.now() + 60000).toISOString(),
        cameraRegistryId: 'camera', arrivalFollowUp: { deadlineAt: new Date(Date.now() + 30000).toISOString() } };
      delete process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED;
      await expect(service.handleCommand('operations.ledger.visits.create.v1', { ...base, body })).rejects.toThrow('VISIT_FOLLOW_UP_UNAVAILABLE');
      process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED = 'true';
      const created = await service.handleCommand('operations.ledger.visits.create.v1', { ...base, body }) as { id: string; version: number };
      const listed = await service.handleCommand('operations.ledger.visits.list.v1', { ...base, body: { ...common, limit: 100 } }) as OperationsVisitEntity[];
      expect(ManualGuestVisitSchema.parse(JSON.parse(JSON.stringify(listed.find(v => v.id === created.id)))).arrivalFollowUp?.status).toBe('pending');
      await expect(service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, visitId: created.id, action: 'bind_camera', cameraRegistryId: 'camera', expectedVersion: 1, commandId: 'follow-bind' } })).rejects.toThrow('VISIT_FOLLOW_UP_CAMERA_FIXED');
      sample.mockResolvedValue(null);
      await expect(service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, visitId: created.id, action: 'arrive', expectedVersion: 1, commandId: 'follow-arrive' } })).rejects.toThrow('VISIT_FOLLOW_UP_CLOCK_UNAVAILABLE');
      expect((await visits.findOne({ id: created.id }).lean().exec())?.state).toBe('expected');
      const boundary = new Date();
      await visits.updateOne({ id: created.id }, { $set: { 'arrivalFollowUp.deadlineAt': boundary } });
      sample.mockResolvedValue({ version: 1, state: 'synchronized', bootId, realtimeNs: (BigInt(boundary.getTime()) * 1000000n).toString(), monotonicBeforeNs: '1000000000', monotonicAfterNs: '1000000000', maxErrorUs: 10000, precisionUs: 1, resolutionNs: 1 });
      await expect(service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, visitId: created.id, action: 'arrive', expectedVersion: 1, commandId: 'follow-arrive' } })).rejects.toThrow('VISIT_FOLLOW_UP_CLOCK_UNAVAILABLE');
      expect((await visits.findOne({ id: created.id }).lean().exec())?.arrivalFollowUp?.status).toBe('pending');
      await visits.updateOne({ id: created.id }, { $set: { 'arrivalFollowUp.deadlineAt': new Date(body.arrivalFollowUp.deadlineAt) } });
      sample.mockImplementation(validSample);
      await service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, visitId: created.id, action: 'arrive', expectedVersion: 1, commandId: 'follow-arrive' } });
      expect((await visits.findOne({ id: created.id }).lean().exec())?.arrivalFollowUp?.status).toBe('fulfilled');
      const missed = await service.handleCommand('operations.ledger.visits.create.v1', { ...base, body: { ...body, visitRef: `v_${'8'.repeat(32)}`, commandId: 'arrival-follow-up-missed' } }) as { id: string };
      await visits.updateOne({ id: missed.id }, { $set: { 'arrivalFollowUp.deadlineAt': new Date(Date.now() - 60000) } });
      await expect(service.handleCommand('operations.ledger.visits.transition.v1', { ...base, allowedCameraIds: ['other'], body: { ...common, visitId: missed.id, action: 'arrive', expectedVersion: 1, commandId: 'follow-wrong-camera' } })).rejects.toThrow();
      expect(await outbox.countDocuments({ eventId: missed.id })).toBe(0);
      sample.mockResolvedValue(null);
      expect((await domain.runDueVisitFollowUps({ tenantId: 'tenant', limit: 10 })).emitted).toBe(0);
      expect((await visits.findOne({ id: missed.id }).lean().exec())?.arrivalFollowUp?.status).toBe('pending');
      sample.mockImplementation(validSample);
      expect((await domain.runDueVisitFollowUps({ tenantId: 'tenant', limit: 10 })).emitted).toBe(1);
      expect((await domain.runDueVisitFollowUps({ tenantId: 'tenant', limit: 10 })).emitted).toBe(0);
      expect(await outbox.countDocuments({ tenantId: 'tenant', eventId: missed.id, eventType: 'operations.visit.arrival-deadline-missed.v1' })).toBe(1);
      expect((await visits.findOne({ id: missed.id }).lean().exec())?.arrivalFollowUp?.status).toBe('missed');
      await service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, visitId: missed.id, action: 'arrive', expectedVersion: 2, commandId: 'follow-arrive-late' } });
      expect((await visits.findOne({ id: missed.id }).lean().exec())?.arrivalFollowUp?.status).toBe('missed');
      expect(await audits.countDocuments({ tenantId: 'tenant', entityId: missed.id, action: 'visit.arrival_deadline_missed' })).toBe(1);
      const late = await service.handleCommand('operations.ledger.visits.create.v1', { ...base, body: { ...body, visitRef: `v_${'7'.repeat(32)}`, commandId: 'arrival-follow-up-late' } }) as { id: string };
      await visits.updateOne({ id: late.id }, { $set: { 'arrivalFollowUp.deadlineAt': new Date(Date.now() - 60000) } });
      await service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, visitId: late.id, action: 'arrive', expectedVersion: 1, commandId: 'arrive-before-sweep' } });
      const lateRow = await visits.findOne({ id: late.id }).lean().exec();
      expect(lateRow?.state).toBe('arrived'); expect(lateRow?.arrivalFollowUp?.status).toBe('missed');
      await domain.runDueVisitFollowUps({ tenantId: 'tenant', limit: 10 });
      expect(await outbox.countDocuments({ eventId: late.id, eventType: 'operations.visit.arrival-deadline-missed.v1' })).toBe(1);
      expect(await audits.countDocuments({ entityId: late.id, action: 'visit.arrival_deadline_missed' })).toBe(1);
      const race = await service.handleCommand('operations.ledger.visits.create.v1', { ...base, body: { ...body, visitRef: `v_${'6'.repeat(32)}`, commandId: 'arrival-follow-up-race' } }) as { id: string };
      await visits.updateOne({ id: race.id }, { $set: { 'arrivalFollowUp.deadlineAt': new Date(Date.now() - 60000) } });
      await Promise.allSettled([
        domain.runDueVisitFollowUps({ tenantId: 'tenant', limit: 10 }),
        service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, visitId: race.id, action: 'arrive', expectedVersion: 1, commandId: 'race-arrive' } }),
      ]);
      let raced = await visits.findOne({ id: race.id }).lean().exec();
      if (raced?.state === 'expected') {
        await service.handleCommand('operations.ledger.visits.transition.v1', { ...base, body: { ...common, visitId: race.id, action: 'arrive', expectedVersion: raced.version, commandId: 'race-arrive-retry' } });
        raced = await visits.findOne({ id: race.id }).lean().exec();
      }
      expect(raced?.state).toBe('arrived'); expect(raced?.arrivalFollowUp?.status).toBe('missed');
      expect(await outbox.countDocuments({ eventId: race.id, eventType: 'operations.visit.arrival-deadline-missed.v1' })).toBe(1);
      expect(await audits.countDocuments({ entityId: race.id, action: 'visit.arrival_deadline_missed' })).toBe(1);
    } finally { sample.mockRestore(); if (previous === undefined) delete process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED; else process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED = previous; }
  });

  it('retains and authenticates a bound missed receipt with tenant and cycle checks', async () => {
    const oldFollow=process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED,oldLink=process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED;
    const sample=jest.spyOn(clock,'readKernelClockSample'),bindingRead=jest.spyOn(domain as any,'visitBindingCurrent').mockResolvedValue(true);
    const bootId=randomUUID(),baseNs=BigInt(Date.now())*1000000n,monoBase=process.hrtime.bigint();
    sample.mockImplementation(async()=>{const mono=process.hrtime.bigint();return {version:1,state:'synchronized',bootId,realtimeNs:(baseNs+mono-monoBase).toString(),monotonicBeforeNs:mono.toString(),monotonicAfterNs:mono.toString(),maxErrorUs:10000,precisionUs:1,resolutionNs:1};});
    try{
      process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED='true';process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED='true';
      const binding={sourceId:'source',sourceRevision:1,sourceApprovalHash:'b'.repeat(64),policyId:'policy',policyRevision:2,policyHash:'a'.repeat(64),label:'Visitor response',location:{kind:'camera',id:'camera',siteId:'site',revision:'r'},typeKey:'visit-missed',registryId:'camera',registryIds:['camera'],siteId:'site'};
      const base={tenantId:'tenant',internalToken:'fixture-token',allowedCameraIds:['camera']}, common={actorId:'staff',actorRole:'guard',siteId:'site',areaId:'area'};
      const body={...common,visitRef:`v_${randomUUID().replace(/-/g,'')}`,hostRef:null,commandId:'bound-visit-create',expectedVersion:0,cameraRegistryId:'camera',
        expectedFrom:new Date(Date.now()-60000).toISOString(),expectedUntil:new Date(Date.now()+60000).toISOString(),arrivalFollowUp:{deadlineAt:new Date(Date.now()+30000).toISOString(),binding}};
      const created=await service.handleCommand('operations.ledger.visits.create.v1',{...base,body}) as {id:string};
      expect(bindingRead).toHaveBeenCalledWith('tenant',binding);
      const publicRows=await service.handleCommand('operations.ledger.visits.list.v1',{...base,body:{...common,limit:100}}) as Array<{id:string;arrivalFollowUp?:{responseSourceConfigured?:boolean}}>;
      const publicVisit=publicRows.find(item=>item.id===created.id);expect(publicVisit?.arrivalFollowUp?.responseSourceConfigured).toBe(true);
      expect(JSON.stringify(publicVisit)).not.toContain('policyHash');expect(JSON.stringify(publicVisit)).not.toContain('Visitor response');
      const savedRead={tenantId:'tenant',internalToken:'fixture-token',allowedCameraIds:['camera'],body:{...common,visitId:created.id}};
      expect(await service.readVisitFollowUpBinding(savedRead)).toEqual({data:binding});
      bindingRead.mockResolvedValue(false);expect(await service.readVisitFollowUpBinding(savedRead)).toEqual({data:binding});
      await expect(service.readVisitFollowUpBinding({...savedRead,allowedCameraIds:['other']})).rejects.toThrow();
      await visits.updateOne({id:created.id},{$set:{'arrivalFollowUp.deadlineAt':new Date(Date.now()-60000)}});
      expect((await domain.runDueVisitFollowUps({tenantId:'tenant',limit:10})).emitted).toBe(1);
      const row=await outbox.findOne({tenantId:'tenant',eventId:created.id,eventType:'operations.visit.arrival-deadline-missed.v1'}).lean().exec();
      const request={tenantId:'tenant',factId:row!.idempotencyKey,internalToken:'fixture-token'};
      const result=await service.readVisitFollowUpReceipt(request);
      expect(result.data).toMatchObject({tenantId:'tenant',visitId:created.id,cycleId:body.commandId,visitVersion:2,binding});
      expect(await service.readVisitFollowUpReceipt(request)).toEqual(result);
      expect(await service.readVisitFollowUpReceipt({...request,tenantId:'tenant-two'})).toEqual({data:null});
      await expect(service.readVisitFollowUpReceipt({...request,internalToken:'wrong'})).rejects.toThrow();
      await visits.updateOne({id:created.id},{$set:{areaId:'different-area'}});
      expect(await service.readVisitFollowUpReceipt(request)).toEqual({data:null});
      await visits.updateOne({id:created.id},{$set:{areaId:'area','arrivalFollowUp.cycleId':'different'}});
      expect(await service.readVisitFollowUpReceipt(request)).toEqual({data:null});
    }finally{
      bindingRead.mockRestore();sample.mockRestore();
      if(oldFollow===undefined)delete process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED;else process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED=oldFollow;
      if(oldLink===undefined)delete process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED;else process.env.OPERATIONS_VISIT_POLICY_LINK_QUALIFIED=oldLink;
    }
  });

  it('normal poller emits a Visit-only tenant deadline once without a task policy or workflow', async () => {
    const previous = process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED;
    const sample = jest.spyOn(clock, 'readKernelClockSample');
    const bootId = randomUUID(), baseNs = BigInt(Date.now()) * 1000000n, monoBase = process.hrtime.bigint();
    sample.mockImplementation(async () => {
      const mono = process.hrtime.bigint();
      return { version: 1, state: 'synchronized', bootId, realtimeNs: (baseNs + mono - monoBase).toString(),
        monotonicBeforeNs: mono.toString(), monotonicAfterNs: mono.toString(), maxErrorUs: 10000, precisionUs: 1, resolutionNs: 1 };
    });
    const poller = new OperationsLedgerService(domain), tenants = ['scheduler-due', 'scheduler-future', 'scheduler-disabled'];
    const scan = jest.spyOn(domain, 'listDueTenants');
    const ids: string[] = [];
    try {
      process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED = 'true';
      await visits.collection.createIndex({ tenantId: 1, 'arrivalFollowUp.status': 1, 'arrivalFollowUp.deadlineAt': 1, id: 1 }, { name: 'visit_arrival_followup_due_v1' });
      for (const [index, tenantId] of tenants.entries()) {
        await settings.create({ tenantId, enabled: true, enabledSiteIds: [], rulePacks: [], updatedBy: 'fixture' });
        await areas.collection.insertOne({ tenantId, siteId: 'site', id: 'area', name: 'Reception', enabled: true });
        await mappings.collection.insertOne({ id: `scheduler-mapping-${index}`, tenantId, siteId: 'site', areaId: 'area', cameraId: 'camera', enabled: true });
        const created = await service.handleCommand('operations.ledger.visits.create.v1', { tenantId, internalToken: 'fixture-token', allowedCameraIds: ['camera'],
          body: { actorId: 'staff', actorRole: 'guard', siteId: 'site', areaId: 'area', visitRef: `v_${randomUUID().replace(/-/g, '')}`, hostRef: null,
            commandId: `scheduler-create-${index}`, expectedVersion: 0, cameraRegistryId: 'camera',
            expectedFrom: new Date(Date.now() - 60000).toISOString(), expectedUntil: new Date(Date.now() + 120000).toISOString(),
            arrivalFollowUp: { deadlineAt: new Date(Date.now() + 60000).toISOString() } } }) as { id: string };
        ids.push(created.id);
        if (index !== 1) await visits.updateOne({ tenantId, id: created.id }, { $set: { 'arrivalFollowUp.deadlineAt': new Date(Date.now() - 60000) } });
      }
      await settings.updateOne({ tenantId: tenants[2] }, { $set: { enabled: false } });
      expect(await settings.countDocuments({ tenantId: { $in: tenants }, 'taskPolicy.revision': { $exists: true } })).toBe(0);
      expect(await db.db!.collection('operations_task_workflows').countDocuments({ tenantId: { $in: tenants } })).toBe(0);
      expect((await domain.listDueTenants({ limit: 100 })).filter(row => tenants.includes(row.tenantId))).toEqual([
        { tenantId: tenants[0], taskEligible: false, visitEligible: true },
      ]);
      process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED = 'false';
      expect((await domain.listDueTenants({ limit: 100 })).filter(row => tenants.includes(row.tenantId))).toEqual([]);
      process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED = 'true';
      scan.mockClear();poller.onModuleInit();
      const until = Date.now() + 16000;
      while (scan.mock.calls.length < 2 && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 100));
      await poller.onModuleDestroy();
      expect(scan.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(await outbox.countDocuments({ tenantId: tenants[0], eventId: ids[0], eventType: 'operations.visit.arrival-deadline-missed.v1' })).toBe(1);
      expect(await audits.countDocuments({ tenantId: tenants[0], entityId: ids[0], action: 'visit.arrival_deadline_missed' })).toBe(1);
      expect(await outbox.countDocuments({ tenantId: { $in: tenants.slice(1) }, eventType: 'operations.visit.arrival-deadline-missed.v1' })).toBe(0);
      expect(await audits.countDocuments({ tenantId: { $in: tenants.slice(1) }, action: 'visit.arrival_deadline_missed' })).toBe(0);
      expect(await visits.findOne({ tenantId: tenants[0], id: ids[0] }).lean().exec()).toMatchObject({ arrivalFollowUp: { status: 'missed' } });
    } finally {
      await poller.onModuleDestroy();scan.mockRestore();sample.mockRestore();
      if (previous === undefined) delete process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED; else process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED = previous;
    }
  }, 30000);

  it('traverses more than 100 current scoped visits and transitions the created visit', async () => {
    const tenantId='tenant-page', common={actorId:'staff',actorRole:'guard',siteId:'site',areaId:'area'};
    const base={tenantId,internalToken:'fixture-token',allowedCameraIds:['camera']};
    await settings.create({tenantId,enabled:true,enabledSiteIds:[],rulePacks:[],updatedBy:'fixture'});
    await areas.collection.insertOne({tenantId,siteId:'site',id:'area',name:'Reception',enabled:true});
    await mappings.collection.insertOne({id:'page-mapping',tenantId,siteId:'site',areaId:'area',cameraId:'camera',enabled:true});
    const now=new Date();
    await visits.insertMany(Array.from({length:101},(_,i)=>({id:`visit:${String(i).padStart(4,'0')}`,tenantId,siteId:'site',areaId:'area',visitRef:`v_${i.toString(16).padStart(32,'0')}`,hostRef:null,expectedFrom:new Date(now.getTime()-60000),expectedUntil:new Date(now.getTime()+60000),state:'expected',version:1,updatedAt:now})));
    const created=await service.handleCommand('operations.ledger.visits.create.v1',{...base,body:{...common,commandId:'page-create',expectedVersion:0,visitRef:`v_${'f'.repeat(32)}`,hostRef:null,expectedFrom:new Date(now.getTime()-60000).toISOString(),expectedUntil:new Date(now.getTime()+60000).toISOString()}}) as {id:string};
    const page1=await service.handleCommand('operations.ledger.visits.list.v1',{...base,body:{...common,limit:100}}) as OperationsVisitEntity[];
    expect(page1).toHaveLength(100);
    const page2=await service.handleCommand('operations.ledger.visits.list.v1',{...base,body:{...common,limit:100,afterId:page1[99].id}}) as OperationsVisitEntity[];
    expect(new Set([...page1,...page2].map(v=>v.id)).size).toBe(102);
    expect([...page1,...page2].some(v=>v.id===created.id)).toBe(true);
    await expect(service.handleCommand('operations.ledger.visits.list.v1',{...base,allowedCameraIds:['foreign'],body:{...common,limit:100,afterId:page1[99].id}})).rejects.toThrow('Operations scope does not allow this area.');
    await expect(service.handleCommand('operations.ledger.visits.transition.v1',{...base,body:{...common,visitId:created.id,action:'arrive',expectedVersion:1,commandId:'page-arrive'}})).resolves.toMatchObject({id:created.id,state:'arrived',version:2});
  });


});

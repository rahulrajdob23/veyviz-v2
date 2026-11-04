import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import { SiteEntity, SiteSchema } from '../models/site.model';
import { CameraCalibrationEntity, CameraCalibrationSchema } from '../models/camera-calibration.model';
import { DrawingGeometryRevisionEntity, DrawingGeometryRevisionSchema, MeasurementBindingRevisionEntity, MeasurementBindingRevisionSchema, DrawingRuleRevisionEntity, DrawingRuleRevisionSchema } from '../models/drawing-revisions.model';
import { DrawingRevisionsService } from './drawing-revisions.service';
import { SupervisionConfigurationHead, SupervisionConfigurationHeadSchema, SupervisionConfigurationRevision, SupervisionConfigurationRevisionSchema } from '../models/supervision-configuration.model';
import { SupervisionConfigurationService } from './supervision-configuration.service';

const name = `topology_j4_test_${randomUUID().replaceAll('-', '')}`;
const token = 'j4-test-internal';
const actor = (permissionId: string, allowedCameraIds: string[] = ['camera-a']) => ({ tenantId: 'tenant-a', actorId: 'staff-a', actorType: 'user', permissionId, allowedCameraIds, internalToken: token });
const draft = (configId: string, registryId = 'camera-a') => ({ configId, name: `Name ${configId}`, siteId: 'site-a', cameras: [{ registryId, geometryRevisionId: registryId === 'camera-b' ? 'geometry-b' : 'geometry-a' }], policyId: 'opaque-policy', workflowId: 'opaque-workflow' });

describe('supervision configuration owner with real Mongo', () => {
 let connection: Connection | undefined; let service: SupervisionConfigurationService; let drawingOwner: DrawingRevisionsService;
 const previous = process.env.INTERNAL_SERVICE_TOKEN, previousFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
 beforeAll(async () => {
  const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI; if (!uri) throw new Error('OPERATOR_FIRST_TEST_MONGO_URI required');
  const target = new URL(uri); if (target.protocol !== 'mongodb:' || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || target.username || target.password || [...target.searchParams.keys()].some(key => !['replicaSet', 'directConnection'].includes(key))) throw new Error('Owned loopback Mongo required');
  connection = await createConnection(uri, { dbName: name, serverSelectionTimeoutMS: 5000 }).asPromise();
  if (!/^topology_j4_test_[a-f0-9]{32}$/.test(name) || connection.db?.databaseName !== name) throw new Error('Database ownership mismatch');
  delete process.env.INTERNAL_SERVICE_TOKEN_FILE; process.env.INTERNAL_SERVICE_TOKEN = token;
  const heads = connection.model(SupervisionConfigurationHead.name, SupervisionConfigurationHeadSchema); const revisions = connection.model(SupervisionConfigurationRevision.name, SupervisionConfigurationRevisionSchema);
  const cameras = connection.model(CameraEntity.name, CameraSchema); const sites = connection.model(SiteEntity.name, SiteSchema); const calibrations = connection.model(CameraCalibrationEntity.name, CameraCalibrationSchema);
  const geometries = connection.model(DrawingGeometryRevisionEntity.name, DrawingGeometryRevisionSchema); const bindings = connection.model(MeasurementBindingRevisionEntity.name, MeasurementBindingRevisionSchema); const rules = connection.model(DrawingRuleRevisionEntity.name, DrawingRuleRevisionSchema);
  await Promise.all([heads.init(), revisions.init()]);
  await sites.collection.insertOne({ tenantId: 'tenant-a', id: 'site-a', name: 'Site A', status: 'active' });
  await cameras.collection.insertMany([{ tenantId: 'tenant-a', id: 'camera-a', cameraId: 'local-a', siteId: 'site-a', agentId: 'agent', name: 'Camera A', permitted: true }, { tenantId: 'tenant-a', id: 'camera-b', cameraId: 'local-b', siteId: 'site-a', agentId: 'agent', name: 'Camera B', permitted: true }]);
  await calibrations.collection.insertOne({ tenantId: 'tenant-a', registryId: 'camera-a', cameraId: 'local-a', siteId: 'site-a', status: 'published', calibrationVersion: 1 });
  const at = '2026-10-02T00:00:00.000Z'; const scope = { tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', cameraId: 'local-a', calibrationVersion: 1 };
  const geometry = { ...scope, geometryId: 'drawing', geometryRevisionId: 'geometry-a', geometryHash: `sha256:${'a'.repeat(64)}`, geometryType: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], createdBy: 'staff', createdAt: at };
  await geometries.collection.insertOne({ ...geometry, createdAt: new Date(at) });
  const binding = { ...scope, geometryId: 'drawing', measurementBindingId: 'queue', measurementKind: 'queue_depth', intent: 'queue_zone', objectClass: 'person', requiredCapabilities: [], currentAnalyticsEnabled: true, historyAnalyticsEnabled: false, siteOccupancyContribution: false, freshnessThresholdSeconds: 60, enabled: true, bindingRevisionId: 'binding-rev', bindingHash: `sha256:${'a'.repeat(64)}`, createdBy: 'staff', createdAt: at, updatedBy: 'staff', updatedAt: at };
  await bindings.collection.insertOne({ tenantId: 'tenant-a', registryId: 'camera-a', calibrationVersion: 1, geometryRevisionId: 'geometry-a', measurementBindingId: 'queue', bindingRevisionId: 'binding-rev', active: true, withdrawn: false, binding, createdAt: new Date(at), createdBy: 'staff' });
  await calibrations.collection.insertOne({ tenantId: 'tenant-a', registryId: 'camera-b', cameraId: 'local-b', siteId: 'site-a', status: 'published', calibrationVersion: 1 });
  await geometries.collection.insertOne({ ...geometry, registryId: 'camera-b', cameraId: 'local-b', geometryRevisionId: 'geometry-b', createdAt: new Date(at) });
  await bindings.collection.insertOne({ tenantId: 'tenant-a', registryId: 'camera-b', calibrationVersion: 1, geometryRevisionId: 'geometry-b', measurementBindingId: 'queue-b', bindingRevisionId: 'binding-b', active: true, withdrawn: false, binding: { ...binding, registryId: 'camera-b', cameraId: 'local-b', measurementBindingId: 'queue-b', bindingRevisionId: 'binding-b' }, createdAt: new Date(at), createdBy: 'staff' });
  drawingOwner = new DrawingRevisionsService(geometries, bindings, rules, {} as never, {} as never, cameras, calibrations, {} as never, {} as never);
  service = new SupervisionConfigurationService(connection, heads, revisions, cameras, sites, calibrations, drawingOwner);
 });
 afterAll(async () => {
  try { if (connection) { if (!/^topology_j4_test_[a-f0-9]{32}$/.test(name) || connection.db?.databaseName !== name) throw new Error('Database ownership mismatch'); await connection.dropDatabase(); } } finally { await connection?.close(); if (previous === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previous; if (previousFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousFile; }
 });
 it('saves two independent drafts, replays a lost acknowledgement, and enforces scoped CAS', async () => {
  const write = actor('topology.supervision.configure'), read = actor('topology.supervision.read');
  const body = { configuration: draft('first'), expectedRevision: 0, commandId: 'command-a' };
  const first = await service.save({ ...write, body }); expect(first).toMatchObject({ revision: 1, activation: 'unverified', runtimeAvailable: false, cameras: [{ registryId: 'camera-a', geometry: 'observed_active_at_snapshot', observedAt: expect.any(String) }], references: { policy: 'unverified', workflow: 'unverified' } });
  expect(await service.save({ ...write, body })).toMatchObject({ revision: 1, configuration: body.configuration, activation: 'unverified', runtimeAvailable: false });
  await service.save({ ...write, body: { configuration: draft('second'), expectedRevision: 0, commandId: 'command-b' } });
  expect((await service.list(read))?.items.map(item => item.configuration.configId)).toEqual(['first', 'second']);
  await expect(service.save({ ...write, body: { ...body, commandId: 'command-c' } })).rejects.toThrow('Supervision conflict');
  await expect(service.save({ ...write, body: { ...body, configuration: draft('different') } })).rejects.toThrow('Supervision conflict');
  await expect(service.read({ ...read, tenantId: 'tenant-b', configId: 'first' })).rejects.toThrow('Supervision unavailable');
  await expect(service.read({ ...read, allowedCameraIds: ['camera-b'], configId: 'first' })).rejects.toThrow('Supervision unavailable');
  expect((await service.list({ ...read, allowedCameraIds: ['camera-b'] }))?.items).toEqual([]);
  await expect(service.save({ ...write, body: { configuration: draft('foreign-camera', 'camera-b'), expectedRevision: 0, commandId: 'command-d' } })).rejects.toThrow('Supervision unavailable');
  await expect(service.save({ ...write, actorType: 'service', body })).rejects.toThrow('Supervision unavailable');
  await expect(service.read({ ...read, internalToken: 'wrong', configId: 'first' })).rejects.toThrow('invalid internal token for topology service');
  await expect(service.read({ ...read, actorId: 'bad\nactor', configId: 'first' })).rejects.toThrow('Supervision unavailable');
  await expect(service.read({ ...read, allowedCameraIds: Array.from({ length: 501 }, (_, index) => `camera-${index}`), configId: 'first' })).rejects.toThrow('Supervision unavailable');
 });
 it('pages over forbidden early configurations without exposing their identifiers to a camera-scoped actor', async () => {
  const write = actor('topology.supervision.configure', ['camera-a', 'camera-b']);
  for (let index = 0; index < 10; index++) { const id = `00-hidden-${String(index).padStart(2, '0')}`; await service.save({ ...write, body: { configuration: draft(id, 'camera-b'), expectedRevision: 0, commandId: `hidden-command-${index}` } }); }
  const read = actor('topology.supervision.read', ['camera-a']);
  const first = await service.list({ ...read, limit: 10 }); expect(first?.items).toEqual([]); expect(first?.nextCursor).toEqual(expect.any(String));
  expect(JSON.stringify(first)).not.toContain('hidden'); expect(JSON.stringify(first)).not.toContain('camera-b');
  const decoded = Buffer.from(first!.nextCursor!.split('.')[0], 'base64url').toString('utf8'); expect(decoded).not.toContain('hidden'); expect(decoded).not.toContain('camera-b');
  const second = await service.list({ ...read, limit: 10, cursor: first!.nextCursor! }); expect(second?.items.map(item => item.configuration.configId)).toEqual(['first', 'second']); expect(second?.nextCursor).toBeNull();
  await expect(service.list({ ...read, allowedCameraIds: ['camera-b'], limit: 10, cursor: first!.nextCursor! })).rejects.toThrow('Supervision unavailable');
  await expect(service.list({ ...read, tenantId: 'tenant-b', limit: 10, cursor: first!.nextCursor! })).rejects.toThrow('Supervision unavailable');
  await expect(service.list({ ...read, actorId: 'different-staff', limit: 10, cursor: first!.nextCursor! })).rejects.toThrow('Supervision unavailable');
  await expect(service.list({ ...read, limit: 10, cursor: `${first!.nextCursor!}x` })).rejects.toThrow('Supervision unavailable');
  const other = await service.list({ ...actor('topology.supervision.read', ['camera-b']), limit: 10 }); expect(other?.items).toHaveLength(10); expect(JSON.stringify(other)).not.toContain('Name first');
 });
 it('does not resurrect an older published calibration when the latest version is disabled', async () => {
  const calibrations = connection!.model<CameraCalibrationEntity>(CameraCalibrationEntity.name);
  await calibrations.collection.insertOne({ tenantId: 'tenant-a', registryId: 'camera-a', cameraId: 'local-a', siteId: 'site-a', status: 'disabled', calibrationVersion: 2 });
  try { expect(await service.read({ ...actor('topology.supervision.read'), configId: 'first' })).toMatchObject({ cameras: [{ geometry: 'unavailable' }], activation: 'unverified' }); }
  finally { await calibrations.collection.deleteOne({ tenantId: 'tenant-a', registryId: 'camera-a', calibrationVersion: 2 }); }
 });
 it('reports only the observed snapshot during an overlapping withdrawal and unavailable on the next read', async () => {
  const bindings = connection!.model<MeasurementBindingRevisionEntity>(MeasurementBindingRevisionEntity.name);
  const original = drawingOwner.activeGeometriesForSupervision.bind(drawingOwner);
  const spy = jest.spyOn(drawingOwner, 'activeGeometriesForSupervision').mockImplementationOnce(async (...args) => {
    const snapshot = await original(...args);
    await bindings.collection.updateOne({ tenantId: 'tenant-a', registryId: 'camera-a', bindingRevisionId: 'binding-rev' }, { $set: { active: false, withdrawn: true } });
    return snapshot;
  });
  try {
    expect(await service.read({ ...actor('topology.supervision.read'), configId: 'first' })).toMatchObject({ cameras: [{ registryId: 'camera-a', geometry: 'observed_active_at_snapshot', observedAt: expect.any(String) }], activation: 'unverified', runtimeAvailable: false });
    expect(await service.read({ ...actor('topology.supervision.read'), configId: 'first' })).toMatchObject({ cameras: [{ registryId: 'camera-a', geometry: 'unavailable' }], activation: 'unverified', runtimeAvailable: false });
  } finally { spy.mockRestore(); }
 });
 it('does not recreate a draft when the site and owned rows are purged before its write fence', async () => {
  const sites = connection!.model<SiteEntity>(SiteEntity.name); const heads = connection!.model<SupervisionConfigurationHead>(SupervisionConfigurationHead.name); const revisions = connection!.model<SupervisionConfigurationRevision>(SupervisionConfigurationRevision.name);
  const original = sites.updateOne.bind(sites); let entered!: () => void, resume!: () => void;
  const waiting = new Promise<void>(resolve => { entered = resolve; }); const release = new Promise<void>(resolve => { resume = resolve; });
  const spy = jest.spyOn(sites, 'updateOne').mockImplementationOnce(((...args: Parameters<typeof sites.updateOne>) => (async () => { entered(); await release; return await original(...args); })()) as never);
  try {
    const save = service.save({ ...actor('topology.supervision.configure'), body: { configuration: draft('late'), expectedRevision: 0, commandId: 'late-command' } });
    const result = save.then(() => null, error => error); await waiting;
    await sites.collection.deleteOne({ tenantId: 'tenant-a', id: 'site-a' }); await heads.collection.deleteMany({ tenantId: 'tenant-a' }); await revisions.collection.deleteMany({ tenantId: 'tenant-a' });
    resume(); expect(await result).toMatchObject({ message: 'Supervision unavailable' });
    expect(await heads.collection.countDocuments({ tenantId: 'tenant-a' })).toBe(0); expect(await revisions.collection.countDocuments({ tenantId: 'tenant-a' })).toBe(0);
  } finally { resume(); spy.mockRestore(); }
 });

});

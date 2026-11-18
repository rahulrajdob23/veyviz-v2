import { RecordingCatalogService } from './recording-catalog.service';
import { CatalogRequestSchema, CatalogEventsRequestSchema } from '@veyviz/contracts/dist/recording-catalog';
import { CatalogReadRequestSchema, CatalogCoverageRequestSchema, CatalogWindowEventsRequestSchema, type CatalogAuthority } from '@veyviz/contracts/dist/recording-catalog';
import { Types } from 'mongoose';
import { compareCatalogKeys } from './catalog-cursor';

const authority = { principalId: 'viewer', recordingCameraIds: [], alertCameraIds: [], exportCameraIds: [], deleteCameraIds: [] };
const scoped = { ...authority, recordingCameraIds: ['camera-a'], alertCameraIds: ['camera-a'] };
const capture = { tenantId: 'tenant-a', identityVersion: 1, cameraId: 'camera-a', siteId: 'site-a', captureKind: 'continuous' as const,
  id: 'retained-capture', _id: new Types.ObjectId('000000000000000000000001'), tStart: 10, tEnd: 20, storageObjectVersion: '7', vaultKey: 'private-path' };
const clip = { id: 'alerts:event', sourceOwner: 'alerts', sourceId: 'event', cameraId: 'camera-a', siteId: 'site-a', cameraName: null,
  floorId: null, zoneId: null, sortAt: 10, capture: null, kind: 'event_clip', availability: 'unknown', objectIdentity: 'unknown',
  media: { owner: 'alerts', sourceId: 'event', playback: true, thumbnail: false }, actions: { export: false, delete: false },
  occurrence: { eventId: 'event', incidentId: null, cameraId: 'camera-a', occurredAt: 10, typeKey: 'motion', typeLabel: 'Motion',
    description: '', severity: 'high', severitySource: 'original_event' },
  events: { authorized: true, count: null, deferred: true },
};

function continuousFixture() {
  const query = { select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(),
    maxTimeMS: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([capture]) };
  const recordings = { find: jest.fn().mockReturnValue(query), countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(1) }) };
  const alerts = { read: jest.fn().mockResolvedValue({ item: clip }), clips: jest.fn().mockResolvedValue({ data: [], total: 0 }) };
  const media = { id: capture.id, tenantId: capture.tenantId, cameraId: capture.cameraId, captureFrom: capture.tStart,
    captureTo: capture.tEnd, availability: 'available', storedObject: { version: '7' } };
  const playbackOwner = { getMediaMetadata: jest.fn().mockResolvedValue(media) };
  const service = new RecordingCatalogService(recordings as never, alerts as never, undefined, playbackOwner as never);
  const read = (includeContinuousContext: boolean, grants = scoped) => service.read(CatalogReadRequestSchema.parse({
    tenantId: 'tenant-a', internalToken: 'test', authority: grants, owner: 'alerts', sourceId: 'event', includeContinuousContext: includeContinuousContext ? '1' : undefined }));
  const list = (kind: 'all' | 'unknown' | 'continuous' | 'event_clip', includeFidelity?: boolean) => service.list(CatalogRequestSchema.parse({
    tenantId: 'tenant-a', internalToken: 'test', authority: scoped, query: { kind, includeFidelity } }));
  return { read, list, recordings, alerts, playbackOwner, query, media };
}

describe('Continuous catalog fidelity', () => {
  it('queries and counts continuous captures without consulting Alerts and keeps legacy reader output compatible', async () => {
    const f = continuousFixture();
    const page = await f.list('continuous');
    expect(page).toMatchObject({ data: [{ kind: 'continuous' }], meta: { ownerTotals: { recordings: 1, alerts: 0 } } });
    expect(f.recordings.find).toHaveBeenCalledWith({ $and: [expect.objectContaining({ captureKind: 'continuous' }), {}] });
    expect(f.recordings.countDocuments).toHaveBeenCalledWith(expect.objectContaining({ captureKind: 'continuous' }));
    expect(f.alerts.clips).not.toHaveBeenCalled();
    expect((await f.list('all')).data[0].kind).toBe('unknown');
    expect((await f.list('all', true)).data[0].kind).toBe('continuous');
    expect(f.alerts.clips).toHaveBeenLastCalledWith(expect.objectContaining({ query: expect.objectContaining({ includeFidelity: true }) }));
    f.query.exec.mockResolvedValue([{ ...capture, captureKind: undefined }]);
    expect((await f.list('unknown', true)).data[0].kind).toBe('unknown');
    expect(f.recordings.countDocuments).toHaveBeenLastCalledWith(expect.objectContaining({ captureKind: { $ne: 'continuous' } }));
  });

  it('includes one currently readable same-tenant, same-site and same-camera capture at the event UTC only on request', async () => {
    const f = continuousFixture();
    expect(await f.read(false)).not.toHaveProperty('continuousContext');
    expect(await f.read(true, { ...scoped, recordingCameraIds: [] })).not.toHaveProperty('continuousContext');
    expect(f.recordings.find).not.toHaveBeenCalled();
    const result = await f.read(true);
    expect(result).toMatchObject({ item: { capture: null }, continuousContext: { sourceId: capture.id, atUtc: 10 } });
    expect(f.recordings.find).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-a', cameraId: 'camera-a', siteId: 'site-a', captureKind: 'continuous', tStart: { $lte: 10 }, tEnd: { $gt: 10 },
    }));
    expect(f.playbackOwner.getMediaMetadata).toHaveBeenCalledWith(capture.id, 'tenant-a', ['camera-a'], true);
    expect(JSON.stringify(result)).not.toContain('private-path');
  });

  it('hides context for stale scope, expired interval, unavailable media or overlapping captures', async () => {
    const f = continuousFixture();
    for (const rows of [[], [capture, { ...capture, id: 'overlapping' }], [{ ...capture, tStart: 0, tEnd: 10 }],
      [{ ...capture, siteId: 'foreign-site' }], [{ ...capture, tenantId: 'foreign-tenant' }], [{ ...capture, cameraId: 'foreign-camera' }]]) {
      f.query.exec.mockResolvedValue(rows);
      expect(await f.read(true)).not.toHaveProperty('continuousContext');
    }
    expect(f.playbackOwner.getMediaMetadata).not.toHaveBeenCalled();
    f.query.exec.mockResolvedValue([capture]);
    f.playbackOwner.getMediaMetadata.mockResolvedValueOnce({ ...f.media, availability: 'missing' });
    expect(await f.read(true)).not.toHaveProperty('continuousContext');
    f.playbackOwner.getMediaMetadata.mockResolvedValueOnce({ ...f.media, storedObject: { version: '8' } });
    expect(await f.read(true)).not.toHaveProperty('continuousContext');
  });
});

describe('Recordings composition source ownership', () => {
  it('does not query either source or restricted totals when neither scope is authorized', async () => {
    const recordings = { find: jest.fn(), countDocuments: jest.fn() };
    const alerts = { clips: jest.fn(), read: jest.fn(), events: jest.fn() };
    const service = new RecordingCatalogService(recordings as never, alerts as never);
    const result = await service.list(CatalogRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority, query: {} }));
    expect(result).toMatchObject({ data: [], meta: { total: null, ownerTotals: { recordings: 0, alerts: 0 }, occurrenceCount: 0, hasNextPage: false } });
    expect(recordings.find).not.toHaveBeenCalled(); expect(recordings.countDocuments).not.toHaveBeenCalled(); expect(alerts.clips).not.toHaveBeenCalled();
  });
  it('does not use Alert permission to look up a Recording or leak missing-source details', async () => {
    const recordings = { findOne: jest.fn() };
    const alerts = { read: jest.fn(), events: jest.fn() };
    const service = new RecordingCatalogService(recordings as never, alerts as never);
    await expect(service.events(CatalogEventsRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, alertCameraIds: ['camera'] }, owner: 'recordings', sourceId: 'id', query: {} }))).rejects.toThrow('Catalog source not found');
    expect(recordings.findOne).not.toHaveBeenCalled(); expect(alerts.events).not.toHaveBeenCalled();
  });
  it('rejects an owner response carrying another camera before composing data or counts', async () => {
    const alerts = { clips: jest.fn().mockResolvedValue({ data: [{ key: { owner: 'alerts', at: 1, tie: '000000000000000000000001' },
      item: { sourceOwner: 'alerts', sortAt: 1, cameraId: 'restricted-camera' } }], total: 99 }) };
    const service = new RecordingCatalogService({} as never, alerts as never);
    await expect(service.list(CatalogRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test',
      authority: { ...authority, alertCameraIds: ['allowed-camera'] }, query: {} }))).rejects.toThrow('out-of-scope');
  });
  it('reads an exact Recording outside loaded pages with tenant and Recording-only camera authority', async () => {
    const row = { tenantId: 'tenant-a', identityVersion: 1, _id: new Types.ObjectId('000000000000000000000001'), id: 'deep-link-file', cameraId: 'camera-a', tStart: 0, tEnd: 20, vaultKey: 'private-key' };
    const query = { select: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(row) };
    const recordings = { findOne: jest.fn().mockReturnValue(query) };
    const alerts = { read: jest.fn() };
    const service = new RecordingCatalogService(recordings as never, alerts as never);
    const result = await service.read(CatalogReadRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, recordingCameraIds: ['camera-a'] }, owner: 'recordings', sourceId: 'deep-link-file' }));
    expect(result.item).toMatchObject({ sourceOwner: 'recordings', sourceId: 'deep-link-file', capture: { from: 0, to: 20 }, actions: { export: false, delete: false } });
    expect(recordings.findOne).toHaveBeenCalledWith({ tenantId: 'tenant-a', identityVersion: 1, cameraId: { $in: ['camera-a'] }, $or: [{ id: 'deep-link-file' }] });
    expect(alerts.read).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('private-key');
  });
  it('does not look up Alert deep links using Recording permission, or accept a wrong-camera owner response', async () => {
    const alerts = { read: jest.fn() };
    const service = new RecordingCatalogService({} as never, alerts as never);
    await expect(service.read(CatalogReadRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, recordingCameraIds: ['camera-a'] }, owner: 'alerts', sourceId: 'event' }))).rejects.toThrow('not found');
    expect(alerts.read).not.toHaveBeenCalled();
    alerts.read.mockResolvedValue({ item: { sourceOwner: 'alerts', cameraId: 'restricted', occurrence: {} } });
    await expect(service.read(CatalogReadRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, alertCameraIds: ['allowed'] }, owner: 'alerts', sourceId: 'event' }))).rejects.toThrow('invalid source');
  });
  it('scopes bounded coverage traversal before metadata selection and retains unknown Alert clip bounds', async () => {
    const query = { select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), maxTimeMS: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([{ cameraId: 'camera-a', tStart: 0, tEnd: 100 }]) };
    const recordings = { find: jest.fn().mockReturnValue(query) };
    const alerts = { clips: jest.fn().mockResolvedValue({ data: [], total: 2 }) };
    const service = new RecordingCatalogService(recordings as never, alerts as never);
    const result = await service.coverage(CatalogCoverageRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, recordingCameraIds: ['camera-a'], alertCameraIds: ['camera-a'] }, query: { from: 0, to: 40, cameraId: 'camera-a', floorId: 'floor-a' } }));
    expect(recordings.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', identityVersion: 1, cameraId: { $in: ['camera-a'] }, floorId: 'floor-a', tStart: { $lte: 40 }, tEnd: { $gte: 0 } });
    expect(query.select).toHaveBeenCalledWith({ cameraId: 1, tStart: 1, tEnd: 1 });
    expect(query.limit).toHaveBeenCalledWith(5001);
    expect(result).toMatchObject({ data: [{ cameraId: 'camera-a', from: 0, to: 40 }], meta: { complete: true, dataThrough: 40, intervalBasis: 'recording_capture_metadata_not_verified_media', sources: { alerts: { captureBounds: 'unknown', occurrenceWindowCount: 2 } } } });
  });
  it('returns no restricted coverage counts or traversal when the requested camera is unauthorized', async () => {
    const recordings = { find: jest.fn() };
    const alerts = { clips: jest.fn() };
    const service = new RecordingCatalogService(recordings as never, alerts as never);
    const result = await service.coverage(CatalogCoverageRequestSchema.parse({ tenantId: 'tenant-a', internalToken: 'test', authority: { ...authority, recordingCameraIds: ['other'], alertCameraIds: ['other'] }, query: { from: 0, to: 40, cameraId: 'restricted' } }));
    expect(recordings.find).not.toHaveBeenCalled(); expect(alerts.clips).not.toHaveBeenCalled();
    expect(result).toMatchObject({ data: [], meta: { dataThrough: null, sources: { recordings: { authorized: false }, alerts: { authorized: false, occurrenceWindowCount: null } } } });
  });
});

describe('independent authorized camera-window occurrences', () => {
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  const previousFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  beforeAll(() => { process.env.INTERNAL_SERVICE_TOKEN = 'window-events-test-only-token'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE; });
  afterAll(() => {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    if (previousFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousFile;
  });
  const row = (at: number, tie: number) => ({ key: { at, owner: 'alerts' as const, tie: tie.toString(16).padStart(24, '0') },
    occurrence: { eventId: `event-${tie}`, incidentId: 'separate-incident', cameraId: 'canonical-camera', occurredAt: at,
      typeKey: 'custom-owner-type', typeLabel: 'Actual type', description: 'Actual owner description', severity: 'high', severitySource: 'original_event' } });
  const request = (query: Record<string, unknown> = {}, scoped: CatalogAuthority = { ...authority, alertCameraIds: ['canonical-camera'] }) => CatalogWindowEventsRequestSchema.parse({
    tenantId: 'tenant-a', internalToken: 'test', authority: scoped, query: { cameraId: 'canonical-camera', from: 0, to: 20, limit: 2, ...query },
  });
  it('never queries or counts Alerts with only Recording permission or a foreign requested camera', async () => {
    const alerts = { events: jest.fn() };
    const service = new RecordingCatalogService({} as never, alerts as never);
    for (const input of [request({}, { ...authority, recordingCameraIds: ['canonical-camera'] }), request({ cameraId: 'foreign-camera' })]) {
      expect(await service.windowEvents(input)).toEqual({ data: [], meta: { authorized: false, total: 0, hasNextPage: false, nextCursor: null, countConsistency: 'live_occurrences' } });
    }
    expect(alerts.events).not.toHaveBeenCalled();
  });
  it('delegates the scoped inclusive UTC window before keyset paging and completely traverses timestamp ties', async () => {
    const rows = [row(20, 1), row(20, 2), row(0, 3)];
    const alerts = { events: jest.fn(async (input: { after: (typeof rows)[0]['key'] | null; take: number }) => ({ data: rows.filter(value => !input.after || compareCatalogKeys(value.key, input.after) > 0).slice(0, input.take), total: 3 })) };
    const service = new RecordingCatalogService({} as never, alerts as never);
    const first = await service.windowEvents(request());
    expect(first.data.map(event => event.eventId)).toEqual(['event-1', 'event-2']);
    expect(first.meta).toMatchObject({ total: 3, hasNextPage: true, authorized: true });
    expect(alerts.events.mock.calls[0][0]).toMatchObject({ tenantId: 'tenant-a', authority: { alertCameraIds: ['canonical-camera'] }, cameraId: 'canonical-camera', from: 0, to: 20, after: null, take: 3 });
    const second = await service.windowEvents(request({ cursor: first.meta.nextCursor }));
    expect(second.data.map(event => event.eventId)).toEqual(['event-3']);
    expect(second.meta).toMatchObject({ total: 3, hasNextPage: false, nextCursor: null });
    expect(second.data[0]).toMatchObject({ occurredAt: 0, severitySource: 'original_event', incidentId: 'separate-incident' });
  });
  it('binds continuation to current principal, camera, requested window and limit before any owner call', async () => {
    const alerts = { events: jest.fn().mockResolvedValue({ data: [row(20, 1), row(20, 2), row(0, 3)], total: 3 }) };
    const service = new RecordingCatalogService({} as never, alerts as never);
    const first = await service.windowEvents(request());
    const cursor = first.meta.nextCursor;
    const calls = alerts.events.mock.calls.length;
    for (const input of [request({ cursor, from: 1 }), request({ cursor, limit: 1 }),
      request({ cursor }, { ...authority, principalId: 'another-human', alertCameraIds: ['canonical-camera'] }),
      request({ cursor, cameraId: 'another-camera' }, { ...authority, alertCameraIds: ['canonical-camera', 'another-camera'] })]) {
      await expect(service.windowEvents(input)).rejects.toThrow('out-of-scope catalog cursor');
    }
    expect(alerts.events).toHaveBeenCalledTimes(calls);
  });
  it('rejects out-of-camera, out-of-window and unsorted owner results without returning their counts', async () => {
    const alerts = { events: jest.fn() };
    const service = new RecordingCatalogService({} as never, alerts as never);
    for (const data of [[{ ...row(10, 1), occurrence: { ...row(10, 1).occurrence, cameraId: 'restricted' } }], [row(21, 1)], [row(0, 2), row(20, 1)]]) {
      alerts.events.mockResolvedValue({ data, total: 999 });
      await expect(service.windowEvents(request())).rejects.toThrow('out-of-scope or unordered');
    }
  });
  it('distinguishes an authorized empty event window from absent Alert authority', async () => {
    const alerts = { events: jest.fn().mockResolvedValue({ data: [], total: 0 }) };
    const service = new RecordingCatalogService({} as never, alerts as never);
    expect(await service.windowEvents(request({ from: 0, to: 0 }))).toEqual({ data: [], meta: { authorized: true, total: 0, hasNextPage: false, nextCursor: null, countConsistency: 'live_occurrences' } });
  });
});

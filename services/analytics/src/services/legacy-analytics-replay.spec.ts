import { createConnection, type Connection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AnalyticsService } from './analytics.service';
import { PerimeterEntity, PerimeterSchema } from '../models/perimeter.model';
import { PerimeterEventEntity, PerimeterEventSchema } from '../models/perimeter-event.model';
import { MeasurementWorkFenceSchema } from '../models/measurement-v2.model';
import { LegacyAnalyticsReplayStore, LEGACY_ANALYTICS_REPLAY_COLLECTION, afterLegacyBoundary, loadLegacyReplayScopes } from './legacy-analytics-replay';
import { of } from 'rxjs';

describe('D3 explicit numeric cutover', () => {
  it('compares numeric Redis components without lexical ordering or unsafe number conversion', () => {
    expect(afterLegacyBoundary('10-0', '9-99')).toBe(true);
    expect(afterLegacyBoundary('9-100', '9-99')).toBe(true);
    expect(afterLegacyBoundary('9007199254740993-0', '9007199254740992-99')).toBe(true);
    expect(afterLegacyBoundary('9-99', '9-99')).toBe(false);
    expect(() => afterLegacyBoundary('$', '0-0')).toThrow();
  });
  it('defaults off and refuses unknown history, ambiguous groups and implicit tails', () => {
    expect(loadLegacyReplayScopes({})).toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), 'd3-cutover-')), file = join(dir, 'config.json');
    const scope = { tenantId: 'tenant-a', stream: 'analytics:footfall', kind: 'footfall', startId: '1000-9',
      group: 'veyviz-legacy-cutover-a', state: 'fenced', approvalDigest: 'a'.repeat(64), reconciliationDigest: 'b'.repeat(64) };
    try {
      writeFileSync(file, JSON.stringify({ version: 1, scopes: [scope] }));
      expect(loadLegacyReplayScopes({ ANALYTICS_LEGACY_REPLAY_CONFIG_FILE: file })).toEqual([scope]);
      for (const invalid of [{ ...scope, startId: '$' }, { ...scope, reconciliationDigest: '' }, { ...scope, state: 'unknown-history' }]) {
        writeFileSync(file, JSON.stringify({ version: 1, scopes: [invalid] }));
        expect(() => loadLegacyReplayScopes({ ANALYTICS_LEGACY_REPLAY_CONFIG_FILE: file })).toThrow();
      }
      writeFileSync(file, JSON.stringify({ version: 1, scopes: [scope, { ...scope, tenantId: 'tenant-b' }] }));
      expect(() => loadLegacyReplayScopes({ ANALYTICS_LEGACY_REPLAY_CONFIG_FILE: file })).toThrow();
    } finally { rmSync(dir, { recursive: true }); }
  });
});

const uri = process.env.ANALYTICS_LEGACY_MONGO_URI;
(uri ? describe : describe.skip)('D3 real transactional receipt/projection/history/outbox', () => {
  const dbName = `legacy_replay_${randomUUID().replaceAll('-', '')}`;
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  let connection: Connection;
  const model = (name: string) => connection.model<Record<string, any>>(name);
  const makeOwner = () => Object.assign(Object.create(AnalyticsService.prototype), {
    analyticsConnection: connection, perimeterModel: model(PerimeterEntity.name), eventModel: model(PerimeterEventEntity.name),
    topologyClient: { send: jest.fn((_cmd, request) => of({ authority: { tenantId: request.tenantId, siteId: request.siteId,
      siteLabel: 'Site', policy: null, areas: [], boundarySets: [{ id: 'exterior', label: 'Exterior',
        scope: { kind: 'site', id: request.siteId, label: 'Site' },
        assignments: [{ cameraId: 'registry-a', boundaryId: 'door' }] }] }, approvals: [] })) },
  }) as any;
  const source = { sourceStreamName: 'analytics:footfall', sourceMessageId: '1000-1', durableLegacyDelivery: true as const };
  const scope = { tenantId: 'tenant-a', cameraId: 'registry-a', agentId: 'floor-a', siteId: 'site-a', ts: 1000 };
  const meta = (inside = 1, outside = 0, key = 'door') => ({ tenant_id: 'tenant-a', camera_id: 'registry-a',
    kind: 'footfall_data', ts: 1000, data: [{ line_entrance_id: key, name: key, in: inside, out: outside, is_mall_entry: true }] });
  const commit = (owner: any, input = meta(), messageId = '1000-1', tenantId = 'tenant-a', fields: string[] = []) =>
    owner.commitLegacyFootfall(fields, input, input.data, { ...source, sourceMessageId: messageId }, { ...scope, tenantId });

  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('D3 requires isolated transactional Mongo');
    connection.model(PerimeterEntity.name, PerimeterSchema);
    connection.model(PerimeterEventEntity.name, PerimeterEventSchema);
    connection.model('MeasurementWorkFence', MeasurementWorkFenceSchema);
    await Promise.all(Object.values(connection.models).map(value => value.init()));
    await connection.db!.createCollection(LEGACY_ANALYTICS_REPLAY_COLLECTION);
    process.env.INTERNAL_SERVICE_TOKEN = 'synthetic-d3-fixture';
  }, 30000);
  beforeEach(async () => {
    await Promise.all(Object.values(connection.models).map(value => value.deleteMany({})));
    await connection.db!.collection(LEGACY_ANALYTICS_REPLAY_COLLECTION).deleteMany({});
  });
  afterAll(async () => {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
    if (connection) {
      if (connection.name !== dbName || !/^legacy_replay_[a-f0-9]{32}$/.test(dbName)) throw new Error('Foreign fixture cleanup refused');
      await connection.dropDatabase(); await connection.close();
    }
  });
  it('commits 37 in/11 out/net26 exactly once across two replicas, restart and replay', async () => {
    const a = makeOwner(), b = makeOwner();
    for (let index = 0; index < 48; index++) {
      const input = meta(index < 37 ? 1 : 0, index < 37 ? 0 : 1), id = `1000-${index + 1}`;
      await Promise.all([commit(a, input, id), commit(b, input, id)]);
    }
    for (let index = 0; index < 48; index++) await commit(makeOwner(), meta(index < 37 ? 1 : 0, index < 37 ? 0 : 1), `1000-${index + 1}`);
    const row = await model(PerimeterEntity.name).findOne({ tenantId: 'tenant-a' }).lean();
    expect(row).toMatchObject({ totalIn: 37, totalOut: 11, is_mall_entry: true });
    expect(row!.totalIn - row!.totalOut).toBe(26);
    expect(await model(PerimeterEventEntity.name).countDocuments({})).toBe(48);
    expect(await connection.db!.collection(LEGACY_ANALYTICS_REPLAY_COLLECTION).countDocuments({ status: 'pending' })).toBe(48);
    await commit(a, meta(), '1000-49');
    expect(await model(PerimeterEntity.name).findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ totalIn: 38, totalOut: 11 });
  }, 30000);
  it('rolls back a partial database failure and safely redrives the original item', async () => {
    const owner = makeOwner(), events = model(PerimeterEventEntity.name);
    const fault = jest.spyOn(events, 'create').mockRejectedValueOnce(new Error('injected history failure') as never);
    try { await expect(commit(owner)).rejects.toThrow('injected history failure'); }
    finally { fault.mockRestore(); }
    expect(await model(PerimeterEntity.name).countDocuments({})).toBe(0);
    expect(await connection.db!.collection(LEGACY_ANALYTICS_REPLAY_COLLECTION).countDocuments({})).toBe(0);
    await commit(makeOwner()); await commit(makeOwner());
    expect(await model(PerimeterEntity.name).findOne({}).lean()).toMatchObject({ totalIn: 1, totalOut: 0 });
    await expect(commit(owner, meta(2))).rejects.toThrow(/immutable source conflict/);
  });
  it('isolates repeated IDs by tenant and dedupes stable upstream IDs across bridge redelivery', async () => {
    const owner = makeOwner(), stamps = ['publisher_id', 'worker-a', 'publisher_generation', 'generation-a',
      'source_stream', 'tenant:tenant-a:publisher:worker-a:footfall', 'source_message_id', '123-0'];
    await commit(owner, meta(), '1000-1', 'tenant-a', stamps);
    await commit(makeOwner(), meta(), '2000-1', 'tenant-a', stamps);
    await expect(commit(owner, meta(), '1000-1', 'tenant-b', stamps)).rejects.toThrow(/tenant scope conflicts/);
    const other = { ...meta(), tenant_id: 'tenant-b' }, otherStamps = [...stamps];
    otherStamps[5] = 'tenant:tenant-b:publisher:worker-a:footfall';
    await commit(owner, other, '1000-1', 'tenant-b', otherStamps);
    expect(await model(PerimeterEntity.name).findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ totalIn: 1 });
    expect(await model(PerimeterEntity.name).findOne({ tenantId: 'tenant-b' }).lean()).toMatchObject({ totalIn: 1 });
    const semantic = { ...meta(), data: [{ ...meta().data[0], sourceEventId: 'same-semantic-event' }] };
    await commit(owner, semantic, '3000-1', 'tenant-a', stamps);
    const laterStamp = [...stamps]; laterStamp[7] = '124-0';
    await commit(makeOwner(), semantic, '3000-2', 'tenant-a', laterStamp);
    expect(await model(PerimeterEntity.name).findOne({ tenantId: 'tenant-a' }).lean()).toMatchObject({ totalIn: 2 });
  });
  it('does not promote an internal passage from publisher flags or rewind current metadata', async () => {
    const owner = makeOwner(); await commit(owner, meta(3), '1000-1');
    await commit(owner, meta(1, 0, 'internal'), '1000-2');
    expect(await model(PerimeterEntity.name).findOne({ id: 'registry-a_finternal' }).lean()).toMatchObject({ is_mall_entry: false, category: 'common' });
    await owner.commitLegacyFootfall([], { ...meta(1), ts: 500 }, meta(1).data, { ...source, sourceMessageId: '1000-3' }, { ...scope, ts: 500 });
    expect(await model(PerimeterEntity.name).findOne({ id: 'registry-a_fdoor' }).lean()).toMatchObject({ totalIn: 4, lastUpdated: 1000 });
  });
  it('retains downstream intents through failed delivery and process recreation', async () => {
    await commit(makeOwner());
    const store = new LegacyAnalyticsReplayStore(connection), send = jest.fn().mockRejectedValueOnce(new Error('owner unavailable')).mockResolvedValue(undefined);
    expect(await store.drain(send, 1000)).toBe(false);
    expect(await new LegacyAnalyticsReplayStore(connection).drain(send, 7000)).toBe(true);
    expect(send.mock.calls[0][0]).toEqual(send.mock.calls[1][0]);
    expect(await connection.db!.collection(LEGACY_ANALYTICS_REPLAY_COLLECTION).countDocuments({ status: 'delivered' })).toBe(1);
    expect(await model(PerimeterEntity.name).findOne({}).lean()).toMatchObject({ totalIn: 1 });
  });
  it('persists a missing retained payload as incomplete and fences new additions across restart', async () => {
    await commit(makeOwner());
    await new LegacyAnalyticsReplayStore(connection).recordGap('tenant-a', 'analytics:footfall', '1000-2');
    const restarted = new LegacyAnalyticsReplayStore(connection);
    expect(await restarted.hasGap('tenant-a')).toBe(true);
    expect(await restarted.hasGap('tenant-b')).toBe(false);
    await commit(makeOwner());
    await expect(commit(makeOwner(), meta(), '1000-3')).rejects.toThrow(/coverage is incomplete/);
    expect(await model(PerimeterEntity.name).findOne({}).lean()).toMatchObject({ totalIn: 1 });
  });
});

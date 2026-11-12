import { createConnection, type Connection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { MeasurementWorkFenceSchema } from '../models/measurement-v2.model';
import * as fence from './measurement-tenant-fence';
import { LegacyAnalyticsReplayStore, LEGACY_ANALYTICS_REPLAY_COLLECTION } from './legacy-analytics-replay';

const uri = process.env.ANALYTICS_LEGACY_MONGO_URI;
(uri ? describe : describe.skip)('D3 tenant and gap transaction fences', () => {
  const dbName = `legacy_fence_${randomUUID().replaceAll('-', '')}`;
  let connection: Connection;
  const effect = (tenantId: string) => ({ tenantId, event: {}, ledger: [] });
  const accept = (tenantId: string, id: string, write = jest.fn(async () => effect(tenantId))) =>
    new LegacyAnalyticsReplayStore(connection).accept(tenantId, { id }, { id }, write);
  beforeAll(async () => {
    connection = await createConnection(uri!, { dbName }).asPromise();
    const hello = await connection.db!.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('D3 requires transactional Mongo');
    await connection.model('MeasurementWorkFence', MeasurementWorkFenceSchema).createIndexes();
    await connection.db!.createCollection(LEGACY_ANALYTICS_REPLAY_COLLECTION);
  });
  beforeEach(async () => {
    await connection.model('MeasurementWorkFence').deleteMany({});
    await connection.db!.collection(LEGACY_ANALYTICS_REPLAY_COLLECTION).deleteMany({});
  });
  afterAll(async () => {
    if (connection) {
      if (connection.name !== dbName || !/^legacy_fence_[a-f0-9]{32}$/.test(dbName)) throw new Error('Foreign fixture cleanup refused');
      await connection.dropDatabase(); await connection.close();
    }
  });
  it('serializes a gap against another session and preserves the other tenant', async () => {
    await accept('tenant-a', 'before-gap');
    let release!: () => void, entered!: () => void, second!: () => void;
    const held = new Promise<void>(resolve => { entered = resolve; });
    const resume = new Promise<void>(resolve => { release = resolve; });
    const competing = new Promise<void>(resolve => { second = resolve; });
    const original = fence.touchMeasurementTenant;
    let calls = 0;
    const spy = jest.spyOn(fence, 'touchMeasurementTenant').mockImplementation(async (...args) => {
      const n = ++calls;
      if (n === 2) second();
      await original(...args);
      if (n === 1) { entered(); await resume; }
    });
    try {
      const gap = new LegacyAnalyticsReplayStore(connection).recordGap('tenant-a', 'stream', '1-0');
      await held;
      const write = jest.fn(async () => effect('tenant-a'));
      const pending = accept('tenant-a', 'new', write);
      const rejected = expect(pending).rejects.toThrow('Legacy crossing coverage is incomplete');
      await competing; release(); await gap;
      await rejected;
      expect(write).not.toHaveBeenCalled();
      expect(await accept('tenant-b', 'new')).toBe('accepted');
      expect(await new LegacyAnalyticsReplayStore(connection).hasGap('tenant-a')).toBe(true);
    } finally { release(); spy.mockRestore(); }
  }, 30000);
  it('rejects purged duplicate, new event and gap while retaining active-tenant duplicate semantics', async () => {
    const write = jest.fn(async () => effect('tenant-a'));
    expect(await accept('tenant-a', 'original', write)).toBe('accepted');
    expect(await accept('tenant-a', 'original', write)).toBe('duplicate');
    expect(write).toHaveBeenCalledTimes(1);
    await fence.markMeasurementTenantPurged(connection, 'tenant-a');
    const restarted = new LegacyAnalyticsReplayStore(connection);
    await expect(restarted.accept('tenant-a', { id: 'original' }, { id: 'original' }, write)).rejects.toThrow('measurement_tenant_purged');
    await expect(accept('tenant-a', 'new', write)).rejects.toThrow('measurement_tenant_purged');
    await expect(restarted.recordGap('tenant-a', 'stream', '2-0')).rejects.toThrow('measurement_tenant_purged');
    expect(await accept('tenant-b', 'original')).toBe('accepted');
    expect(write).toHaveBeenCalledTimes(1);
  });
  it.each(['accept', 'gap'])('purge wins against a paused %s transaction', async operation => {
    let release!: () => void, entered!: () => void;
    const held = new Promise<void>(resolve => { entered = resolve; });
    const resume = new Promise<void>(resolve => { release = resolve; });
    const original = fence.touchMeasurementTenant;
    const spy = jest.spyOn(fence, 'touchMeasurementTenant').mockImplementation(async (...args) => {
      entered(); await resume; await original(...args);
    });
    try {
      const pending = operation === 'accept' ? accept('tenant-a', 'new') :
        new LegacyAnalyticsReplayStore(connection).recordGap('tenant-a', 'stream', '1-0');
      const rejected = expect(pending).rejects.toThrow('measurement_tenant_purged');
      await held; await fence.markMeasurementTenantPurged(connection, 'tenant-a'); release(); await rejected;
      expect(await connection.db!.collection(LEGACY_ANALYTICS_REPLAY_COLLECTION).countDocuments({tenantId: 'tenant-a'})).toBe(0);
    } finally { release(); spy.mockRestore(); }
  }, 30000);
});

import { randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import { HistoricalSessionEntity, HistoricalSessionSchema } from './historical-session.model';
import { HistoricalSourceEntity, HistoricalSourceSchema } from './historical-source.model';
import { HistoricalSessionStore } from './historical-session.store';
import { HistoricalSessionService, type HistoricalSourceAuthority } from './historical-session.service';
import { RecordingSiteWriteBarrierEntity, RecordingSiteWriteBarrierSchema } from '../models/recording-site-write-barrier.model';
import { RecordingSiteWriteBarrierService } from '../services/recording-site-write-barrier.service';
import type { HistoricalSourceCapability } from '@veyviz/contracts/dist/recording-historical-session';

const uri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
(uri ? describe : describe.skip)('historical sessions with real owner Mongo transactions', () => {
  jest.setTimeout(30_000);
  async function fixture() {
    const connection = await createConnection(uri!, { dbName: `recording_historical_${randomUUID().replaceAll('-', '')}` }).asPromise();
    const model = connection.model(HistoricalSessionEntity.name, HistoricalSessionSchema);
    const sources = connection.model(HistoricalSourceEntity.name, HistoricalSourceSchema);
    const barrierModel = connection.model(RecordingSiteWriteBarrierEntity.name, RecordingSiteWriteBarrierSchema);
    await Promise.all([model.init(), sources.init(), barrierModel.init()]);
    const authorizer = { assertPurgeAllowed: jest.fn(async () => undefined), assertTenantWriteAllowed: jest.fn(async () => undefined) };
    const barriers = new RecordingSiteWriteBarrierService(barrierModel, authorizer as never);
    const now = Date.now(), boot = randomUUID();
    const capability: HistoricalSourceCapability = { protocol: 'recording-historical-v1', binding: { tenantId: 'tenant', connectorId: 'connector', agentId: 'agent', connectorBootId: boot, cameraResourceId: 'canonical', cameraId: 'camera', sourceId: 'source', sourceVersion: 'v1', recorderId: 'recorder', channelId: '101' }, buildId: 'build', revision: 1, observedAt: now, expiresAt: now + 30000, available: true, from: now - 60000, to: now, maxRangeMs: 60000, maxSessions: 1, seek: true, pause: false, maxPauseMs: 0, rates: [1], codecs: ['h264'], routes: ['direct', 'turn'], livePriority: true };
    const principal = { tenantId: 'tenant', subject: 'person', principalType: 'user', principalIds: ['person'] };
    const request = { cameraResourceId: 'canonical', sourceId: 'source', sourceVersion: 'v1', from: capability.from, to: capability.to, idempotencyKey: randomUUID(), acceptedCodecs: ['h264'] };
    const authority: HistoricalSourceAuthority = {
      readCapability: async () => capability,
      verifyAcknowledgement: async proof => { if (proof !== 'enrolled-fixture') throw new Error('source denied'); },
      withActiveSource: (_binding, write) => barriers.withActiveWrite('tenant', 'site', write),
      purgeSources: async tenantId => (await sources.deleteMany({ tenantId }).exec()).deletedCount,
    };
    const store = new HistoricalSessionStore(model);
    const service = new HistoricalSessionService(store, authority, undefined, authorizer as never);
    return { connection, model, sources, authorizer, barriers, store, service, principal, request, capability, authority, now };
  }
  it('serializes concurrent idempotent opens through the unique connector slot and survives a cold owner', async () => {
    const f = await fixture();
    try {
      const [a, b] = await Promise.all([f.service.open(f.principal, f.request, f.now), f.service.open(f.principal, f.request, f.now)]);
      expect(a.sessionId).toBe(b.sessionId);
      expect(await f.model.countDocuments({ tenantId: 'tenant', capacityLeaseActive: true }).exec()).toBe(1);
      const cold = new HistoricalSessionService(new HistoricalSessionStore(f.model), f.authority, undefined, f.authorizer as never);
      expect(await cold.read(f.principal, a.sessionId, f.now)).toMatchObject({ sessionId: a.sessionId, state: 'opening' });
      await expect(cold.open(f.principal, { ...f.request, idempotencyKey: randomUUID() }, f.now)).rejects.toMatchObject({ status: 503 });
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });
  it('keeps physical cleanup intent and slot on cold-owner expiry; only acknowledged closure permits source purge', async () => {
    const f = await fixture();
    try {
      await f.sources.create({ tenantId: 'tenant', cameraResourceId: 'canonical', sourceId: 'source', connectorId: 'connector', observedAt: f.now, expiresAt: new Date(f.now + 30000), capability: f.capability, sourceProof: 'enrolled-fixture' });
      const opened = await f.service.open(f.principal, f.request, f.now);
      await f.barriers.beginTenantPurge('tenant', 'purge');
      await expect(f.service.purgeTenant('tenant', 'purge')).rejects.toMatchObject({ status: 409 });
      const cold = new HistoricalSessionStore(f.model), row = await cold.find('tenant', opened.sessionId);
      expect(row).toMatchObject({ state: 'closing', capacityLeaseActive: true });
      expect(await f.sources.countDocuments({ tenantId: 'tenant' }).exec()).toBe(1);
      await f.service.acknowledge('enrolled-fixture', { sessionId: row!.id, commandId: row!.command.commandId, revision: row!.command.revision, binding: row!.command.binding, state: 'closed', readerClosed: true, reason: 'none' });
      await expect(f.service.purgeTenant('tenant', 'purge')).resolves.toEqual({ sessions: 1, sources: 1 });
      expect(await f.model.countDocuments({ tenantId: 'tenant' }).exec()).toBe(0);
      expect(f.authorizer.assertPurgeAllowed).toHaveBeenCalledWith('tenant', 'purge');
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });
  it('cannot commit a new historical session after archive or tenant purge wins the shared write fence', async () => {
    const f = await fixture();
    try {
      await f.barriers.archive('tenant', 'site');
      await expect(f.service.open(f.principal, f.request, f.now)).rejects.toMatchObject({ status: 403 });
      expect(await f.model.countDocuments().exec()).toBe(0);
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });
  it('allows only one concurrent revision update and persists field removal rather than undefined stale pause state', async () => {
    const f = await fixture();
    try {
      const opened = await f.service.open(f.principal, f.request, f.now), row = (await f.store.find('tenant', opened.sessionId))!;
      const [a, b] = await Promise.all([f.store.compareAndSet(row, { pausedAt: new Date(f.now) }, f.now), f.store.compareAndSet(row, { state: 'closing' }, f.now)]);
      expect([a, b].filter(Boolean)).toHaveLength(1);
      const current = (await f.store.find('tenant', opened.sessionId))!;
      await f.store.compareAndSet(current, { pausedAt: undefined }, f.now);
      expect(await f.store.find('tenant', opened.sessionId)).not.toHaveProperty('pausedAt');
    } finally { await f.connection.dropDatabase(); await f.connection.close(); }
  });
});

import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import * as projectionModels from '../models/incident-projection.model';
import { ReportGenerationRequestEntity, ReportGenerationRequestSchema } from '../models/report-generation-request.model';
import { ReportGenerationRequestsService } from './report-generation-requests.service';
import { ReportIncidentProjectionService } from './report-incident-projection.service';
import { ReportGenerationWorker } from './report-generation.worker';

const uri = process.env.REPORTS_INTEGRATION_MONGO_URI;
const integration = uri ? describe : describe.skip;
integration('Reports generation queue against job-owned Mongo', () => {
  it('preserves atomic admissions, scope, fairness, leases and fixed cuts', async () => {
    const endpoint = new URL(uri!);
    if (endpoint.protocol !== 'mongodb:' || endpoint.hostname !== '127.0.0.1' || endpoint.host.includes(',')) {
      throw new Error('Reports Mongo integration requires a job-owned loopback fixture');
    }
    const dbName = `reports_e2_test_${randomUUID().replaceAll('-', '')}`;
    const connection = await mongoose.createConnection(uri!, { dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
    try {
      const model = (name: keyof typeof projectionModels, schema: keyof typeof projectionModels) =>
        connection.model((projectionModels[name] as { name: string }).name, projectionModels[schema] as mongoose.Schema);
      const cursor = model('ReportIncidentProjectionCursorEntity', 'ReportIncidentProjectionCursorSchema');
      const detections = model('ReportIncidentDetectionEntity', 'ReportIncidentDetectionSchema');
      const mutations = model('ReportIncidentMutationEntity', 'ReportIncidentMutationSchema');
      const buckets = model('ReportIncidentTimeBucketEntity', 'ReportIncidentTimeBucketSchema');
      const bucketCursors = model('ReportIncidentTimeBucketCursorEntity', 'ReportIncidentTimeBucketCursorSchema');
      const requests = connection.model(ReportGenerationRequestEntity.name, ReportGenerationRequestSchema);
      const projection = new ReportIncidentProjectionService(cursor as never, detections as never, mutations as never, buckets as never, bucketCursors as never);
      const queue = new ReportGenerationRequestsService(requests as never, projection);
      await projection.onModuleInit(); await requests.createIndexes();
      const input = (tenantId: string, reportRunId: string, targetRevision = 7) => ({ tenantId, reportRunId, actorId: 'actor-a',
        scope: { siteId: 'site-a', cameraIds: ['registry-a'], cameraAliases: [{ registryId: 'registry-a', aliases: ['camera-a'] }],
          tenantWideAuthority: false, from: 0, to: 10_000, timezone: 'UTC' }, targetRevision,
        locale: 'en' as const, generatedAt: '2026-01-01T00:00:00.000Z', deadlineAt: '2099-01-01T00:00:00.000Z' });
      const seedProjection = async (tenantId: string) => {
        await cursor.create({ tenantId, generationId: 'gen-1', ownerRevision: 7, baselineRevision: 4, baselineComplete: true,
          resetRequired: false, snapshotCapturedAt: '2026-01-01T00:00:00.000Z', sourceContractVersion: 'alerts.incidents.changes.page.v2' });
        await detections.create({ tenantId, generationId: 'gen-1', sourceEventId: 'event-a', incidentId: 'incident-a',
          occurredAt: 1000, cameraId: 'camera-a', siteId: 'site-a', type: 'queue', severity: 'high' });
      };
      await seedProjection('tenant-a');
      const before = await cursor.findOne({ tenantId: 'tenant-a' }).lean();
      const originalRefresh = projection.requestRefresh.bind(projection);
      const failure = jest.spyOn(projection, 'requestRefresh').mockImplementationOnce(async (tenant, session) => {
        await originalRefresh(tenant, session); throw new Error('injected transaction failure');
      });
      await expect(queue.enqueueInteractive(input('tenant-a', 'rollback'))).rejects.toThrow('injected transaction failure');
      failure.mockRestore();
      expect(await requests.findOne({ tenantId: 'tenant-a', reportRunId: 'rollback' })).toBeNull();
      expect(await cursor.findOne({ tenantId: 'tenant-a' }).lean()).toEqual(before);

      const [first, replay] = await Promise.all([queue.enqueueInteractive(input('tenant-a', 'run-a')), queue.enqueueInteractive(input('tenant-a', 'run-a'))]);
      expect([first.created, replay.created].filter(Boolean)).toHaveLength(1);
      expect(await requests.countDocuments({ tenantId: 'tenant-a', reportRunId: 'run-a' })).toBe(1);
      expect((await cursor.findOne({ tenantId: 'tenant-a' }).lean() as any).refreshVersion).toBe(1);
      const lostAck = await queue.enqueueInteractive({ ...input('tenant-a', 'run-a'), generatedAt: '2026-01-02T00:00:00.000Z' });
      expect(lostAck.created).toBe(false); expect((lostAck.row.request as any).generatedAt).toBe(input('tenant-a', 'run-a').generatedAt);
      const claim = await queue.claim(); expect(claim?.reportRunId).toBe('run-a');
      expect(await queue.capture(claim!)).toBe('captured');
      const frozen = await queue.read('tenant-a', 'run-a', 'actor-a');
      await detections.updateOne({ tenantId: 'tenant-a', sourceEventId: 'event-a' }, { $set: { incidentId: 'changed-incident' } });
      await cursor.updateOne({ tenantId: 'tenant-a' }, { $set: { ownerRevision: 8 } });
      expect((await queue.read('tenant-a', 'run-a', 'actor-a')).incidentCut).toEqual(frozen.incidentCut);
      expect((frozen.incidentCut as any).events[0].incidentId).toBe('incident-a');
      await queue.enqueueInteractive(input('tenant-a', 'missed'));
      const missed = await queue.claim(); expect(missed?.reportRunId).toBe('missed');
      expect(await queue.capture(missed!)).toBe('watermark_unavailable');

      await requests.updateOne({ tenantId: 'tenant-a', reportRunId: 'run-a' }, { $set: { nextAttemptAt: new Date(0) } });
      const [one, two] = await Promise.all([queue.claimCaptured(), queue.claimCaptured()]);
      const claimed = [one, two].filter(Boolean); expect(claimed).toHaveLength(1);
      const stale = claimed[0]!;
      await requests.updateOne({ tenantId: 'tenant-a', reportRunId: 'run-a' },
        { $set: { leaseUntil: new Date(Date.now() - 1), nextAttemptAt: new Date(Date.now() - 1) } });
      const replacement = await queue.claimCaptured();
      expect(replacement?.leaseToken).not.toBe(stale.leaseToken);
      await expect(queue.finishAssembly(stale, true)).rejects.toThrow('claim_lost');
      await queue.finishAssembly(replacement!, false);

      await seedProjection('tenant-b');
      await queue.enqueueInteractive(input('tenant-b', 'run-b'));
      await requests.updateOne({ tenantId: 'tenant-a', reportRunId: 'run-a' }, { $set: { nextAttemptAt: new Date(0), leaseUntil: new Date(0) } });
      const denied = { authorize: jest.fn(async () => { throw new Error('current authority denied'); }) };
      const worker = new ReportGenerationWorker(queue, {} as never, {} as never, denied as never);
      await expect(worker.processOnce()).rejects.toThrow('current authority denied');
      const next = await queue.claimCaptured();
      expect(next?.tenantId).toBe('tenant-b');
      await queue.releaseWaiting(next!);

      await cursor.create({ tenantId: 'tenant-quota', ownerRevision: 0, baselineRevision: 0, baselineComplete: false, resetRequired: false });
      const base = input('tenant-quota', 'seed');
      await requests.insertMany(Array.from({ length: 99 }, (_, i) => ({ tenantId: base.tenantId, reportRunId: `seed-${i}`,
        actorId: base.actorId, requestHash: `seed-${i}`, request: base, state: 'waiting', deadlineAt: new Date(base.deadlineAt) })));
      const quota = await Promise.allSettled([queue.enqueueInteractive(input('tenant-quota', 'q1')), queue.enqueueInteractive(input('tenant-quota', 'q2'))]);
      expect(quota.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(quota.filter(result => result.status === 'rejected')).toHaveLength(1);
      expect(await requests.countDocuments({ tenantId: 'tenant-quota', state: { $in: ['waiting', 'captured'] } })).toBe(100);
      expect((await queue.enqueueInteractive(input('other-tenant', 'independent'))).created).toBe(true);
    } finally { await connection.close(); }
  }, 60_000);
});

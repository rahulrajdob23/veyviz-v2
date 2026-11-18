import { randomUUID } from 'node:crypto';
import { createConnection, type FilterQuery, Types } from 'mongoose';
import { CatalogSourceRequestSchema } from '@veyviz/contracts/dist/recording-catalog';
import { ALERT_CLIP_CANDIDATE_INDEX, AlertEntity, AlertSchema } from '../../models/alert.model';
import { AlertsRecordingCatalogService } from './recording-catalog.service';

const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;

type QueryPlan = { queryPlanner: { winningPlan: unknown }; executionStats: { totalDocsExamined: number } };
function expectPartialIndex(plan: QueryPlan & { stages?: { $cursor?: QueryPlan }[] }) {
  const { queryPlanner, executionStats } = plan.stages?.find(stage => stage.$cursor)?.$cursor ?? plan;
  expect(JSON.stringify(queryPlanner.winningPlan)).toContain(ALERT_CLIP_CANDIDATE_INDEX);
  expect(executionStats.totalDocsExamined).toBeLessThan(30);
}

(uri ? it : it.skip)('plans retained clips and exact counts using the partial index under real scoped Mongo pagination', async () => {
  const connection = await createConnection(uri!, { dbName: `veyviz_alerts_catalog_${randomUUID().replaceAll('-', '')}`, autoIndex: false }).asPromise();
  try {
    const alerts = connection.model(AlertEntity.name, AlertSchema);
    await alerts.createIndexes();
    const row = (id: string, ts: number, values = {}) => ({
      _id: new Types.ObjectId(), id, dedupeKey: id, tenantId: 'tenant-a', cameraId: 'camera-a', siteId: 'site-a',
      type: 'test-event', severity: 'high', status: 'new', ts, ...values,
    });
    const bucket = 'test-bucket', key = 'test-object.mp4', url = 'https://example.invalid/test.mp4';
    const variants = [
      { alertRecordingBucket: bucket, alertRecordingObjectKey: key },
      { alertRecordingUrl: url },
      { payload: { alertRecordingBucket: bucket, alertRecordingObjectKey: key } },
      { alertRecordingBucket: bucket, payload: { alertRecordingObjectKey: key } },
      { alertRecordingObjectKey: key, payload: { alertRecordingBucket: bucket } },
      { payload: { alertRecordingUrl: url } },
      { alertRecordingStoredObject: { owner: 'alerts', tenantId: 'tenant-a', cameraId: 'camera-a',
        provider: 'gcs', bucketName: bucket, objectKey: 'tenants/tenant-a/alerts/clip-6/test.mp4', version: '7' },
      alertRecordingContentType: 'video/mp4', alertRecordingSizeBytes: 12 },
    ];
    await alerts.collection.insertMany([
      ...Array.from({ length: 6000 }, (_, i) => row(`event-${i}`, 1_000 + i, {
        cameraId: i % 2 ? 'camera-b' : 'camera-a', payload: { summary: 'non-media event' },
      })),
      ...variants.map((media, i) => row(`clip-${i}`, i < 2 ? 90 : 90 - i, media)),
      row('other-site', 101, { siteId: 'site-b', alertRecordingUrl: url }),
      row('other-camera', 103, { cameraId: 'camera-c', alertRecordingUrl: url }),
      row('other-tenant', 104, { tenantId: 'tenant-b', alertRecordingUrl: url }),
      row('empty-url', 105, { alertRecordingUrl: '' }),
      row('empty-mixed-ref', 106, { alertRecordingBucket: bucket, payload: { alertRecordingObjectKey: '' } }),
      row('half-ref', 107, { alertRecordingBucket: bucket }),
      row('wrong-type', 108, { alertRecordingUrl: 7 }),
    ]);
    const service = new AlertsRecordingCatalogService(alerts);
    const find = jest.spyOn(alerts, 'find'), count = jest.spyOn(alerts, 'countDocuments');
    const request = {
      tenantId: 'tenant-a', internalToken: 'test', take: 5,
      authority: { principalId: 'test-user', recordingCameraIds: ['camera-c'], alertCameraIds: ['camera-a', 'camera-b'], exportCameraIds: [], deleteCameraIds: [] },
    };
    const all = await service.clips(CatalogSourceRequestSchema.parse({ ...request, query: { kind: 'event_clip' }, after: null, take: 10 }));
    expect(all.total).toBe(8);
    expect(all.data.map(row => row.item.sourceId)).toEqual(['other-site', ...variants.map((_, i) => `clip-${i}`)]);
    const query = { kind: 'event_clip', siteId: 'site-a' };
    const first = await service.clips(CatalogSourceRequestSchema.parse({ ...request, query, after: null }));
    expect(first.total).toBe(7);
    expect(first.data.map(row => row.item.sourceId)).toEqual(['clip-0', 'clip-1', 'clip-2', 'clip-3', 'clip-4']);
    const second = await service.clips(CatalogSourceRequestSchema.parse({ ...request, query, after: first.data[1].key }));
    expect(second.total).toBe(7);
    expect(second.data.map(row => row.item.sourceId)).toEqual(['clip-2', 'clip-3', 'clip-4', 'clip-5', 'clip-6']);
    expect(all.data.every(row => row.item.media.playback)).toBe(true);

    const executed = (result: { type: string; value: { getFilter: () => FilterQuery<AlertEntity>; getOptions: () => { hint?: unknown } } | undefined }) => {
      if (result.type !== 'return' || !result.value) throw new Error('Expected a returned catalog query');
      return { filter: result.value.getFilter(), hint: result.value.getOptions().hint };
    };
    const listQueries = find.mock.results.map(executed), countQueries = count.mock.results.map(executed);
    for (const { filter, hint } of listQueries) {
      expect(hint).toBe(ALERT_CLIP_CANDIDATE_INDEX);
      const plan = await alerts.find(filter).sort({ ts: -1, _id: 1 }).limit(5).hint(ALERT_CLIP_CANDIDATE_INDEX).explain('executionStats');
      expectPartialIndex(plan as unknown as QueryPlan);
    }
    for (const { filter, hint } of countQueries) {
      expect(hint).toBe(ALERT_CLIP_CANDIDATE_INDEX);
      const plan = await alerts.collection.aggregate([{ $match: filter }, { $group: { _id: null, n: { $sum: 1 } } }], { hint: ALERT_CLIP_CANDIDATE_INDEX }).explain('executionStats');
      expectPartialIndex(plan as unknown as QueryPlan);
    }
  } finally {
    try { await connection.dropDatabase(); } finally { await connection.close(); }
  }
}, 60_000);

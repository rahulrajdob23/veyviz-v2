import { randomUUID } from 'node:crypto';
import { createConnection, type InsertManyOptions } from 'mongoose';
import {
  ReportIncidentProjectionCursorEntity, ReportIncidentProjectionCursorSchema,
  ReportIncidentDetectionEntity, ReportIncidentDetectionSchema,
  ReportIncidentMutationEntity, ReportIncidentMutationSchema,
  ReportIncidentTimeBucketEntity, ReportIncidentTimeBucketSchema,
  ReportIncidentTimeBucketCursorEntity, ReportIncidentTimeBucketCursorSchema,
} from '../models/incident-projection.model';
import { ReportIncidentProjectionService, type ReportIncidentOwnerReader } from './report-incident-projection.service';

const mongoUri = process.env.REPORTS_INTEGRATION_MONGO_URI;

(mongoUri ? it : it.skip)('real Mongo publishes complete bounded generations, preserves failed staging and snapshot readers, and rejects stale publication', async () => {
  const connection = await createConnection(mongoUri!, { dbName: 'veyviz_reports_incident_test' }).asPromise();
  const cursor = connection.model(ReportIncidentProjectionCursorEntity.name, ReportIncidentProjectionCursorSchema);
  const detection = connection.model(ReportIncidentDetectionEntity.name, ReportIncidentDetectionSchema);
  const mutation = connection.model(ReportIncidentMutationEntity.name, ReportIncidentMutationSchema);
  const bucket = connection.model(ReportIncidentTimeBucketEntity.name, ReportIncidentTimeBucketSchema);
  const bucketCursor = connection.model(ReportIncidentTimeBucketCursorEntity.name, ReportIncidentTimeBucketCursorSchema);
  const tenantId = `batch-${randomUUID()}`;
  const readRows = () => Promise.all([
    cursor.find({ tenantId }).lean().exec(), detection.find({ tenantId }).lean().exec(),
    mutation.find({ tenantId }).lean().exec(), bucket.find({ tenantId }).lean().exec(),
    bucketCursor.find({ tenantId }).lean().exec(),
  ]);
  const service = new ReportIncidentProjectionService(cursor, detection, mutation, bucket, bucketCursor);
  try {
    await service.onModuleInit();
    const generationId = 'retained';
    await cursor.create({ tenantId, generationId, ownerRevision: 1, baselineRevision: 1, baselineComplete: true,
      resetRequired: false, sourceContractVersion: 'alerts.incidents.changes.page.v2' });
    const facts = { sourceEventId: 'retained', incidentId: 'retained-incident', occurredAt: 1,
      cameraId: 'camera', type: 'queue', severity: 'high' };
    await detection.create({ tenantId, generationId, ...facts });
    await mutation.create({ tenantId, generationId, eventId: 'retained-mutation', revision: 1 });
    await bucket.create({ tenantId, generationId, bucketGenerationId: 'retained-buckets', siteId: 'site', cameraId: 'camera', dimensions: {},
      dimensionsKey: '{}', timezone: 'UTC', period: 'hour', from: 0, to: 3_600_000,
      metric: 'grouped_incidents', incidentId: 'retained-incident',
      sourceContractVersion: 'alerts.incidents.changes.page.v2', detectionCount: 1 });
    await bucketCursor.create({ tenantId, generationId, bucketGenerationId: 'retained-buckets', timezone: 'UTC', sourceRevision: 1,
      sourceContractVersion: 'alerts.incidents.changes.page.v2' });
    const retained = await readRows();
    const legacyCursor = connection.collection('report_incident_projection_cursors');
    const legacyDetection = connection.collection('report_incident_detections');
    await legacyCursor.insertOne({ tenantId, ownerRevision: 73, baselineComplete: true });
    await legacyDetection.insertOne({ tenantId, ...facts });
    const rollbackState = await Promise.all([legacyCursor.find({ tenantId }).toArray(), legacyDetection.find({ tenantId }).toArray()]);
    const originalInsert = detection.insertMany.bind(detection);
    // Jest selects Mongoose's final generic overload; narrow the spy facade only.
    const detectionTarget = detection as unknown as {
      insertMany: (documents: unknown, options?: InsertManyOptions) => Promise<unknown>;
    };
    const insert = jest.spyOn(detectionTarget, 'insertMany')
      .mockImplementationOnce((documents, options) => originalInsert(documents as ReportIncidentDetectionEntity[], options ?? {}))
      .mockRejectedValueOnce(new Error('controlled second batch failure'));
    const detections = Array.from({ length: 16_989 }, (_, index) => ({ ...facts,
      sourceEventId: `replacement-${index}`, incidentId: `replacement-incident-${index}` }));
    const owner: ReportIncidentOwnerReader = { readPage: jest.fn(), readSnapshot: async () => ({
      sourceContractVersion: 'alerts.incidents.changes.page.v2', tenantId, throughRevision: 16_989,
      capturedAt: new Date().toISOString(), detections, totalAlerts: 16_989,
      baselineComplete: true, overflow: false, resetRequired: false,
    }) };
    try {
      const recovery = service as unknown as { recoverFromSnapshot: (tenant: string, reader: ReportIncidentOwnerReader) => Promise<boolean> };
      await expect(recovery.recoverFromSnapshot(tenantId, owner)).rejects.toThrow('controlled second batch failure');
      expect(insert).toHaveBeenCalledTimes(2);
      expect(await readRows()).toEqual(retained);
    } finally { insert.mockRestore(); }
    const recovery = service as unknown as {
      recoverFromSnapshot: (tenant: string, reader: ReportIncidentOwnerReader) => Promise<boolean>;
      ensureTimezoneBuckets: (tenant: string, timezone: string) => Promise<void>;
    };
    // An independent reader pins the old published cursor BEFORE new publication and cleanup.
    const oldReader = await connection.startSession();
    oldReader.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    try {
      expect((await cursor.findOne({ tenantId }).session(oldReader).lean().exec())?.generationId).toBe(generationId);
      expect(await recovery.recoverFromSnapshot(tenantId, owner)).toBe(true);
      expect(await detection.countDocuments({ tenantId })).toBe(16_989);
      expect(await detection.countDocuments({ tenantId, generationId })).toBe(0);
      expect(await detection.find({ tenantId, generationId }).session(oldReader).lean().exec()).toEqual(retained[1]);
      expect(await bucket.find({ tenantId, generationId }).session(oldReader).lean().exec()).toEqual(retained[3]);
      expect(await bucketCursor.find({ tenantId, generationId }).session(oldReader).lean().exec()).toEqual(retained[4]);
      await oldReader.commitTransaction();
    } finally {
      if (oldReader.inTransaction()) await oldReader.abortTransaction();
      await oldReader.endSession();
    }
    const publishedGenerationId = (await cursor.findOne({ tenantId }).lean().exec())!.generationId!;
    await bucket.create({ tenantId, generationId: publishedGenerationId, bucketGenerationId: 'old-buckets', siteId: 'site', cameraId: 'camera', dimensions: {},
      dimensionsKey: '{}', timezone: 'UTC', period: 'hour', from: 0, to: 3_600_000,
      metric: 'grouped_incidents', incidentId: 'retained-incident',
      sourceContractVersion: 'alerts.incidents.changes.page.v2', detectionCount: 1 });
    await bucketCursor.create({ tenantId, generationId: publishedGenerationId, bucketGenerationId: 'old-buckets',
      timezone: 'UTC', sourceRevision: -1, sourceContractVersion: 'alerts.incidents.changes.page.v2' });
    const beforeBuckets = await readRows();
    const originalBuckets = bucket.insertMany.bind(bucket);
    const bucketTarget = bucket as unknown as {
      insertMany: (documents: unknown, options?: InsertManyOptions) => Promise<unknown>;
    };
    const bucketInsert = jest.spyOn(bucketTarget, 'insertMany')
      .mockImplementationOnce((documents, options) => originalBuckets(documents as ReportIncidentTimeBucketEntity[], options ?? {}))
      .mockRejectedValueOnce(new Error('controlled second bucket batch failure'));
    try {
      await expect(recovery.ensureTimezoneBuckets(tenantId, 'UTC')).rejects.toThrow('controlled second bucket batch failure');
      expect(bucketInsert).toHaveBeenCalledTimes(2);
      expect(await readRows()).toEqual(beforeBuckets);
    } finally { bucketInsert.mockRestore(); }
    const bucketReader = await connection.startSession();
    bucketReader.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    try {
      expect((await bucketCursor.findOne({ tenantId }).session(bucketReader).lean().exec())?.bucketGenerationId).toBe('old-buckets');
      await recovery.ensureTimezoneBuckets(tenantId, 'UTC');
      expect(await bucket.countDocuments({ tenantId, bucketGenerationId: 'old-buckets' })).toBe(0);
      expect(await bucket.find({ tenantId, bucketGenerationId: 'old-buckets' }).session(bucketReader).lean().exec()).toEqual(beforeBuckets[3]);
      await bucketReader.commitTransaction();
    } finally {
      if (bucketReader.inTransaction()) await bucketReader.abortTransaction();
      await bucketReader.endSession();
    }
    const scope = { tenantId, siteId: 'all', cameraIds: ['camera'], from: 0, to: 3_600_000, timezone: 'UTC' };
    const published = service as unknown as { readProjection: (input: typeof scope) => Promise<{ events: unknown[]; bucketRows: unknown[]; ownerRevision: number; bucketRevision: number }> };
    expect(await published.readProjection(scope)).toMatchObject({ ownerRevision: 16_989, bucketRevision: 16_989 });
    expect((await published.readProjection(scope)).events).toHaveLength(16_989);
    expect((await published.readProjection(scope)).bucketRows).toHaveLength(33_978);
    expect(await bucket.countDocuments({ tenantId, bucketGenerationId: 'old-buckets' })).toBe(0);

    // A revision advanced while staging must keep its published pointer and reject stale data.
    const write = jest.spyOn(detectionTarget, 'insertMany').mockImplementationOnce(async (documents, options) => {
      const result = await originalInsert(documents as ReportIncidentDetectionEntity[], options ?? {});
      await cursor.updateOne({ tenantId }, { $inc: { ownerRevision: 1 } });
      return result;
    });
    try {
      expect(await recovery.recoverFromSnapshot(tenantId, owner)).toBe(false);
      expect((await cursor.findOne({ tenantId }).lean().exec())!.generationId).toBe(publishedGenerationId);
      expect(await detection.countDocuments({ tenantId })).toBe(16_989);
    } finally { write.mockRestore(); }
    const fullDetections = Array.from({ length: 46_300 }, (_, index) => ({ ...facts,
      sourceEventId: `full-${index}`, incidentId: `full-incident-${index % 20}` }));
    const fullOwner: ReportIncidentOwnerReader = {
      readSnapshot: async () => ({ sourceContractVersion: 'alerts.incidents.changes.page.v2', tenantId,
        throughRevision: 46_300, capturedAt: new Date().toISOString(), detections: fullDetections,
        totalAlerts: 46_300, baselineComplete: true, overflow: false, resetRequired: false }),
      readPage: async () => ({ sourceContractVersion: 'alerts.incidents.changes.page.v2', events: [],
        afterRevision: 46_300, nextCursor: 46_300, highWatermark: 46_300,
        retainedFromRevision: 1, hasMore: false, resetRequired: false }),
    };
    await cursor.updateOne({ tenantId }, { $set: { resetRequired: true } });
    const fullFacts = await service.readFacts(scope, new Date().toISOString(), fullOwner);
    expect(fullFacts).toMatchObject({ total: 20, detectionTotal: 46_300, completeness: 'complete',
      journalCursor: { throughRevision: 46_300 }, hourly: [{ incidentCount: 20, detectionCount: 46_300 }] });
    expect(await detection.countDocuments({ tenantId })).toBe(46_300);
    expect(await Promise.all([legacyCursor.find({ tenantId }).toArray(), legacyDetection.find({ tenantId }).toArray()])).toEqual(rollbackState);
  } finally {
    await Promise.all([cursor.deleteMany({ tenantId }).exec(), detection.deleteMany({ tenantId }).exec(),
      mutation.deleteMany({ tenantId }).exec(), bucket.deleteMany({ tenantId }).exec(),
      bucketCursor.deleteMany({ tenantId }).exec()]);
    await connection.collection('report_incident_projection_cursors').deleteMany({ tenantId });
    await connection.collection('report_incident_detections').deleteMany({ tenantId });
    await connection.close();
  }
}, 180_000);

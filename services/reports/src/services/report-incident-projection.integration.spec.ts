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

(mongoUri ? it : it.skip)('real Mongo rolls back detection and bucket replacements when a second bounded batch fails', async () => {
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
    await cursor.create({ tenantId, ownerRevision: 1, baselineRevision: 1, baselineComplete: true,
      resetRequired: true, sourceContractVersion: 'alerts.incidents.changes.page.v2' });
    const facts = { sourceEventId: 'retained', incidentId: 'retained-incident', occurredAt: 1,
      cameraId: 'camera', type: 'queue', severity: 'high' };
    await detection.create({ tenantId, ...facts });
    await mutation.create({ tenantId, eventId: 'retained-mutation', revision: 1 });
    await bucket.create({ tenantId, siteId: 'site', cameraId: 'camera', dimensions: {},
      dimensionsKey: '{}', timezone: 'UTC', period: 'hour', from: 0, to: 3_600_000,
      metric: 'grouped_incidents', incidentId: 'retained-incident',
      sourceContractVersion: 'alerts.incidents.changes.page.v2', detectionCount: 1 });
    await bucketCursor.create({ tenantId, timezone: 'UTC', sourceRevision: 1,
      sourceContractVersion: 'alerts.incidents.changes.page.v2' });
    const retained = await readRows();
    const originalInsert = detection.insertMany.bind(detection);
    // Jest selects Mongoose's final generic overload; narrow the spy facade only.
    const detectionTarget = detection as unknown as {
      insertMany: (documents: unknown, options?: InsertManyOptions) => Promise<unknown>;
    };
    const insert = jest.spyOn(detectionTarget, 'insertMany')
      .mockImplementationOnce((documents, options) => originalInsert(documents as ReportIncidentDetectionEntity[], options ?? {}))
      .mockRejectedValueOnce(new Error('controlled second batch failure'));
    const detections = Array.from({ length: 251 }, (_, index) => ({ ...facts,
      sourceEventId: `replacement-${index}`, incidentId: `replacement-incident-${index}` }));
    const owner: ReportIncidentOwnerReader = { readPage: jest.fn(), readSnapshot: async () => ({
      sourceContractVersion: 'alerts.incidents.changes.page.v2', tenantId, throughRevision: 251,
      capturedAt: new Date().toISOString(), detections, totalAlerts: 251,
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
    await recovery.recoverFromSnapshot(tenantId, owner);
    await bucket.create({ tenantId, siteId: 'site', cameraId: 'camera', dimensions: {},
      dimensionsKey: '{}', timezone: 'UTC', period: 'hour', from: 0, to: 3_600_000,
      metric: 'grouped_incidents', incidentId: 'retained-incident',
      sourceContractVersion: 'alerts.incidents.changes.page.v2', detectionCount: 1 });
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
  } finally {
    await Promise.all([cursor.deleteMany({ tenantId }).exec(), detection.deleteMany({ tenantId }).exec(),
      mutation.deleteMany({ tenantId }).exec(), bucket.deleteMany({ tenantId }).exec(),
      bucketCursor.deleteMany({ tenantId }).exec()]);
    await connection.close();
  }
}, 30_000);

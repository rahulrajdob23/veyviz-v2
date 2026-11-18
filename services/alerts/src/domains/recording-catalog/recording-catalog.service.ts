import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  CatalogAlertEventsRequestSchema, CatalogAlertReadRequestSchema, CatalogRecordingFrameSchema, CatalogSourceRequestSchema,
  type CatalogCandidate, type CatalogOccurrence, type RecordingCatalogItem,
} from '@veyviz/contracts/dist/recording-catalog';
import { AlertEntity, ALERT_CLIP_CANDIDATE_INDEX, ALERT_CLIP_CANDIDATE_KEYS, alertRecordingClipFilter } from '../../models/alert.model';
import { incidentListPayload } from '../../incident-list-projection';

type AlertRow = AlertEntity & { _id: Types.ObjectId };
function occurrence(row: AlertRow, includeFidelity: boolean): CatalogOccurrence {
  const summary = incidentListPayload((row.payload ?? {}) as Record<string, unknown>, row.type, row.typeLabel);
  const evidence = includeFidelity && row.recordingFrameEvidence;
  const frame = evidence && evidence.grantId && evidence.grantId === row.alertRecordingUploadGrantId &&
    evidence.objectVersion && evidence.objectVersion === row.alertRecordingStoredObject?.version &&
    hasStoredMedia(row, 'alertRecording') ? CatalogRecordingFrameSchema.safeParse(evidence.frame) : undefined;
  return {
    eventId: row.id || row._id.toString(), incidentId: row.incidentId || null,
    cameraId: row.cameraId, occurredAt: row.ts, typeKey: row.type,
    typeLabel: row.typeLabel || null, description: String(summary.summary ?? '').slice(0, 8192),
    severity: row.severity, severitySource: 'original_event',
    ...(frame?.success && frame.data.atUtc === row.ts ? { recordingFrame: frame.data } : {}),
  };
}
function hasStoredMedia(row: AlertRow, kind: 'snapshot' | 'alertRecording'): boolean {
  const reference = kind === 'snapshot' ? row.snapshotStoredObject : row.alertRecordingStoredObject;
  const contentType = kind === 'snapshot' ? row.snapshotContentType : row.alertRecordingContentType;
  const size = kind === 'snapshot' ? row.snapshotSizeBytes : row.alertRecordingSizeBytes;
  return Boolean(reference && row.id && ['gcs', 's3'].includes(reference.provider ?? '') &&
    reference.owner === 'alerts' && reference.tenantId === row.tenantId && reference.cameraId === row.cameraId &&
    typeof reference.version === 'string' && reference.version && typeof reference.objectKey === 'string' &&
    reference.objectKey.startsWith(`tenants/${row.tenantId}/alerts/${row.id}/`) &&
    Boolean(reference.bindingId) === Boolean(reference.bindingRevision) && (reference.bindingId || reference.bucketName) &&
    (reference.provider !== 's3' || reference.bindingId) && Number.isSafeInteger(size) && Number(size) > 0 && Number(size) <= 536870912 &&
    (kind === 'snapshot' ? ['image/jpeg', 'image/png', 'image/webp'].includes(contentType ?? '') : contentType === 'video/mp4'));
}
export function alertCatalogItem(row: AlertRow, authorized: boolean, includeFidelity = false): RecordingCatalogItem {
  const sourceId = row.id || row._id.toString();
  const legacy = (row.payload ?? {}) as Record<string, unknown>;
  // No byte reads, existence probes or signed URLs. Stored refs do not prove availability.
  const playback = row.alertRecordingStoredObject ? hasStoredMedia(row, 'alertRecording') : Boolean(
    ((row.alertRecordingBucket ?? legacy.alertRecordingBucket) && (row.alertRecordingObjectKey ?? legacy.alertRecordingObjectKey)) ||
    row.alertRecordingUrl || legacy.alertRecordingUrl);
  return {
    id: `alerts:${sourceId}`, sourceOwner: 'alerts', sourceId, cameraId: row.cameraId,
    cameraName: row.cameraName || null, siteId: row.siteId || null, floorId: row.floorId || null, zoneId: row.zoneId || null,
    sortAt: row.ts, capture: null, kind: 'event_clip', availability: playback ? 'unknown' : 'unavailable',
    objectIdentity: 'unknown', media: { owner: 'alerts', sourceId, thumbnail: row.snapshotStoredObject ? hasStoredMedia(row, 'snapshot') : Boolean((row.snapshotBucket && row.snapshotObjectKey) || row.snapshotUrl ||
      (legacy.snapshotBucket && legacy.snapshotObjectKey) || legacy.snapshotUrl), playback },
    actions: { export: playback && authorized, delete: false }, occurrence: occurrence(row, authorized && includeFidelity),
    events: { authorized, count: null, deferred: true },
  };
}
function afterFilter(after: CatalogCandidate['key'] | null) {
  if (!after) return {};
  if (after.owner !== 'alerts') return { ts: { $lt: after.at } };
  return { $or: [{ ts: { $lt: after.at } }, { ts: after.at, _id: { $gt: new Types.ObjectId(after.tie) } }] };
}

@Injectable()
export class AlertsRecordingCatalogService {
  constructor(@InjectModel(AlertEntity.name) private readonly alerts: Model<AlertEntity>) {}

  private async hasExactClipIndex(): Promise<boolean> {
    // Mongo may choose a broad event index even for the same partial predicate.
    // A partial hint is safe only when the deployed index covers every eligible clip.
    try {
      // Mongo wraps in-progress entries in { spec, buildUUID } only when explicitly requested.
      const indexes = await this.alerts.db.db?.runCursorCommand({
        listIndexes: this.alerts.collection.name, includeBuildUUIDs: true, maxTimeMS: 1000,
      }).toArray();
      return indexes?.some(index => index.name === ALERT_CLIP_CANDIDATE_INDEX && index.key &&
        isDeepStrictEqual(Object.entries(index.key), Object.entries(ALERT_CLIP_CANDIDATE_KEYS)) &&
        isDeepStrictEqual(index.partialFilterExpression, alertRecordingClipFilter(false)) &&
        !index.hidden && !index.sparse && !index.unique && index.expireAfterSeconds === undefined && index.collation === undefined) ?? false;
    } catch (error) {
      if ((error as { code?: number })?.code === 26) return false; // No collection before first ingest.
      throw error;
    }
  }

  async clips(message: z.infer<typeof CatalogSourceRequestSchema>) {
    const { tenantId, authority, query, after, take } = message;
    const cameras = query.cameraId ? authority.alertCameraIds.filter(id => id === query.cameraId) : authority.alertCameraIds;
    if (!cameras.length || query.kind === 'unknown' || query.kind === 'continuous') return { data: [], total: 0 };
    const base: Record<string, unknown> = { tenantId, cameraId: { $in: cameras }, ...alertRecordingClipFilter(true),
      $and: [alertRecordingClipFilter(false)] };
    for (const name of ['siteId', 'floorId', 'zoneId'] as const) if (query[name]) base[name] = query[name];
    if (query.from !== undefined || query.to !== undefined) base.ts = { ...(query.from !== undefined ? { $gte: query.from } : {}), ...(query.to !== undefined ? { $lte: query.to } : {}) };
    const find = this.alerts.find({ $and: [base, afterFilter(after)] }).sort({ ts: -1, _id: 1 }).limit(take).maxTimeMS(5000);
    const count = this.alerts.countDocuments(base).maxTimeMS(5000);
    if (await this.hasExactClipIndex()) {
      find.hint(ALERT_CLIP_CANDIDATE_INDEX);
      count.hint(ALERT_CLIP_CANDIDATE_INDEX);
    }
    if (query.includeFidelity) find.select('+recordingFrameEvidence');
    const [rows, total] = await Promise.all([
      find.lean<AlertRow[]>().exec(),
      count.exec(),
    ]);
    return { data: rows.map(row => ({ key: { at: row.ts, owner: 'alerts' as const, tie: row._id.toString() }, item: alertCatalogItem(row, true, query.includeFidelity) })), total };
  }
  async read(message: z.infer<typeof CatalogAlertReadRequestSchema>) {
    const { tenantId, authority, sourceId, includeFidelity } = message;
    if (!authority.alertCameraIds.length) return { item: null };
    const identity = [{ id: sourceId }, ...(Types.ObjectId.isValid(sourceId) ? [{ _id: new Types.ObjectId(sourceId) }] : [])];
    const find = this.alerts.findOne({ tenantId, cameraId: { $in: authority.alertCameraIds }, $and: [{ $or: identity }, alertRecordingClipFilter(true)] })
      .maxTimeMS(5000);
    if (includeFidelity) find.select('+recordingFrameEvidence');
    const row = await find.lean<AlertRow>().exec();
    return { item: row ? alertCatalogItem(row, true, includeFidelity) : null };
  }
  async events(message: z.infer<typeof CatalogAlertEventsRequestSchema>) {
    const { tenantId, authority, cameraId, from, to, eventId, after, take, includeFidelity } = message;
    if (!authority.alertCameraIds.includes(cameraId)) return { data: [], total: 0 };
    const base: Record<string, unknown> = { tenantId, cameraId, ts: { $gte: from, $lte: to } };
    if (eventId) base.$or = [{ id: eventId }, ...(Types.ObjectId.isValid(eventId) ? [{ _id: new Types.ObjectId(eventId) }] : [])];
    const find = this.alerts.find({ $and: [base, afterFilter(after)] }).sort({ ts: -1, _id: 1 }).limit(take).maxTimeMS(5000);
    if (includeFidelity) find.select('+recordingFrameEvidence');
    const [rows, total] = await Promise.all([
      find.lean<AlertRow[]>().exec(),
      this.alerts.countDocuments(base).maxTimeMS(5000).exec(),
    ]);
    return { data: rows.map(row => ({ key: { at: row.ts, owner: 'alerts' as const, tie: row._id.toString() }, occurrence: occurrence(row, includeFidelity === true) })), total };
  }
}

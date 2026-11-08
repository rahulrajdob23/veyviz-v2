import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { z } from 'zod';
import {
  CatalogAlertEventsRequestSchema, CatalogAlertReadRequestSchema, CatalogSourceRequestSchema,
  type CatalogCandidate, type CatalogOccurrence, type RecordingCatalogItem,
} from '@veyviz/contracts/dist/recording-catalog';
import { AlertEntity } from '../../models/alert.model';
import { incidentListPayload } from '../../incident-list-projection';

type AlertRow = AlertEntity & { _id: Types.ObjectId };
function retainedClipFilter() {
  return { $or: [
    { alertRecordingBucket: { $type: 'string', $ne: '' }, alertRecordingObjectKey: { $type: 'string', $ne: '' } },
    { alertRecordingUrl: { $type: 'string', $ne: '' } },
    { 'payload.alertRecordingBucket': { $type: 'string', $ne: '' }, 'payload.alertRecordingObjectKey': { $type: 'string', $ne: '' } },
    { 'payload.alertRecordingUrl': { $type: 'string', $ne: '' } },
  ] };
}
function occurrence(row: AlertRow): CatalogOccurrence {
  const summary = incidentListPayload((row.payload ?? {}) as Record<string, unknown>, row.type, row.typeLabel);
  return {
    eventId: row.id || row._id.toString(), incidentId: row.incidentId || null,
    cameraId: row.cameraId, occurredAt: row.ts, typeKey: row.type,
    typeLabel: row.typeLabel || null, description: String(summary.summary ?? '').slice(0, 8192),
    severity: row.severity, severitySource: 'original_event',
  };
}
export function alertCatalogItem(row: AlertRow, authorized: boolean): RecordingCatalogItem {
  const sourceId = row.id || row._id.toString();
  const legacy = (row.payload ?? {}) as Record<string, unknown>;
  // No byte reads, existence probes or signed URLs. Stored refs do not prove availability.
  const playback = Boolean((row.alertRecordingBucket && row.alertRecordingObjectKey) || row.alertRecordingUrl ||
    (legacy.alertRecordingBucket && legacy.alertRecordingObjectKey) || legacy.alertRecordingUrl);
  return {
    id: `alerts:${sourceId}`, sourceOwner: 'alerts', sourceId, cameraId: row.cameraId,
    cameraName: row.cameraName || null, siteId: row.siteId || null, floorId: row.floorId || null, zoneId: row.zoneId || null,
    sortAt: row.ts, capture: null, kind: 'event_clip', availability: playback ? 'unknown' : 'unavailable',
    objectIdentity: 'unknown', media: { owner: 'alerts', sourceId, thumbnail: Boolean((row.snapshotBucket && row.snapshotObjectKey) || row.snapshotUrl ||
      (legacy.snapshotBucket && legacy.snapshotObjectKey) || legacy.snapshotUrl), playback },
    actions: { export: playback && authorized, delete: false }, occurrence: occurrence(row),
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

  async clips(message: z.infer<typeof CatalogSourceRequestSchema>) {
    const { tenantId, authority, query, after, take } = message;
    const cameras = query.cameraId ? authority.alertCameraIds.filter(id => id === query.cameraId) : authority.alertCameraIds;
    if (!cameras.length || query.kind === 'unknown') return { data: [], total: 0 };
    const base: Record<string, unknown> = { tenantId, cameraId: { $in: cameras }, ...retainedClipFilter() };
    for (const name of ['siteId', 'floorId', 'zoneId'] as const) if (query[name]) base[name] = query[name];
    if (query.from !== undefined || query.to !== undefined) base.ts = { ...(query.from !== undefined ? { $gte: query.from } : {}), ...(query.to !== undefined ? { $lte: query.to } : {}) };
    const [rows, total] = await Promise.all([
      this.alerts.find({ $and: [base, afterFilter(after)] }).sort({ ts: -1, _id: 1 }).limit(take).lean<AlertRow[]>().exec(),
      this.alerts.countDocuments(base).exec(),
    ]);
    return { data: rows.map(row => ({ key: { at: row.ts, owner: 'alerts' as const, tie: row._id.toString() }, item: alertCatalogItem(row, true) })), total };
  }
  async read(message: z.infer<typeof CatalogAlertReadRequestSchema>) {
    const { tenantId, authority, sourceId } = message;
    if (!authority.alertCameraIds.length) return { item: null };
    const identity = [{ id: sourceId }, ...(Types.ObjectId.isValid(sourceId) ? [{ _id: new Types.ObjectId(sourceId) }] : [])];
    const row = await this.alerts.findOne({ tenantId, cameraId: { $in: authority.alertCameraIds }, $and: [{ $or: identity }, retainedClipFilter()] }).lean<AlertRow>().exec();
    return { item: row ? alertCatalogItem(row, true) : null };
  }
  async events(message: z.infer<typeof CatalogAlertEventsRequestSchema>) {
    const { tenantId, authority, cameraId, from, to, eventId, after, take } = message;
    if (!authority.alertCameraIds.includes(cameraId)) return { data: [], total: 0 };
    const base: Record<string, unknown> = { tenantId, cameraId, ts: { $gte: from, $lte: to } };
    if (eventId) base.$or = [{ id: eventId }, ...(Types.ObjectId.isValid(eventId) ? [{ _id: new Types.ObjectId(eventId) }] : [])];
    const [rows, total] = await Promise.all([
      this.alerts.find({ $and: [base, afterFilter(after)] }).sort({ ts: -1, _id: 1 }).limit(take).maxTimeMS(5000).lean<AlertRow[]>().exec(),
      this.alerts.countDocuments(base).maxTimeMS(5000).exec(),
    ]);
    return { data: rows.map(row => ({ key: { at: row.ts, owner: 'alerts' as const, tie: row._id.toString() }, occurrence: occurrence(row) })), total };
  }
}

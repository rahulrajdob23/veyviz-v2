import { BadGatewayException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { z } from 'zod';
import { CatalogRequestSchema, CatalogEventsRequestSchema, type CatalogCandidate, type RecordingCatalogItem, RecordingCatalogPageSchema, CatalogEventsPageSchema, catalogOccurrenceIdentity, uniqueCatalogOccurrences } from '@veyviz/contracts/dist/recording-catalog';
import { CatalogReadRequestSchema, RecordingCatalogReadResponseSchema, CatalogCoverageRequestSchema, CatalogCoverageResponseSchema } from '@veyviz/contracts/dist/recording-catalog';
import { RecordingEntity } from '../models/recording.model';
import { AlertsCatalogClient } from './alerts-catalog.client';
import { CatalogCursor, catalogScope, mergeCatalogCandidates, type CatalogKey } from './catalog-cursor';
import { catalogCoverage, CATALOG_COVERAGE_SCAN_LIMIT, type CaptureBounds } from './catalog-coverage';

type Row = RecordingEntity & { _id: Types.ObjectId };
type Authority = z.infer<typeof CatalogRequestSchema>['authority'];
function item(row: Row, authority: Authority): RecordingCatalogItem {
  const sourceId = row.id || row._id.toString();
  const playback = Boolean(row.vaultKey);
  return { id: `recordings:${sourceId}`, sourceOwner: 'recordings', sourceId,
    cameraId: row.cameraId, cameraName: row.cameraName || null,
    siteId: row.siteId || null, floorId: row.floorId || null, zoneId: row.zoneId || null,
    sortAt: row.tStart, capture: { from: row.tStart, to: row.tEnd }, kind: 'unknown',
    availability: playback ? 'unknown' : 'unavailable', objectIdentity: 'unknown',
    media: { owner: 'recordings', sourceId, playback, thumbnail: Boolean(row.thumbnailKey) },
    actions: { export: playback && authority.exportCameraIds.includes(row.cameraId), delete: authority.deleteCameraIds.includes(row.cameraId) },
    occurrence: null, events: { authorized: authority.alertCameraIds.includes(row.cameraId), count: null, deferred: true },
  };
}
function afterFilter(after: CatalogKey | null) {
  if (!after) return {};
  // alerts sorts before recordings at a tie; a recordings source following an
  // alerts cursor must include ALL recordings with that timestamp.
  if (after.owner === 'alerts') return { tStart: { $lte: after.at } };
  return { $or: [{ tStart: { $lt: after.at } }, { tStart: after.at, _id: { $gt: new Types.ObjectId(after.tie) } }] };
}
@Injectable()
export class RecordingCatalogService {
  private readonly cursors = new CatalogCursor();
  constructor(@InjectModel(RecordingEntity.name) private readonly recordings: Model<RecordingEntity>, private readonly alerts: AlertsCatalogClient) {}

  async list(message: z.infer<typeof CatalogRequestSchema>) {
    const { tenantId, authority, query } = message;
    const { cursor, ...filter } = query;
    const scope = catalogScope(tenantId, authority, filter);
    const after = this.cursors.decode(cursor, scope, 'list');
    const cameras = query.cameraId ? authority.recordingCameraIds.filter(id => id === query.cameraId) : authority.recordingCameraIds;
    const base: Record<string, unknown> = { tenantId, identityVersion: 1, cameraId: { $in: cameras } };
    for (const name of ['siteId', 'floorId', 'zoneId'] as const) if (query[name]) base[name] = query[name];
    if (query.from !== undefined) base.tEnd = { $gte: query.from };
    if (query.to !== undefined) base.tStart = { $lte: query.to };
    const own = async () => {
      if (!cameras.length || query.kind === 'event_clip') return { data: [] as CatalogCandidate[], total: 0 };
      const [rows, total] = await Promise.all([
        this.recordings.find({ $and: [base, afterFilter(after)] }).sort({ tStart: -1, _id: 1 }).limit(query.limit + 1).lean<Row[]>().exec(),
        this.recordings.countDocuments(base).exec(),
      ]);
      return { data: rows.map(row => ({ key: { at: row.tStart, owner: 'recordings' as const, tie: row._id.toString() }, item: item(row, authority) })), total };
    };
    const [recordings, alerts] = await Promise.all([
      own(),
      authority.alertCameraIds.length && query.kind !== 'unknown'
        ? this.alerts.clips({ tenantId, authority, query: { ...filter }, after, take: query.limit + 1 })
        : Promise.resolve({ data: [] as CatalogCandidate[], total: 0 }),
    ]);
    for (const candidate of alerts.data) {
      const entry = candidate.item;
      if (candidate.key.owner !== 'alerts' || entry.sourceOwner !== 'alerts' || candidate.key.at !== entry.sortAt ||
        !authority.alertCameraIds.includes(entry.cameraId) || (query.cameraId && query.cameraId !== entry.cameraId) ||
        (query.siteId && query.siteId !== entry.siteId) || (query.floorId && query.floorId !== entry.floorId) || (query.zoneId && query.zoneId !== entry.zoneId) ||
        (query.from !== undefined && entry.sortAt < query.from) || (query.to !== undefined && entry.sortAt > query.to)) {
        throw new BadGatewayException('Alert catalog owner returned an out-of-scope source');
      }
    }
    const merged = mergeCatalogCandidates([recordings.data, alerts.data], query.limit);
    const hasNextPage = merged.length > query.limit;
    const selected = merged.slice(0, query.limit);
    // Legacy owners lack a common immutable object version. Keep both owner
    // refs instead of falsely collapsing potentially different retained clips.
    const occurrenceCount = new Set(selected.flatMap(row => row.item.occurrence ? [catalogOccurrenceIdentity(row.item.occurrence)] : [])).size;
    return RecordingCatalogPageSchema.parse({ data: selected.map(row => row.item), meta: {
      total: null, ownerTotals: { recordings: recordings.total, alerts: alerts.total },
      countConsistency: 'live_owner_counts_not_unique_objects', hasNextPage,
      nextCursor: hasNextPage ? this.cursors.encode(selected[selected.length - 1].key, scope, 'list') : null, occurrenceCount,
    } });
  }

  private async lookup(message: z.infer<typeof CatalogReadRequestSchema>): Promise<RecordingCatalogItem> {
    const { tenantId, authority, owner, sourceId } = message;
    let selected: RecordingCatalogItem | null;
    if (owner === 'alerts') {
      selected = authority.alertCameraIds.length ? (await this.alerts.read({ tenantId, authority, sourceId })).item : null;
    } else {
      const identities = [{ id: sourceId }, ...(Types.ObjectId.isValid(sourceId) ? [{ _id: new Types.ObjectId(sourceId) }] : [])];
      const row = authority.recordingCameraIds.length ? await this.recordings.findOne({ tenantId, identityVersion: 1, cameraId: { $in: authority.recordingCameraIds }, $or: identities }).lean<Row>().exec() : null;
      selected = row ? item(row, authority) : null;
    }
    if (!selected) throw new NotFoundException('Catalog source not found');
    const allowed = owner === 'alerts' ? authority.alertCameraIds : authority.recordingCameraIds;
    if (selected.sourceOwner !== owner || !allowed.includes(selected.cameraId) || (owner === 'alerts' && !selected.occurrence)) {
      throw new BadGatewayException('Alert catalog owner returned an invalid source');
    }
    return selected;
  }

  async read(message: z.infer<typeof CatalogReadRequestSchema>) {
    return RecordingCatalogReadResponseSchema.parse({ item: await this.lookup(message) });
  }

  async coverage(message: z.infer<typeof CatalogCoverageRequestSchema>) {
    const { tenantId, authority, query } = message;
    const recordingCameras = query.cameraId ? authority.recordingCameraIds.filter(id => id === query.cameraId) : authority.recordingCameraIds;
    const alertCameras = query.cameraId ? authority.alertCameraIds.filter(id => id === query.cameraId) : authority.alertCameraIds;
    const base: Record<string, unknown> = { tenantId, identityVersion: 1, cameraId: { $in: recordingCameras }, tEnd: { $gte: query.from }, tStart: { $lte: query.to } };
    for (const name of ['siteId', 'floorId', 'zoneId'] as const) if (query[name]) base[name] = query[name];
    const [rows, alertCount] = await Promise.all([
      recordingCameras.length ? this.recordings.find(base).select({ cameraId: 1, tStart: 1, tEnd: 1 })
        .sort({ tStart: 1, _id: 1 }).limit(CATALOG_COVERAGE_SCAN_LIMIT + 1).maxTimeMS(5000).lean<CaptureBounds[]>().exec() : Promise.resolve([] as CaptureBounds[]),
      alertCameras.length ? this.alerts.clips({ tenantId, authority, query: { ...query, kind: 'event_clip', limit: 1 }, after: null, take: 1 }).then(page => page.total) : Promise.resolve(null),
    ]);
    const coverage = catalogCoverage(rows, query.from, query.to);
    return CatalogCoverageResponseSchema.parse({ data: coverage.data, meta: {
      window: { from: query.from, to: query.to }, complete: recordingCameras.length > 0 && coverage.complete, partial: recordingCameras.length > 0 && coverage.partial,
      dataThrough: recordingCameras.length ? coverage.dataThrough : null,
      scannedRecords: coverage.scannedRecords, scanLimit: CATALOG_COVERAGE_SCAN_LIMIT,
      consistency: 'live_metadata', intervalBasis: 'recording_capture_metadata_not_verified_media',
      sources: { recordings: { authorized: recordingCameras.length > 0, unknownBounds: coverage.unknownBounds },
        alerts: { authorized: alertCameras.length > 0, captureBounds: 'unknown', occurrenceWindowCount: alertCount } },
    } });
  }

  async events(message: z.infer<typeof CatalogEventsRequestSchema>) {
    const { tenantId, authority, owner, sourceId, query } = message;
    const selected = await this.lookup({ tenantId, authority, owner, sourceId, internalToken: message.internalToken });
    const selectedSource = selected;
    const authorized = authority.alertCameraIds.includes(selected.cameraId);
    const empty = { data: [], meta: { authorized, total: 0, hasNextPage: false, nextCursor: null, countConsistency: 'live_occurrences' } };
    if (!authorized) return CatalogEventsPageSchema.parse(empty);
    const bounds = selected.capture ?? { from: selected.sortAt, to: selected.sortAt };
    // Alert clip events are its exact event identity; these bounds are only an
    // occurrence filter and NEVER represented as a clip capture interval.
    const scope = catalogScope(tenantId, authority, { owner, sourceId, bounds, limit: query.limit });
    const after = this.cursors.decode(query.cursor, scope, 'events');
    const response = await this.alerts.events({ tenantId, authority, cameraId: selected.cameraId, ...bounds,
      ...(owner === 'alerts' ? { eventId: selected.occurrence!.eventId } : {}), after, take: query.limit + 1 });
    if (response.data.some(row => row.key.owner !== 'alerts' || row.occurrence.cameraId !== selectedSource.cameraId ||
      row.occurrence.occurredAt < bounds.from || row.occurrence.occurredAt > bounds.to ||
      (owner === 'alerts' && row.occurrence.eventId !== selectedSource.occurrence!.eventId))) {
      throw new BadGatewayException('Alert catalog owner returned an out-of-scope occurrence');
    }
    const hasNextPage = response.data.length > query.limit;
    const rows = response.data.slice(0, query.limit);
    const data = uniqueCatalogOccurrences(rows.map(row => row.occurrence));
    return CatalogEventsPageSchema.parse({ data, meta: { authorized: true, total: response.total, hasNextPage,
      nextCursor: hasNextPage ? this.cursors.encode(rows[rows.length - 1].key, scope, 'events') : null, countConsistency: 'live_occurrences' } });
  }
}

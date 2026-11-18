import { BadGatewayException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { z } from 'zod';
import { CatalogRequestSchema, CatalogEventsRequestSchema, type CatalogCandidate, type RecordingCatalogItem, RecordingCatalogPageSchema, CatalogEventsPageSchema, catalogOccurrenceIdentity, uniqueCatalogOccurrences } from '@veyviz/contracts/dist/recording-catalog';
import { CatalogReadRequestSchema, RecordingCatalogReadResponseSchema, CatalogCoverageRequestSchema, CatalogCoverageResponseSchema, CatalogWindowEventsRequestSchema } from '@veyviz/contracts/dist/recording-catalog';
import { RecordingEntity } from '../models/recording.model';
import { RecordingsService } from '../services/recordings.service';
import { StorageService } from '../services/storage.service';
import type { StoredRecordingObject } from '../storage/object-storage';
import { AlertsCatalogClient } from './alerts-catalog.client';
import { CatalogCursor, catalogScope, compareCatalogKeys, mergeCatalogCandidates, type CatalogKey } from './catalog-cursor';
import { catalogCoverage, CATALOG_COVERAGE_SCAN_LIMIT, type CaptureBounds } from './catalog-coverage';

type Row = RecordingEntity & { _id: Types.ObjectId };
type Authority = z.infer<typeof CatalogRequestSchema>['authority'];
const CATALOG_ROW_FIELDS = { tenantId: 1, identityVersion: 1, id: 1, cameraId: 1, cameraName: 1, siteId: 1, floorId: 1, zoneId: 1,
  tStart: 1, tEnd: 1, captureKind: 1, vaultKey: 1, storageProvider: 1, storageBucket: 1, storageBindingId: 1, storageBindingRevision: 1,
  storageObjectVersion: 1, thumbnailBucket: 1, thumbnailKey: 1, thumbnailObjectVersion: 1, retentionHold: 1, thumbnailRetentionHold: 1 };

function item(row: Row, authority: Authority, support: { export: boolean; delete: boolean }, includeFidelity: boolean): RecordingCatalogItem {
  const sourceId = row.id || row._id.toString();
  const playback = Boolean(row.vaultKey);
  return { id: `recordings:${sourceId}`, sourceOwner: 'recordings', sourceId,
    cameraId: row.cameraId, cameraName: row.cameraName || null,
    siteId: row.siteId || null, floorId: row.floorId || null, zoneId: row.zoneId || null,
    sortAt: row.tStart, capture: { from: row.tStart, to: row.tEnd },
    kind: includeFidelity && row.captureKind === 'continuous' ? 'continuous' : 'unknown',
    availability: playback ? 'unknown' : 'unavailable', objectIdentity: 'unknown',
    media: { owner: 'recordings', sourceId, playback, thumbnail: Boolean(row.thumbnailKey) },
    actions: { export: playback && authority.exportCameraIds.includes(row.cameraId) && support.export, delete: authority.deleteCameraIds.includes(row.cameraId) && support.delete },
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
  constructor(@InjectModel(RecordingEntity.name) private readonly recordings: Model<RecordingEntity>, private readonly alerts: AlertsCatalogClient,
    @Optional() private readonly storage?: StorageService, @Optional() private readonly playbackOwner?: RecordingsService) {}

  private mapRow(row: Row, tenantId: string, authority: Authority, includeFidelity = false) {
    // Query predicates are the primary fence; recheck before even allocating a provider adapter.
    if (row.tenantId !== tenantId || row.identityVersion !== 1 || !authority.recordingCameraIds.includes(row.cameraId)) throw new BadGatewayException('Recording catalog owner returned an out-of-scope source');
    let support = { export: false, delete: false };
    const project = () => item(row, authority, support, includeFidelity);
    if (this.storage && row.vaultKey && (authority.exportCameraIds.includes(row.cameraId) || authority.deleteCameraIds.includes(row.cameraId))) {
      try {
        const reference: StoredRecordingObject = { tenantId, cameraId: row.cameraId, owner: 'recordings', objectKey: row.vaultKey,
          provider: row.storageProvider, bindingId: row.storageBindingId, bindingRevision: row.storageBindingRevision,
          ...(!row.storageBindingId ? { bucketName: row.storageBucket } : {}), version: row.storageObjectVersion };
        // This resolves immutable owner configuration only. No stat, HEAD, hold inspection,
        // source read, object list or media generation is permitted during catalog browsing.
        if ((!reference.provider || reference.provider === 'gcs') && (!this.storage.isEnabled() || (reference.version !== undefined && !/^[1-9][0-9]*$/.test(reference.version)))) return project();
        if (reference.version === 'null') return project();
        const source = this.storage.storedObjectCapabilities(reference);
        let deletable = source.manualDelete && source.immutableVersions && source.retentionHolds && !row.retentionHold && !row.thumbnailRetentionHold;
        if (deletable && row.thumbnailKey) {
          if (!this.storage.isEnabled() || (row.thumbnailObjectVersion !== undefined && !/^[1-9][0-9]*$/.test(row.thumbnailObjectVersion))) deletable = false;
          else try {
            const thumbnail = this.storage.storedObjectCapabilities({ tenantId, cameraId: row.cameraId, owner: 'recordings',
              bucketName: row.thumbnailBucket, objectKey: row.thumbnailKey, version: row.thumbnailObjectVersion });
            deletable = thumbnail.manualDelete && thumbnail.immutableVersions && thumbnail.retentionHolds;
          } catch { deletable = false; }
        }
        let exportable = false;
        if (source.read && source.immutableVersions && (!reference.bindingId || Boolean(reference.version)) && authority.exportCameraIds.includes(row.cameraId)) {
          const outputBucket = process.env.GCS_RECORDINGS_BUCKET?.trim();
          if (reference.bindingId || outputBucket) {
            const exportJobId = 'catalog-capability';
            const output: StoredRecordingObject = { ...reference, objectKey: `tenants/${tenantId}/recordings/exports/${exportJobId}/preview.mp4`,
              version: undefined, purpose: 'recording-export', exportJobId, ...(reference.bindingId ? {} : { bucketName: outputBucket }) };
            exportable = this.storage.storedObjectCapabilities(output).verifiedUpload;
          }
        }
        support = { export: exportable, delete: deletable };
      } catch { /* Missing, foreign or unsupported configuration is capability unknown; never an allow. */ }
    }
    return project();
  }

  async list(message: z.infer<typeof CatalogRequestSchema>) {
    const { tenantId, authority, query } = message;
    const { cursor, includeFidelity, ...filters } = query;
    const filter = { ...filters, ...(includeFidelity ? { includeFidelity } : {}) };
    const scope = catalogScope(tenantId, authority, filter);
    const after = this.cursors.decode(cursor, scope, 'list');
    const cameras = query.cameraId ? authority.recordingCameraIds.filter(id => id === query.cameraId) : authority.recordingCameraIds;
    const base: Record<string, unknown> = { tenantId, identityVersion: 1, cameraId: { $in: cameras } };
    for (const name of ['siteId', 'floorId', 'zoneId'] as const) if (query[name]) base[name] = query[name];
    if (query.from !== undefined) base.tEnd = { $gte: query.from };
    if (query.to !== undefined) base.tStart = { $lte: query.to };
    if (query.kind === 'continuous') base.captureKind = 'continuous';
    else if (query.kind === 'unknown' && includeFidelity) base.captureKind = { $ne: 'continuous' };
    const own = async () => {
      if (!cameras.length || query.kind === 'event_clip') return { data: [] as CatalogCandidate[], total: 0 };
      const [rows, total] = await Promise.all([
        this.recordings.find({ $and: [base, afterFilter(after)] }).select(CATALOG_ROW_FIELDS).sort({ tStart: -1, _id: 1 }).limit(query.limit + 1).lean<Row[]>().exec(),
        this.recordings.countDocuments(base).exec(),
      ]);
      return { data: rows.map(row => ({ key: { at: row.tStart, owner: 'recordings' as const, tie: row._id.toString() },
        item: this.mapRow(row, tenantId, authority, includeFidelity || query.kind === 'continuous') })), total };
    };
    const [recordings, alerts] = await Promise.all([
      own(),
      authority.alertCameraIds.length && (query.kind === 'all' || query.kind === 'event_clip')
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
    const { tenantId, authority, owner, sourceId, includeFidelity } = message;
    let selected: RecordingCatalogItem | null;
    if (owner === 'alerts') {
      selected = authority.alertCameraIds.length
        ? (await this.alerts.read({ tenantId, authority, sourceId, ...(includeFidelity ? { includeFidelity } : {}) })).item : null;
    } else {
      const identities = [{ id: sourceId }, ...(Types.ObjectId.isValid(sourceId) ? [{ _id: new Types.ObjectId(sourceId) }] : [])];
      const row = authority.recordingCameraIds.length ? await this.recordings.findOne({ tenantId, identityVersion: 1, cameraId: { $in: authority.recordingCameraIds }, $or: identities }).select(CATALOG_ROW_FIELDS).lean<Row>().exec() : null;
      selected = row ? this.mapRow(row, tenantId, authority, includeFidelity) : null;
    }
    if (!selected) throw new NotFoundException('Catalog source not found');
    const allowed = owner === 'alerts' ? authority.alertCameraIds : authority.recordingCameraIds;
    if (selected.sourceOwner !== owner || !allowed.includes(selected.cameraId) ||
      (owner === 'alerts' && selected.occurrence?.cameraId !== selected.cameraId)) {
      throw new BadGatewayException('Alert catalog owner returned an invalid source');
    }
    return selected;
  }

  async read(message: z.infer<typeof CatalogReadRequestSchema>) {
    const item = await this.lookup(message);
    const continuousContext = message.includeContinuousContext && item.sourceOwner === 'alerts'
      ? await this.continuousContext(item, message.tenantId, message.authority) : undefined;
    return RecordingCatalogReadResponseSchema.parse({ item, ...(continuousContext ? { continuousContext } : {}) });
  }

  private async continuousContext(clip: RecordingCatalogItem, tenantId: string, authority: Authority) {
    const { cameraId, siteId } = clip;
    const atUtc = clip.occurrence?.occurredAt;
    const playbackOwner = this.playbackOwner;
    if (!playbackOwner || !clip.media.playback || !siteId || atUtc === undefined || atUtc > 8.64e15 ||
      !authority.recordingCameraIds.includes(cameraId)) return undefined;
    let expired = false;
    const resolve = async () => {
      const rows = await this.recordings.find({ tenantId, identityVersion: 1, cameraId, siteId, captureKind: 'continuous',
        tStart: { $lte: atUtc }, tEnd: { $gt: atUtc }, cleanupOperationId: { $exists: false } })
        .select({ id: 1, tenantId: 1, identityVersion: 1, cameraId: 1, siteId: 1, captureKind: 1, tStart: 1, tEnd: 1, storageObjectVersion: 1 })
        .limit(2).maxTimeMS(500).lean<Row[]>().exec();
      if (expired || rows.length !== 1) return undefined;
      const row = rows[0];
      if (row.tenantId !== tenantId || row.identityVersion !== 1 || row.cameraId !== cameraId || row.siteId !== siteId ||
        row.captureKind !== 'continuous' || !row.storageObjectVersion || row.storageObjectVersion === 'null' ||
        !Number.isSafeInteger(row.tStart) || !Number.isSafeInteger(row.tEnd) ||
        row.tStart < 0 || row.tStart > atUtc || row.tEnd <= atUtc || row.tEnd > 8.64e15) return undefined;
      const sourceId = row.id || row._id.toString();
      const media = await playbackOwner.getMediaMetadata(sourceId, tenantId, [cameraId], true);
      if (media.availability === 'available' && media.id === sourceId && media.cameraId === cameraId && media.tenantId === tenantId &&
        media.captureFrom === row.tStart && media.captureTo === row.tEnd &&
        'storedObject' in media && media.storedObject?.version === row.storageObjectVersion) return { sourceId, atUtc };
      return undefined;
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([resolve(), new Promise<undefined>(done => {
        timer = setTimeout(() => { expired = true; done(undefined); }, 1_500);
      })]);
    } catch { /* No jump without current owner confirmation of playable media. */ }
    finally { if (timer) clearTimeout(timer); }
    return undefined;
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

  async windowEvents(message: z.infer<typeof CatalogWindowEventsRequestSchema>) {
    const { tenantId, authority, query } = message;
    // This is Alerts metadata authority. Recording or NVR playback permission
    // never substitutes for it, including counts and empty-history claims.
    if (!authority.alertCameraIds.includes(query.cameraId)) return CatalogEventsPageSchema.parse({ data: [],
      meta: { authorized: false, total: 0, hasNextPage: false, nextCursor: null, countConsistency: 'live_occurrences' } });
    const { cursor, ...window } = query;
    const scope = catalogScope(tenantId, authority, window);
    const after = this.cursors.decode(cursor, scope, 'window-events');
    const response = await this.alerts.events({ tenantId, authority, cameraId: query.cameraId, from: query.from, to: query.to,
      ...(query.includeFidelity ? { includeFidelity: query.includeFidelity } : {}),
      after, take: query.limit + 1 });
    if (response.data.length > query.limit + 1 || response.data.some((row, index) => row.key.owner !== 'alerts' ||
      row.key.at !== row.occurrence.occurredAt || row.occurrence.cameraId !== query.cameraId ||
      row.occurrence.occurredAt < query.from || row.occurrence.occurredAt > query.to ||
      (after && compareCatalogKeys(row.key, after) <= 0) ||
      (index > 0 && compareCatalogKeys(response.data[index - 1].key, row.key) >= 0))) {
      throw new BadGatewayException('Alert catalog owner returned an out-of-scope or unordered occurrence window');
    }
    const hasNextPage = response.data.length > query.limit;
    const rows = response.data.slice(0, query.limit);
    return CatalogEventsPageSchema.parse({ data: uniqueCatalogOccurrences(rows.map(row => row.occurrence)), meta: {
      authorized: true, total: response.total, hasNextPage,
      nextCursor: hasNextPage ? this.cursors.encode(rows[rows.length - 1].key, scope, 'window-events') : null,
      countConsistency: 'live_occurrences',
    } });
  }

  async events(message: z.infer<typeof CatalogEventsRequestSchema>) {
    const { tenantId, authority, owner, sourceId, query } = message;
    const selected = await this.lookup({ tenantId, authority, owner, sourceId, internalToken: message.internalToken, includeFidelity: query.includeFidelity });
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
      ...(query.includeFidelity ? { includeFidelity: query.includeFidelity } : {}),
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

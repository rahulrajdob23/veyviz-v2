import { RecordingThumbnailService } from '../thumbnails/recording-thumbnail.service';
import type { StoredRecordingObject } from '../storage/object-storage';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types, isValidObjectId } from 'mongoose';
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { RecordingEntity } from '../models/recording.model';
import { RecordingListQuery } from '../dto/common';
import { paginate } from '../db/paginate';
import { VaultService } from './vault.service';
import { RecordingListItem } from '../dto/recordings.dto';
import { StorageService } from './storage.service';
import { RecordingIngestInput } from '../dto/media.dto';
import { normalizeId, normalizeString } from '../utils/normalize';
import { parseGcsUrl, sanitizeObjectKey } from '../utils/storage';
import { RecordingsMediaOwnerService } from './media-owner.service';
import { RecordingSiteWriteBarrierService } from './recording-site-write-barrier.service';
import { RecordingCleanupService } from '../retention/recording-cleanup.service';
import { RecordingRetentionPolicyService } from '../retention/recording-retention-policy.service';
import type { RecordingManualActionActor } from '../retention/recording-cleanup-authorizer.service';
import { recordingsReportSummarySchema, type ReportOwnerScope } from '@veyviz/contracts';
import { RecordingIngestUploadMediaSchema } from '@veyviz/contracts/dist/recording-upload-grant';

type ScopedRecordingListQuery = RecordingListQuery & {
  cameraIds?: string[];
};

const THUMBNAIL_TIMEOUT_MS = 15_000;
const THUMBNAIL_MAX_INPUT_BYTES = 64 * 1024 * 1024;
const THUMBNAIL_MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const THUMBNAIL_MAX_STDERR_BYTES = 64 * 1024;

// `recordings.tenant.purge` pacing. See purgeTenant for why this owner is paged at all.
// The page is the unit of RECORDED PROGRESS: its rows are deleted as soon as its objects are, so a
// run that runs out of time leaves a strictly smaller set behind for the next attempt.
const RECORDINGS_PURGE_PAGE_SIZE = 250;
// Object deletes are network round trips, so they overlap. Bounded rather than unbounded: a
// Promise.all over every row of a large tenant opens thousands of concurrent GCS requests and earns
// the rate limiting that makes the purge slower than doing it in batches.
const RECORDINGS_PURGE_OBJECT_CONCURRENCY = 16;
// Under TENANCY_PURGE_RPC_TIMEOUT_MS (30 s by default) with room for the page in flight when it
// passes. Checked BETWEEN pages, never mid-page, so a run always ends on a whole page's rows
// deleted rather than on objects deleted for rows that survive.
const RECORDINGS_PURGE_SOFT_DEADLINE_MS = 20_000;

@Injectable()
export class RecordingsService {
  private readonly logger = new Logger(RecordingsService.name);

  constructor(
    @InjectModel(RecordingEntity.name)
    private readonly recordingModel: Model<RecordingEntity>,
    private readonly vaultService: VaultService,
    private readonly storage: StorageService,
    private readonly mediaOwner?: RecordingsMediaOwnerService,
    @Optional() private readonly siteWrites?: RecordingSiteWriteBarrierService,
    @Optional() private readonly cleanup?: RecordingCleanupService,
    @Optional() private readonly retentionPolicies?: RecordingRetentionPolicyService,
    @Optional() private readonly thumbnails?: RecordingThumbnailService,
  ) {}

  async summarizeReportScope(scope: ReportOwnerScope, cameraKeys: string[], canonicalByKey: Record<string, string>,
    siteCameraKeys?: Array<{ siteId: string; cameraKeys: string[] }>) {
    const capturedAt = new Date().toISOString();
    if (scope.siteId === 'all' && !siteCameraKeys) throw new Error('Aggregate recording scope requires owner site proof');
    const siteByKey = new Map((siteCameraKeys ?? []).flatMap(({ siteId, cameraKeys: keys }) => keys.map(key => [key, siteId] as const)));
    const rows = cameraKeys.length ? await this.recordingModel.find({
      tenantId: scope.tenantId, ...(scope.siteId === 'all'
        ? { $or: siteCameraKeys!.map(({ siteId, cameraKeys: keys }) => ({ siteId, cameraId: { $in: keys } })) }
        : { siteId: scope.siteId, cameraId: { $in: cameraKeys } }), identityVersion: 1,
      tStart: { $lt: scope.to }, tEnd: { $gt: scope.from },
    }).sort({ tStart: 1, id: 1, _id: 1 }).limit(5_001).maxTimeMS(2_000).lean().exec() : [];
    const truncated = rows.length > 5_000;
    const indexed = new Map<string, Array<[number, number]>>();
    const available = new Map<string, Array<[number, number]>>();
    let confirmedSegments = 0, missingSegments = 0, unknownSegments = 0;
    const validRows = rows.slice(0, 5_000).filter((row) => row.identityVersion === 1 && Number.isSafeInteger(row.tStart) && Number.isSafeInteger(row.tEnd) && row.tEnd > row.tStart);
    let probes = 0;
    // ponytail: probe only 20 objects per summary; raise after a measured owner deadline budget.
    for (let offset = 0; offset < validRows.length; offset += 10) {
      const outcomes = await Promise.all(validRows.slice(offset, offset + 10).map(async (row) => {
        const cameraId = canonicalByKey[row.cameraId];
        if (!cameraId || row.tenantId !== scope.tenantId || row.siteId !==
          (scope.siteId === 'all' ? siteByKey.get(row.cameraId) : scope.siteId)) throw new Error('Recording row scope mismatch');
        const interval: [number, number] = [Math.max(scope.from, row.tStart), Math.min(scope.to, row.tEnd)];
        const intervals = indexed.get(cameraId) ?? [];
        intervals.push(interval);
        indexed.set(cameraId, intervals);
        let state: 'available' | 'missing' | 'unknown' = 'unknown';
        if (row.storageBucket && row.vaultKey && probes++ < 20) {
          const key = sanitizeObjectKey(row.storageBucket, row.vaultKey);
          if (key && this.isTenantScopedObjectKey(scope.tenantId, key)) {
            let timer: ReturnType<typeof setTimeout> | undefined;
            try {
              state = await Promise.race([this.storage.inspectObjectAvailability(row.storageBucket, key),
                new Promise<'unknown'>((resolve) => { timer = setTimeout(() => resolve('unknown'), 500); })]);
            } catch { state = 'unknown'; } finally { if (timer) clearTimeout(timer); }
          }
        }
        if (state === 'available') {
          const intervals = available.get(cameraId) ?? [];
          intervals.push(interval);
          available.set(cameraId, intervals);
        }
        return state;
      }));
      for (const state of outcomes) {
        if (state === 'available') confirmedSegments++;
        else if (state === 'missing') missingSegments++;
        else unknownSegments++;
      }
    }
    const coverage = (map: Map<string, Array<[number, number]>>) => scope.cameraIds.map((cameraId) => {
      const intervals = (map.get(cameraId) ?? []).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let durationMs = 0, end = scope.from;
      for (const [start, stop] of intervals) { durationMs += Math.max(0, stop - Math.max(start, end)); end = Math.max(end, stop); }
      return { cameraId, durationMs, gapsMs: scope.to - scope.from - durationMs };
    });
    const reason = truncated ? 'Retained interval query truncated at 5000 rows.' : validRows.length !== rows.length ?
      'Malformed retained intervals excluded.' : 'Retained index has no historical completeness watermark or retention coverage proof.';
    const evidence = { capturedAt, dataThrough: null, completeness: 'partial' as const,
      basis: 'retained_indexed_intervals', reason: `Historical unverified identities excluded. ${reason}` };
    return recordingsReportSummarySchema.parse({ scope,
      indexed: { ...evidence, segments: validRows.length, cameras: coverage(indexed) },
      mediaAvailable: { ...evidence, basis: 'current_owner_object_metadata_checks',
        reason: unknownSegments ? `${evidence.reason} Media availability unknown for unverified objects or bounded/failed probes.` : evidence.reason,
        confirmedSegments, missingSegments, unknownSegments, cameras: coverage(available) },
      playback: { capturedAt, dataThrough: null, completeness: 'unavailable', basis: 'decoded_playback',
        reason: 'Object metadata checks do not prove decoded playback.' },
    });
  }

  async ingest(dto: RecordingIngestInput, tenantId: string) {
    if (!this.mediaOwner) {
      throw new ServiceUnavailableException('recording media owner policy is unavailable');
    }
    this.mediaOwner.assertIngestAllowed(dto);
    const normalizedTenantId = this.requireTenantId(tenantId, 'recording ingest');
    const recordingId = normalizeId(dto?.recordingId);
    if (!recordingId) {
      throw new BadRequestException('recordingId is required');
    }
    const rawCameraId = normalizeId(dto.camera?.id) ?? dto.camera?.id;
    const floorId = normalizeId(dto.floor?.id) ?? dto.floor?.id;
    const zoneId = normalizeId(dto.zone?.id) ?? dto.zone?.id;
    if (!rawCameraId || !floorId || !zoneId) {
      throw new BadRequestException('camera.id, floor.id and zone.id are required');
    }
    const cameraId = this.requireCanonicalCameraResourceId(rawCameraId);
    const siteId = normalizeId(dto.site?.id);
    if (!siteId) throw new BadRequestException('Canonical recording site.id is required');
    if (!this.siteWrites) throw new ServiceUnavailableException('Recording site write authority is unavailable');
    if (!Number.isSafeInteger(dto.time?.start) || !Number.isSafeInteger(dto.time?.end) || dto.time.start < 0 || dto.time.end <= dto.time.start) {
      throw new BadRequestException('recording UTC interval is invalid');
    }
    const media = RecordingIngestUploadMediaSchema.parse(dto.media);
    if (media.bucket !== undefined && media.objectKey !== undefined) {
      const legacyKey = this.requireTenantScopedObjectKey(normalizedTenantId, media.bucket,
        sanitizeObjectKey(media.bucket, media.objectKey) ?? media.objectKey, 'recording media');
      this.resolvePublicUrl(normalizedTenantId, media.bucket, legacyKey, media.publicUrl);
    }
    const upload = await this.mediaOwner.verifyIngest({ ...dto, recordingId, camera: { ...dto.camera, id: cameraId }, site: { ...dto.site, id: siteId },
      floor: { ...dto.floor, id: floorId }, zone: { ...dto.zone, id: zoneId } }, normalizedTenantId);
    const reference = upload.reference;
    const tenantScopedObjectKey = this.requireTenantScopedObjectKey(normalizedTenantId, reference.bucketName, reference.objectKey, 'recording media');
    const doc = await this.siteWrites.withActiveWrite(normalizedTenantId, siteId, async (session) => {
      const retentionBinding = await this.retentionPolicies?.bindNewCapture(normalizedTenantId, cameraId, dto.time.start, dto.time.end) ?? {};
      await this.mediaOwner!.consumeUpload(upload, session);
      const admitted = await this.recordingModel
      .findOneAndUpdate(
        { id: recordingId, tenantId: normalizedTenantId, identityVersion: 1, cameraId, siteId,
          vaultKey: tenantScopedObjectKey, storageObjectVersion: reference.version, cleanupOperationId: { $exists: false } },
        {
          $setOnInsert: { identityVersion: 1, ...retentionBinding,
            tenantId: normalizedTenantId,
            id: recordingId,
            cameraId,
            cameraName: normalizeString(dto.camera?.name) ?? dto.camera.id,
            siteId,
            siteName: normalizeString(dto.site?.name),
            floorId,
            floorName: normalizeString(dto.floor?.name) ?? dto.floor.id,
            zoneId,
            zoneName: normalizeString(dto.zone?.name) ?? dto.zone.id,
            tStart: dto.time.start,
            tEnd: dto.time.end,
            ...(upload.captureKind ? { captureKind: upload.captureKind } : {}),
            vaultKey: tenantScopedObjectKey,
            storageBucket: reference.bucketName,
            storageProvider: reference.provider ?? 'gcs',
            storageBindingId: reference.bindingId,
            storageBindingRevision: reference.bindingRevision,
            storageObjectVersion: reference.version,
            durationSeconds: media.durationSeconds,
            sizeBytes: upload.sizeBytes,
            meta: dto.metadata,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true, session },
      )
      .lean()
      .exec()
      .catch((error: unknown) => {
        if (error && typeof error === 'object' && (error as { code?: number }).code === 11000) {
          throw new ConflictException('recording identity is already bound to another scope or an unverified historical recording');
        }
        throw error;
      });
      if (admitted) await this.thumbnails?.admit(admitted, session);
      return admitted;
    });

    return { id: doc?.id ?? recordingId };
  }

  private requireCanonicalCameraResourceId(input: string) {
    const value = normalizeId(input);
    if (!value || /^cam-[A-Za-z0-9]+$/i.test(value)) {
      throw new BadRequestException('registered camera resourceId is required');
    }
    return value;
  }

  async list(query: ScopedRecordingListQuery, tenantId?: string, correlationId?: string) {
    const { page, limit, camera, cameraId, cameraResourceId, siteId, floorId, zoneId, from, to, order } = query;
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');

    const targetCamera = normalizeId(cameraResourceId ?? cameraId ?? camera);
    const filter: FilterQuery<RecordingEntity> = { tenantId: normalizedTenantId, identityVersion: 1 };

    const normalizedSiteId = normalizeId(siteId);
    if (normalizedSiteId) filter.siteId = normalizedSiteId;
    if (floorId !== undefined) filter.floorId = normalizeId(floorId);
    if (zoneId !== undefined) filter.zoneId = normalizeId(zoneId);

    if (Array.isArray(query.cameraIds)) {
      const normalizedCameraIds = query.cameraIds
        .map((cameraKey) => normalizeId(cameraKey) ?? cameraKey)
        .filter((cameraKey): cameraKey is string => Boolean(cameraKey));
      filter.cameraId = { $in: targetCamera && targetCamera !== 'all' ? normalizedCameraIds.filter((cameraKey) => cameraKey === targetCamera) : normalizedCameraIds };
    } else if (targetCamera && targetCamera !== 'all') {
      filter.cameraId = targetCamera;
    }

    // Browse includes touching endpoints; report coverage retains its separate half-open interval.
    if (from !== undefined) filter.tEnd = { $gte: from };
    if (to !== undefined) filter.tStart = { $lte: to };

    let pageResult;
    try {
      pageResult = await paginate<RecordingEntity>(this.recordingModel, {
        page,
        limit: Math.min(limit ?? 50, 100),
        filter,
        sort: { tStart: order === 'startedAt_asc' ? 1 : -1, id: 1, _id: 1 },
      });
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'recordings.list.failed',
          correlationId,
          tenantId: normalizedTenantId,
          cameraResourceId: targetCamera,
          siteId: normalizedSiteId,
          from,
          to,
          order: order ?? 'startedAt_desc',
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
        error instanceof Error ? error.stack : undefined,
      );
      throw new ServiceUnavailableException('recordings store is unavailable');
    }

    const data = pageResult.data
      .filter((record) =>
        Boolean(
          (record as RecordingEntity & { _id?: Types.ObjectId }).id ||
            (record as RecordingEntity & { _id?: Types.ObjectId })._id,
        ),
      )
      .map((record) => this.toListItem(record as RecordingEntity & { _id?: Types.ObjectId }));

    return {
      data,
      meta: { ...pageResult.meta, hasNextPage: pageResult.meta.hasNext },
    };
  }

  async getSignedUrl(id: string, ttlSec?: number, tenantId?: string, allowedCameraIds?: string[]) {
    const { normalizedTenantId, record } = await this.loadScopedRecording(
      id,
      tenantId,
      allowedCameraIds,
    );
    const bucket = record.storageBucket ?? parseGcsUrl(record.vaultKey)?.bucket ?? undefined;
    const objectKey =
      bucket && record.vaultKey
        ? await this.resolveTenantScopedStorageObjectKey(
            normalizedTenantId,
            bucket,
            record.vaultKey,
            'recording media',
          )
        : this.requireTenantScopedObjectKey(
            normalizedTenantId,
            undefined,
            record.vaultKey,
            'recording media',
          );

    let signed: {
      url: string;
      exp: number;
    } | null = null;
    if (bucket && objectKey && this.storage.isEnabled()) {
      try {
        signed = await this.storage.signObject(bucket, objectKey, ttlSec);
      } catch (error) {
        this.logger.warn(
          `Failed to sign recording ${record.id ?? id} from bucket ${bucket}: ${
            (error as Error).message
          }`,
        );
      }
    }
    if (!signed && record.publicUrl) {
      this.assertPublicUrlMatchesObject(normalizedTenantId, bucket, objectKey, record.publicUrl);
      signed = {
        url: record.publicUrl,
        exp: Date.now() + 365 * 24 * 60 * 60 * 1000,
      };
    }
    if (!signed) {
      const resolvedVaultKey = objectKey ?? record.vaultKey;
      if (!resolvedVaultKey) {
        throw new BadRequestException(
          `Recording ${record.id ?? id} does not have a retrievable object key`,
        );
      }
      signed = await this.vaultService.getSignedUrl(resolvedVaultKey, ttlSec);
    }

    const canonicalId = record.id ?? (record._id ? record._id.toString() : id);

    return {
      id: canonicalId,
      signedUrl: signed.url,
      signedUrlExp: signed.exp,
    };
  }

  async getMediaMetadata(id: string, tenantId?: string, allowedCameraIds?: string[], includeAvailability = false) {
    const { normalizedTenantId, record } = await this.loadScopedRecording(
      id,
      tenantId,
      allowedCameraIds,
    );
    if (record.storageBindingId || record.storageProvider || record.storageObjectVersion) {
      const bound = Boolean(record.storageBindingId);
      const legacyGcs = !bound && (!record.storageProvider || record.storageProvider === 'gcs');
      const parsed = legacyGcs ? parseGcsUrl(record.vaultKey) : null;
      const bucketName = legacyGcs ? record.storageBucket ?? parsed?.bucket : undefined;
      const objectKey = parsed?.key ?? record.vaultKey;
      if (!objectKey || !record.cameraId || (!legacyGcs && (!record.storageBindingId || !record.storageBindingRevision || !record.storageObjectVersion)) ||
        (legacyGcs && (!bucketName || (parsed && record.storageBucket && parsed.bucket !== record.storageBucket))) ||
        !(legacyGcs ? this.isTenantScopedObjectKey(normalizedTenantId, objectKey) : objectKey.startsWith(`tenants/${normalizedTenantId}/recordings/${record.cameraId}/`))) {
        throw new NotFoundException('Recording source binding unavailable');
      }
      if (legacyGcs) {
        if (!this.mediaOwner) throw new ServiceUnavailableException('Recording media policy unavailable');
        this.mediaOwner.assertReadAllowed(bucketName!);
      }
      const storedObject: StoredRecordingObject = {
        provider: record.storageProvider ?? 'gcs', owner: 'recordings', bindingId: record.storageBindingId, bindingRevision: record.storageBindingRevision,
        tenantId: normalizedTenantId, cameraId: record.cameraId, objectKey, version: record.storageObjectVersion,
        ...(bucketName ? { bucketName } : {}),
      };
      if (!this.storage.storedObjectCapabilities(storedObject).read) throw new ServiceUnavailableException('Recording source unavailable');
      const canonicalId = record.id ?? (record._id ? record._id.toString() : id);
      return { id: canonicalId, tenantId: normalizedTenantId, cameraId: record.cameraId,
        bucket: bucketName, objectKey, storedObject, ownerStream: true,
        contentType: 'video/mp4', fileName: this.fileNameFromObjectKey(objectKey, `${canonicalId}.mp4`),
        captureFrom: record.tStart, captureTo: record.tEnd,
        ...(includeAvailability ? { availability: await this.storage.inspectStoredObjectAvailability(storedObject) } : {}),
      };
    }
    const bucket = record.storageBucket ?? parseGcsUrl(record.vaultKey)?.bucket ?? undefined;
    if (!bucket) {
      throw new BadRequestException(`Recording ${record.id ?? id} does not have a storage bucket`);
    }
    if (!this.mediaOwner) {
      throw new ServiceUnavailableException('recording media owner policy is unavailable');
    }
    this.mediaOwner.assertReadAllowed(bucket);
    const objectKey = record.vaultKey
      ? await this.resolveTenantScopedStorageObjectKey(
          normalizedTenantId,
          bucket,
          record.vaultKey,
          'recording media',
        )
      : undefined;
    if (!objectKey) {
      throw new BadRequestException(`Recording ${record.id ?? id} does not have media object key`);
    }
    let availability: 'available' | 'missing' | 'unknown' = 'unknown';
    if (includeAvailability) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        availability = await Promise.race([this.storage.inspectObjectAvailability(bucket, objectKey),
          new Promise<'unknown'>((resolve) => { timer = setTimeout(() => resolve('unknown'), 500); })]);
      } catch { availability = 'unknown'; } finally { if (timer) clearTimeout(timer); }
    }
    const canonicalId = record.id ?? (record._id ? record._id.toString() : id);
    return {
      id: canonicalId,
      tenantId: normalizedTenantId,
      cameraId: record.cameraId,
      bucket,
      objectKey,
      contentType: 'video/mp4',
      fileName: this.fileNameFromObjectKey(objectKey, `${canonicalId}.mp4`),
      captureFrom: record.tStart, captureTo: record.tEnd,
      ...(includeAvailability ? { availability } : {}),
    };
  }

  async openOwnedMedia(id: string, tenantId: string, allowedCameraIds: string[], rangeHeader?: string, signal?: AbortSignal) {
    const metadata = await this.getMediaMetadata(id, tenantId, allowedCameraIds);
    if (!('storedObject' in metadata) || !metadata.storedObject) throw new NotFoundException('Owner source unavailable');
    const actual = await this.storage.readStoredObjectMetadata(metadata.storedObject);
    return this.storage.openStoredObjectRead(metadata.storedObject, {
      expectedContentType: 'video/mp4', expectedSizeBytes: actual.sizeBytes, rangeHeader, signal,
    });
  }

  async getThumbnailMetadata(id: string, tenantId?: string, allowedCameraIds?: string[]) {
    const { normalizedTenantId, record } = await this.loadScopedRecording(
      id,
      tenantId,
      allowedCameraIds,
    );
    if (record.thumbnailReference) {
      const reference = record.thumbnailReference;
      if (!reference.version || reference.tenantId !== normalizedTenantId || reference.cameraId !== record.cameraId ||
        (reference.owner ?? 'recordings') !== 'recordings' || !this.isTenantScopedObjectKey(normalizedTenantId, reference.objectKey)) throw new NotFoundException('Recording thumbnail unavailable');
      const metadata = await this.storage.readStoredObjectMetadata(reference);
      if (!metadata.immutableVersion || metadata.version !== reference.version || metadata.contentType !== 'image/jpeg' || metadata.sizeBytes <= 0 || metadata.sizeBytes > 512 * 1024) throw new NotFoundException('Recording thumbnail unavailable');
      return { id: record.id ?? id, tenantId: normalizedTenantId, cameraId: record.cameraId, bucket: reference.bucketName,
        objectKey: reference.objectKey, storedObject: reference, sizeBytes: metadata.sizeBytes, contentType: 'image/jpeg', fileName: 'thumbnail.jpg' };
    }
    if (record.storageBindingId || (record.storageProvider && record.storageProvider !== 'gcs')) {
      if (!record.thumbnailBucket || !record.thumbnailKey || !this.isTenantScopedObjectKey(normalizedTenantId, record.thumbnailKey)) {
        throw new NotFoundException('Recording thumbnail unavailable');
      }
      if (!this.mediaOwner) throw new ServiceUnavailableException('Recording media policy unavailable');
      this.mediaOwner.assertReadAllowed(record.thumbnailBucket);
      if (!(await this.storage.hasObject(record.thumbnailBucket, record.thumbnailKey))) throw new NotFoundException('Recording thumbnail unavailable');
      return this.buildThumbnailMetadata(record.id ?? id, normalizedTenantId, record.cameraId, record.thumbnailBucket, record.thumbnailKey, record.thumbnailObjectVersion);
    }
    const bucket = record.storageBucket ?? parseGcsUrl(record.vaultKey)?.bucket ?? undefined;
    if (!bucket) {
      throw new BadRequestException(`Recording ${record.id ?? id} does not have a storage bucket`);
    }
    if (!this.mediaOwner) {
      throw new ServiceUnavailableException('recording media owner policy is unavailable');
    }
    this.mediaOwner.assertReadAllowed(bucket);
    const mediaObjectKey = record.vaultKey
      ? await this.resolveTenantScopedStorageObjectKey(
          normalizedTenantId,
          bucket,
          record.vaultKey,
          'recording media',
        )
      : undefined;
    if (!mediaObjectKey) {
      throw new BadRequestException(`Recording ${record.id ?? id} does not have media object key`);
    }

    const canonicalId = record.id ?? (record._id ? record._id.toString() : id);
    const storedThumbnailKey = this.isTenantScopedObjectKey(normalizedTenantId, record.thumbnailKey)
      ? record.thumbnailKey
      : undefined;
    const storedThumbnailBucket =
      record.thumbnailBucket === bucket ? record.thumbnailBucket : undefined;
    if (
      storedThumbnailKey &&
      storedThumbnailBucket &&
      (await this.storage.hasObject(storedThumbnailBucket, storedThumbnailKey))
    ) {
      return this.buildThumbnailMetadata(
        canonicalId,
        normalizedTenantId,
        record.cameraId,
        storedThumbnailBucket,
        storedThumbnailKey,
        record.thumbnailObjectVersion,
      );
    }

    const thumbnailKey = this.thumbnailKeyFromMediaKey(mediaObjectKey);
    const tenantScopedThumbnailKey = this.requireTenantScopedObjectKey(
      normalizedTenantId,
      bucket,
      thumbnailKey,
      'recording thumbnail',
    );
    if (!(await this.storage.hasObject(bucket, tenantScopedThumbnailKey))) {
      throw new NotFoundException(`Recording ${canonicalId} thumbnail unavailable`);
    }

    return this.buildThumbnailMetadata(
      canonicalId,
      normalizedTenantId,
      record.cameraId,
      bucket,
      tenantScopedThumbnailKey,
    );
  }
  async get(id: string, tenantId?: string, allowedCameraIds?: string[]) {
    const { record } = await this.loadScopedRecording(id, tenantId, allowedCameraIds);
    return {
      data: this.toListItem(record),
    };
  }

  async getById(id: string, tenantId?: string, allowedCameraIds?: string[]) {
    const { record } = await this.loadScopedRecording(id, tenantId, allowedCameraIds);
    return this.toListItem(record);
  }

  async delete(id: string, tenantId?: string, allowedCameraIds?: string[], actor?: RecordingManualActionActor) {
    if (!this.cleanup) throw new ServiceUnavailableException('Recording cleanup authority is unavailable');
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');
    try {
      const { record } = await this.loadScopedRecording(id, normalizedTenantId, allowedCameraIds);
      return this.cleanup.remove(record, { mode: 'manual', actor });
    } catch (error) {
      if (!(error instanceof NotFoundException)) throw error;
      const receipt = await this.cleanup.completedManual(normalizedTenantId, id, allowedCameraIds, actor);
      if (receipt) return receipt;
      throw error;
    }
  }

  async purgeTenant(tenantId: string, purgeId?: string, budgetMs = RECORDINGS_PURGE_SOFT_DEADLINE_MS): Promise<{ deleted: number; complete: boolean; deletedIntents?: number; deletedPolicies?: number }> {
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings purge');
    if (!this.cleanup) throw new ServiceUnavailableException('Recording cleanup authority is unavailable');
    const deadline = Date.now() + Math.max(0, Math.min(budgetMs, RECORDINGS_PURGE_SOFT_DEADLINE_MS));
    let deleted = 0;
    for (;;) {
      if (Date.now() >= deadline) return { deleted, complete: false };
      const rows = await this.recordingModel.find({ tenantId: normalizedTenantId }).limit(RECORDINGS_PURGE_PAGE_SIZE).lean().exec();
      if (!rows.length) {
        const auxiliary = await this.cleanup.finishTenantPurge(normalizedTenantId, purgeId, deadline);
        return { deleted, ...auxiliary };
      }
      let incomplete = false;
      for (let start = 0; start < rows.length; start += RECORDINGS_PURGE_OBJECT_CONCURRENCY) {
        const receipts = await Promise.all(rows.slice(start, start + RECORDINGS_PURGE_OBJECT_CONCURRENCY)
          .map(row => this.cleanup!.remove(row, { mode: 'tenant_purge', purgeId, deadline })));
        deleted += receipts.filter(receipt => receipt.deleted).length;
        incomplete ||= receipts.some(receipt => !receipt.deleted);
        if (Date.now() >= deadline) return { deleted, complete: false };
      }
      if (incomplete) return { deleted, complete: false };
    }
  }

  // The tenant + camera gate every single-recording entrypoint must pass. Kept in one
  // place so a new entrypoint cannot ship having forgotten one of the two checks.
  private async loadScopedRecording(id: string, tenantId?: string, allowedCameraIds?: string[]) {
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');
    const record = await this.findRecording(id, normalizedTenantId);
    if (record.identityVersion !== 1) throw new NotFoundException(`Recording ${id} not found`);
    this.ensureCameraAllowed(record.cameraId, allowedCameraIds);
    return { normalizedTenantId, record };
  }

  private async findRecording(id: string, tenantId?: string) {
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');

    const filters: FilterQuery<RecordingEntity>[] = [{ id }];

    if (isValidObjectId(id)) {
      filters.push({
        _id: new Types.ObjectId(id),
      } as FilterQuery<RecordingEntity>);
    }

    const orFilter: FilterQuery<RecordingEntity> =
      filters.length > 1 ? { $or: filters } : filters[0];

    const filter: FilterQuery<RecordingEntity> = { ...orFilter, tenantId: normalizedTenantId, identityVersion: 1 };

    const record = await this.recordingModel.findOne(filter).lean().exec();

    if (!record) {
      throw new NotFoundException(`Recording ${id} not found`);
    }

    return record as RecordingEntity & { _id?: Types.ObjectId };
  }

  private toListItem(
    record: RecordingEntity & { _id?: Types.ObjectId },
  ): RecordingListItem & Pick<RecordingEntity, 'tenantId' | 'siteId' | 'siteName'> {
    const id = this.resolveRecordId(record);
    const tenantScopedVaultKey = this.isTenantScopedObjectKey(record.tenantId, record.vaultKey)
      ? record.vaultKey
      : undefined;

    return {
      id,
      tenantId: record.tenantId,
      cameraId: record.cameraId,
      cameraName: record.cameraName,
      siteId: record.siteId,
      siteName: record.siteName,
      floorId: record.floorId,
      floorName: record.floorName,
      zoneId: record.zoneId,
      zoneName: record.zoneName,
      tStart: record.tStart,
      tEnd: record.tEnd,
      vaultKey: tenantScopedVaultKey ?? '',
      meta: record.meta,
      hasMedia: Boolean(tenantScopedVaultKey),
    };
  }

  private resolveRecordId(record: RecordingEntity & { _id?: Types.ObjectId }) {
    if (record.id) {
      return record.id;
    }

    if (record._id) {
      return record._id.toString();
    }

    throw new InternalServerErrorException('Recording is missing identifier metadata');
  }

  private fileNameFromObjectKey(objectKey: string, fallback: string) {
    return (
      objectKey
        .split('/')
        .filter(Boolean)
        .pop()
        ?.replace(/[^A-Za-z0-9_.-]+/g, '-') || fallback
    );
  }

  private async buildThumbnailMetadata(
    id: string,
    tenantId: string,
    cameraId: string | undefined,
    bucket: string,
    objectKey: string,
    version?: string,
  ) {
    const storedObject: StoredRecordingObject | undefined = version && cameraId
      ? { provider: 'gcs', owner: 'recordings', tenantId, cameraId, bucketName: bucket, objectKey, version } : undefined;
    const metadata = storedObject ? await this.storage.readStoredObjectMetadata(storedObject) : undefined;
    return {
      id,
      tenantId,
      cameraId,
      bucket,
      objectKey,
      ...(storedObject ? { storedObject, sizeBytes: metadata!.sizeBytes } : {}),
      contentType: 'image/jpeg',
      fileName: this.fileNameFromObjectKey(objectKey, `${id}-thumbnail.jpg`),
    };
  }

  private thumbnailKeyFromMediaKey(objectKey: string) {
    const cleaned = objectKey.replace(/^\/+/, '').replace(/^\.[/\\]+/, '');
    const parts = cleaned.split('/').filter(Boolean);
    parts.pop();
    return [...parts, 'thumbnail.jpg'].join('/');
  }

  private ensureThumbnailGenerationAllowed(bucket: string, recordingId: string) {
    const currentBucket = process.env.GCS_RECORDINGS_BUCKET?.trim();
    if (currentBucket && bucket !== currentBucket) {
      this.logger.warn(
        `Recording ${recordingId} thumbnail unavailable because the media is not in the current recordings bucket`,
      );
      throw new NotFoundException(`Recording ${recordingId} thumbnail unavailable`);
    }
  }

  private async generateAndStoreThumbnail(
    bucket: string,
    mediaObjectKey: string,
    thumbnailObjectKey: string,
  ) {
    if (!this.storage.isEnabled()) {
      throw new ServiceUnavailableException('Storage not configured');
    }

    const input = await this.storage.createReadStream(bucket, mediaObjectKey);
    const thumbnail = await this.extractJpegThumbnail(input);
    await this.storage.saveBuffer(bucket, thumbnailObjectKey, thumbnail, 'image/jpeg');
  }

  private extractJpegThumbnail(input: NodeJS.ReadableStream): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const ffmpeg = spawn('ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-threads',
        '1',
        '-i',
        'pipe:0',
        '-frames:v',
        '1',
        '-vf',
        'scale=320:-1',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        'pipe:1',
      ]);
      const outputChunks: Buffer[] = [];
      const errorChunks: Buffer[] = [];
      const inputPipe = new PassThrough();
      let inputBytes = 0;
      let outputBytes = 0;
      let errorBytes = 0;
      let settled = false;

      const timeout = setTimeout(
        () => fail(new Error('thumbnail generation timed out')),
        THUMBNAIL_TIMEOUT_MS,
      );
      timeout.unref();

      const stop = () => {
        clearTimeout(timeout);
        const readable = input as NodeJS.ReadableStream & { destroy?: (error?: Error) => void };
        readable.destroy?.();
        inputPipe.destroy();
        ffmpeg.stdin.destroy();
        if (!ffmpeg.killed) ffmpeg.kill('SIGKILL');
      };

      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        stop();
        this.logger.warn(
          JSON.stringify({
            event: 'recordings.thumbnail.failed',
            reason: error instanceof Error ? error.message : 'unknown_error',
            inputBytes,
            outputBytes,
            errorBytes,
          }),
        );
        reject(new ServiceUnavailableException('recording thumbnail generation failed'));
      };

      input.on('error', fail);
      inputPipe.on('error', fail);
      inputPipe.on('data', (chunk: Buffer) => {
        inputBytes += chunk.length;
        if (inputBytes > THUMBNAIL_MAX_INPUT_BYTES)
          fail(new Error('thumbnail input exceeds limit'));
      });
      ffmpeg.stdin.on('error', (error: NodeJS.ErrnoException) => {
        if (!settled && error.code !== 'EPIPE') fail(error);
      });
      input.pipe(inputPipe).pipe(ffmpeg.stdin);

      ffmpeg.stdout.on('data', (chunk: Buffer) => {
        outputBytes += chunk.length;
        if (outputBytes > THUMBNAIL_MAX_OUTPUT_BYTES) {
          fail(new Error('thumbnail output exceeds limit'));
          return;
        }
        outputChunks.push(chunk);
      });
      ffmpeg.stderr.on('data', (chunk: Buffer) => {
        errorBytes += chunk.length;
        if (errorBytes > THUMBNAIL_MAX_STDERR_BYTES) {
          fail(new Error('thumbnail diagnostics exceed limit'));
          return;
        }
        errorChunks.push(chunk);
      });
      ffmpeg.on('error', fail);
      ffmpeg.on('close', (code) => {
        if (settled) return;
        clearTimeout(timeout);
        const output = Buffer.concat(outputChunks);
        if (code === 0 && output.length > 0) {
          settled = true;
          resolve(output);
          return;
        }
        const diagnostic = Buffer.concat(errorChunks).toString('utf8').trim();
        fail(
          new Error(diagnostic ? 'ffmpeg rejected media' : `ffmpeg exited ${code ?? 'unknown'}`),
        );
      });
    });
  }
  private ensureCameraAllowed(cameraId: string, allowedCameraIds?: string[]): void {
    if (!Array.isArray(allowedCameraIds)) {
      return;
    }
    const normalizedAllowedCameraIds = new Set(
      allowedCameraIds
        .map((value) => normalizeId(value) ?? value)
        .filter((value): value is string => Boolean(value)),
    );
    const normalizedCameraId = normalizeId(cameraId) ?? cameraId;
    if (!normalizedAllowedCameraIds.has(normalizedCameraId)) {
      throw new NotFoundException('Recording not found');
    }
  }

  private requireTenantId(tenantId: string | undefined, context: string) {
    const normalizedTenantId = tenantId?.trim();
    if (!normalizedTenantId) {
      throw new BadRequestException(`tenantId is required for ${context}`);
    }
    return normalizedTenantId;
  }

  private async resolveTenantScopedStorageObjectKey(
    tenantId: string,
    bucket: string,
    rawKey: string,
    label: string,
  ) {
    const objectKey = this.requireTenantScopedObjectKey(tenantId, bucket, rawKey, label);
    const resolvedObjectKey = await this.storage.resolveObjectKey(bucket, objectKey);
    return this.requireTenantScopedObjectKey(tenantId, bucket, resolvedObjectKey, label);
  }

  private requireTenantScopedObjectKey(
    tenantId: string,
    bucket: string | undefined,
    rawKey: string | undefined,
    label: string,
  ) {
    const objectKey = sanitizeObjectKey(bucket, parseGcsUrl(rawKey)?.key ?? rawKey) ?? '';
    const cleaned = objectKey.replace(/^\/+/, '').replace(/^\.[/\\]+/, '');
    if (!cleaned || !this.isTenantScopedObjectKey(tenantId, cleaned)) {
      throw new BadRequestException(`${label} object key is outside tenant scope`);
    }
    return cleaned;
  }

  private resolvePublicUrl(
    tenantId: string,
    bucket: string,
    objectKey: string,
    publicUrl?: string,
  ) {
    if (publicUrl) {
      this.assertPublicUrlMatchesObject(tenantId, bucket, objectKey, publicUrl);
      return publicUrl;
    }
    return this.storage.buildPublicUrl(bucket, objectKey);
  }

  private assertPublicUrlMatchesObject(
    tenantId: string,
    bucket: string | undefined,
    objectKey: string | undefined,
    publicUrl: string,
  ) {
    const parsed = parseGcsUrl(publicUrl);
    if (
      !bucket ||
      !objectKey ||
      !parsed ||
      parsed.bucket !== bucket ||
      parsed.key !== objectKey ||
      !this.isTenantScopedObjectKey(tenantId, parsed.key)
    ) {
      throw new BadRequestException(
        'recording media publicUrl must reference the same tenant-scoped object',
      );
    }
  }

  private isTenantScopedObjectKey(tenantId: string | undefined, objectKey: string | undefined) {
    const normalizedTenantId = tenantId?.trim();
    const cleaned = objectKey?.replace(/^\/+/, '').replace(/^\.[/\\]+/, '');
    if (!normalizedTenantId || !cleaned) {
      return false;
    }
    return (
      cleaned.startsWith(`tenants/${normalizedTenantId}/`) ||
      cleaned.startsWith(`${normalizedTenantId}/`)
    );
  }
}

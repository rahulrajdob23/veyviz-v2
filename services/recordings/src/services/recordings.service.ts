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
import { recordingsReportSummarySchema, type ReportOwnerScope } from '@veyviz/contracts';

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
    if (dto.time?.start === undefined || dto.time?.end === undefined) {
      throw new BadRequestException('recording time start/end are required');
    }
    if (!dto.media?.bucket || !dto.media?.objectKey) {
      throw new BadRequestException('media.bucket and media.objectKey are required');
    }

    const objectKey =
      sanitizeObjectKey(dto.media.bucket, dto.media.objectKey) ?? dto.media.objectKey;
    const tenantScopedObjectKey = this.requireTenantScopedObjectKey(
      normalizedTenantId,
      dto.media.bucket,
      objectKey,
      'recording media',
    );
    const publicUrl = this.resolvePublicUrl(
      normalizedTenantId,
      dto.media.bucket,
      tenantScopedObjectKey,
      dto.media.publicUrl,
    );

    const doc = await this.siteWrites.withActiveWrite(normalizedTenantId, siteId, (session) => this.recordingModel
      .findOneAndUpdate(
        { id: recordingId, tenantId: normalizedTenantId, identityVersion: 1, cameraId, siteId },
        {
          $setOnInsert: { identityVersion: 1 },
          $set: {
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
            vaultKey: tenantScopedObjectKey,
            storageBucket: dto.media.bucket,
            publicUrl,
            durationSeconds: dto.media.durationSeconds,
            sizeBytes: dto.media.sizeBytes,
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
      }));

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
    const { page, limit, camera, cameraId, cameraResourceId, siteId, from, to, order } = query;
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');

    const targetCamera = normalizeId(cameraResourceId ?? cameraId ?? camera);
    const filter: FilterQuery<RecordingEntity> = { tenantId: normalizedTenantId, identityVersion: 1 };

    const normalizedSiteId = normalizeId(siteId);
    if (normalizedSiteId) filter.siteId = normalizedSiteId;

    if (Array.isArray(query.cameraIds)) {
      const normalizedCameraIds = query.cameraIds
        .map((cameraKey) => normalizeId(cameraKey) ?? cameraKey)
        .filter((cameraKey): cameraKey is string => Boolean(cameraKey));
      filter.cameraId = { $in: targetCamera && targetCamera !== 'all' ? normalizedCameraIds.filter((cameraKey) => cameraKey === targetCamera) : normalizedCameraIds };
    } else if (targetCamera && targetCamera !== 'all') {
      filter.cameraId = targetCamera;
    }

    if (from !== undefined) filter.tEnd = { $gte: from };
    if (to !== undefined) filter.tStart = { $lte: to };

    let pageResult;
    try {
      pageResult = await paginate<RecordingEntity>(this.recordingModel, {
        page,
        limit,
        filter,
        sort: { tStart: order === 'startedAt_asc' ? 1 : -1 },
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
      meta: pageResult.meta,
    };
  }

  async getSignedUrl(id: string, ttlSec?: number, tenantId?: string, allowedCameraIds?: string[]) {
    const { normalizedTenantId, record } = await this.loadScopedRecording(
      id,
      tenantId,
      allowedCameraIds,
    );
    const bucket = record.storageBucket ?? process.env.GCS_RECORDINGS_BUCKET ?? undefined;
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
    const bucket = record.storageBucket ?? process.env.GCS_RECORDINGS_BUCKET ?? undefined;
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
      ...(includeAvailability ? { availability } : {}),
    };
  }

  async getThumbnailMetadata(id: string, tenantId?: string, allowedCameraIds?: string[]) {
    const { normalizedTenantId, record } = await this.loadScopedRecording(
      id,
      tenantId,
      allowedCameraIds,
    );
    const bucket = record.storageBucket ?? process.env.GCS_RECORDINGS_BUCKET ?? undefined;
    if (!bucket) {
      throw new BadRequestException(`Recording ${record.id ?? id} does not have a storage bucket`);
    }
    if (!this.mediaOwner) {
      throw new ServiceUnavailableException('recording media owner policy is unavailable');
    }
    this.mediaOwner.assertReadAllowed(bucket);
    this.ensureThumbnailGenerationAllowed(bucket, record.id ?? id);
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
      await this.generateAndStoreThumbnail(bucket, mediaObjectKey, tenantScopedThumbnailKey);
    }
    await this.recordingModel
      .updateOne(
        { tenantId: normalizedTenantId, id: canonicalId },
        {
          thumbnailBucket: bucket,
          thumbnailKey: tenantScopedThumbnailKey,
          thumbnailGeneratedAt: Date.now(),
        },
      )
      .exec();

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

  async delete(id: string, tenantId?: string, allowedCameraIds?: string[]) {
    const { normalizedTenantId, record } = await this.loadScopedRecording(
      id,
      tenantId,
      allowedCameraIds,
    );
    const bucket = record.storageBucket ?? process.env.GCS_RECORDINGS_BUCKET ?? undefined;
    const objectKey =
      bucket && record.vaultKey
        ? await this.resolveTenantScopedStorageObjectKey(
            normalizedTenantId,
            bucket,
            record.vaultKey,
            'recording media',
          )
        : undefined;
    if (bucket && objectKey && this.storage.isEnabled()) {
      try {
        await this.storage.deleteObject(bucket, objectKey);
      } catch (error) {
        this.logger.warn(
          `Failed to delete recording media ${objectKey}: ${(error as Error).message}`,
        );
      }
    }

    const filter: FilterQuery<RecordingEntity> = record.id
      ? { tenantId: normalizedTenantId, id: record.id }
      : { tenantId: normalizedTenantId, _id: record._id };
    await this.recordingModel.deleteOne(filter);
    return { deleted: true };
  }

  // `recordings.tenant.purge`. THE FILTER IS THE ONE INVARIANT: every query below is scoped to
  // { tenantId: normalizedTenantId }, and widening it past that deletes another tenant's
  // recordings. Idempotent by construction — a re-drive finds zero rows and reports zero.
  //
  // PAGED, BECAUSE THE CALLER'S BUDGET IS 30 SECONDS AND THIS OWNER'S WORK IS NOT BOUNDED BY A
  // deleteMany. `TENANCY_PURGE_RPC_TIMEOUT_MS` defaults to 30 s on the premise, stated in the
  // driver's own comment, that a purge is "a bounded set of deleteMany calls, not a scan". That is
  // true of eleven owners and false of this one: every recording row points at a GCS object, and an
  // object delete is a network round trip. The previous shape scanned every row, deleted every
  // object one at a time, and only THEN issued the deleteMany — so a tenant with a few thousand
  // recordings timed out having deleted nothing, and each of the eight attempts repeated the whole
  // scan from the start. The work never fit, so the customer's deletion could never complete.
  //
  // The three changes that make it fit are all about RECORDED PROGRESS rather than raw speed:
  // objects go out in bounded-concurrency batches; each page's ROWS are deleted immediately after
  // its objects, so an attempt that runs out of time still shrinks the remaining set; and the next
  // page is simply the next `find`, because the rows behind it are already gone — no cursor to
  // carry across attempts. A run that hits the soft deadline reports `complete: false`, which the
  // domain handler turns into a retryable refusal: an honest "more to do", never an `ok` over rows
  // that are still there.
  async purgeTenant(tenantId: string): Promise<{ deleted: number; complete: boolean }> {
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings purge');
    // Comfortably inside the 30 s the driver allows, leaving room for the page in flight when the
    // deadline passes plus the reply itself. Deliberately not an env var: a value an operator can
    // raise past the caller's timeout converts an honest incomplete into a transport `unreachable`,
    // which is the failure taxonomy this whole lane exists to keep straight.
    const deadline = Date.now() + RECORDINGS_PURGE_SOFT_DEADLINE_MS;
    let deleted = 0;

    for (;;) {
      const rows = (await this.recordingModel
        .find({ tenantId: normalizedTenantId }, { storageBucket: 1, vaultKey: 1 })
        .limit(RECORDINGS_PURGE_PAGE_SIZE)
        .lean()
        .exec()) as Array<{ _id?: unknown; storageBucket?: string; vaultKey?: string }>;
      if (rows.length === 0) return { deleted, complete: true };

      for (let start = 0; start < rows.length; start += RECORDINGS_PURGE_OBJECT_CONCURRENCY) {
        await Promise.all(
          rows
            .slice(start, start + RECORDINGS_PURGE_OBJECT_CONCURRENCY)
            .map((row) => this.deletePurgedRecordingMedia(normalizedTenantId, row)),
        );
      }

      // Scoped to the tenant AND to this page's ids. The tenant term alone would be correct and is
      // kept anyway: it is the invariant, and an `_id` list can only ever narrow it.
      const result = await this.recordingModel
        .deleteMany({ tenantId: normalizedTenantId, _id: { $in: rows.map((row) => row._id) } })
        .exec();
      deleted += result?.deletedCount ?? 0;

      if (rows.length < RECORDINGS_PURGE_PAGE_SIZE) return { deleted, complete: true };
      if (Date.now() >= deadline) return { deleted, complete: false };
    }
  }

  // Best effort, and deliberately so: a bucket outage must not keep a row un-purgeable forever. The
  // row is the tenant-facing truth; a stray object is logged residue. The tenant-scope re-assertion
  // is NOT best effort — a key outside `tenant/<id>/` throws here and the object is left alone
  // rather than deleted on a purge for a different tenant.
  private async deletePurgedRecordingMedia(
    tenantId: string,
    row: { storageBucket?: string; vaultKey?: string },
  ): Promise<void> {
    const bucket = row.storageBucket ?? process.env.GCS_RECORDINGS_BUCKET ?? undefined;
    if (!bucket || !row.vaultKey || !this.storage.isEnabled()) return;
    try {
      const objectKey = await this.resolveTenantScopedStorageObjectKey(
        tenantId,
        bucket,
        row.vaultKey,
        'recording media',
      );
      await this.storage.deleteObject(bucket, objectKey);
    } catch (error) {
      this.logger.warn(
        `recordings purge: failed to delete media for tenant ${tenantId}: ${
          (error as Error).message
        }`,
      );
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

  private buildThumbnailMetadata(
    id: string,
    tenantId: string,
    cameraId: string | undefined,
    bucket: string,
    objectKey: string,
  ) {
    return {
      id,
      tenantId,
      cameraId,
      bucket,
      objectKey,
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

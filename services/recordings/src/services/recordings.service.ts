import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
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

type ScopedRecordingListQuery = RecordingListQuery & {
  cameraIds?: string[];
};

@Injectable()
export class RecordingsService {
  private readonly logger = new Logger(RecordingsService.name);

  constructor(
    @InjectModel(RecordingEntity.name)
    private readonly recordingModel: Model<RecordingEntity>,
    private readonly vaultService: VaultService,
    private readonly storage: StorageService,
    private readonly mediaOwner?: RecordingsMediaOwnerService,
  ) {}

  async ingest(dto: RecordingIngestInput, tenantId: string) {
    if (!this.mediaOwner) {
      throw new ServiceUnavailableException('recording media owner policy is unavailable');
    }
    this.mediaOwner.assertIngestAllowed(dto);
    const normalizedTenantId = this.requireTenantId(tenantId, 'recording ingest');
    if (!dto?.recordingId) {
      throw new BadRequestException('recordingId is required');
    }
    const rawCameraId = normalizeId(dto.camera?.id) ?? dto.camera?.id;
    const floorId = normalizeId(dto.floor?.id) ?? dto.floor?.id;
    const zoneId = normalizeId(dto.zone?.id) ?? dto.zone?.id;
    if (!rawCameraId || !floorId || !zoneId) {
      throw new BadRequestException('camera.id, floor.id and zone.id are required');
    }
    const cameraId = this.resolveCanonicalCameraId(rawCameraId, floorId);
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

    const doc = await this.recordingModel
      .findOneAndUpdate(
        { id: dto.recordingId, tenantId: normalizedTenantId },
        {
          tenantId: normalizedTenantId,
          id: dto.recordingId,
          cameraId,
          cameraName: normalizeString(dto.camera?.name) ?? dto.camera.id,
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
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .lean()
      .exec();

    return { id: doc?.id ?? dto.recordingId };
  }

  private resolveCanonicalCameraId(cameraId: string, floorId: string) {
    const normalizedCameraId = normalizeId(cameraId) ?? cameraId;
    const normalizedFloorId = normalizeId(floorId) ?? floorId;
    if (/^cam-[A-Za-z0-9]+$/i.test(normalizedCameraId)) {
      return `${normalizedFloorId}-${normalizedCameraId}`;
    }
    return normalizedCameraId;
  }

  async list(query: ScopedRecordingListQuery, tenantId?: string) {
    const { page, limit, camera, cameraId, from, to } = query;
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');

    const targetCamera = normalizeId(cameraId ?? camera);
    const filter: FilterQuery<RecordingEntity> = { tenantId: normalizedTenantId };

    if (targetCamera && targetCamera !== 'all') {
      filter.cameraId = targetCamera;
    } else if (Array.isArray(query.cameraIds)) {
      const normalizedCameraIds = query.cameraIds
        .map((cameraKey) => normalizeId(cameraKey) ?? cameraKey)
        .filter((cameraKey): cameraKey is string => Boolean(cameraKey));
      filter.cameraId = normalizedCameraIds.length > 0 ? { $in: normalizedCameraIds } : { $in: [] };
    }

    if (from) {
      filter.tEnd = {
        ...(filter.tEnd as Record<string, unknown> | undefined),
        $gte: from,
      };
    }

    if (to) {
      filter.tStart = {
        ...(filter.tStart as Record<string, unknown> | undefined),
        $lte: to,
      };
    }

    const pageResult = await paginate<RecordingEntity>(this.recordingModel, {
      page,
      limit,
      filter,
      sort: { tStart: -1 },
    });

    const data = pageResult.data
      .filter((record) => (record as any).id || (record as any)._id)
      .map((record) =>
        this.toListItem(record as RecordingEntity & { _id?: Types.ObjectId }),
      );

    return {
      data,
      meta: pageResult.meta,
    };
  }

  async getSignedUrl(id: string, ttlSec?: number, tenantId?: string, allowedCameraIds?: string[]) {
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');
    const record = await this.findRecording(id, normalizedTenantId);
    this.ensureCameraAllowed(record.cameraId, allowedCameraIds);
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

  async getMediaMetadata(id: string, tenantId?: string, allowedCameraIds?: string[]) {
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');
    const record = await this.findRecording(id, normalizedTenantId);
    this.ensureCameraAllowed(record.cameraId, allowedCameraIds);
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
    const canonicalId = record.id ?? (record._id ? record._id.toString() : id);
    return {
      id: canonicalId,
      tenantId: normalizedTenantId,
      cameraId: record.cameraId,
      bucket,
      objectKey,
      contentType: 'video/mp4',
      fileName: this.fileNameFromObjectKey(objectKey, `${canonicalId}.mp4`),
    };
  }

  async getThumbnailMetadata(id: string, tenantId?: string, allowedCameraIds?: string[]) {
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');
    const record = await this.findRecording(id, normalizedTenantId);
    this.ensureCameraAllowed(record.cameraId, allowedCameraIds);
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
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');
    const record = await this.findRecording(id, normalizedTenantId);
    this.ensureCameraAllowed(record.cameraId, allowedCameraIds);
    return {
      data: this.toListItem(record),
    };
  }

  async getById(id: string, tenantId?: string, allowedCameraIds?: string[]) {
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');
    const record = await this.findRecording(id, normalizedTenantId);
    this.ensureCameraAllowed(record.cameraId, allowedCameraIds);
    return this.toListItem(record);
  }

  async delete(id: string, tenantId?: string, allowedCameraIds?: string[]) {
    const normalizedTenantId = this.requireTenantId(tenantId, 'recordings');
    const record = await this.findRecording(id, normalizedTenantId);
    this.ensureCameraAllowed(record.cameraId, allowedCameraIds);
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

    const filter: FilterQuery<RecordingEntity> = { ...orFilter, tenantId: normalizedTenantId };

    const record = await this.recordingModel.findOne(filter).lean().exec();

    if (!record) {
      throw new NotFoundException(`Recording ${id} not found`);
    }

    return record as RecordingEntity & { _id?: Types.ObjectId };
  }

  private toListItem(
    record: RecordingEntity & { _id?: Types.ObjectId },
  ): RecordingListItem & { tenantId: string } {
    const id = this.resolveRecordId(record);
    const tenantScopedVaultKey = this.isTenantScopedObjectKey(record.tenantId, record.vaultKey)
      ? record.vaultKey
      : undefined;

    return {
      id,
      tenantId: record.tenantId,
      cameraId: record.cameraId,
      cameraName: record.cameraName,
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
      let settled = false;

      const fail = (error: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        const message = error instanceof Error ? error.message : String(error);
        const readable = input as NodeJS.ReadableStream & { destroy?: (error?: Error) => void };
        readable.destroy?.(error instanceof Error ? error : new Error(message));
        inputPipe.destroy();
        ffmpeg.stdin.destroy();
        if (!ffmpeg.killed) {
          ffmpeg.kill('SIGKILL');
        }
        reject(
          new ServiceUnavailableException(
            `recording thumbnail generation failed${message ? `: ${message}` : ''}`,
          ),
        );
      };

      input.on('error', fail);
      inputPipe.on('error', fail);
      ffmpeg.stdin.on('error', (error: NodeJS.ErrnoException) => {
        if (!settled && error.code !== 'EPIPE') {
          fail(error);
        }
      });
      input.pipe(inputPipe).pipe(ffmpeg.stdin);

      ffmpeg.stdout.on('data', (chunk: Buffer) => outputChunks.push(chunk));
      ffmpeg.stderr.on('data', (chunk: Buffer) => errorChunks.push(chunk));
      ffmpeg.on('error', fail);
      ffmpeg.on('close', (code) => {
        if (settled) {
          return;
        }
        const output = Buffer.concat(outputChunks);
        if (code === 0 && output.length > 0) {
          settled = true;
          resolve(output);
          return;
        }
        settled = true;
        const message = Buffer.concat(errorChunks).toString('utf8').trim();
        reject(
          new ServiceUnavailableException(
            `recording thumbnail generation failed${message ? `: ${message}` : ''}`,
          ),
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
      throw new NotFoundException(`Recording for camera "${cameraId}" not found`);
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

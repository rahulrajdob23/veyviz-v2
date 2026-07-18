import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { MediaUploadDecision, RecordingMediaUploadRequest } from '@veyviz/contracts';
import type { RecordingIngestInput } from '../dto/media.dto';
import { StorageService } from './storage.service';

@Injectable()
export class RecordingsMediaOwnerService {
  constructor(private readonly storage: StorageService) {}

  assertIngestAllowed(dto: RecordingIngestInput) {
    this.assertBucketsAllowed([dto.media?.bucket], 'recording media');
  }

  assertReadAllowed(bucket: string) {
    this.assertBucketsAllowed([bucket], 'recording media', true);
  }

  async createUploadUrl(
    dto: RecordingMediaUploadRequest,
    tenantId: string,
  ): Promise<
    MediaUploadDecision & {
      recordingMedia: { bucket: string; objectKey: string };
    }
  > {
    const bucket = this.requireBucket();
    this.assertBucketsAllowed([bucket], 'recording media');
    const normalizedTenantId = this.requireSegment(tenantId, 'tenant');
    const recordingId = this.requireSegment(dto.recordingId, 'recordingId');
    const cameraId = this.resolveCameraId(dto);
    const safeStem = this.safeFileStem(dto.fileName);
    const fileName = `${safeStem ?? 'clip'}.mp4`;
    const objectKey = [
      'tenants',
      normalizedTenantId,
      'recordings',
      ...(cameraId ? [cameraId] : []),
      recordingId,
      fileName,
    ].join('/');
    const ttlSeconds = this.resolveUploadTtl(dto.ttlSeconds);
    const signed = await this.storage.createSignedUploadUrl(bucket, objectKey, {
      contentType: dto.contentType,
      ttlSeconds,
    });
    return {
      bucket,
      objectKey,
      uploadUrl: signed.url,
      method: 'PUT',
      expiresAt: signed.exp,
      expiresInSeconds: ttlSeconds,
      headers: { 'Content-Type': dto.contentType },
      recordingMedia: { bucket, objectKey },
    };
  }

  private requireBucket() {
    const bucket = process.env.GCS_RECORDINGS_BUCKET?.trim();
    if (!bucket) {
      throw new ServiceUnavailableException('recording media upload bucket is not configured');
    }
    return bucket;
  }

  private assertBucketsAllowed(buckets: Array<string | undefined>, label: string, read = false) {
    const envName = read
      ? 'RECORDING_MEDIA_READ_ALLOWED_BUCKETS'
      : 'RECORDING_MEDIA_INGEST_ALLOWED_BUCKETS';
    const allowed = new Set(
      [
        process.env.GCS_RECORDINGS_BUCKET,
        process.env.GCS_ALERTS_BUCKET,
        ...(process.env[envName] ?? '').split(','),
      ]
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value)),
    );
    const invalid = buckets
      .map((bucket) => bucket?.trim())
      .filter((bucket): bucket is string => Boolean(bucket))
      .filter((bucket) => allowed.size > 0 && !allowed.has(bucket));
    if (invalid.length) {
      if (read) {
        throw new NotFoundException('recording media not found');
      }
      throw new BadRequestException(
        `${label} bucket is not in the configured media bucket allowlist`,
      );
    }
  }

  private resolveCameraId(dto: RecordingMediaUploadRequest) {
    if (!dto.camera?.id) return undefined;
    const cameraId = this.requireSegment(dto.camera.id, 'cameraId');
    const floorId = dto.floor?.id ? this.requireSegment(dto.floor.id, 'floorId') : undefined;
    if (/^cam-[A-Za-z0-9]+$/i.test(cameraId)) {
      if (!floorId) {
        throw new BadRequestException(
          'floor.id is required when recording upload uses a short camera.id',
        );
      }
      return `${floorId}-${cameraId}`;
    }
    return cameraId;
  }

  private resolveUploadTtl(requested?: number) {
    const configured = Number(
      process.env.RECORDING_MEDIA_UPLOAD_URL_TTL_SECONDS ??
        process.env.ALERT_MEDIA_UPLOAD_URL_TTL_SECONDS ??
        '300',
    );
    const ttl = requested ?? configured;
    return Number.isFinite(ttl) ? Math.min(900, Math.max(60, Math.trunc(ttl))) : 300;
  }

  private requireSegment(value: string, label: string) {
    const trimmed = value?.trim();
    if (!trimmed || /[/\\]/.test(trimmed) || trimmed === '.' || trimmed === '..') {
      throw new BadRequestException(`${label} cannot be used in a media object key`);
    }
    return trimmed;
  }

  private safeFileStem(fileName?: string) {
    const lastSegment = fileName
      ?.trim()
      .split(/[/\\]+/)
      .filter(Boolean)
      .pop();
    if (!lastSegment) return undefined;
    const stem = lastSegment.replace(/\.[^.]+$/, '');
    const safe = stem.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '');
    return safe.slice(0, 80) || undefined;
  }
}

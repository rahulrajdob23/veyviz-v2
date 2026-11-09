import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type {
  AlertMediaUploadRequest,
  MediaUploadDecision,
} from '@veyviz/contracts';
import type { AlertIngestInput } from '../dto/media.dto';
import { StorageService } from './storage.service';
import type { AlertEntity } from '../models/alert.model';
import { sanitizeObjectKey } from '../utils/storage';

@Injectable()
export class AlertsMediaOwnerService {
  constructor(private readonly storage: StorageService) {}

  retainedSnapshotObjectKey(alert: Pick<AlertEntity,'id'|'tenantId'|'cameraId'|'snapshotBucket'|'snapshotObjectKey'>,
    scope: {tenantId:string;registryId:string}): string | undefined {
    if(alert.tenantId!==scope.tenantId||alert.cameraId!==scope.registryId||!alert.id||!alert.snapshotBucket||!alert.snapshotObjectKey)return undefined;
    const key=alert.snapshotObjectKey;
    if(key.length>240||key!==key.trim()||sanitizeObjectKey(alert.snapshotBucket,key)!==key||
      /[\\%?#:\u0000-\u001f\u007f]/u.test(key)||key.split('/').some(part=>!part||part==='.'||part==='..'))return undefined;
    try {
      const tenant=this.requireSegment(scope.tenantId,'tenant'),event=this.requireSegment(alert.id,'alertId');
      if(!key.startsWith(`tenants/${tenant}/alerts/${event}/`))return undefined;
      this.assertReadAllowed(alert.snapshotBucket);
      return key;
    } catch { return undefined; }
  }

  assertIngestAllowed(dto: AlertIngestInput) {
    this.assertBucketsAllowed(
      [dto.snapshot?.bucket, dto.alertRecording?.bucket],
      this.bucketAllowlist('ALERT_MEDIA_INGEST_ALLOWED_BUCKETS'),
      'alert media',
    );
  }

  assertReadAllowed(bucket: string) {
    this.assertBucketsAllowed(
      [bucket],
      this.bucketAllowlist('ALERT_MEDIA_READ_ALLOWED_BUCKETS'),
      'alert media',
    );
  }

  async createUploadUrl(
    dto: AlertMediaUploadRequest,
    tenantId: string,
  ): Promise<
    MediaUploadDecision & { alertMedia: { bucket: string; objectKey: string } }
  > {
    const bucket = this.requireBucket();
    this.assertBucketsAllowed(
      [bucket],
      this.bucketAllowlist('ALERT_MEDIA_INGEST_ALLOWED_BUCKETS'),
      'alert media',
    );
    const normalizedTenantId = this.requireSegment(tenantId, 'tenant');
    const alertId = this.requireSegment(dto.alertId, 'alertId');
    const extension = this.extensionForContentType(dto.contentType);
    const baseName = dto.kind === 'alertRecording' ? 'clip' : 'snapshot';
    const safeStem = this.safeFileStem(dto.fileName);
    const fileName = safeStem
      ? `${baseName}${safeStem === baseName ? '' : `-${safeStem}`}.${extension}`
      : `${baseName}.${extension}`;
    const objectKey = `tenants/${normalizedTenantId}/alerts/${alertId}/${fileName}`;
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
      alertMedia: { bucket, objectKey },
    };
  }

  private requireBucket() {
    const bucket = process.env.GCS_ALERTS_BUCKET?.trim();
    if (!bucket) {
      throw new ServiceUnavailableException(
        'alert media upload bucket is not configured',
      );
    }
    return bucket;
  }

  private bucketAllowlist(envName: string) {
    return new Set(
      [
        process.env.GCS_ALERTS_BUCKET,
        ...(process.env[envName] ?? '').split(','),
      ]
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value)),
    );
  }

  private assertBucketsAllowed(
    buckets: Array<string | undefined>,
    allowed: Set<string>,
    label: string,
  ) {
    const invalid = buckets
      .map((bucket) => bucket?.trim())
      .filter((bucket): bucket is string => Boolean(bucket))
      .filter((bucket) => allowed.size > 0 && !allowed.has(bucket));
    if (invalid.length) {
      throw new BadRequestException(
        `${label} bucket is not in the configured media bucket allowlist`,
      );
    }
  }

  private resolveUploadTtl(requested?: number) {
    const configured = Number(
      process.env.ALERT_MEDIA_UPLOAD_URL_TTL_SECONDS ?? '300',
    );
    const ttl = requested ?? configured;
    return Number.isFinite(ttl)
      ? Math.min(900, Math.max(60, Math.trunc(ttl)))
      : 300;
  }

  private extensionForContentType(contentType: string) {
    if (contentType === 'image/jpeg') return 'jpg';
    if (contentType === 'image/png') return 'png';
    if (contentType === 'image/webp') return 'webp';
    return 'mp4';
  }

  private requireSegment(value: string, label: string) {
    const trimmed = value?.trim();
    if (
      !trimmed ||
      /[/\\]/.test(trimmed) ||
      trimmed === '.' ||
      trimmed === '..'
    ) {
      throw new BadRequestException(
        `${label} cannot be used in a media object key`,
      );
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

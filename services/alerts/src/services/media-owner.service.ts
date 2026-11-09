import { BadRequestException, Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import type { AlertMediaUploadRequest } from '@veyviz/contracts';
import type { AlertIngestInput } from '../dto/media.dto';
import { AlertMediaUploadGrantService } from '../uploads/alert-media-upload-grant.service';

@Injectable()
export class AlertsMediaOwnerService {
  constructor(private readonly uploads: AlertMediaUploadGrantService) {}

  assertIngestAllowed(dto: AlertIngestInput) {
    this.assertBucketsAllowed([dto.snapshot?.bucket, dto.alertRecording?.bucket],
      this.bucketAllowlist('ALERT_MEDIA_INGEST_ALLOWED_BUCKETS'));
  }
  assertReadAllowed(bucket: string) {
    this.assertBucketsAllowed([bucket], this.bucketAllowlist('ALERT_MEDIA_READ_ALLOWED_BUCKETS'));
  }
  createUploadUrl(dto: AlertMediaUploadRequest, tenantId: string) {
    return this.uploads.issue(tenantId, dto);
  }
  prepareTenantPurge(tenantId: string, purgeId: string) {
    return this.uploads.prepareTenantPurge(tenantId, purgeId);
  }
  authorizeTenantPurge(tenantId: string, purgeId: string) {
    return this.uploads.authorizePurge(tenantId, purgeId);
  }
  purgeConfirmedInSession(tenantId: string, session: ClientSession, purgeId: string) {
    return this.uploads.purgeConfirmedInSession(tenantId, session, purgeId);
  }
  private bucketAllowlist(envName: string) {
    return new Set([process.env.GCS_ALERTS_BUCKET, ...(process.env[envName] ?? '').split(',')]
      .map(value => value?.trim()).filter((value): value is string => Boolean(value)));
  }
  private assertBucketsAllowed(buckets: Array<string | undefined>, allowed: Set<string>) {
    if (buckets.map(bucket => bucket?.trim()).filter(Boolean).some(bucket => allowed.size > 0 && !allowed.has(bucket!)))
      throw new BadRequestException('alert media bucket is not in the configured media bucket allowlist');
  }
}

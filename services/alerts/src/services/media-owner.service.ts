import { BadRequestException, Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import type { AlertMediaUploadRequest } from '@veyviz/contracts';
import type { AlertIngestInput } from '../dto/media.dto';
import type { AlertEntity } from '../models/alert.model';
import { sanitizeObjectKey } from '../utils/storage';
import { AlertMediaUploadGrantService } from '../uploads/alert-media-upload-grant.service';

@Injectable()
export class AlertsMediaOwnerService {
  constructor(private readonly uploads: AlertMediaUploadGrantService) {}

  retainedSnapshotObjectKey(alert: Pick<AlertEntity,'id'|'tenantId'|'cameraId'|'snapshotBucket'|'snapshotObjectKey'>,
    scope: {tenantId:string;registryId:string}): string | undefined {
    if(alert.tenantId!==scope.tenantId||alert.cameraId!==scope.registryId||!alert.id||!alert.snapshotBucket||!alert.snapshotObjectKey)return undefined;
    const key=alert.snapshotObjectKey;
    if(key.length>240||key!==key.trim()||sanitizeObjectKey(alert.snapshotBucket,key)!==key||
      /[\\%?#\u0000-\u001f\u007f]/u.test(key)||key.split('/').some(part=>!part||part==='.'||part==='..'))return undefined;
    try {
      const tenant=this.requireSegment(scope.tenantId,'tenant'),event=this.requireSegment(alert.id,'alertId');
      if(!key.startsWith(`tenants/${tenant}/alerts/${event}/`))return undefined;
      this.assertReadAllowed(alert.snapshotBucket);
      return key;
    } catch { return undefined; }
  }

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
  private requireSegment(value: string, label: string) {
    if (!value || value !== value.trim() || /[/\\\u0000-\u001f\u007f]/u.test(value) || value === '.' || value === '..')
      throw new BadRequestException(`${label} cannot be used in a media object key`);
    return value;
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

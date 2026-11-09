import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RecordingMediaUploadRequest } from '@veyviz/contracts';
import { RecordingUploadRequestSchema, RecordingIngestUploadMediaSchema } from '@veyviz/contracts/dist/recording-upload-grant';
import type { ClientSession } from 'mongoose';
import type { RecordingIngestInput } from '../dto/media.dto';
import { StorageService } from './storage.service';
import type { ClientProxy } from '@nestjs/microservices';
import { defaultIfEmpty, firstValueFrom, timeout } from 'rxjs';
import { readFileSync } from 'node:fs';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { resolveRecordingWriteCamera } from './recording-write-scope';
import { RecordingSiteWriteBarrierService } from './recording-site-write-barrier.service';
import { RecordingUploadGrantService, type VerifiedRecordingUpload } from '../uploads/recording-upload-grant.service';

@Injectable()
export class RecordingsMediaOwnerService {
  constructor(_storage: StorageService, @Optional() topologyClient?: Pick<ClientProxy, 'send'>,
    @Optional() _siteWrites?: RecordingSiteWriteBarrierService,
    @Optional() private readonly uploadGrants?: RecordingUploadGrantService) {
    this.topologyClient = topologyClient ?? createInternalTcpClient({ hostEnvKeys: ['TOPOLOGY_SERVICE_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT'], defaultHost: 'topology-service' });
  }
  private readonly topologyClient: Pick<ClientProxy, 'send'>;

  assertIngestAllowed(dto: RecordingIngestInput) {
    const parsed = RecordingIngestUploadMediaSchema.safeParse(dto.media);
    if (!parsed.success) throw new BadRequestException('Recording media requires an owner upload grant or its exact legacy GCS tuple');
  }

  assertReadAllowed(bucket: string) {
    this.assertBucketsAllowed([bucket], 'recording media', true);
  }

  async createUploadUrl(
    dto: RecordingMediaUploadRequest,
    tenantId: string,
  ) {
    const parsed = RecordingUploadRequestSchema.safeParse(dto);
    if (!parsed.success) throw new BadRequestException('Recording upload request is invalid');
    const request = parsed.data;
    const normalizedTenantId = this.requireSegment(tenantId, 'tenant');
    this.requireSegment(request.recordingId, 'recordingId');
    const cameraRef = this.resolveCameraId(request);
    if (!cameraRef) throw new BadRequestException('registered camera resourceId is required');
    const internalToken = resolveSecretEnvValue({ fileKeys: ['INTERNAL_SERVICE_TOKEN_FILE'], valueKeys: ['INTERNAL_SERVICE_TOKEN'],
      readFile: (path) => readFileSync(path, 'utf8') });
    if (!internalToken) throw new ServiceUnavailableException('recording topology owner authority is unavailable');
    const { cameraId, siteId } = await resolveRecordingWriteCamera(normalizedTenantId, cameraRef, undefined, (cmd, body) => firstValueFrom(
      this.topologyClient.send({ cmd }, { ...body, internalToken }).pipe(timeout(2_000), defaultIfEmpty(undefined))));
    if (!this.uploadGrants) throw new ServiceUnavailableException('Recording upload owner is unavailable');
    return this.uploadGrants.issue(normalizedTenantId, cameraId, siteId, { ...request, ttlSeconds: this.resolveUploadTtl(request.ttlSeconds) });
  }

  async verifyIngest(dto: RecordingIngestInput, tenantId: string) {
    this.assertIngestAllowed(dto);
    if (!this.uploadGrants) throw new ServiceUnavailableException('Recording upload owner is unavailable');
    const internalToken = resolveSecretEnvValue({ fileKeys: ['INTERNAL_SERVICE_TOKEN_FILE'], valueKeys: ['INTERNAL_SERVICE_TOKEN'], readFile: path => readFileSync(path, 'utf8') });
    if (!internalToken) throw new ServiceUnavailableException('Recording topology authority is unavailable');
    const scope = await resolveRecordingWriteCamera(tenantId, dto.camera.id, dto.site?.id, (cmd, body) => firstValueFrom(
      this.topologyClient.send({ cmd }, { ...body, internalToken }).pipe(timeout(2_000), defaultIfEmpty(undefined))));
    if (scope.cameraId !== dto.camera.id || scope.siteId !== dto.site?.id) throw new BadRequestException('Recording canonical scope changed');
    return this.uploadGrants.verify(tenantId, dto);
  }

  consumeUpload(upload: VerifiedRecordingUpload, session: ClientSession) {
    if (!this.uploadGrants) throw new ServiceUnavailableException('Recording upload owner is unavailable');
    return this.uploadGrants.consume(upload, session);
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
    const cameraId = this.requireSegment(dto.camera.id, 'cameraResourceId');
    if (/^cam-[A-Za-z0-9]+$/i.test(cameraId)) {
      throw new BadRequestException('registered camera resourceId is required');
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

}

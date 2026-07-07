import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import {
  AlertIngestInput,
  AlertMediaUploadUrlInput,
  RecordingIngestInput,
  RecordingMediaUploadUrlInput,
} from '../../dto/media.dto';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { sendNestTcpInternalRpc } from '../../common/internal-rpc-client';
import { throwRpcHttpException } from '../../common/rpc-http-error';
import { StorageService } from '../../services/storage.service';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import type { RequestUser } from '../../auth/types';

type AlertMediaKind = 'preview' | 'clip' | 'download';

type MediaMetadata = {
  id?: string;
  tenantId?: string;
  cameraId?: string;
  bucket?: string;
  objectKey?: string;
  contentType?: string;
  fileName?: string;
};

type MediaStreamInput = {
  tenantId: string;
  user?: RequestUser;
  sourceIp?: string;
  rangeHeader?: string;
};

type InternalMessage<T> = {
  tenantId: string;
  internalToken?: string;
  body: T;
};

@Injectable()
export class MediaService {
  private readonly recordingsClient: ClientProxy;
  private readonly alertsClient: ClientProxy;

  constructor(
    private readonly storageService: StorageService,
    private readonly permissionsResolver: PermissionsResolverService,
  ) {
    const recordingsHost = process.env.RECORDINGS_SERVICE_HOST?.trim();
    if (!recordingsHost) {
      throw new Error(
        'RECORDINGS_SERVICE_HOST is required for media ingest calls.',
      );
    }
    this.recordingsClient = createInternalTcpClient({
      hostEnvKeys: ['RECORDINGS_SERVICE_HOST'],
      portEnvKeys: ['RECORDINGS_SERVICE_PORT'],
      defaultHost: recordingsHost,
    });

    const alertsHost = process.env.ALERTS_SERVICE_HOST?.trim();
    if (!alertsHost) {
      throw new Error(
        'ALERTS_SERVICE_HOST is required for alert ingest calls.',
      );
    }
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST'],
      portEnvKeys: ['ALERTS_SERVICE_PORT'],
      defaultHost: alertsHost,
    });
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }

    return {
      ...payload,
      internalToken: token,
    } as T;
  }

  ingestRecording(dto: RecordingIngestInput, tenantId: string) {
    this.assertMediaBucketsAllowed(
      'recording media',
      [dto.media?.bucket],
      this.recordingIngestAllowedBuckets(),
    );
    const payload: InternalMessage<RecordingIngestInput> =
      this.withInternalToken({
        tenantId,
        body: dto,
      });
    return this.sendMediaIngest(this.recordingsClient, {
      command: 'recordings.ingest',
      tenantId,
      payload,
    });
  }

  ingestAlert(dto: AlertIngestInput, tenantId: string) {
    this.assertMediaBucketsAllowed(
      'alert media',
      [dto.snapshot?.bucket, dto.alertRecording?.bucket],
      this.alertIngestAllowedBuckets(),
    );
    const payload: InternalMessage<AlertIngestInput> = this.withInternalToken({
      tenantId,
      body: dto,
    });
    return this.sendMediaIngest(this.alertsClient, {
      command: 'alerts.ingest',
      tenantId,
      payload,
    });
  }

  async createAlertMediaUploadUrl(
    dto: AlertMediaUploadUrlInput,
    tenantId: string,
  ) {
    const bucket = process.env.GCS_ALERTS_BUCKET?.trim();
    if (!bucket) {
      throw new ServiceUnavailableException(
        'alert media upload bucket is not configured',
      );
    }
    const resolvedTenantId = this.requireObjectKeySegment(tenantId, 'tenant');
    const objectKey = this.buildAlertMediaObjectKey(dto, resolvedTenantId);
    const ttlSeconds = this.resolveUploadTtl(dto.ttlSeconds);
    const signed = await this.storageService.createSignedUploadUrl(
      bucket,
      objectKey,
      {
        contentType: dto.contentType,
        ttlSeconds,
      },
    );

    return {
      bucket,
      objectKey,
      uploadUrl: signed.url,
      method: 'PUT' as const,
      expiresAt: signed.exp,
      expiresInSeconds: ttlSeconds,
      headers: {
        'Content-Type': dto.contentType,
      },
      alertMedia: {
        bucket,
        objectKey,
      },
    };
  }

  async createRecordingMediaUploadUrl(
    dto: RecordingMediaUploadUrlInput,
    tenantId: string,
  ) {
    const bucket = process.env.GCS_RECORDINGS_BUCKET?.trim();
    if (!bucket) {
      throw new ServiceUnavailableException(
        'recording media upload bucket is not configured',
      );
    }
    const resolvedTenantId = this.requireObjectKeySegment(tenantId, 'tenant');
    const objectKey = this.buildRecordingMediaObjectKey(dto, resolvedTenantId);
    const ttlSeconds = this.resolveUploadTtl(dto.ttlSeconds);
    const signed = await this.storageService.createSignedUploadUrl(
      bucket,
      objectKey,
      {
        contentType: dto.contentType,
        ttlSeconds,
      },
    );

    return {
      bucket,
      objectKey,
      uploadUrl: signed.url,
      method: 'PUT' as const,
      expiresAt: signed.exp,
      expiresInSeconds: ttlSeconds,
      headers: {
        'Content-Type': dto.contentType,
      },
      recordingMedia: {
        bucket,
        objectKey,
      },
    };
  }

  async streamAlertMedia(
    input: MediaStreamInput & { alertId: string; kind: AlertMediaKind },
  ) {
    const tenantId = this.requireObjectKeySegment(input.tenantId, 'tenant');
    const alertId = this.requireObjectKeySegment(input.alertId, 'alertId');
    const mediaKind = input.kind === 'preview' ? 'snapshot' : 'alertRecording';
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'alerts.alerts.read',
      input.user,
      input.sourceIp,
    );
    const metadata = await this.sendMediaMetadata<MediaMetadata>(
      this.alertsClient,
      {
        command: 'alerts.media_metadata',
        tenantId,
        payload: this.withInternalToken({
          tenantId,
          id: alertId,
          kind: mediaKind,
          allowedCameraIds,
        }),
      },
    );
    return this.streamResolvedMedia(metadata, {
      tenantId,
      allowedCameraIds,
      allowedBuckets: this.alertReadAllowedBuckets(),
      rangeHeader: input.rangeHeader,
      dispositionType: input.kind === 'download' ? 'attachment' : 'inline',
      fallbackFileName:
        input.kind === 'preview'
          ? `${alertId}-snapshot.jpg`
          : input.kind === 'download'
            ? `${alertId}-alert-recording.mp4`
            : `${alertId}-clip.mp4`,
    });
  }

  async streamRecordingClip(input: MediaStreamInput & { recordingId: string }) {
    const tenantId = this.requireObjectKeySegment(input.tenantId, 'tenant');
    const recordingId = this.requireObjectKeySegment(
      input.recordingId,
      'recordingId',
    );
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      'recording.files.read',
      input.user,
      input.sourceIp,
    );
    const metadata = await this.sendMediaMetadata<MediaMetadata>(
      this.recordingsClient,
      {
        command: 'recordings.media_metadata',
        tenantId,
        payload: this.withInternalToken({
          tenantId,
          id: recordingId,
          allowedCameraIds,
        }),
      },
    );
    return this.streamResolvedMedia(metadata, {
      tenantId,
      allowedCameraIds,
      allowedBuckets: this.recordingReadAllowedBuckets(),
      rangeHeader: input.rangeHeader,
      dispositionType: 'inline',
      fallbackFileName: `${recordingId}.mp4`,
    });
  }

  private async sendMediaIngest<TResponse>(
    client: ClientProxy,
    request: {
      command: string;
      tenantId: string;
      payload: InternalMessage<AlertIngestInput | RecordingIngestInput>;
    },
  ): Promise<TResponse> {
    try {
      return await sendNestTcpInternalRpc<TResponse>(client, request);
    } catch (error) {
      throwRpcHttpException(error, {
        badRequestMessagePattern:
          /(?:is required|is not registered|does not match|invalid|missing)/i,
        fallbackMessage: 'media ingest failed',
      });
    }
  }

  private async sendMediaMetadata<TResponse>(
    client: ClientProxy,
    request: {
      command: string;
      tenantId: string;
      payload: Record<string, unknown>;
    },
  ): Promise<TResponse> {
    try {
      return await sendNestTcpInternalRpc<TResponse>(client, request);
    } catch (error) {
      throwRpcHttpException(error, {
        badRequestMessagePattern:
          /(?:is required|does not match|invalid|missing|outside tenant scope)/i,
        notFoundMessagePattern: /(?:not found|not readable)/i,
        fallbackMessage: 'media metadata lookup failed',
      });
    }
  }

  private async streamResolvedMedia(
    metadata: MediaMetadata,
    options: {
      tenantId: string;
      allowedCameraIds?: string[];
      allowedBuckets: Set<string>;
      rangeHeader?: string;
      dispositionType: 'inline' | 'attachment';
      fallbackFileName: string;
    },
  ) {
    if (metadata?.tenantId && metadata.tenantId !== options.tenantId) {
      throw new NotFoundException('media not found');
    }
    this.ensureCameraAllowed(metadata.cameraId, options.allowedCameraIds);
    if (!metadata.bucket?.trim() || !metadata.objectKey?.trim()) {
      throw new BadRequestException('media object metadata is incomplete');
    }
    this.ensureBucketReadable(metadata.bucket, options.allowedBuckets);
    const objectKey = metadata.objectKey
      .replace(/^\/+/, '')
      .replace(/^\.[/\\]+/, '');
    if (!this.isTenantScopedObjectKey(options.tenantId, objectKey)) {
      throw new BadRequestException('media object key is outside tenant scope');
    }
    const result = await this.createPrivateMediaReadStream(
      metadata.bucket,
      objectKey,
      { rangeHeader: options.rangeHeader },
    );
    const fileName = this.safeDownloadFileName(
      metadata.fileName ?? options.fallbackFileName,
    );
    const headers = {
      ...result.headers,
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    };
    return {
      ...result,
      headers,
      contentType:
        metadata.contentType ??
        result.contentType ??
        'application/octet-stream',
      contentDisposition: `${options.dispositionType}; filename="${fileName}"`,
    };
  }

  private async createPrivateMediaReadStream(
    bucket: string,
    objectKey: string,
    options: { rangeHeader?: string },
  ) {
    try {
      return await this.storageService.createReadStream(
        bucket,
        objectKey,
        options,
      );
    } catch (error) {
      if (this.isStorageObjectUnavailable(error)) {
        throw new NotFoundException('media not found');
      }
      throw error;
    }
  }

  private isStorageObjectUnavailable(error: unknown) {
    const maybeError = error as {
      code?: unknown;
      statusCode?: unknown;
      message?: unknown;
    };
    const code = maybeError?.code ?? maybeError?.statusCode;
    if (code === 403 || code === 404) {
      return true;
    }
    const message =
      typeof maybeError?.message === 'string' ? maybeError.message : '';
    return /(?:storage\.objects\.get|permission .*denied|not found|does not exist)/i.test(
      message,
    );
  }

  private async resolveAllowedCameraIds(
    tenantId: string,
    permissionId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<string[] | undefined> {
    const principalIds = this.getPrincipalIds(user);
    if (!user) {
      return undefined;
    }
    if (principalIds.length === 0) {
      return [];
    }
    return this.permissionsResolver.resolveAllowedCameraIds(
      tenantId,
      user.principalType ?? 'user',
      principalIds,
      permissionId,
      sourceIp?.trim() || undefined,
    );
  }

  private getPrincipalIds(user?: RequestUser): string[] {
    if (!user) return [];
    return Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
  }

  private ensureCameraAllowed(
    cameraId: string | undefined,
    allowedCameraIds?: string[],
  ) {
    if (!Array.isArray(allowedCameraIds)) {
      return;
    }
    if (!cameraId) {
      throw new NotFoundException('media not found');
    }
    const allowed = new Set(allowedCameraIds.map((value) => value.trim()));
    if (!allowed.has(cameraId.trim())) {
      throw new NotFoundException('media not found');
    }
  }

  private ensureBucketReadable(bucket: string, allowedBuckets: Set<string>) {
    if (allowedBuckets.size === 0) {
      return;
    }
    if (!allowedBuckets.has(bucket.trim())) {
      throw new NotFoundException('media not found');
    }
  }

  private isTenantScopedObjectKey(tenantId: string, objectKey: string) {
    return (
      objectKey.startsWith(`tenants/${tenantId}/`) ||
      objectKey.startsWith(`${tenantId}/`)
    );
  }

  private buildAlertMediaObjectKey(
    dto: AlertMediaUploadUrlInput,
    tenantId: string,
  ) {
    const alertId = this.requireObjectKeySegment(dto.alertId, 'alertId');
    const extension = this.extensionForContentType(dto.contentType);
    const baseName = dto.kind === 'alertRecording' ? 'clip' : 'snapshot';
    const safeStem = this.safeFileStem(dto.fileName);
    const fileName = safeStem
      ? `${baseName}${safeStem === baseName ? '' : `-${safeStem}`}.${extension}`
      : `${baseName}.${extension}`;
    return `tenants/${tenantId}/alerts/${alertId}/${fileName}`;
  }

  private buildRecordingMediaObjectKey(
    dto: RecordingMediaUploadUrlInput,
    tenantId: string,
  ) {
    const recordingId = this.requireObjectKeySegment(
      dto.recordingId,
      'recordingId',
    );
    const cameraId = dto.camera?.id
      ? this.requireObjectKeySegment(dto.camera.id, 'cameraId')
      : undefined;
    const extension = this.extensionForContentType(dto.contentType);
    const safeStem = this.safeFileStem(dto.fileName);
    const fileName = safeStem
      ? `${safeStem}.${extension}`
      : `clip.${extension}`;
    const pathParts = cameraId
      ? ['tenants', tenantId, 'recordings', cameraId, recordingId, fileName]
      : ['tenants', tenantId, 'recordings', recordingId, fileName];
    return pathParts.join('/');
  }

  private resolveUploadTtl(requestedTtl?: number) {
    const configured = Number(
      process.env.ALERT_MEDIA_UPLOAD_URL_TTL_SECONDS ?? '300',
    );
    const ttl = requestedTtl ?? configured;
    if (!Number.isFinite(ttl)) {
      return 300;
    }
    return Math.min(900, Math.max(60, Math.trunc(ttl)));
  }

  private extensionForContentType(
    contentType: AlertMediaUploadUrlInput['contentType'],
  ) {
    if (contentType === 'image/jpeg') return 'jpg';
    if (contentType === 'image/png') return 'png';
    if (contentType === 'image/webp') return 'webp';
    return 'mp4';
  }

  private requireObjectKeySegment(value: string, label: string) {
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

  private alertIngestAllowedBuckets() {
    return this.mediaBucketAllowlist('ALERT_MEDIA_INGEST_ALLOWED_BUCKETS', [
      process.env.GCS_ALERTS_BUCKET,
    ]);
  }

  private alertReadAllowedBuckets() {
    return this.mediaBucketAllowlist('ALERT_MEDIA_READ_ALLOWED_BUCKETS', [
      process.env.GCS_ALERTS_BUCKET,
    ]);
  }

  private recordingIngestAllowedBuckets() {
    return this.mediaBucketAllowlist('RECORDING_MEDIA_INGEST_ALLOWED_BUCKETS', [
      process.env.GCS_RECORDINGS_BUCKET,
      process.env.GCS_ALERTS_BUCKET,
    ]);
  }

  private recordingReadAllowedBuckets() {
    return this.mediaBucketAllowlist('RECORDING_MEDIA_READ_ALLOWED_BUCKETS', [
      process.env.GCS_RECORDINGS_BUCKET,
      process.env.GCS_ALERTS_BUCKET,
    ]);
  }

  private mediaBucketAllowlist(
    envName: string,
    defaults: Array<string | undefined>,
  ) {
    return new Set(
      [
        ...defaults,
        ...(process.env[envName] ?? '')
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean),
      ]
        .map((entry) => entry?.trim())
        .filter((entry): entry is string => Boolean(entry)),
    );
  }

  private assertMediaBucketsAllowed(
    label: string,
    buckets: Array<string | undefined>,
    allowedBuckets: Set<string>,
  ) {
    if (allowedBuckets.size === 0) {
      return;
    }
    const invalid = buckets
      .map((bucket) => bucket?.trim())
      .filter((bucket): bucket is string => Boolean(bucket))
      .filter((bucket) => !allowedBuckets.has(bucket));
    if (invalid.length) {
      throw new BadRequestException(
        `${label} bucket is not in the configured media bucket allowlist`,
      );
    }
  }

  private safeFileStem(fileName?: string) {
    const lastSegment = fileName
      ?.trim()
      .split(/[/\\]+/)
      .filter(Boolean)
      .pop();
    if (!lastSegment) return undefined;
    const withoutExtension = lastSegment.replace(/\.[^.]+$/, '');
    const safe = withoutExtension
      .replace(/[^A-Za-z0-9_.-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
    return safe || undefined;
  }

  private safeDownloadFileName(fileName: string) {
    const lastSegment = fileName
      .trim()
      .split(/[/\\]+/)
      .filter(Boolean)
      .pop();
    const safe = (lastSegment || 'media.bin')
      .replace(/[^A-Za-z0-9_.-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120);
    return safe || 'media.bin';
  }
}

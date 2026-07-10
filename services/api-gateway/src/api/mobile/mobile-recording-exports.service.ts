import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import crypto from 'node:crypto';
import {
  sendNestTcpInternalRpc,
  SINGLE_TRANSIENT_TCP_RETRY,
} from '../../common/internal-rpc-client';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type { RequestUser } from '../../auth/types';
import { RecordingsService } from '../recordings/recordings.service';
import { StorageService } from '../../services/storage.service';

type RequestContext = {
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

type ExportDownloadTokenPayload = {
  aud: 'mobile-recording-export-download';
  sub: string;
  tenant: string;
  recordingId: string;
  jobId: string;
  variant: 'mp4-export';
  iat: number;
  exp: number;
  jti: string;
};

const TOKEN_HEADER = {
  alg: 'HS256',
  typ: 'JWT',
} as const;

@Injectable()
export class MobileRecordingExportsService {
  private readonly topologyClient: ClientProxy;

  constructor(
    private readonly recordings: RecordingsService,
    private readonly storage?: StorageService,
  ) {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });
  }

  async requestExport(
    recordingId: string,
    body: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const principalSub = requirePrincipal(user);
    const idempotencyKey = parseIdempotencyKey(body.idempotencyKey);
    if (!idempotencyKey.ok) {
      return idempotencyKey.error;
    }
    const recording = await this.recordings.getMetadataForMobileExport(
      recordingId,
      tenantId,
      user,
      context.sourceIp,
    );
    const recordingData = object((recording as { data?: unknown }).data ?? recording);
    if (!recordingData.id && !recordingData.recordingId) {
      return mobileError(
        'MOBILE_NOT_FOUND',
        'Recording is not available for mobile export.',
      );
    }
    const recordingTenantId = stringValue(recordingData.tenantId);
    if (recordingTenantId && recordingTenantId !== tenantId) {
      return mobileError(
        'MOBILE_TENANT_MISMATCH',
        'Recording export target tenant mismatch.',
      );
    }
    const canonicalRecordingId =
      stringValue(recordingData.recordingId) ?? stringValue(recordingData.id) ?? recordingId;
    const result = await this.sendTopology(
      'mobile.recording-export.request',
      tenantId,
      {
        id: canonicalRecordingId,
        requestId: context.requestId,
        sourceIp: context.sourceIp,
        userAgent: context.userAgent,
        body: {
          principalSub,
          idempotencyKey: idempotencyKey.value,
          cameraId: stringValue(recordingData.cameraId),
          format: body.format ?? 'mp4',
          includeWatermark: body.includeWatermark !== false,
        },
      },
    );
    return {
      data: scrubExportJob((result as { data?: unknown }).data),
      meta: {
        action: 'recording_export_queued',
      },
    };
  }

  async getExportStatus(
    recordingId: string,
    jobId: string,
    tenantId: string,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const principalSub = requirePrincipal(user);
    const parsedJobId = parseJobId(jobId);
    if (!parsedJobId.ok) {
      return parsedJobId.error;
    }
    const recording = await this.recordings.getMetadataForMobileExport(
      recordingId,
      tenantId,
      user,
      context.sourceIp,
    );
    const recordingData = object((recording as { data?: unknown }).data ?? recording);
    if (!recordingData.id && !recordingData.recordingId) {
      return mobileError(
        'MOBILE_NOT_FOUND',
        'Recording export status is not available.',
      );
    }
    const recordingTenantId = stringValue(recordingData.tenantId);
    if (recordingTenantId && recordingTenantId !== tenantId) {
      return mobileError(
        'MOBILE_TENANT_MISMATCH',
        'Recording export status tenant mismatch.',
      );
    }
    const canonicalRecordingId =
      stringValue(recordingData.recordingId) ?? stringValue(recordingData.id) ?? recordingId;
    const result = await this.sendTopology(
      'mobile.recording-export.get',
      tenantId,
      {
        id: parsedJobId.value,
        requestId: context.requestId,
        sourceIp: context.sourceIp,
        userAgent: context.userAgent,
        query: {
          principalSub,
          recordingId: canonicalRecordingId,
        },
      },
    );
    const job = scrubExportJob((result as { data?: unknown }).data);
    if (!job?.jobId) {
      return mobileError(
        'MOBILE_NOT_FOUND',
        'Recording export job is not available.',
      );
    }
    return {
      data: job,
      meta: {
        action: 'recording_export_status',
        pollAfterSeconds: 3,
      },
    };
  }

  async issueDownloadToken(
    recordingId: string,
    jobId: string,
    body: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    context: RequestContext = {},
  ) {
    const secret = exportDownloadSecret();
    if (!secret) {
      return mobileError(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        'Mobile recording export signing is not configured.',
      );
    }
    const principalSub = requirePrincipal(user);
    const parsedJobId = parseJobId(jobId);
    if (!parsedJobId.ok) {
      return parsedJobId.error;
    }
    const target = await this.resolveRecordingExportTarget(
      recordingId,
      tenantId,
      user,
      context,
      'Recording export download is not available.',
      'Recording export download tenant mismatch.',
    );
    if (!target.ok) {
      return target.error;
    }

    const status = await this.lookupExportJob(
      parsedJobId.value,
      tenantId,
      principalSub,
      target.recordingId,
      context,
      false,
    );
    const statusJob = scrubExportJob((status as { data?: unknown }).data);
    if (!statusJob?.jobId) {
      return mobileError(
        'MOBILE_NOT_FOUND',
        'Recording export job is not available.',
      );
    }
    if (statusJob.status !== 'completed') {
      return mobileError(
        'MOBILE_ACTION_BACKEND_PENDING',
        'Recording export is not completed yet.',
      );
    }
    if (isExpiredTimestamp(statusJob.expiresAt)) {
      return mobileError(
        'MOBILE_ACTION_BACKEND_PENDING',
        'Recording export is no longer available.',
      );
    }

    const download = await this.lookupExportJob(
      parsedJobId.value,
      tenantId,
      principalSub,
      target.recordingId,
      context,
      true,
    );
    const downloadJob = object((download as { data?: unknown }).data);
    if (!stringValue(downloadJob.exportObjectRef)) {
      return mobileError(
        'MOBILE_ACTION_BACKEND_PENDING',
        'Recording export media is not available yet.',
      );
    }

    const ttlSec = exportDownloadTokenTtlSec(body.ttlSeconds);
    const token = issueSignedExportToken({
      sub: principalSub,
      tenant: tenantId,
      recordingId: target.recordingId,
      jobId: parsedJobId.value,
      ttlSec,
      secret,
    });
    return {
      data: {
        token: token.token,
        tokenType: 'veyviz-mobile-recording-export-download',
        recordingId: target.recordingId,
        jobId: parsedJobId.value,
        downloadStatus: 'ready',
        playbackVariant: 'mp4-export',
        expiresAt: new Date(token.exp * 1000).toISOString(),
        expiresInSec: Math.max(0, token.exp - Math.floor(Date.now() / 1000)),
      },
      meta: {
        action: 'recording_export_download_token_issued',
      },
    };
  }

  async streamCompletedExport(input: {
    recordingId: string;
    jobId: string;
    tenantId: string;
    user?: RequestUser;
    sourceIp?: string;
    rangeHeader?: string;
    exportToken?: string;
    requestId?: string;
    userAgent?: string;
  }) {
    if (!this.storage) {
      throw new ServiceUnavailableException('mobile recording export storage is not configured');
    }
    const token = verifyExportDownloadToken(input.exportToken);
    const subject = stringValue(input.user?.sub);
    if (!subject) {
      throw new UnauthorizedException('recording export download requires auth');
    }
    if (token.sub !== subject) {
      throw new ForbiddenException('recording export token subject mismatch');
    }
    if (token.tenant !== normalize(input.tenantId)) {
      throw new ForbiddenException('recording export token tenant mismatch');
    }
    if (token.jobId !== normalize(input.jobId)) {
      throw new ForbiddenException('recording export token job mismatch');
    }

    const target = await this.resolveRecordingExportTarget(
      input.recordingId,
      input.tenantId,
      input.user,
      {
        requestId: input.requestId,
        sourceIp: input.sourceIp,
        userAgent: input.userAgent,
      },
      'Recording export download is not available.',
      'Recording export download tenant mismatch.',
    );
    if (!target.ok) {
      throw new NotFoundException('recording export not found');
    }
    if (token.recordingId !== target.recordingId) {
      throw new ForbiddenException('recording export token recording mismatch');
    }
    const download = await this.lookupExportJob(
      input.jobId,
      input.tenantId,
      subject,
      target.recordingId,
      {
        requestId: input.requestId,
        sourceIp: input.sourceIp,
        userAgent: input.userAgent,
      },
      true,
    );
    const job = object((download as { data?: unknown }).data);
    if (
      stringValue(job.jobId) !== normalize(input.jobId) ||
      stringValue(job.recordingId) !== target.recordingId
    ) {
      throw new NotFoundException('recording export media not found');
    }
    if (normalizeExportStatus(job.status) !== 'completed') {
      throw new NotFoundException('recording export media not found');
    }
    if (isExpiredTimestamp(job.expiresAt)) {
      throw new NotFoundException('recording export media not found');
    }
    const objectRef = parseGsObjectRef(stringValue(job.exportObjectRef));
    if (!objectRef) {
      throw new NotFoundException('recording export media not found');
    }
    ensureBucketAllowed(objectRef.bucket, recordingExportAllowedBuckets());
    if (!isTenantScopedObjectKey(input.tenantId, objectRef.objectKey)) {
      throw new BadRequestException('recording export object key is outside tenant scope');
    }

    const result = await createPrivateExportReadStream(
      this.storage,
      objectRef.bucket,
      objectRef.objectKey,
      { rangeHeader: input.rangeHeader },
    );
    const fileName = safeDownloadFileName(
      `${target.recordingId}-${input.jobId}.${stringValue(job.format) ?? 'mp4'}`,
    );
    return {
      ...result,
      headers: {
        ...result.headers,
        'cache-control': 'private, no-store',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
      },
      contentType: result.contentType ?? 'application/octet-stream',
      contentDisposition: `attachment; filename="${fileName}"`,
    };
  }

  private async sendTopology(
    command: string,
    tenantId: string,
    payload: Record<string, unknown>,
  ) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new ServiceUnavailableException(
        'INTERNAL_SERVICE_TOKEN is required for mobile recording export calls',
      );
    }
    return sendNestTcpInternalRpc(
      this.topologyClient,
      {
        tenantId,
        command,
        payload: { ...payload, tenantId, internalToken },
      },
      SINGLE_TRANSIENT_TCP_RETRY,
    );
  }

  private async resolveRecordingExportTarget(
    recordingId: string,
    tenantId: string,
    user: RequestUser | undefined,
    context: RequestContext,
    notFoundMessage: string,
    mismatchMessage: string,
  ) {
    const recording = await this.recordings.getMetadataForMobileExport(
      recordingId,
      tenantId,
      user,
      context.sourceIp,
    );
    const recordingData = object((recording as { data?: unknown }).data ?? recording);
    if (!recordingData.id && !recordingData.recordingId) {
      return {
        ok: false as const,
        error: mobileError('MOBILE_NOT_FOUND', notFoundMessage),
      };
    }
    const recordingTenantId = stringValue(recordingData.tenantId);
    if (recordingTenantId && recordingTenantId !== tenantId) {
      return {
        ok: false as const,
        error: mobileError('MOBILE_TENANT_MISMATCH', mismatchMessage),
      };
    }
    return {
      ok: true as const,
      recordingId:
        stringValue(recordingData.recordingId) ??
        stringValue(recordingData.id) ??
        recordingId,
      cameraId: stringValue(recordingData.cameraId),
    };
  }

  private lookupExportJob(
    jobId: string,
    tenantId: string,
    principalSub: string,
    recordingId: string,
    context: RequestContext,
    includeDownloadRef: boolean,
  ) {
    return this.sendTopology(
      includeDownloadRef
        ? 'mobile.recording-export.download'
        : 'mobile.recording-export.get',
      tenantId,
      {
        id: jobId,
        requestId: context.requestId,
        sourceIp: context.sourceIp,
        userAgent: context.userAgent,
        query: {
          principalSub,
          recordingId,
        },
      },
    );
  }
}

function requirePrincipal(user?: RequestUser) {
  const principalSub = user?.sub?.trim();
  if (!principalSub) {
    throw new ServiceUnavailableException('authenticated mobile principal is required');
  }
  return principalSub;
}

function parseIdempotencyKey(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    return {
      ok: false as const,
      error: mobileError(
        'MOBILE_VALIDATION_FAILED',
        'idempotencyKey is required for recording export.',
      ),
    };
  }
  if (value.trim().length > 200) {
    return {
      ok: false as const,
      error: mobileError(
        'MOBILE_VALIDATION_FAILED',
        'idempotencyKey must be 200 characters or fewer.',
      ),
    };
  }
  return { ok: true as const, value: value.trim() };
}

function parseJobId(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    return {
      ok: false as const,
      error: mobileError(
        'MOBILE_VALIDATION_FAILED',
        'jobId is required for recording export status.',
      ),
    };
  }
  if (value.trim().length > 200) {
    return {
      ok: false as const,
      error: mobileError(
        'MOBILE_VALIDATION_FAILED',
        'jobId must be 200 characters or fewer.',
      ),
    };
  }
  return { ok: true as const, value: value.trim() };
}

function mobileError(code: string, message: string) {
  return {
    data: null,
    error: {
      code,
      message,
      retryable: false,
    },
    meta: {},
  };
}

function object(value: unknown) {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function stringValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function scrubExportJob(row: unknown) {
  const record = object(row);
  const status = normalizeExportStatus(record.status);
  return {
    jobId: record.jobId,
    recordingId: record.recordingId,
    cameraId: record.cameraId,
    status,
    progress: exportProgress(status),
    format: record.format,
    includeWatermark: record.includeWatermark,
    requestedAt: record.requestedAt,
    updatedAt: record.updatedAt,
    completedAt: record.completedAt,
    failedReason: record.failedReason,
    expiresAt: record.expiresAt,
  };
}

function normalizeExportStatus(value: unknown) {
  return value === 'running' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'expired'
    ? value
    : 'queued';
}

function exportProgress(status: ReturnType<typeof normalizeExportStatus>) {
  if (status === 'completed') return { phase: status, percent: 100 };
  if (status === 'failed' || status === 'expired') return { phase: status, percent: 100 };
  if (status === 'running') return { phase: status, percent: 50 };
  return { phase: 'queued', percent: 0 };
}

function issueSignedExportToken(input: {
  sub: string;
  tenant: string;
  recordingId: string;
  jobId: string;
  ttlSec: number;
  secret: string;
}) {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + input.ttlSec;
  const payload: ExportDownloadTokenPayload = {
    aud: 'mobile-recording-export-download',
    sub: input.sub,
    tenant: input.tenant,
    recordingId: input.recordingId,
    jobId: input.jobId,
    variant: 'mp4-export',
    iat,
    exp,
    jti: crypto.randomUUID(),
  };
  const encodedHeader = base64Url(JSON.stringify(TOKEN_HEADER));
  const encodedPayload = base64Url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = base64Url(
    crypto.createHmac('sha256', input.secret).update(signingInput).digest(),
  );
  return {
    token: `${signingInput}.${signature}`,
    exp,
  };
}

function verifyExportDownloadToken(token: unknown): ExportDownloadTokenPayload {
  const secret = exportDownloadSecret();
  const raw = typeof token === 'string' ? token.trim() : '';
  if (!secret || !raw) {
    throw new UnauthorizedException('recording export token is required');
  }
  const parts = raw.split('.');
  if (parts.length !== 3) {
    throw new UnauthorizedException('recording export token is invalid');
  }
  const [encodedHeader, encodedPayload, signature] = parts;
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expected = base64Url(
    crypto.createHmac('sha256', secret).update(signingInput).digest(),
  );
  if (!timingSafeEqual(signature, expected)) {
    throw new UnauthorizedException('recording export token is invalid');
  }
  let payload: ExportDownloadTokenPayload;
  try {
    payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8'),
    ) as ExportDownloadTokenPayload;
  } catch {
    throw new UnauthorizedException('recording export token is invalid');
  }
  if (
    payload.aud !== 'mobile-recording-export-download' ||
    payload.variant !== 'mp4-export' ||
    !isSafeResourceId(payload.sub) ||
    !isSafeResourceId(payload.tenant) ||
    !isSafeResourceId(payload.recordingId) ||
    !isSafeResourceId(payload.jobId)
  ) {
    throw new UnauthorizedException('recording export token is invalid');
  }
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(payload.exp) || payload.exp <= now) {
    throw new UnauthorizedException('recording export token is expired');
  }
  return payload;
}

function parseGsObjectRef(value?: string) {
  if (!value) {
    return null;
  }
  const match = value.match(/^gs:\/\/([^/]+)\/(.+)$/);
  if (!match) {
    return null;
  }
  const objectKey = match[2].replace(/^\/+/, '').replace(/^\.[/\\]+/, '');
  if (!objectKey || objectKey.includes('..')) {
    return null;
  }
  return {
    bucket: match[1].trim(),
    objectKey,
  };
}

function recordingExportAllowedBuckets() {
  return new Set(
    [
      process.env.GCS_RECORDING_EXPORTS_BUCKET,
      process.env.GCS_RECORDINGS_BUCKET,
      process.env.GCS_ALERTS_BUCKET,
      ...(process.env.MOBILE_RECORDING_EXPORT_ALLOWED_BUCKETS ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean),
    ]
      .map((entry) => entry?.trim())
      .filter((entry): entry is string => Boolean(entry)),
  );
}

function ensureBucketAllowed(bucket: string, allowedBuckets: Set<string>) {
  if (!bucket.trim()) {
    throw new NotFoundException('recording export media not found');
  }
  if (allowedBuckets.size === 0 || !allowedBuckets.has(bucket.trim())) {
    throw new NotFoundException('recording export media not found');
  }
}

function isTenantScopedObjectKey(tenantId: string, objectKey: string) {
  return (
    objectKey.startsWith(`tenants/${tenantId}/`) ||
    objectKey.startsWith(`${tenantId}/`)
  );
}

async function createPrivateExportReadStream(
  storage: StorageService,
  bucket: string,
  objectKey: string,
  options: { rangeHeader?: string },
) {
  try {
    return await storage.createReadStream(bucket, objectKey, options);
  } catch (error) {
    if (isStorageObjectUnavailable(error)) {
      throw new NotFoundException('recording export media not found');
    }
    throw error;
  }
}

function isStorageObjectUnavailable(error: unknown) {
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

function exportDownloadSecret() {
  return (
    process.env.MOBILE_RECORDING_EXPORT_TOKEN_SECRET?.trim() ||
    process.env.MOBILE_RECORDING_PLAYBACK_TOKEN_SECRET?.trim() ||
    process.env.MOBILE_STREAM_TOKEN_SECRET?.trim() ||
    process.env.LIVE_STREAM_TOKEN_SECRET?.trim() ||
    ''
  );
}

function exportDownloadTokenTtlSec(value: unknown) {
  const configured = Number(value ?? process.env.MOBILE_RECORDING_EXPORT_TOKEN_TTL_SEC);
  if (!Number.isFinite(configured)) {
    return 60;
  }
  return Math.max(15, Math.min(300, Math.floor(configured)));
}

function isExpiredTimestamp(value: unknown) {
  if (!value) return false;
  const date =
    value instanceof Date
      ? value
      : typeof value === 'string'
        ? new Date(value)
        : undefined;
  return Boolean(date && !Number.isNaN(date.getTime()) && date.getTime() <= Date.now());
}

function isSafeResourceId(value: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,199}$/.test(value.trim());
}

function timingSafeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function safeDownloadFileName(fileName: string) {
  const lastSegment = fileName
    .trim()
    .split(/[/\\]+/)
    .filter(Boolean)
    .pop();
  const safe = (lastSegment || 'recording-export.mp4')
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  return safe || 'recording-export.mp4';
}

function normalize(value?: string) {
  return value?.trim() ?? '';
}

function base64Url(input: Buffer | string) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

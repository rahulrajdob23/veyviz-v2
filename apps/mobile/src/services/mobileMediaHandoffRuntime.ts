import type { MobileApiResult } from './mobileApiClient';
import type {
  NativeMediaResourceType,
  NativeMediaSelectionRuntime,
} from './mobileMediaSelectionRuntime';
import type { AuthSession, VeyvizApiPorts } from './veyvizPorts';
import type { NativeMobileSessionRuntime } from './mobileSessionRuntime';

type MediaSessionRuntime = Pick<
  NativeMobileSessionRuntime,
  'loadSession' | 'rememberMediaHandoffForCurrentViewOnly'
>;

type MediaSelectionRuntime = Pick<
  NativeMediaSelectionRuntime,
  'resolveSelectionHandle'
>;

type NativeMobileMediaRuntimeOptions = {
  api: VeyvizApiPorts;
  sessionRuntime: MediaSessionRuntime;
  selectionRuntime?: MediaSelectionRuntime;
  liveWhepRuntime?: NativeLiveWhepRuntime;
  exportDownloadRuntime?: NativeRecordingExportDownloadRuntime;
  clock?: () => Date;
};

type NativeLiveWhepRuntime = {
  startLiveSession(input: {
    session: AuthSession;
    cameraId: string;
    streamToken: string;
  }): Promise<
    MobileApiResult<{
      cameraId: string;
      sessionId: string;
      status: 'connected';
      transport: 'whep';
    }>
  >;
};

export type NativeRecordingExportDownloadRuntime = {
  downloadCompletedExport(input: {
    session: AuthSession;
    recordingId: string;
    exportId: string;
    downloadToken: string;
  }): Promise<MobileApiResult<SafeRecordingExportDownloadState>>;
  shareCompletedExport?(input: {
    session: AuthSession;
    recordingId: string;
    exportId: string;
    downloadToken: string;
  }): Promise<MobileApiResult<SafeRecordingExportDownloadShareState>>;
  cleanupStalePrivateFiles?(): Promise<void>;
};

export type LivePlaybackInput = {
  cameraId: string;
  quality?: 'auto' | 'sd' | 'hd';
  ttlSeconds?: number;
};

export type RecordingPlaybackInput = {
  selectionHandle?: string;
  /** @deprecated Untrusted view state must use selectionHandle. */
  recordingId?: string;
};

export type RecordingExportInput = {
  recordingId: string;
  format?: 'mp4' | 'zip';
  includeWatermark?: boolean;
  idempotencyKey?: string;
};

export type RecordingExportStatusInput = {
  recordingId: string;
  exportId: string;
};

export type SafeMediaPlaybackState = {
  handoffId: string;
  resourceType: 'camera' | 'recording';
  resourceId: string;
  status: 'ready' | 'backend_pending';
  playbackStatus?: string;
  playbackVariant?: string;
  quality?: string;
  liveSessionStatus?: 'connected';
  expiresAt?: string;
  expiresInSec?: number;
  generatedAt: string;
};

export type SafeRecordingExportState = {
  exportId: string;
  recordingId: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'expired';
  progress: {
    phase: 'queued' | 'running' | 'completed' | 'failed' | 'expired';
    percent: number;
  };
  format?: string;
  includeWatermark?: boolean;
  requestedAt?: string;
  updatedAt?: string;
  completedAt?: string;
  failedReason?: string;
  expiresAt?: string;
  generatedAt: string;
};

export type SafeRecordingExportDownloadState = {
  exportId: string;
  recordingId: string;
  status: 'downloaded';
  fileName?: string;
  bytesWritten?: number;
  shareStatus?: 'shared' | 'unavailable';
  generatedAt: string;
};

export type SafeRecordingExportDownloadShareState = {
  exportId: string;
  recordingId: string;
  status: 'shared' | 'unavailable';
  fileName?: string;
  generatedAt: string;
};

const FORBIDDEN_MEDIA_PATTERNS = [
  /rtsp:\/\//i,
  /rtmp:\/\//i,
  /mediamtx/i,
  /x-goog-signature/i,
  /x-amz-signature/i,
  /cloudfront-(signature|policy|key-pair-id)/i,
  /[?&]sig=/i,
  /gs:\/\//i,
  /storage\.googleapis\.com/i,
  /s3[.-][a-z0-9-]+\.amazonaws\.com/i,
];

const FORBIDDEN_MEDIA_KEY_PATTERNS = [
  /url$/i,
  /href$/i,
  /uri$/i,
  /bucket/i,
  /object.*(key|ref|name|path)/i,
  /storage.*path/i,
  /storage.*key/i,
  /gcs.*(key|path|ref|uri)/i,
  /s3.*(key|path|ref|uri)/i,
  /proxy.*path/i,
  /proxy_path/i,
  /playback.*path/i,
  /media.*path/i,
  /stream.*path/i,
  /signed.*url/i,
  /download.*url/i,
  /media.*url/i,
  /stream.*url/i,
  /playback.*url/i,
  /^proxyPath$/i,
];

export class NativeMobileMediaHandoffRuntime {
  private readonly api: VeyvizApiPorts;
  private readonly sessionRuntime: MediaSessionRuntime;
  private readonly selectionRuntime?: MediaSelectionRuntime;
  private readonly liveWhepRuntime?: NativeLiveWhepRuntime;
  private readonly exportDownloadRuntime?: NativeRecordingExportDownloadRuntime;
  private readonly clock: () => Date;

  constructor(options: NativeMobileMediaRuntimeOptions) {
    this.api = options.api;
    this.sessionRuntime = options.sessionRuntime;
    this.selectionRuntime = options.selectionRuntime;
    this.liveWhepRuntime = options.liveWhepRuntime;
    this.exportDownloadRuntime = options.exportDownloadRuntime;
    this.clock = options.clock ?? (() => new Date());
  }

  async prepareLivePlayback(
    input: LivePlaybackInput,
  ): Promise<MobileApiResult<SafeMediaPlaybackState>> {
    const session = await this.loadSessionOrError();
    if (!session.ok) {
      return session;
    }

    const result = await this.api.requestStreamToken(session.data, input.cameraId, {
      quality: input.quality ?? 'auto',
      ttlSeconds: input.ttlSeconds,
    });
    if (!result.ok) {
      return result;
    }

    const handoff = object(result.data);
    const validation = validateSafeNativeMediaHandoff(handoff);
    if (!validation.ok) {
      return validation;
    }

    const handoffId = `live:${input.cameraId}`;
    let liveSession:
      | {
          cameraId: string;
          sessionId: string;
          status: 'connected';
          transport: 'whep';
        }
      | undefined;
    if (this.liveWhepRuntime) {
      const streamToken = stringField(handoff, 'token');
      if (!streamToken) {
        return {
          ok: false,
          error: {
            code: 'MOBILE_VALIDATION_FAILED',
            message: 'Mobile stream token handoff is missing its native token.',
            retryable: false,
          },
          meta: result.meta,
        };
      }
      const whep = await this.liveWhepRuntime.startLiveSession({
        session: session.data,
        cameraId: input.cameraId,
        streamToken,
      });
      if (!whep.ok) {
        return {
          ok: false,
          error: whep.error,
          meta: whep.meta,
        };
      }
      liveSession = whep.data;
      handoff.liveSessionId = liveSession.sessionId;
      handoff.liveSessionStatus = liveSession.status;
    }

    await this.sessionRuntime.rememberMediaHandoffForCurrentViewOnly(
      handoffId,
      handoff,
    );

    return {
      ok: true,
      data: {
        handoffId,
        resourceType: 'camera',
        resourceId: input.cameraId,
        status: 'ready',
        playbackStatus: stringField(handoff, 'playbackStatus'),
        playbackVariant: stringField(handoff, 'playbackVariant'),
        quality: stringField(handoff, 'quality') ?? input.quality ?? 'auto',
        liveSessionStatus: liveSession?.status,
        expiresAt: stringField(handoff, 'expiresAt'),
        expiresInSec: numberField(handoff, 'expiresInSec'),
        generatedAt: this.clock().toISOString(),
      },
      meta: result.meta,
    };
  }

  async prepareRecordingPlayback(
    input: RecordingPlaybackInput,
  ): Promise<MobileApiResult<SafeMediaPlaybackState>> {
    const selectedRecording = this.resolveSelectedResource(
      input.selectionHandle,
      'recording',
    );
    if (!selectedRecording.ok) {
      return selectedRecording;
    }
    const recordingId = selectedRecording.data;
    const session = await this.loadSessionOrError();
    if (!session.ok) {
      return session;
    }

    const result = await this.api.requestRecordingPlaybackToken(
      session.data,
      recordingId,
      {
        playbackVariant: 'mp4-proxy',
      },
    );
    if (!result.ok) {
      return result;
    }

    const handoff = object(result.data);
    if (!Object.keys(handoff).length) {
      return {
        ok: false,
        error: {
          code: 'MOBILE_ACTION_BACKEND_PENDING',
          message:
            'Recording playback token is not available from the Mobile BFF yet.',
          retryable: false,
        },
        meta: result.meta,
      };
    }

    const validation = validateSafeNativeMediaHandoff(handoff);
    if (!validation.ok) {
      return validation;
    }

    const handoffId = input.selectionHandle!.trim();
    await this.sessionRuntime.rememberMediaHandoffForCurrentViewOnly(
      handoffId,
      handoff,
    );

    return {
      ok: true,
      data: {
        handoffId,
        resourceType: 'recording',
        resourceId: recordingId,
        status: 'ready',
        playbackStatus: stringField(handoff, 'playbackStatus'),
        playbackVariant: stringField(handoff, 'playbackVariant'),
        expiresAt: stringField(handoff, 'expiresAt'),
        expiresInSec: numberField(handoff, 'expiresInSec'),
        generatedAt: this.clock().toISOString(),
      },
      meta: result.meta,
    };
  }

  async startRecordingExport(
    input: RecordingExportInput,
  ): Promise<MobileApiResult<SafeRecordingExportState>> {
    const session = await this.loadSessionOrError();
    if (!session.ok) {
      return session;
    }

    const result = await this.api.startExport(session.data, input.recordingId, {
      idempotencyKey:
        input.idempotencyKey ??
        createStableIdempotencyKey('recording-export', input.recordingId),
      format: input.format ?? 'mp4',
      includeWatermark: input.includeWatermark ?? true,
    });
    if (!result.ok) {
      return result;
    }

    const exportJob = object(result.data);
    const validation = validateSafeNativeMediaHandoff(exportJob);
    if (!validation.ok) {
      return validation;
    }

    const exportId =
      stringField(exportJob, 'jobId') ??
      stringField(exportJob, 'id') ??
      `export:${input.recordingId}`;

    return {
      ok: true,
      data: {
        exportId,
        recordingId:
          stringField(exportJob, 'recordingId') ?? input.recordingId,
        status: normalizeExportStatus(stringField(exportJob, 'status')),
        progress: normalizeExportProgress(exportJob),
        format: stringField(exportJob, 'format') ?? input.format ?? 'mp4',
        includeWatermark:
          booleanField(exportJob, 'includeWatermark') ??
          input.includeWatermark ??
          true,
        requestedAt: stringField(exportJob, 'requestedAt'),
        updatedAt: stringField(exportJob, 'updatedAt'),
        completedAt: stringField(exportJob, 'completedAt'),
        failedReason: sanitizeExportFailureReason(stringField(exportJob, 'failedReason')),
        expiresAt: stringField(exportJob, 'expiresAt'),
        generatedAt: this.clock().toISOString(),
      },
      meta: result.meta,
    };
  }

  async getRecordingExportStatus(
    input: RecordingExportStatusInput,
  ): Promise<MobileApiResult<SafeRecordingExportState>> {
    const session = await this.loadSessionOrError();
    if (!session.ok) {
      return session;
    }

    const result = await this.api.getExportStatus(
      session.data,
      input.recordingId,
      input.exportId,
    );
    if (!result.ok) {
      return result;
    }

    const exportJob = object(result.data);
    const validation = validateSafeNativeMediaHandoff(exportJob);
    if (!validation.ok) {
      return validation;
    }

    const exportId =
      stringField(exportJob, 'jobId') ??
      stringField(exportJob, 'exportId') ??
      input.exportId;
    const recordingId =
      stringField(exportJob, 'recordingId') ?? input.recordingId;

    return {
      ok: true,
      data: {
        exportId,
        recordingId,
        status: normalizeExportStatus(stringField(exportJob, 'status')),
        progress: normalizeExportProgress(exportJob),
        format: stringField(exportJob, 'format'),
        includeWatermark: booleanField(exportJob, 'includeWatermark'),
        requestedAt: stringField(exportJob, 'requestedAt'),
        updatedAt: stringField(exportJob, 'updatedAt'),
        completedAt: stringField(exportJob, 'completedAt'),
        failedReason: sanitizeExportFailureReason(stringField(exportJob, 'failedReason')),
        expiresAt: stringField(exportJob, 'expiresAt'),
        generatedAt: this.clock().toISOString(),
      },
      meta: result.meta,
    };
  }

  async downloadCompletedRecordingExport(
    input: RecordingExportStatusInput,
  ): Promise<MobileApiResult<SafeRecordingExportDownloadState>> {
    const session = await this.loadSessionOrError();
    if (!session.ok) {
      return session;
    }
    if (!this.exportDownloadRuntime) {
      return {
        ok: false,
        error: {
          code: 'MOBILE_ACTION_BACKEND_PENDING',
          message: 'Native recording export download is not configured.',
          retryable: false,
        },
        meta: {},
      };
    }

    const status = await this.getRecordingExportStatus(input);
    if (!status.ok) {
      return status;
    }
    if (status.data.status !== 'completed') {
      return {
        ok: false,
        error: {
          code: 'MOBILE_ACTION_BACKEND_PENDING',
          message: 'Recording export is not complete yet.',
          retryable: false,
        },
        meta: status.meta,
      };
    }

    const tokenResult = await this.api.requestRecordingExportDownloadToken(
      session.data,
      status.data.recordingId,
      status.data.exportId,
      {},
    );
    if (!tokenResult.ok) {
      return tokenResult;
    }
    const handoff = object(tokenResult.data);
    const validation = validateSafeNativeMediaHandoff(handoff);
    if (!validation.ok) {
      return validation;
    }
    const downloadToken = stringField(handoff, 'token');
    if (!downloadToken) {
      return {
        ok: false,
        error: {
          code: 'MOBILE_VALIDATION_FAILED',
          message: 'Recording export download token is missing.',
          retryable: false,
        },
        meta: tokenResult.meta,
      };
    }

    const downloaded = await this.exportDownloadRuntime.downloadCompletedExport({
      session: session.data,
      recordingId: status.data.recordingId,
      exportId: status.data.exportId,
      downloadToken,
    });
    if (!downloaded.ok) {
      return downloaded;
    }
    const rawDownloadValidation = validateSafeNativeMediaHandoff(downloaded.data);
    if (!rawDownloadValidation.ok) {
      return rawDownloadValidation;
    }
    const safeDownload = stripSensitiveExportDownloadState(downloaded.data);
    const downloadValidation = validateSafeNativeMediaHandoff(safeDownload);
    if (!downloadValidation.ok) {
      return downloadValidation;
    }
    return {
      ok: true,
      data: {
        ...safeDownload,
        exportId: safeDownload.exportId ?? status.data.exportId,
        recordingId: safeDownload.recordingId ?? status.data.recordingId,
        status: 'downloaded',
        shareStatus: safeDownload.shareStatus,
        generatedAt: safeDownload.generatedAt ?? this.clock().toISOString(),
      },
      meta: downloaded.meta,
    };
  }

  async shareCompletedRecordingExport(
    input: RecordingExportStatusInput,
  ): Promise<MobileApiResult<SafeRecordingExportDownloadShareState>> {
    if (!this.exportDownloadRuntime?.shareCompletedExport) {
      return {
        ok: false,
        error: {
          code: 'MOBILE_ACTION_BACKEND_PENDING',
          message: 'Native recording export share is not configured.',
          retryable: false,
        },
        meta: {},
      };
    }

    const status = await this.getRecordingExportStatus(input);
    if (!status.ok) {
      return status;
    }
    if (status.data.status !== 'completed') {
      return {
        ok: false,
        error: {
          code: 'MOBILE_VALIDATION_FAILED',
          message: 'Recording export must be completed before sharing.',
          retryable: false,
        },
        meta: status.meta,
      };
    }

    const session = await this.loadSessionOrError();
    if (!session.ok) {
      return session;
    }
    const tokenResult = await this.api.requestRecordingExportDownloadToken(
      session.data,
      status.data.recordingId,
      status.data.exportId,
      {},
    );
    if (!tokenResult.ok) {
      return tokenResult;
    }
    const handoff = object(tokenResult.data);
    const tokenValidation = validateSafeNativeMediaHandoff(handoff);
    if (!tokenValidation.ok) {
      return tokenValidation;
    }
    const downloadToken = stringField(handoff, 'token');
    if (!downloadToken) {
      return {
        ok: false,
        error: {
          code: 'MOBILE_VALIDATION_FAILED',
          message: 'Recording export share token is missing.',
          retryable: false,
        },
        meta: tokenResult.meta,
      };
    }

    const shared = await this.exportDownloadRuntime.shareCompletedExport({
      session: session.data,
      recordingId: status.data.recordingId,
      exportId: status.data.exportId,
      downloadToken,
    });
    if (!shared.ok) {
      return shared;
    }
    const safeShare = stripSensitiveExportDownloadShareState(shared.data);
    const shareValidation = validateSafeNativeMediaHandoff(safeShare);
    if (!shareValidation.ok) {
      return shareValidation;
    }

    return {
      ok: true,
      data: {
        ...safeShare,
        exportId: safeShare.exportId ?? status.data.exportId,
        recordingId: safeShare.recordingId ?? status.data.recordingId,
        status: safeShare.status ?? 'unavailable',
        generatedAt: safeShare.generatedAt ?? this.clock().toISOString(),
      },
      meta: shared.meta,
    };
  }

  private resolveSelectedResource(
    selectionHandle: string | undefined,
    resourceType: NativeMediaResourceType,
  ): MobileApiResult<string> {
    if (!this.selectionRuntime || !selectionHandle?.trim()) {
      return {
        ok: false,
        error: {
          code: 'MOBILE_VALIDATION_FAILED',
          message: 'Recording playback requires a native opaque selection handle.',
          retryable: false,
        },
        meta: {},
      };
    }
    return this.selectionRuntime.resolveSelectionHandle(
      selectionHandle,
      resourceType,
    );
  }

  private async loadSessionOrError(): Promise<MobileApiResult<AuthSession>> {
    const session = await this.sessionRuntime.loadSession();
    if (!session) {
      return {
        ok: false,
        error: {
          code: 'MOBILE_UNAUTHENTICATED',
          message: 'Sign in is required before starting playback.',
          retryable: false,
        },
        meta: {},
      };
    }
    return { ok: true, data: session, meta: {} };
  }
}

export function validateSafeNativeMediaHandoff(
  value: unknown,
): MobileApiResult<true> {
  const unsafe = findForbiddenMediaValue(value);
  if (unsafe) {
    return {
      ok: false,
      error: {
        code: 'MOBILE_VALIDATION_FAILED',
        message:
          'Mobile media handoff contained a forbidden stream or storage reference.',
        retryable: false,
      },
      meta: {},
    };
  }

  return { ok: true, data: true, meta: {} };
}

export function stripSensitiveMediaState(value: unknown) {
  const row = object(value);
  return {
    handoffId: stringField(row, 'handoffId'),
    resourceType: stringField(row, 'resourceType'),
    resourceId: stringField(row, 'resourceId'),
    status: stringField(row, 'status'),
    playbackStatus: stringField(row, 'playbackStatus'),
    playbackVariant: stringField(row, 'playbackVariant'),
    quality: stringField(row, 'quality'),
    expiresAt: stringField(row, 'expiresAt'),
    expiresInSec: numberField(row, 'expiresInSec'),
    generatedAt: stringField(row, 'generatedAt'),
  };
}

export function stripSensitiveExportState(value: unknown) {
  const row = object(value);
  const status = normalizeExportStatus(stringField(row, 'status'));
  return {
    exportId: stringField(row, 'exportId'),
    recordingId: stringField(row, 'recordingId'),
    status,
    progress: normalizeExportProgress(row),
    format: stringField(row, 'format'),
    includeWatermark: booleanField(row, 'includeWatermark'),
    requestedAt: stringField(row, 'requestedAt'),
    updatedAt: stringField(row, 'updatedAt'),
    completedAt: stringField(row, 'completedAt'),
    failedReason: sanitizeExportFailureReason(stringField(row, 'failedReason')),
    expiresAt: stringField(row, 'expiresAt'),
    generatedAt: stringField(row, 'generatedAt'),
  };
}

export function stripSensitiveExportDownloadState(value: unknown) {
  const row = object(value);
  return {
    exportId: stringField(row, 'exportId'),
    recordingId: stringField(row, 'recordingId'),
    status: 'downloaded' as const,
    fileName: stringField(row, 'fileName'),
    bytesWritten: numberField(row, 'bytesWritten'),
    shareStatus: normalizeShareStatus(stringField(row, 'shareStatus')),
    generatedAt: stringField(row, 'generatedAt'),
  };
}

export function resolvePrimaryCameraIdFromScreenState(value: unknown) {
  void value;
  return undefined;
}

export function resolvePrimaryRecordingIdFromScreenState(value: unknown) {
  void value;
  return undefined;
}

function findForbiddenMediaValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return FORBIDDEN_MEDIA_PATTERNS.some((pattern) => pattern.test(value))
      ? value
      : undefined;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findForbiddenMediaValue(item);
      if (found) return found;
    }
    return undefined;
  }

  if (!value || typeof value !== 'object') {
    return undefined;
  }

  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_MEDIA_KEY_PATTERNS.some((pattern) => pattern.test(key))) {
      return String(nested);
    }
    const found = findForbiddenMediaValue(nested);
    if (found) return found;
  }

  return undefined;
}

function object(value: unknown) {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function stringField(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function numberField(row: Record<string, unknown>, key: string) {
  const value = Number(row[key]);
  return Number.isFinite(value) ? value : undefined;
}

function booleanField(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return typeof value === 'boolean' ? value : undefined;
}

function normalizeExportStatus(value: unknown): SafeRecordingExportState['status'] {
  return value === 'running' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'expired'
    ? value
    : 'queued';
}

function normalizeExportProgress(row: Record<string, unknown>) {
  const progress = object(row.progress);
  const status = normalizeExportStatus(
    stringField(progress, 'phase') ?? stringField(row, 'status'),
  );
  const percentValue = numberField(progress, 'percent');
  const percent =
    percentValue !== undefined
      ? Math.max(0, Math.min(100, Math.round(percentValue)))
      : status === 'completed' || status === 'failed' || status === 'expired'
        ? 100
        : status === 'running'
          ? 50
          : 0;
  return { phase: status, percent };
}

function sanitizeExportFailureReason(value: string | undefined) {
  if (!value) return undefined;
  if (findForbiddenMediaValue(value)) {
    return 'Export failed.';
  }
  return value.slice(0, 240);
}

export function stripSensitiveExportDownloadShareState(value: unknown) {
  const row = object(value);
  return {
    exportId: stringField(row, 'exportId'),
    recordingId: stringField(row, 'recordingId'),
    status: normalizeDownloadedExportShareStatus(stringField(row, 'status')),
    fileName: stringField(row, 'fileName'),
    generatedAt: stringField(row, 'generatedAt'),
  };
}
function normalizeShareStatus(
  value: unknown,
): SafeRecordingExportDownloadState['shareStatus'] {
  return value === 'shared' || value === 'unavailable' ? value : undefined;
}

function normalizeDownloadedExportShareStatus(
  value: unknown,
): SafeRecordingExportDownloadShareState['status'] | undefined {
  return value === 'shared' || value === 'unavailable' ? value : undefined;
}
function createStableIdempotencyKey(prefix: string, resourceId: string) {
  return `${prefix}:${resourceId}:${new Date().toISOString().slice(0, 10)}`;
}

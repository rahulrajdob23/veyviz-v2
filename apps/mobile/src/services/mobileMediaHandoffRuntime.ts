import type { MobileApiResult } from './mobileApiClient';
import type {
  NativeMediaResourceType,
  NativeMediaSelectionRuntime,
} from './mobileMediaSelectionRuntime';
import type { AuthSession, MobileLiveCameraTarget, VeyvizApiPorts } from './veyvizPorts';
import type { NativeMobileSessionRuntime } from './mobileSessionRuntime';
import type {
  ExpoRecordingMediaRuntime,
  SafeRecordingMediaState,
} from './mobileRecordingMediaRuntime';
import type { RecordingPlaybackRuntimePort } from './mobileRecordingPlaybackRuntime';

type MediaSessionRuntime = Pick<
  NativeMobileSessionRuntime,
  'loadSession' | 'rememberMediaHandoffForCurrentViewOnly'
>;

type MediaSelectionRuntime = Pick<NativeMediaSelectionRuntime, 'resolveSelectionHandle'>;

type NativeMobileMediaRuntimeOptions = {
  api: VeyvizApiPorts;
  sessionRuntime: MediaSessionRuntime;
  selectionRuntime?: MediaSelectionRuntime;
  liveWhepRuntime?: NativeLiveWhepRuntime;
  exportDownloadRuntime?: NativeRecordingExportDownloadRuntime;
  recordingPlaybackRuntime?: RecordingPlaybackRuntimePort;
  recordingMediaRuntime?: Pick<
    ExpoRecordingMediaRuntime,
    | 'cacheClipRange'
    | 'cacheThumbnail'
    | 'downloadOriginalClip'
    | 'shareOriginalClip'
    | 'cleanupExpiredPrivateFiles'
    | 'clearPrivateMedia'
  >;
  clock?: () => Date;
};

type NativeLiveWhepRuntime = {
  startLiveSession(input: {
    session: AuthSession;
    cameraId: string;
    streamToken: string;
    stream: {
      cameraId: string;
      transport: 'whep';
      variant: 'sd' | 'sd_h264';
      whepEndpoint: string;
      streamToken: string;
      expiresAt?: string;
      expiresInSec?: number;
      compatibilityLease?: {
        leaseId: string;
        expiresAt: string;
        renewAfterMs: number;
      };
    };
  }): Promise<
    MobileApiResult<{
      cameraId: string;
      sessionId: string;
      status: 'connected';
      transport: 'whep';
    }>
  >;
  handleAppStateChange?(state: 'active' | 'background' | 'inactive'): Promise<unknown>;
  handleNavigationAway?(): Promise<unknown>;
  dispose?(): Promise<unknown>;
};

export type NativeRecordingExportDownloadRuntime = {
  downloadCompletedExport(input: {
    session: AuthSession;
    recordingId: string;
    exportId: string;
  }): Promise<MobileApiResult<SafeRecordingExportDownloadState>>;
  shareCompletedExport?(input: {
    session: AuthSession;
    recordingId: string;
    exportId: string;
  }): Promise<MobileApiResult<SafeRecordingExportDownloadShareState>>;
  cleanupStalePrivateFiles?(): Promise<void>;
  clearDownloadedExports?(): Promise<void>;
};

export type LivePlaybackInput = {
  cameraId: string;
  resourceId?: string;
  agentId?: string;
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
  private readonly recordingPlaybackRuntime?: RecordingPlaybackRuntimePort;
  private readonly recordingMediaRuntime?: NativeMobileMediaRuntimeOptions['recordingMediaRuntime'];
  private readonly clock: () => Date;

  constructor(options: NativeMobileMediaRuntimeOptions) {
    this.api = options.api;
    this.sessionRuntime = options.sessionRuntime;
    this.selectionRuntime = options.selectionRuntime;
    this.liveWhepRuntime = options.liveWhepRuntime;
    this.exportDownloadRuntime = options.exportDownloadRuntime;
    this.recordingPlaybackRuntime = options.recordingPlaybackRuntime;
    this.recordingMediaRuntime =
      options.recordingMediaRuntime ??
      recordingMediaRuntimeFromCompatibilityAdapter(options.exportDownloadRuntime);
    this.clock = options.clock ?? (() => new Date());
  }

  async prepareLivePlayback(
    input: LivePlaybackInput,
  ): Promise<MobileApiResult<SafeMediaPlaybackState>> {
    const cameraId = input.cameraId?.trim();
    if (!cameraId || input.quality === 'hd') {
      return {
        ok: false,
        error: {
          code: 'MOBILE_VALIDATION_FAILED',
          message: 'Native live playback requires one camera and SD quality.',
          retryable: false,
        },
        meta: {},
      };
    }
    if (!this.liveWhepRuntime) {
      return capabilityDisabled('Native WHEP runtime is not configured.');
    }
    const session = await this.loadSessionOrError();
    if (!session.ok) return session;
    const exactTarget: MobileLiveCameraTarget | string =
      input.resourceId?.trim() && input.agentId?.trim()
        ? {
            resourceId: input.resourceId.trim(),
            agentId: input.agentId.trim(),
            cameraId,
          }
        : cameraId;
    let descriptor = await this.api.requestStreamToken(session.data, exactTarget, {
      quality: 'sd',
    });
    if (!descriptor.ok && descriptor.error.retryable) {
      descriptor = await this.api.requestStreamToken(session.data, exactTarget, {
        quality: 'sd',
      });
    }
    if (!descriptor.ok) return descriptor;
    const stream = descriptor.data;
    if (
      stream.transport !== 'whep' ||
      (stream.variant !== 'sd' && stream.variant !== 'sd_h264') ||
      stream.cameraId !== cameraId ||
      !stream.streamToken?.trim() ||
      !stream.whepEndpoint?.startsWith('/api/mobile/v1/live/whep/')
    ) {
      return {
        ok: false,
        error: {
          code: 'MOBILE_VALIDATION_FAILED',
          message: 'Mobile WHEP session data is invalid.',
          retryable: false,
        },
        meta: {},
      };
    }
    const started = await this.liveWhepRuntime.startLiveSession({
      session: session.data,
      cameraId,
      streamToken: stream.streamToken,
      stream,
    });
    if (!started.ok) return started;

    const handoffId = `live:${cameraId}`;
    await this.sessionRuntime.rememberMediaHandoffForCurrentViewOnly(handoffId, {
      cameraId,
      kind: 'live',
      status: 'connected',
    });
    return {
      ok: true,
      data: {
        handoffId,
        resourceType: 'camera',
        resourceId: cameraId,
        status: 'ready',
        playbackStatus: 'connected',
        playbackVariant: 'whep',
        quality: 'sd',
        liveSessionStatus: 'connected',
        expiresAt: stream.expiresAt,
        expiresInSec: stream.expiresInSec,
        generatedAt: this.clock().toISOString(),
      },
      meta: started.meta,
    };
  }

  async prepareRecordingPlayback(
    input: RecordingPlaybackInput,
  ): Promise<MobileApiResult<SafeMediaPlaybackState>> {
    const selectedRecording = this.resolveSelectedResource(input.selectionHandle, 'recording');
    if (!selectedRecording.ok) {
      return selectedRecording;
    }
    const recordingId = selectedRecording.data;
    const session = await this.loadSessionOrError();
    if (!session.ok) {
      return session;
    }

    if (!this.recordingPlaybackRuntime) {
      return capabilityDisabled('Native recording playback runtime is not configured.');
    }
    const started = await this.recordingPlaybackRuntime.startPlayback({
      session: session.data,
      recordingId,
    });
    if (!started.ok) return started;

    const handoffId = input.selectionHandle!.trim();
    await this.sessionRuntime.rememberMediaHandoffForCurrentViewOnly(handoffId, {
      recordingId,
      kind: 'clip',
      status: 'ready',
    });

    return {
      ok: true,
      data: {
        handoffId,
        resourceType: 'recording',
        resourceId: recordingId,
        status: 'ready',
        playbackStatus: 'opening',
        playbackVariant: 'authenticated-progressive-proxy',
        generatedAt: this.clock().toISOString(),
      },
      meta: started.meta,
    };
  }

  async startRecordingExport(
    input: RecordingExportInput,
  ): Promise<MobileApiResult<SafeRecordingExportState>> {
    const recordingId = input.recordingId?.trim();
    if (!recordingId || input.format === 'zip' || input.includeWatermark === true) {
      return {
        ok: false,
        error: {
          code: 'MOBILE_VALIDATION_FAILED',
          message: 'Mobile export currently supports non-watermarked MP4 only.',
          retryable: false,
        },
        meta: {},
      };
    }
    const session = await this.loadSessionOrError();
    if (!session.ok) return session;
    const requestedAt = this.clock();
    const result = await this.api.startExport(session.data, recordingId, {
      idempotencyKey:
        input.idempotencyKey?.trim() || `mobile-export:${recordingId}:${requestedAt.getTime()}`,
    });
    if (!result.ok) return result;
    const row = object(result.data);
    return {
      ok: true,
      data: stripSensitiveExportState({
        ...row,
        exportId: stringField(row, 'exportId') ?? stringField(row, 'id'),
        recordingId,
        format: 'mp4',
        includeWatermark: false,
        generatedAt: requestedAt.toISOString(),
      }) as SafeRecordingExportState,
      meta: result.meta,
    };
  }

  async getRecordingExportStatus(
    input: RecordingExportStatusInput,
  ): Promise<MobileApiResult<SafeRecordingExportState>> {
    const recordingId = input.recordingId?.trim();
    const exportId = input.exportId?.trim();
    if (!recordingId || !exportId) {
      return {
        ok: false,
        error: {
          code: 'MOBILE_VALIDATION_FAILED',
          message: 'Recording and export identifiers are required.',
          retryable: false,
        },
        meta: {},
      };
    }
    const session = await this.loadSessionOrError();
    if (!session.ok) return session;
    const result = await this.api.getExportStatus(session.data, recordingId, exportId);
    if (!result.ok) return result;
    return {
      ok: true,
      data: stripSensitiveExportState({
        ...object(result.data),
        exportId,
        recordingId,
        generatedAt: this.clock().toISOString(),
      }) as SafeRecordingExportState,
      meta: result.meta,
    };
  }

  async downloadCompletedRecordingExport(
    input: RecordingExportStatusInput,
  ): Promise<MobileApiResult<SafeRecordingExportDownloadState>> {
    const identifiers = exportIdentifiers(input);
    if (!identifiers) return exportIdentifiersInvalid();
    if (!this.exportDownloadRuntime) {
      return capabilityDisabled('Native recording export runtime is not configured.');
    }
    const session = await this.loadSessionOrError();
    if (!session.ok) return session;
    return this.exportDownloadRuntime.downloadCompletedExport({
      session: session.data,
      ...identifiers,
    });
  }

  async shareCompletedRecordingExport(
    input: RecordingExportStatusInput,
  ): Promise<MobileApiResult<SafeRecordingExportDownloadShareState>> {
    const identifiers = exportIdentifiers(input);
    if (!identifiers) return exportIdentifiersInvalid();
    if (!this.exportDownloadRuntime?.shareCompletedExport) {
      return capabilityDisabled('Native recording export share is not configured.');
    }
    const session = await this.loadSessionOrError();
    if (!session.ok) return session;
    return this.exportDownloadRuntime.shareCompletedExport({
      session: session.data,
      ...identifiers,
    });
  }

  async downloadOriginalRecordingClip(
    input: RecordingPlaybackInput,
  ): Promise<MobileApiResult<SafeRecordingMediaState>> {
    return this.withSelectedRecording(input, (session, recordingId) =>
      this.recordingMediaRuntime!.downloadOriginalClip({ session, recordingId }),
    );
  }

  async shareOriginalRecordingClip(
    input: RecordingPlaybackInput,
  ): Promise<MobileApiResult<SafeRecordingMediaState>> {
    return this.withSelectedRecording(input, (session, recordingId) =>
      this.recordingMediaRuntime!.shareOriginalClip({ session, recordingId }),
    );
  }

  async prepareRecordingThumbnail(
    input: RecordingPlaybackInput,
  ): Promise<MobileApiResult<SafeRecordingMediaState>> {
    return this.withSelectedRecording(input, (session, recordingId) =>
      this.recordingMediaRuntime!.cacheThumbnail({ session, recordingId }),
    );
  }

  async handleAppStateChange(state: 'active' | 'background' | 'inactive') {
    await this.liveWhepRuntime?.handleAppStateChange?.(state);
    if (state !== 'active') this.recordingPlaybackRuntime?.clear();
    if (state === 'active') {
      await this.exportDownloadRuntime?.cleanupStalePrivateFiles?.();
    } else {
      await this.exportDownloadRuntime?.clearDownloadedExports?.();
    }
    if (!this.recordingMediaRuntime) return;
    return state === 'active'
      ? this.recordingMediaRuntime.cleanupExpiredPrivateFiles()
      : this.recordingMediaRuntime.clearPrivateMedia();
  }

  async handleNavigationAway() {
    await this.liveWhepRuntime?.handleNavigationAway?.();
    this.recordingPlaybackRuntime?.clear();
    await this.exportDownloadRuntime?.clearDownloadedExports?.();
    return this.recordingMediaRuntime?.clearPrivateMedia() ?? Promise.resolve();
  }

  async dispose() {
    await this.liveWhepRuntime?.dispose?.();
    this.recordingPlaybackRuntime?.clear();
    await this.exportDownloadRuntime?.clearDownloadedExports?.();
    return this.recordingMediaRuntime?.clearPrivateMedia() ?? Promise.resolve();
  }

  private async withSelectedRecording(
    input: RecordingPlaybackInput,
    action: (
      session: AuthSession,
      recordingId: string,
    ) => Promise<MobileApiResult<SafeRecordingMediaState>>,
  ) {
    if (!this.recordingMediaRuntime) {
      return capabilityDisabled('Native recording media runtime is not configured.');
    }
    const selected = this.resolveSelectedResource(input.selectionHandle, 'recording');
    if (!selected.ok) return selected;
    const session = await this.loadSessionOrError();
    if (!session.ok) return session;
    return action(session.data, selected.data);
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
    return this.selectionRuntime.resolveSelectionHandle(selectionHandle, resourceType);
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

export function validateSafeNativeMediaHandoff(value: unknown): MobileApiResult<true> {
  const unsafe = findForbiddenMediaValue(value);
  if (unsafe) {
    return {
      ok: false,
      error: {
        code: 'MOBILE_VALIDATION_FAILED',
        message: 'Mobile media handoff contained a forbidden stream or storage reference.',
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
    return FORBIDDEN_MEDIA_PATTERNS.some((pattern) => pattern.test(value)) ? value : undefined;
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
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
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
  return value === 'running' || value === 'completed' || value === 'failed' || value === 'expired'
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
function normalizeShareStatus(value: unknown): SafeRecordingExportDownloadState['shareStatus'] {
  return value === 'shared' || value === 'unavailable' ? value : undefined;
}

function normalizeDownloadedExportShareStatus(
  value: unknown,
): SafeRecordingExportDownloadShareState['status'] | undefined {
  return value === 'shared' || value === 'unavailable' ? value : undefined;
}
function capabilityDisabled(message: string): MobileApiResult<never> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_ACTION_BACKEND_PENDING',
      message,
      retryable: false,
    },
    meta: {},
  };
}

function exportIdentifiers(input: RecordingExportStatusInput) {
  const recordingId = input.recordingId?.trim();
  const exportId = input.exportId?.trim();
  return recordingId && exportId ? { recordingId, exportId } : undefined;
}

function exportIdentifiersInvalid(): MobileApiResult<never> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_VALIDATION_FAILED',
      message: 'Recording and export identifiers are required.',
      retryable: false,
    },
    meta: {},
  };
}

function recordingMediaRuntimeFromCompatibilityAdapter(
  value: NativeRecordingExportDownloadRuntime | undefined,
): NativeMobileMediaRuntimeOptions['recordingMediaRuntime'] {
  const candidate = value as unknown as NativeMobileMediaRuntimeOptions['recordingMediaRuntime'];
  return candidate &&
    typeof candidate.cacheClipRange === 'function' &&
    typeof candidate.cacheThumbnail === 'function' &&
    typeof candidate.downloadOriginalClip === 'function' &&
    typeof candidate.shareOriginalClip === 'function' &&
    typeof candidate.cleanupExpiredPrivateFiles === 'function' &&
    typeof candidate.clearPrivateMedia === 'function'
    ? candidate
    : undefined;
}

import { type MobileApiResult } from './mobileApiClient';
import { resolveMobileApiBaseUrl } from './mobileServerEndpoints';
import type { AuthSession } from './veyvizPorts';

export type FileSystemModule = {
  cacheDirectory?: string | null;
  makeDirectoryAsync(uri: string, options?: { intermediates?: boolean }): Promise<void>;
  downloadAsync(
    url: string,
    fileUri: string,
    options?: { headers?: Record<string, string> },
  ): Promise<{ uri: string; status: number; headers?: Record<string, string> }>;
  getInfoAsync(
    uri: string,
    options?: { size?: boolean },
  ): Promise<{
    exists: boolean;
    size?: number;
  }>;
  deleteAsync(uri: string, options?: { idempotent?: boolean }): Promise<void>;
};

export type SharingModule = {
  isAvailableAsync?(): Promise<boolean>;
  shareAsync(
    uri: string,
    options?: { mimeType?: string; dialogTitle?: string; UTI?: string },
  ): Promise<void>;
};

export type RecordingMediaKind = 'clip' | 'thumbnail';

export type SafeRecordingMediaState = {
  recordingId: string;
  kind: RecordingMediaKind;
  status: 'cached' | 'downloaded' | 'shared' | 'unavailable';
  fileName: string;
  bytesWritten?: number;
  partial?: boolean;
  expiresAt: string;
  generatedAt: string;
};

export type RecordingMediaInput = {
  session: AuthSession;
  recordingId: string;
};

export type RecordingClipRangeInput = RecordingMediaInput & {
  range?: string;
};

export type NativeRecordingMediaRuntimeOptions = {
  apiBaseUrl: string;
  fileSystemLoader: () => Promise<FileSystemModule>;
  sharingLoader?: () => Promise<SharingModule>;
  clock?: () => Date;
  cacheTtlMs?: number;
};

type PrivateMediaFile = {
  fileUri: string;
  fileName: string;
  bytesWritten: number;
  expiresAtMs: number;
};

const MOBILE_MEDIA_API_PREFIX = '/api/mobile/v1';
const CACHE_DIR_NAME = 'veyviz-private-recording-media';
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

export class ExpoRecordingMediaRuntime {
  private readonly clock: () => Date;
  private readonly cacheTtlMs: number;
  private readonly privateFiles = new Map<string, PrivateMediaFile>();
  private generation = 0;
  private clearing?: Promise<void>;

  constructor(private readonly options: NativeRecordingMediaRuntimeOptions) {
    this.clock = options.clock ?? (() => new Date());
    this.cacheTtlMs = Math.max(1, options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
  }

  cacheClipRange(
    input: RecordingClipRangeInput,
  ): Promise<MobileApiResult<SafeRecordingMediaState>> {
    const range = input.range?.trim() || 'bytes=0-1048575';
    if (!isValidByteRange(range)) {
      return Promise.resolve(validationError('Recording clip Range is invalid.'));
    }
    return this.transfer({ ...input, kind: 'clip', range, action: 'cached' });
  }

  cacheThumbnail(input: RecordingMediaInput): Promise<MobileApiResult<SafeRecordingMediaState>> {
    return this.transfer({ ...input, kind: 'thumbnail', action: 'cached' });
  }

  downloadOriginalClip(
    input: RecordingMediaInput,
  ): Promise<MobileApiResult<SafeRecordingMediaState>> {
    return this.transfer({ ...input, kind: 'clip', action: 'downloaded' });
  }

  async shareOriginalClip(
    input: RecordingMediaInput,
  ): Promise<MobileApiResult<SafeRecordingMediaState>> {
    const validation = validateInput(input);
    if (!validation.ok) return validation;
    await this.waitForClear();
    const scope = mediaScope(input.session);
    if (!scope) return validationError('Recording media requires a tenant and principal scope.');
    const recordingId = input.recordingId.trim();
    const key = mediaKey(scope, recordingId, 'clip', undefined);
    const generation = this.generation;
    // Re-authorize immediately before every OS share handoff.
    const downloaded = await this.downloadOriginalClip(input);
    if (!downloaded.ok) return downloaded;
    const file = this.privateFiles.get(key);
    if (!file || !this.options.sharingLoader) {
      return this.safeState(recordingId, 'clip', 'unavailable', file);
    }
    try {
      const sharing = await this.options.sharingLoader();
      if (generation !== this.generation) return cancelledMedia();
      if (sharing.isAvailableAsync && !(await sharing.isAvailableAsync())) {
        return this.safeState(recordingId, 'clip', 'unavailable', file);
      }
      if (generation !== this.generation) return cancelledMedia();
      await sharing.shareAsync(file.fileUri, {
        mimeType: 'video/mp4',
        dialogTitle: 'Share original Veyviz recording',
        UTI: 'public.mpeg-4',
      });
      return generation === this.generation
        ? this.safeState(recordingId, 'clip', 'shared', file)
        : cancelledMedia();
    } catch {
      return mediaError('MOBILE_UPSTREAM_UNAVAILABLE', 'Recording clip share failed.');
    }
  }

  async cleanupExpiredPrivateFiles(): Promise<void> {
    const now = this.clock().getTime();
    const expired = Array.from(this.privateFiles.entries()).filter(
      ([, file]) => file.expiresAtMs <= now,
    );
    const fileSystem = await this.loadFileSystemForCleanup();
    for (const [key, file] of expired) {
      this.privateFiles.delete(key);
      await fileSystem?.deleteAsync(file.fileUri, { idempotent: true }).catch(() => undefined);
    }
  }

  clearPrivateMedia(): Promise<void> {
    if (this.clearing) return this.clearing;
    const operation = this.performClearPrivateMedia();
    this.clearing = operation;
    return operation.finally(() => {
      if (this.clearing === operation) this.clearing = undefined;
    });
  }

  private async performClearPrivateMedia() {
    this.generation += 1;
    this.privateFiles.clear();
    const fileSystem = await this.loadFileSystemForCleanup();
    const root = privateCacheRoot(fileSystem);
    if (root) {
      await fileSystem
        ?.deleteAsync(`${root}/${CACHE_DIR_NAME}`, { idempotent: true })
        .catch(() => undefined);
    }
  }

  private async waitForClear() {
    await this.clearing;
  }

  async handleAppStateChange(state: 'active' | 'background' | 'inactive') {
    if (state === 'active') return this.cleanupExpiredPrivateFiles();
    return this.clearPrivateMedia();
  }

  handleNavigationAway() {
    return this.clearPrivateMedia();
  }

  dispose() {
    return this.clearPrivateMedia();
  }

  private async transfer(
    input: RecordingMediaInput & {
      kind: RecordingMediaKind;
      range?: string;
      action: 'cached' | 'downloaded';
    },
  ): Promise<MobileApiResult<SafeRecordingMediaState>> {
    const validation = validateInput(input);
    if (!validation.ok) return validation;
    await this.waitForClear();
    const scope = mediaScope(input.session);
    if (!scope) return validationError('Recording media requires a tenant and principal scope.');
    const generation = this.generation;
    await this.cleanupExpiredPrivateFiles();
    if (generation !== this.generation) return cancelledMedia();

    let fileSystem: FileSystemModule;
    try {
      fileSystem = await this.options.fileSystemLoader();
    } catch {
      return mediaError('MOBILE_UPSTREAM_UNAVAILABLE', 'Private recording cache is unavailable.');
    }
    const root = privateCacheRoot(fileSystem);
    if (!root) {
      return mediaError('MOBILE_UPSTREAM_UNAVAILABLE', 'Private recording cache is unavailable.');
    }

    const recordingId = input.recordingId.trim();
    const fileName = safeFileName(
      `${recordingId}-${input.kind}${input.range ? '-range' : ''}.${input.kind === 'clip' ? 'mp4' : 'jpg'}`,
    );
    const dir = `${root}/${CACHE_DIR_NAME}/${scope.tenantId}/${scope.principalId}`;
    const fileUri = `${dir}/${fileName}`;
    const headers: Record<string, string> = {
      accept: input.kind === 'clip' ? 'video/mp4,application/octet-stream' : 'image/*',
      authorization: `Bearer ${input.session.accessToken.trim()}`,
      'cache-control': 'no-store',
    };
    if (input.range) headers.range = input.range;

    const mediaUrl = recordingMediaUrl(this.options.apiBaseUrl, recordingId, input.kind);
    if (!mediaUrl) {
      return validationError('Recording media requires a trusted HTTPS API origin.');
    }

    try {
      await fileSystem.makeDirectoryAsync(dir, { intermediates: true });
      if (generation !== this.generation) return cancelledMedia();
      const response = await fileSystem.downloadAsync(
        mediaUrl,
        fileUri,
        { headers },
      );
      if (generation !== this.generation) {
        await fileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => undefined);
        return cancelledMedia();
      }
      const expectedStatuses = input.range ? [200, 206] : [200];
      if (!expectedStatuses.includes(response.status)) {
        await fileSystem.deleteAsync(fileUri, { idempotent: true });
        return mediaError(
          response.status === 401 || response.status === 403
            ? 'MOBILE_PERMISSION_DENIED'
            : 'MOBILE_UPSTREAM_UNAVAILABLE',
          'Recording media request failed.',
        );
      }
      const info = await fileSystem.getInfoAsync(response.uri, { size: true });
      if (generation !== this.generation) {
        await fileSystem.deleteAsync(response.uri, { idempotent: true }).catch(() => undefined);
        return cancelledMedia();
      }
      if (!info.exists || !Number.isFinite(info.size) || Number(info.size) <= 0) {
        await fileSystem.deleteAsync(fileUri, { idempotent: true });
        return mediaError(
          'MOBILE_UPSTREAM_UNAVAILABLE',
          'Recording media request did not write media bytes.',
        );
      }
      const file: PrivateMediaFile = {
        fileUri: response.uri,
        fileName,
        bytesWritten: Number(info.size),
        expiresAtMs: this.clock().getTime() + this.cacheTtlMs,
      };
      this.privateFiles.set(mediaKey(scope, recordingId, input.kind, input.range), file);
      return this.safeState(recordingId, input.kind, input.action, file, Boolean(input.range));
    } catch {
      await fileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => undefined);
      return mediaError('MOBILE_UPSTREAM_UNAVAILABLE', 'Recording media request failed.');
    }
  }

  private async isValid(file: PrivateMediaFile) {
    if (file.expiresAtMs <= this.clock().getTime()) return false;
    try {
      const fileSystem = await this.options.fileSystemLoader();
      const info = await fileSystem.getInfoAsync(file.fileUri, { size: true });
      return info.exists && Number.isFinite(info.size) && Number(info.size) > 0;
    } catch {
      return false;
    }
  }

  private safeState(
    recordingId: string,
    kind: RecordingMediaKind,
    status: SafeRecordingMediaState['status'],
    file?: PrivateMediaFile,
    partial = false,
  ): MobileApiResult<SafeRecordingMediaState> {
    const now = this.clock();
    return {
      ok: true,
      data: {
        recordingId,
        kind,
        status,
        fileName:
          file?.fileName ?? safeFileName(`${recordingId}.${kind === 'clip' ? 'mp4' : 'jpg'}`),
        bytesWritten: file?.bytesWritten,
        partial: partial || undefined,
        expiresAt: new Date(file?.expiresAtMs ?? now.getTime()).toISOString(),
        generatedAt: now.toISOString(),
      },
      meta: {},
    };
  }

  private async loadFileSystemForCleanup() {
    try {
      return await this.options.fileSystemLoader();
    } catch {
      return undefined;
    }
  }
}

export function createExpoRecordingMediaRuntimeFromEnv(options: { apiBaseUrl?: string } = {}) {
  return new ExpoRecordingMediaRuntime({
    apiBaseUrl: resolveMobileApiBaseUrl(options.apiBaseUrl),
    fileSystemLoader: () => import('expo-file-system'),
    sharingLoader: () => import('expo-sharing'),
  });
}

export function recordingMediaUrl(
  apiBaseUrl: string,
  recordingId: string,
  kind: RecordingMediaKind,
) {
  const apiOrigin = trustedHttpsOrigin(apiBaseUrl);
  if (!apiOrigin) return undefined;
  return `${apiOrigin}${MOBILE_MEDIA_API_PREFIX}/recordings/${encodeURIComponent(
    recordingId.trim(),
  )}/${kind}`;
}

function validateInput(input: RecordingMediaInput): MobileApiResult<true> {
  if (!input.session.accessToken?.trim() || !safeId(input.recordingId)) {
    return validationError('Recording media requires an authenticated session and recording id.');
  }
  return { ok: true, data: true, meta: {} };
}

function isValidByteRange(value: string) {
  return /^bytes=\d+-\d*$/.test(value) && value.length <= 64;
}

function safeId(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value?.trim());
}

function privateCacheRoot(fileSystem?: FileSystemModule) {
  return fileSystem?.cacheDirectory?.trim().replace(/\/+$/, '') || undefined;
}

function trustedHttpsOrigin(value: string) {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.hostname) {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

function safeFileName(value: string) {
  return value.replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 120) || 'recording-media.bin';
}

function mediaScope(session: AuthSession) {
  const tenantId = session.tenantId?.trim();
  const principalId = (session.principalId || session.sessionId)?.trim();
  if (!tenantId || !principalId || !safeId(tenantId) || !safeId(principalId)) return undefined;
  return { tenantId, principalId };
}

function mediaKey(
  scope: { tenantId: string; principalId: string },
  recordingId: string,
  kind: RecordingMediaKind,
  range?: string,
) {
  return `${scope.tenantId}\u0000${scope.principalId}\u0000${recordingId}\u0000${kind}\u0000${range ?? 'full'}`;
}

function cancelledMedia(): MobileApiResult<never> {
  return mediaError('MOBILE_OPERATION_CANCELLED', 'Recording media operation was cancelled.');
}

function validationError(message: string): MobileApiResult<never> {
  return mediaError('MOBILE_VALIDATION_FAILED', message);
}

function mediaError(code: string, message: string): MobileApiResult<never> {
  return { ok: false, error: { code, message, retryable: false }, meta: {} };
}

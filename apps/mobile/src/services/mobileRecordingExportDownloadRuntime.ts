// Not mounted by any shell, and deliberately kept - along with the media
// handoff and media selection runtimes it is the sole importer of. Recording
// export controls are hidden on the phone by decision (DECISIONS.md
// BASELINE-001), not unbuilt; this is the implementation behind them if that
// decision is revisited. Delete it only with that decision, not as unused code.
import { type MobileApiResult } from './mobileApiClient';
import { resolveMobileApiBaseUrl } from './mobileServerEndpoints';
import type { AuthSession } from './veyvizPorts';
import type {
  NativeRecordingExportDownloadRuntime,
  SafeRecordingExportDownloadShareState,
  SafeRecordingExportDownloadState,
} from './mobileMediaHandoffRuntime';
import {
  ExpoRecordingMediaRuntime,
  type FileSystemModule,
  type NativeRecordingMediaRuntimeOptions,
  type SharingModule,
} from './mobileRecordingMediaRuntime';

export * from './mobileRecordingMediaRuntime';

type ExportFile = {
  uri: string;
  fileName: string;
  bytesWritten: number;
  expiresAtMs: number;
};

const EXPORT_CACHE_DIR = 'veyviz-private-recording-exports';
const DEFAULT_EXPORT_TTL_MS = 5 * 60 * 1000;

export class ExpoRecordingExportDownloadRuntime
  extends ExpoRecordingMediaRuntime
  implements NativeRecordingExportDownloadRuntime
{
  private readonly exportFiles = new Map<string, ExportFile>();
  private readonly exportClock: () => Date;
  private readonly exportTtlMs: number;
  private exportGeneration = 0;
  private exportClearing?: Promise<void>;

  constructor(private readonly exportOptions: NativeRecordingMediaRuntimeOptions) {
    super(exportOptions);
    this.exportClock = exportOptions.clock ?? (() => new Date());
    this.exportTtlMs = Math.max(1, exportOptions.cacheTtlMs ?? DEFAULT_EXPORT_TTL_MS);
  }

  async downloadCompletedExport(input: {
    session: AuthSession;
    recordingId: string;
    exportId: string;
  }): Promise<MobileApiResult<SafeRecordingExportDownloadState>> {
    const validation = validate(input);
    if (!validation.ok) return validation;
    await this.waitForExportClear();
    const scope = exportScope(input.session);
    if (!scope)
      return exportError(
        'MOBILE_VALIDATION_FAILED',
        'Recording export requires a tenant and principal scope.',
      );
    const generation = this.exportGeneration;
    await this.cleanupStalePrivateFiles();
    if (generation !== this.exportGeneration) return cancelledExport();

    let fileSystem: FileSystemModule;
    try {
      fileSystem = await this.exportOptions.fileSystemLoader();
    } catch {
      return exportError('MOBILE_UPSTREAM_UNAVAILABLE', 'Private export cache is unavailable.');
    }
    const root = fileSystem.cacheDirectory?.trim().replace(/\/+$/, '');
    const endpoint = exportDownloadUrl(this.exportOptions.apiBaseUrl, input.exportId);
    if (!root || !endpoint) {
      return exportError('MOBILE_VALIDATION_FAILED', 'Recording export requires an HTTPS API.');
    }

    const recordingId = input.recordingId.trim();
    const exportId = input.exportId.trim();
    const fileName = safeFileName(`${recordingId}-${exportId}.mp4`);
    const directory = `${root}/${EXPORT_CACHE_DIR}/${scope.tenantId}/${scope.principalId}`;
    const uri = `${directory}/${fileName}`;
    try {
      await fileSystem.makeDirectoryAsync(directory, { intermediates: true });
      if (generation !== this.exportGeneration) return cancelledExport();
      const response = await fileSystem.downloadAsync(endpoint, uri, {
        headers: {
          accept: 'video/mp4,application/octet-stream',
          authorization: `Bearer ${input.session.accessToken.trim()}`,
          'cache-control': 'no-store',
        },
      });
      if (generation !== this.exportGeneration) {
        await fileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
        return cancelledExport();
      }
      if (response.status !== 200) {
        await fileSystem.deleteAsync(uri, { idempotent: true });
        return exportError(
          response.status === 401 || response.status === 403
            ? 'MOBILE_PERMISSION_DENIED'
            : 'MOBILE_UPSTREAM_UNAVAILABLE',
          'Recording export download failed.',
        );
      }
      const info = await fileSystem.getInfoAsync(response.uri, { size: true });
      if (generation !== this.exportGeneration) {
        await fileSystem.deleteAsync(response.uri, { idempotent: true }).catch(() => undefined);
        return cancelledExport();
      }
      if (!info.exists || !Number.isFinite(info.size) || Number(info.size) <= 0) {
        await fileSystem.deleteAsync(uri, { idempotent: true });
        return exportError(
          'MOBILE_UPSTREAM_UNAVAILABLE',
          'Recording export did not write media bytes.',
        );
      }
      const file = {
        uri: response.uri,
        fileName,
        bytesWritten: Number(info.size),
        expiresAtMs: this.exportClock().getTime() + this.exportTtlMs,
      };
      this.exportFiles.set(exportKey(scope, recordingId, exportId), file);
      return {
        ok: true,
        data: {
          exportId,
          recordingId,
          status: 'downloaded',
          fileName,
          bytesWritten: file.bytesWritten,
          generatedAt: this.exportClock().toISOString(),
        },
        meta: {},
      };
    } catch {
      await fileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      return exportError('MOBILE_UPSTREAM_UNAVAILABLE', 'Recording export download failed.');
    }
  }

  async shareCompletedExport(input: {
    session: AuthSession;
    recordingId: string;
    exportId: string;
  }): Promise<MobileApiResult<SafeRecordingExportDownloadShareState>> {
    const validation = validate(input);
    if (!validation.ok) return validation;
    await this.waitForExportClear();
    const scope = exportScope(input.session);
    if (!scope)
      return exportError(
        'MOBILE_VALIDATION_FAILED',
        'Recording export requires a tenant and principal scope.',
      );
    const key = exportKey(scope, input.recordingId.trim(), input.exportId.trim());
    const generation = this.exportGeneration;
    // Re-authorize immediately before every OS share handoff.
    const downloaded = await this.downloadCompletedExport(input);
    if (!downloaded.ok) return downloaded;
    const file = this.exportFiles.get(key);
    if (!file || !this.exportOptions.sharingLoader) {
      return this.shareState(input, 'unavailable', file);
    }
    try {
      const sharing: SharingModule = await this.exportOptions.sharingLoader();
      if (generation !== this.exportGeneration) return cancelledExport();
      if (sharing.isAvailableAsync && !(await sharing.isAvailableAsync())) {
        return this.shareState(input, 'unavailable', file);
      }
      if (generation !== this.exportGeneration) return cancelledExport();
      await sharing.shareAsync(file.uri, {
        mimeType: 'video/mp4',
        dialogTitle: 'Share Veyviz recording export',
        UTI: 'public.mpeg-4',
      });
      return generation === this.exportGeneration
        ? this.shareState(input, 'shared', file)
        : cancelledExport();
    } catch {
      return exportError('MOBILE_UPSTREAM_UNAVAILABLE', 'Recording export share failed.');
    }
  }

  async cleanupStalePrivateFiles() {
    const now = this.exportClock().getTime();
    const expired = Array.from(this.exportFiles.entries()).filter(
      ([, file]) => file.expiresAtMs <= now,
    );
    const fileSystem = await this.fileSystemForCleanup();
    for (const [key, file] of expired) {
      this.exportFiles.delete(key);
      await fileSystem?.deleteAsync(file.uri, { idempotent: true }).catch(() => undefined);
    }
  }

  clearDownloadedExports() {
    if (this.exportClearing) return this.exportClearing;
    const operation = this.performClearDownloadedExports();
    this.exportClearing = operation;
    return operation.finally(() => {
      if (this.exportClearing === operation) this.exportClearing = undefined;
    });
  }

  private async performClearDownloadedExports() {
    this.exportGeneration += 1;
    this.exportFiles.clear();
    const fileSystem = await this.fileSystemForCleanup();
    const root = fileSystem?.cacheDirectory?.trim().replace(/\/+$/, '');
    if (root) {
      await fileSystem
        ?.deleteAsync(`${root}/${EXPORT_CACHE_DIR}`, { idempotent: true })
        .catch(() => undefined);
    }
  }

  private async waitForExportClear() {
    await this.exportClearing;
  }

  private async validFile(file: ExportFile) {
    if (file.expiresAtMs <= this.exportClock().getTime()) return false;
    try {
      const fileSystem = await this.exportOptions.fileSystemLoader();
      const info = await fileSystem.getInfoAsync(file.uri, { size: true });
      return info.exists && Number.isFinite(info.size) && Number(info.size) > 0;
    } catch {
      return false;
    }
  }

  private shareState(
    input: { recordingId: string; exportId: string },
    status: 'shared' | 'unavailable',
    file?: ExportFile,
  ): MobileApiResult<SafeRecordingExportDownloadShareState> {
    return {
      ok: true,
      data: {
        exportId: input.exportId.trim(),
        recordingId: input.recordingId.trim(),
        status,
        fileName: file?.fileName,
        generatedAt: this.exportClock().toISOString(),
      },
      meta: {},
    };
  }

  private async fileSystemForCleanup() {
    try {
      return await this.exportOptions.fileSystemLoader();
    } catch {
      return undefined;
    }
  }
}

export function createExpoRecordingExportDownloadRuntimeFromEnv(
  options: { apiBaseUrl?: string } = {},
) {
  return new ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: resolveMobileApiBaseUrl(options.apiBaseUrl),
    fileSystemLoader: () => import('expo-file-system'),
    sharingLoader: () => import('expo-sharing'),
  });
}

export function exportDownloadUrl(apiBaseUrl: string, exportId: string) {
  if (!safeId(exportId)) return undefined;
  try {
    const parsed = new URL(apiBaseUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    return `${parsed.origin}/api/mobile/v1/recording-exports/${encodeURIComponent(
      exportId.trim(),
    )}/content`;
  } catch {
    return undefined;
  }
}

function validate(input: {
  session: AuthSession;
  recordingId: string;
  exportId: string;
}): MobileApiResult<true> {
  if (!input.session.accessToken?.trim() || !safeId(input.recordingId) || !safeId(input.exportId)) {
    return exportError(
      'MOBILE_VALIDATION_FAILED',
      'Recording export requires an authenticated session and safe identifiers.',
    );
  }
  return { ok: true, data: true, meta: {} };
}

function safeId(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value?.trim());
}

function safeFileName(value: string) {
  return value.replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 120) || 'recording-export.mp4';
}

function exportScope(session: AuthSession) {
  const tenantId = session.tenantId?.trim();
  const principalId = (session.principalId || session.sessionId)?.trim();
  if (!tenantId || !principalId || !safeId(tenantId) || !safeId(principalId)) return undefined;
  return { tenantId, principalId };
}

function exportKey(
  scope: { tenantId: string; principalId: string },
  recordingId: string,
  exportId: string,
) {
  return `${scope.tenantId}\u0000${scope.principalId}\u0000${recordingId}\u0000${exportId}`;
}

function cancelledExport(): MobileApiResult<never> {
  return exportError('MOBILE_OPERATION_CANCELLED', 'Recording export operation was cancelled.');
}

function exportError(code: string, message: string): MobileApiResult<never> {
  return { ok: false, error: { code, message, retryable: false }, meta: {} };
}

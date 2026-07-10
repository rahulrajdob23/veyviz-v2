import type { MobileApiResult } from './mobileApiClient';
import type { AuthSession } from './veyvizPorts';
import type {
  NativeRecordingExportDownloadRuntime,
  SafeRecordingExportDownloadShareState,
  SafeRecordingExportDownloadState,
} from './mobileMediaHandoffRuntime';

type FileSystemModule = {
  cacheDirectory?: string | null;
  documentDirectory?: string | null;
  makeDirectoryAsync(
    uri: string,
    options?: { intermediates?: boolean },
  ): Promise<void>;
  downloadAsync(
    url: string,
    fileUri: string,
    options?: { headers?: Record<string, string> },
  ): Promise<{
    uri: string;
    status: number;
    headers?: Record<string, string>;
  }>;
  getInfoAsync(
    uri: string,
    options?: { size?: boolean },
  ): Promise<{
    exists: boolean;
    size?: number;
  }>;
  deleteAsync(
    uri: string,
    options?: { idempotent?: boolean },
  ): Promise<void>;
};

type SharingModule = {
  isAvailableAsync?(): Promise<boolean>;
  shareAsync(
    uri: string,
    options?: {
      mimeType?: string;
      dialogTitle?: string;
      UTI?: string;
    },
  ): Promise<void>;
};

type NativeRecordingExportDownloadRuntimeOptions = {
  apiBaseUrl: string;
  fileSystemLoader: () => Promise<FileSystemModule>;
  sharingLoader?: () => Promise<SharingModule>;
  clock?: () => Date;
};

type NativeExportFile = {
  fileUri: string;
  fileName: string;
  bytesWritten: number;
};

type NativeExportTransferInput = {
  session: AuthSession;
  recordingId: string;
  exportId: string;
  downloadToken: string;
};

const MOBILE_API_PREFIX = '/api/mobile/v1';
const DOWNLOAD_DIR_NAME = 'veyviz-mobile-export-downloads';

export class ExpoRecordingExportDownloadRuntime
  implements NativeRecordingExportDownloadRuntime
{
  private readonly apiBaseUrl: string;
  private readonly fileSystemLoader: () => Promise<FileSystemModule>;
  private readonly sharingLoader?: () => Promise<SharingModule>;
  private readonly clock: () => Date;
  private readonly downloadedFiles = new Map<string, NativeExportFile>();

  constructor(options: NativeRecordingExportDownloadRuntimeOptions) {
    this.apiBaseUrl = options.apiBaseUrl;
    this.fileSystemLoader = options.fileSystemLoader;
    this.sharingLoader = options.sharingLoader;
    this.clock = options.clock ?? (() => new Date());
  }

  async downloadCompletedExport(
    input: NativeExportTransferInput,
  ): Promise<MobileApiResult<SafeRecordingExportDownloadState>> {
    const downloaded = await this.downloadToPrivateFile(input);
    if (!downloaded.ok) return downloaded;

    return {
      ok: true,
      data: {
        exportId: normalize(input.exportId),
        recordingId: normalize(input.recordingId),
        status: 'downloaded',
        fileName: downloaded.data.fileName,
        bytesWritten: downloaded.data.bytesWritten,
        generatedAt: this.clock().toISOString(),
      },
      meta: {},
    };
  }

  async shareCompletedExport(
    input: NativeExportTransferInput,
  ): Promise<MobileApiResult<SafeRecordingExportDownloadShareState>> {
    const validation = validateTransferInput(input);
    if (!validation.ok) return validation;
    const recordingId = normalize(input.recordingId);
    const exportId = normalize(input.exportId);
    const key = downloadKey(recordingId, exportId);

    let downloaded = this.downloadedFiles.get(key);
    if (downloaded && !(await this.isValidPrivateFile(downloaded))) {
      this.downloadedFiles.delete(key);
      downloaded = undefined;
    }
    if (!downloaded) {
      const ensured = await this.downloadToPrivateFile(input);
      if (!ensured.ok) return ensured;
      downloaded = ensured.data;
    }

    if (!this.sharingLoader) {
      return this.shareState(recordingId, exportId, downloaded.fileName, 'unavailable');
    }

    try {
      const sharing = await this.sharingLoader();
      if (
        typeof sharing.isAvailableAsync === 'function' &&
        !(await sharing.isAvailableAsync())
      ) {
        return this.shareState(
          recordingId,
          exportId,
          downloaded.fileName,
          'unavailable',
        );
      }
      await sharing.shareAsync(downloaded.fileUri, {
        mimeType: 'video/mp4',
        dialogTitle: 'Share Veyviz export',
        UTI: 'public.mpeg-4',
      });
      return this.shareState(recordingId, exportId, downloaded.fileName, 'shared');
    } catch {
      return mobileError(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        'Recording export share failed.',
      );
    }
  }

  async cleanupStalePrivateFiles(): Promise<void> {
    this.downloadedFiles.clear();
    try {
      const fileSystem = await this.fileSystemLoader();
      const roots = exportDownloadRoots(fileSystem);
      await Promise.allSettled(
        roots.map((root) =>
          fileSystem.deleteAsync(`${root}/${DOWNLOAD_DIR_NAME}`, {
            idempotent: true,
          }),
        ),
      );
    } catch {
      // Logout and cache-clear cleanup must remain unconditional for callers.
    }
  }

  async clearDownloadedExports(): Promise<void> {
    await this.cleanupStalePrivateFiles();
  }

  private async downloadToPrivateFile(
    input: NativeExportTransferInput,
  ): Promise<MobileApiResult<NativeExportFile>> {
    const validation = validateTransferInput(input);
    if (!validation.ok) return validation;
    const accessToken = normalize(input.session.accessToken);
    const downloadToken = normalize(input.downloadToken);
    const recordingId = normalize(input.recordingId);
    const exportId = normalize(input.exportId);

    let fileSystem: FileSystemModule;
    try {
      fileSystem = await this.fileSystemLoader();
    } catch {
      return mobileError(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        'Native recording export download storage is not available.',
      );
    }
    const rootDir = exportDownloadRoot(fileSystem);
    if (!rootDir) {
      return mobileError(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        'Native recording export download storage is not available.',
      );
    }

    const exportDir = `${rootDir}/${DOWNLOAD_DIR_NAME}`;
    const fileName = safeFileName(`${recordingId}-${exportId}.mp4`);
    const fileUri = `${exportDir}/${fileName}`;

    try {
      await fileSystem.makeDirectoryAsync(exportDir, { intermediates: true });
      const response = await fileSystem.downloadAsync(
        exportDownloadUrl(this.apiBaseUrl, recordingId, exportId),
        fileUri,
        {
          headers: {
            accept: 'video/mp4,application/octet-stream',
            authorization: `Bearer ${accessToken}`,
            'cache-control': 'no-store',
            'x-veyviz-mobile-export-download-token': downloadToken,
          },
        },
      );
      if (response.status < 200 || response.status >= 300) {
        await fileSystem.deleteAsync(fileUri, { idempotent: true });
        return mobileError(
          response.status === 401 || response.status === 403
            ? 'MOBILE_PERMISSION_DENIED'
            : 'MOBILE_UPSTREAM_UNAVAILABLE',
          'Recording export download failed.',
        );
      }
      const info = await fileSystem.getInfoAsync(response.uri, { size: true });
      if (
        !info.exists ||
        typeof info.size !== 'number' ||
        !Number.isFinite(info.size) ||
        info.size <= 0
      ) {
        await fileSystem.deleteAsync(fileUri, { idempotent: true });
        return mobileError(
          'MOBILE_UPSTREAM_UNAVAILABLE',
          info.exists
            ? 'Recording export download did not write media bytes.'
            : 'Recording export download did not create a local file.',
        );
      }

      const downloaded = {
        fileUri: response.uri,
        fileName,
        bytesWritten: info.size,
      };
      this.downloadedFiles.set(downloadKey(recordingId, exportId), downloaded);
      return { ok: true, data: downloaded, meta: {} };
    } catch {
      await fileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => undefined);
      return mobileError(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        'Recording export download failed.',
      );
    }
  }

  private async isValidPrivateFile(downloaded: NativeExportFile) {
    try {
      const fileSystem = await this.fileSystemLoader();
      const info = await fileSystem.getInfoAsync(downloaded.fileUri, { size: true });
      return (
        info.exists &&
        typeof info.size === 'number' &&
        Number.isFinite(info.size) &&
        info.size > 0
      );
    } catch {
      return false;
    }
  }

  private shareState(
    recordingId: string,
    exportId: string,
    fileName: string,
    status: 'shared' | 'unavailable',
  ): MobileApiResult<SafeRecordingExportDownloadShareState> {
    return {
      ok: true,
      data: {
        exportId,
        recordingId,
        status,
        fileName,
        generatedAt: this.clock().toISOString(),
      },
      meta: {},
    };
  }
}

export function createExpoRecordingExportDownloadRuntimeFromEnv(
  options: { apiBaseUrl?: string } = {},
) {
  return new ExpoRecordingExportDownloadRuntime({
    apiBaseUrl:
      options.apiBaseUrl ??
      process.env.EXPO_PUBLIC_API_BASE_URL ??
      'http://localhost:3000',
    fileSystemLoader: () => import('expo-file-system'),
    sharingLoader: () => import('expo-sharing'),
  });
}

export function exportDownloadUrl(
  apiBaseUrl: string,
  recordingId: string,
  exportId: string,
) {
  return `${baseUrl(apiBaseUrl)}${MOBILE_API_PREFIX}/recordings/${encodePathSegment(
    recordingId,
  )}/exports/${encodePathSegment(exportId)}/download`;
}

function validateTransferInput(
  input: NativeExportTransferInput,
): MobileApiResult<true> {
  if (
    !normalize(input.session.accessToken) ||
    !normalize(input.downloadToken) ||
    !normalize(input.recordingId) ||
    !normalize(input.exportId)
  ) {
    return mobileError(
      'MOBILE_VALIDATION_FAILED',
      'Recording export transfer requires session, recording id, export id, and download token.',
    );
  }
  return { ok: true, data: true, meta: {} };
}

function exportDownloadRoot(fileSystem: FileSystemModule) {
  const root = fileSystem.cacheDirectory ?? fileSystem.documentDirectory ?? undefined;
  return root?.replace(/\/+$/, '');
}

function exportDownloadRoots(fileSystem: FileSystemModule) {
  return Array.from(
    new Set(
      [fileSystem.cacheDirectory, fileSystem.documentDirectory]
        .filter((root): root is string => Boolean(root?.trim()))
        .map((root) => root.replace(/\/+$/, '')),
    ),
  );
}

function baseUrl(value: string) {
  const trimmed = value.trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
  const apiPathBase = trimmed.match(
    /^(https?:\/\/[^/]+)(?:\/(?:api\/mobile\/v1|web-api|api)(?:\/.*)?)$/i,
  );
  return apiPathBase ? apiPathBase[1] : trimmed;
}

function encodePathSegment(value: string) {
  return encodeURIComponent(value.trim());
}

function safeFileName(value: string) {
  const lastSegment = value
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

function downloadKey(recordingId: string, exportId: string) {
  return `${recordingId}\u0000${exportId}`;
}

function mobileError(code: string, message: string): MobileApiResult<never> {
  return {
    ok: false,
    error: {
      code,
      message,
      retryable: false,
    },
    meta: {},
  };
}

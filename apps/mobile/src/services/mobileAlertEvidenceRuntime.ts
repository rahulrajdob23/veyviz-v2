import { type MobileApiResult } from './mobileApiClient';
import { resolveMobileApiBaseUrl } from './mobileServerEndpoints';
import type { FileSystemModule, SharingModule } from './mobileRecordingMediaRuntime';
import type { AuthSession } from './veyvizPorts';

export type AlertEvidenceProgressStage =
  | 'authorizing'
  | 'transferring'
  | 'verifying'
  | 'ready';

export type AlertEvidenceInput = {
  session: AuthSession;
  alertId: string;
  onProgress?: (stage: AlertEvidenceProgressStage) => void;
};

export type SafeAlertEvidenceState = {
  alertId: string;
  status: 'downloaded' | 'shared' | 'unavailable';
  fileName: string;
  bytesWritten?: number;
  expiresAt: string;
  generatedAt: string;
};

export type LocalAlertEvidenceMedia = {
  alertId: string;
  kind: 'preview' | 'clip';
  uri: string;
  expiresAt: string;
};

export type LocalAlertEvidencePreview = LocalAlertEvidenceMedia & { kind: 'preview' };
export type LocalAlertEvidenceClip = LocalAlertEvidenceMedia & {
  kind: 'clip';
  source: { uri: string };
};

export type VisitSnapshotInput = {
  session: AuthSession;
  visitId: string;
  kind: 'entry' | 'exit';
};

export type LocalVisitSnapshot = {
  visitId: string;
  kind: 'entry' | 'exit';
  uri: string;
  expiresAt: string;
};

type ThumbnailJob = {
  viewers: Set<AbortSignal>;
  result: Promise<MobileApiResult<LocalAlertEvidencePreview>>;
};

type EvidencePurpose = 'preview' | 'clip' | 'download';
type EvidenceFile = {
  uri: string;
  fileName: string;
  bytesWritten: number;
  expiresAtMs: number;
  purpose: EvidencePurpose;
};

const PRIVATE_DIRECTORY = 'veyviz-private-alert-evidence';
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_OPERATION_TIMEOUT_MS = 30_000;

export class ExpoAlertEvidenceRuntime {
  private readonly files = new Map<string, EvidenceFile>();
  private readonly thumbnailJobs = new WeakMap<AuthSession, Map<string, ThumbnailJob>>();
  private readonly thumbnailSlots = Array.from({ length: 4 }, () => Promise.resolve());
  private nextThumbnailSlot = 0;
  private readonly clock: () => Date;
  private readonly ttlMs: number;
  private readonly operationTimeoutMs: number;
  private generation = 0;
  private operationSequence = 0;
  private clearing?: Promise<void>;

  constructor(
    private readonly options: {
      apiBaseUrl: string;
      fileSystemLoader: () => Promise<FileSystemModule>;
      sharingLoader?: () => Promise<SharingModule>;
      clock?: () => Date;
      ttlMs?: number;
      operationTimeoutMs?: number;
    },
  ) {
    this.clock = options.clock ?? (() => new Date());
    this.ttlMs = Math.max(1, options.ttlMs ?? DEFAULT_TTL_MS);
    this.operationTimeoutMs = Math.max(
      1,
      options.operationTimeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS,
    );
  }

  async download(input: AlertEvidenceInput): Promise<MobileApiResult<SafeAlertEvidenceState>> {
    const transferred = await this.transfer(input, 'download');
    if (!transferred.ok) return transferred;
    return this.safeState(input.alertId.trim(), 'downloaded', transferred.data);
  }

  loadThumbnail(
    input: Pick<AlertEvidenceInput, 'session' | 'alertId'>,
    accessRevision: string | undefined,
    signal: AbortSignal,
  ): Promise<MobileApiResult<LocalAlertEvidencePreview>> {
    const { session, alertId } = input;
    const generation = this.generation;
    const key = JSON.stringify([generation, accessRevision, alertId.trim()]);
    let jobs = this.thumbnailJobs.get(session);
    if (!jobs) {
      jobs = new Map();
      this.thumbnailJobs.set(session, jobs);
    }
    const pending = jobs.get(key);
    if (pending) {
      pending.viewers.add(signal);
      return pending.result;
    }
    const viewers = new Set([signal]);
    const slot = this.nextThumbnailSlot;
    this.nextThumbnailSlot = (slot + 1) % this.thumbnailSlots.length;
    const result = this.thumbnailSlots[slot].then(() => {
      if (generation !== this.generation || Array.from(viewers).every(viewer => viewer.aborted)) {
        return cancelled();
      }
      return this.loadSnapshot(input, true);
    });
    jobs.set(key, { viewers, result });
    const removeJob = () => { jobs?.delete(key); };
    this.thumbnailSlots[slot] = result.then(removeJob, removeJob);
    return result;
  }

  loadPreview(input: AlertEvidenceInput): Promise<MobileApiResult<LocalAlertEvidencePreview>> {
    return this.loadSnapshot(input, false);
  }

  private async loadSnapshot(
    input: AlertEvidenceInput,
    thumbnail: boolean,
  ): Promise<MobileApiResult<LocalAlertEvidencePreview>> {
    // Every viewer entry re-authorizes. A cached still proves only past authority.
    const transferred = await this.transfer(input, 'preview', undefined, thumbnail);
    if (!transferred.ok) return transferred;
    return {
      ok: true,
      data: {
        alertId: input.alertId.trim(),
        kind: 'preview',
        uri: transferred.data.uri,
        expiresAt: new Date(transferred.data.expiresAtMs).toISOString(),
      },
      meta: {},
    };
  }

  async loadVisitSnapshot(input: VisitSnapshotInput): Promise<MobileApiResult<LocalVisitSnapshot>> {
    if (input.kind !== 'entry' && input.kind !== 'exit') {
      return failure('MOBILE_VALIDATION_FAILED', 'A valid visit capture is required.');
    }
    // Reuse the private transfer and cleanup path, but bind the request to the
    // fixed plate endpoint. A visit id is never interpreted as an alert id.
    const transferred = await this.transfer(
      { session: input.session, alertId: input.visitId },
      'preview',
      input.kind,
    );
    if (!transferred.ok) return transferred;
    return {
      ok: true,
      data: {
        visitId: input.visitId.trim(),
        kind: input.kind,
        uri: transferred.data.uri,
        expiresAt: new Date(transferred.data.expiresAtMs).toISOString(),
      },
      meta: {},
    };
  }

  async prepareClipPlayback(
    input: AlertEvidenceInput,
  ): Promise<MobileApiResult<LocalAlertEvidenceClip>> {
    // Playback is a separate /clip authorization and a private local source. It is
    // never satisfied by a prior download or share file.
    const transferred = await this.transfer(input, 'clip');
    if (!transferred.ok) return transferred;
    return {
      ok: true,
      data: {
        alertId: input.alertId.trim(),
        kind: 'clip',
        uri: transferred.data.uri,
        source: { uri: transferred.data.uri },
        expiresAt: new Date(transferred.data.expiresAtMs).toISOString(),
      },
      meta: {},
    };
  }

  async share(input: AlertEvidenceInput): Promise<MobileApiResult<SafeAlertEvidenceState>> {
    const validation = validate(input);
    if (!validation.ok) return validation;
    await this.waitForClear();
    const scope = evidenceScope(input.session);
    if (!scope) return invalidScope();
    const generation = this.generation;

    // The OS share handoff always follows a fresh /download authorization.
    const downloaded = await this.transfer(input, 'download');
    if (!downloaded.ok) return downloaded;
    const file = downloaded.data;
    if (!this.options.sharingLoader) {
      return this.safeState(input.alertId.trim(), 'unavailable', file);
    }
    try {
      const sharing = await this.options.sharingLoader();
      if (generation !== this.generation) return cancelled();
      const available = sharing.isAvailableAsync ? await sharing.isAvailableAsync() : true;
      if (generation !== this.generation) return cancelled();
      if (!available) return this.safeState(input.alertId.trim(), 'unavailable', file);
      await sharing.shareAsync(file.uri, {
        mimeType: 'video/mp4',
        dialogTitle: 'Share Veyviz alert evidence',
        UTI: 'public.mpeg-4',
      });
      return generation === this.generation
        ? this.safeState(input.alertId.trim(), 'shared', file)
        : cancelled();
    } catch {
      return failure('MOBILE_UPSTREAM_UNAVAILABLE', 'Alert evidence share failed.', true);
    }
  }

  async cleanupExpired() {
    const now = this.clock().getTime();
    const expired = Array.from(this.files.entries()).filter(([, file]) => file.expiresAtMs <= now);
    const fileSystem = await this.fileSystem().catch(() => undefined);
    for (const [key, file] of expired) {
      this.files.delete(key);
      await fileSystem?.deleteAsync(file.uri, { idempotent: true }).catch(() => undefined);
    }
  }

  clear() {
    if (this.clearing) return this.clearing;
    const operation = this.performClear();
    this.clearing = operation;
    return operation.finally(() => {
      if (this.clearing === operation) this.clearing = undefined;
    });
  }

  cancelAll() {
    return this.clear();
  }

  handleAppStateChange(state: 'active' | 'background' | 'inactive') {
    return state === 'active' ? this.cleanupExpired() : this.clear();
  }

  handleNavigationAway() {
    return this.clear();
  }

  dispose() {
    return this.clear();
  }

  private async transfer(
    input: AlertEvidenceInput,
    purpose: EvidencePurpose,
    plateKind?: 'entry' | 'exit',
    thumbnail = false,
  ): Promise<MobileApiResult<EvidenceFile>> {
    input.onProgress?.('authorizing');
    const validation = validate(input, Boolean(plateKind));
    if (!validation.ok) return validation;
    await this.waitForClear();
    const scope = evidenceScope(input.session);
    if (!scope) return invalidScope(Boolean(plateKind));
    const generation = this.generation;
    await this.cleanupExpired();
    if (generation !== this.generation) return cancelled();

    let fileSystem: FileSystemModule;
    try {
      fileSystem = await this.options.fileSystemLoader();
    } catch {
      return failure(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        'Private evidence storage is unavailable.',
        true,
      );
    }
    if (generation !== this.generation) return cancelled();
    const root = fileSystem.cacheDirectory?.trim().replace(/\/+$/, '');
    const alertId = input.alertId.trim();
    const endpoint = plateKind
      ? plateSnapshotEndpoint(this.options.apiBaseUrl, alertId, plateKind)
      : evidenceEndpoint(this.options.apiBaseUrl, alertId, purpose, thumbnail);
    if (!root || !endpoint) {
      return failure('MOBILE_VALIDATION_FAILED', 'Evidence requires an HTTPS mobile API.');
    }

    const directory = `${root}/${PRIVATE_DIRECTORY}/${scope.tenantId}/${scope.principalId}`;
    const operationId = ++this.operationSequence;
    const extension = purpose === 'preview' ? 'jpg' : 'mp4';
    const fileName = plateKind
      ? safeFileName(`${operationId}-visit-${alertId}-${plateKind}.${extension}`)
      : safeFileName(`${alertId}-${purpose}-${operationId}.${extension}`);
    const uri = `${directory}/${fileName}`;
    try {
      await fileSystem.makeDirectoryAsync(directory, { intermediates: true });
      if (generation !== this.generation) return cancelled();
      input.onProgress?.('transferring');
      const download = fileSystem.downloadAsync(endpoint, uri, {
        headers: {
          accept:
            purpose === 'preview'
              ? 'image/jpeg,image/png,image/webp'
              : 'video/mp4,application/octet-stream',
          authorization: `Bearer ${input.session.accessToken.trim()}`,
          'cache-control': 'no-store',
        },
      });
      const response = await bounded(download, this.operationTimeoutMs);
      if (!response) {
        void download
          .then((late) => fileSystem.deleteAsync(late.uri || uri, { idempotent: true }))
          .catch(() => fileSystem.deleteAsync(uri, { idempotent: true }))
          .catch(() => undefined);
        return failure(
          'MOBILE_OPERATION_TIMEOUT',
          plateKind ? 'Visit evidence request timed out.' : 'Alert evidence request timed out.',
          true,
        );
      }
      if (generation !== this.generation) {
        await fileSystem.deleteAsync(response.uri, { idempotent: true }).catch(() => undefined);
        return cancelled();
      }
      if (response.status !== 200 && !(purpose === 'clip' && response.status === 206)) {
        await fileSystem
          .deleteAsync(response.uri || uri, { idempotent: true })
          .catch(() => undefined);
        return responseFailure(response.status, purpose, Boolean(plateKind));
      }
      input.onProgress?.('verifying');
      const info = await fileSystem.getInfoAsync(response.uri, { size: true });
      if (generation !== this.generation) {
        await fileSystem.deleteAsync(response.uri, { idempotent: true }).catch(() => undefined);
        return cancelled();
      }
      if (!info.exists || !Number.isFinite(info.size) || Number(info.size) <= 0) {
        await fileSystem
          .deleteAsync(response.uri || uri, { idempotent: true })
          .catch(() => undefined);
        return failure(
          'MOBILE_UPSTREAM_UNAVAILABLE',
          plateKind
            ? 'Visit snapshot did not write image bytes.'
            : purpose === 'preview'
            ? 'Alert evidence preview did not write image bytes.'
            : 'Alert evidence clip did not write media bytes.',
          true,
        );
      }
      const file: EvidenceFile = {
        uri: response.uri,
        fileName,
        bytesWritten: Number(info.size),
        expiresAtMs: this.clock().getTime() + this.ttlMs,
        purpose,
      };
      this.files.set(
        `${evidenceCacheKey(scope, alertId)}\u0000${plateKind ?? purpose}\u0000${operationId}`,
        file,
      );
      input.onProgress?.('ready');
      return { ok: true, data: file, meta: {} };
    } catch {
      await fileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      return failure(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        plateKind ? 'Visit evidence request failed.' : 'Alert evidence request failed.',
        true,
      );
    }
  }

  private async performClear() {
    this.generation += 1;
    this.files.clear();
    const fileSystem = await this.fileSystem().catch(() => undefined);
    const root = fileSystem?.cacheDirectory?.trim().replace(/\/+$/, '');
    if (root) {
      await fileSystem
        ?.deleteAsync(`${root}/${PRIVATE_DIRECTORY}`, { idempotent: true })
        .catch(() => undefined);
    }
  }

  private async waitForClear() {
    await this.clearing;
  }

  private fileSystem() {
    return this.options.fileSystemLoader();
  }

  private safeState(
    alertId: string,
    status: SafeAlertEvidenceState['status'],
    file?: EvidenceFile,
  ): MobileApiResult<SafeAlertEvidenceState> {
    const now = this.clock();
    return {
      ok: true,
      data: {
        alertId,
        status,
        fileName: file?.fileName ?? safeFileName(`${alertId}-evidence.mp4`),
        bytesWritten: file?.bytesWritten,
        expiresAt: new Date(file?.expiresAtMs ?? now.getTime()).toISOString(),
        generatedAt: now.toISOString(),
      },
      meta: {},
    };
  }
}

export function createExpoAlertEvidenceRuntimeFromEnv(options: { apiBaseUrl?: string } = {}) {
  return new ExpoAlertEvidenceRuntime({
    apiBaseUrl: resolveMobileApiBaseUrl(options.apiBaseUrl),
    fileSystemLoader: () => import('expo-file-system'),
    sharingLoader: () => import('expo-sharing'),
  });
}

export function evidenceUrl(apiBaseUrl: string, alertId: string) {
  return evidenceEndpoint(apiBaseUrl, alertId, 'download');
}

export function evidencePreviewUrl(apiBaseUrl: string, alertId: string) {
  return evidenceEndpoint(apiBaseUrl, alertId, 'preview');
}

export function evidenceClipUrl(apiBaseUrl: string, alertId: string) {
  return evidenceEndpoint(apiBaseUrl, alertId, 'clip');
}

export function plateSnapshotUrl(apiBaseUrl: string, visitId: string, kind: 'entry' | 'exit') {
  return plateSnapshotEndpoint(apiBaseUrl, visitId, kind);
}

function plateSnapshotEndpoint(apiBaseUrl: string, visitId: string, kind: 'entry' | 'exit') {
  if (!safeId(visitId) || (kind !== 'entry' && kind !== 'exit')) return undefined;
  try {
    const parsed = new URL(apiBaseUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    return `${parsed.origin}/api/mobile/v1/plates/${encodeURIComponent(visitId.trim())}/snapshot?kind=${kind}`;
  } catch {
    return undefined;
  }
}

function evidenceEndpoint(
  apiBaseUrl: string,
  alertId: string,
  action: 'download' | 'preview' | 'clip',
  thumbnail = false,
) {
  if (!safeId(alertId)) return undefined;
  try {
    const parsed = new URL(apiBaseUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    const endpoint = `${parsed.origin}/api/mobile/v1/alerts/${encodeURIComponent(alertId.trim())}/${action}`;
    return thumbnail ? `${endpoint}?variant=thumbnail` : endpoint;
  } catch {
    return undefined;
  }
}

function validate(input: AlertEvidenceInput, plate = false): MobileApiResult<true> {
  return input.session.accessToken?.trim() && evidenceScope(input.session) && safeId(input.alertId)
    ? { ok: true, data: true, meta: {} }
    : failure(
        'MOBILE_VALIDATION_FAILED',
        plate
          ? 'Visit evidence requires an authenticated session and visit id.'
          : 'Alert evidence requires an authenticated session and alert id.',
      );
}

function evidenceScope(session: AuthSession) {
  const tenantId = session.tenantId?.trim();
  const principalId = session.principalId?.trim() || session.sessionId?.trim();
  return safeScopeId(tenantId) && safeScopeId(principalId) ? { tenantId, principalId } : undefined;
}

function evidenceCacheKey(scope: { tenantId: string; principalId: string }, alertId: string) {
  return `${scope.tenantId}\u0000${scope.principalId}\u0000${alertId}`;
}

function safeScopeId(value: string | undefined): value is string {
  return Boolean(value && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value));
}

function invalidScope(plate = false): MobileApiResult<never> {
  return failure(
    'MOBILE_VALIDATION_FAILED',
    plate
      ? 'Visit evidence requires tenant and principal scope.'
      : 'Alert evidence requires tenant and principal scope.',
  );
}

function responseFailure(
  status: number,
  purpose: EvidencePurpose,
  plate = false,
): MobileApiResult<never> {
  if (status === 401) {
    return failure('MOBILE_SESSION_EXPIRED', 'Your session expired. Sign in again.', false, status);
  }
  if (status === 403) {
    return failure(
      'MOBILE_PERMISSION_DENIED',
      'You no longer have access to this evidence.',
      false,
      status,
    );
  }
  if (status === 404) {
    return failure(
      'MOBILE_MEDIA_UNAVAILABLE',
      plate
        ? 'No visit snapshot is available.'
        : purpose === 'preview'
          ? 'No still evidence is available.'
          : 'No video evidence is available.',
      false,
      status,
    );
  }
  return failure('MOBILE_UPSTREAM_UNAVAILABLE', 'Alert evidence request failed.', true, status);
}

function cancelled(): MobileApiResult<never> {
  return failure('MOBILE_OPERATION_CANCELLED', 'Alert evidence operation was cancelled.');
}

async function bounded<T>(operation: Promise<T>, timeoutMs: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function safeId(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value?.trim());
}

function safeFileName(value: string) {
  return value.replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 120) || 'alert-evidence.mp4';
}

function failure(
  code: string,
  message: string,
  retryable = false,
  status?: number,
): MobileApiResult<never> {
  return { ok: false, error: { code, message, retryable, status }, meta: {} };
}

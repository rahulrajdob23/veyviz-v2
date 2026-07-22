import type { AuthSession } from '@veyviz/mobile-runtime';
type MobileApiResult<T> =
  | { ok: true; data: T; meta: Record<string, unknown> }
  | {
      ok: false;
      error: { code: string; message: string; retryable: boolean; status?: number };
      meta: Record<string, unknown>;
    };

export type AlertMediaKind = 'preview' | 'clip';
export type PrivateAlertMedia = Readonly<{
  alertId: string;
  kind: AlertMediaKind;
  uri: string;
  expiresAt: string;
}>;

type FileSystemPort = {
  cacheDirectory: string | null;
  makeDirectoryAsync(uri: string, options?: { intermediates?: boolean }): Promise<void>;
  downloadAsync(
    endpoint: string,
    uri: string,
    options?: { headers?: Record<string, string> },
  ): Promise<{ uri: string; status: number }>;
  getInfoAsync(
    uri: string,
    options?: { size?: boolean },
  ): Promise<{ exists: boolean; size?: number }>;
  deleteAsync(uri: string, options?: { idempotent?: boolean }): Promise<void>;
};

type Entry = PrivateAlertMedia & { key: string; bytes: number; expiresAtMs: number };
const DIRECTORY = 'veyviz-private-alert-media';
const MAX_BYTES = 48 * 1024 * 1024;
const MAX_ENTRIES = 64;
const TTL_MS = 5 * 60 * 1000;

export class PrivateAlertMediaCache {
  private readonly entries = new Map<string, Entry>();
  private generation = 0;

  constructor(
    private readonly options: {
      apiBaseUrl: string;
      fileSystemLoader: () => Promise<FileSystemPort>;
      clock?: () => number;
    },
  ) {}

  async load(input: {
    session: AuthSession;
    alertId: string;
    kind: AlertMediaKind;
    path: string;
  }): Promise<MobileApiResult<PrivateAlertMedia>> {
    const scope = sessionScope(input.session);
    const endpoint = mediaEndpoint(this.options.apiBaseUrl, input.alertId, input.kind, input.path);
    const token = input.session.accessToken?.trim();
    if (!scope || !endpoint || !token)
      return failure('MOBILE_VALIDATION_FAILED', 'Protected evidence is not available.');
    await this.cleanupExpired();
    const key = `${scope.tenantId}\u0000${scope.principalId}\u0000${input.alertId}\u0000${input.kind}`;
    const now = this.now();
    const cached = this.entries.get(key);
    if (cached && cached.expiresAtMs > now)
      return { ok: true, data: publicEntry(cached), meta: { cached: true } };

    let fileSystem: FileSystemPort;
    try {
      fileSystem = await this.options.fileSystemLoader();
    } catch {
      return failure(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        'Private evidence storage is unavailable.',
        true,
      );
    }
    const root = fileSystem.cacheDirectory?.replace(/\/+$/, '');
    if (!root)
      return failure(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        'Private evidence storage is unavailable.',
        true,
      );
    const generation = this.generation;
    const directory = `${root}/${DIRECTORY}/${safeSegment(scope.tenantId)}/${safeSegment(scope.principalId)}`;
    const extension = input.kind === 'preview' ? 'img' : 'mp4';
    const uri = `${directory}/${safeSegment(input.alertId)}-${input.kind}-${now}.${extension}`;
    try {
      await fileSystem.makeDirectoryAsync(directory, { intermediates: true });
      const response = await fileSystem.downloadAsync(endpoint, uri, {
        headers: {
          accept:
            input.kind === 'preview'
              ? 'image/jpeg,image/png,image/webp'
              : 'video/mp4,application/octet-stream',
          authorization: `Bearer ${token}`,
          'cache-control': 'no-store',
        },
      });
      if (generation !== this.generation) {
        await fileSystem
          .deleteAsync(response.uri || uri, { idempotent: true })
          .catch(() => undefined);
        return failure('MOBILE_OPERATION_CANCELLED', 'Evidence request was cancelled.');
      }
      if (response.status !== 200 && !(input.kind === 'clip' && response.status === 206)) {
        await fileSystem
          .deleteAsync(response.uri || uri, { idempotent: true })
          .catch(() => undefined);
        return responseFailure(response.status, input.kind);
      }
      const info = await fileSystem.getInfoAsync(response.uri, { size: true });
      const bytes = Number(info.size);
      if (!info.exists || !Number.isFinite(bytes) || bytes <= 0 || bytes > MAX_BYTES) {
        await fileSystem
          .deleteAsync(response.uri || uri, { idempotent: true })
          .catch(() => undefined);
        return failure('MOBILE_MEDIA_UNAVAILABLE', 'Evidence bytes were invalid.');
      }
      const expiresAtMs = now + TTL_MS;
      const entry: Entry = {
        key,
        alertId: input.alertId,
        kind: input.kind,
        uri: response.uri,
        bytes,
        expiresAtMs,
        expiresAt: new Date(expiresAtMs).toISOString(),
      };
      this.entries.set(key, entry);
      await this.enforceBounds(fileSystem);
      return { ok: true, data: publicEntry(entry), meta: { cached: false } };
    } catch {
      await fileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      return failure('MOBILE_UPSTREAM_UNAVAILABLE', 'Evidence could not be loaded.', true);
    }
  }

  async clear() {
    this.generation += 1;
    this.entries.clear();
    const fileSystem = await this.options.fileSystemLoader().catch(() => undefined);
    const root = fileSystem?.cacheDirectory?.replace(/\/+$/, '');
    if (root)
      await fileSystem
        ?.deleteAsync(`${root}/${DIRECTORY}`, { idempotent: true })
        .catch(() => undefined);
  }

  async cleanupExpired() {
    const now = this.now();
    const fileSystem = await this.options.fileSystemLoader().catch(() => undefined);
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.expiresAtMs > now) continue;
      this.entries.delete(key);
      await fileSystem?.deleteAsync(entry.uri, { idempotent: true }).catch(() => undefined);
    }
  }

  private async enforceBounds(fileSystem: FileSystemPort) {
    let bytes = Array.from(this.entries.values()).reduce((sum, entry) => sum + entry.bytes, 0);
    while (this.entries.size > MAX_ENTRIES || bytes > MAX_BYTES) {
      const oldest = this.entries.entries().next().value as [string, Entry] | undefined;
      if (!oldest) break;
      this.entries.delete(oldest[0]);
      bytes -= oldest[1].bytes;
      await fileSystem.deleteAsync(oldest[1].uri, { idempotent: true }).catch(() => undefined);
    }
  }

  private now() {
    return this.options.clock?.() ?? Date.now();
  }
}

export const privateAlertMediaCache = new PrivateAlertMediaCache({
  apiBaseUrl:
    process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || process.env.EXPO_PUBLIC_API_URL?.trim() || '',
  fileSystemLoader: async () =>
    (await import('expo-file-system/legacy')) as unknown as FileSystemPort,
});

function mediaEndpoint(baseUrl: string, alertId: string, kind: AlertMediaKind, path: string) {
  if (!safeId(alertId)) return undefined;
  const expected = `/api/mobile/v1/alerts/${encodeURIComponent(alertId)}/${kind}`;
  if (path !== expected) return undefined;
  try {
    const base = new URL(baseUrl);
    if (base.protocol !== 'https:' || base.username || base.password || !base.hostname)
      return undefined;
    return `${base.origin}${expected}`;
  } catch {
    return undefined;
  }
}

function sessionScope(session: AuthSession) {
  const tenantId = session.tenantId?.trim();
  const principalId = session.principalId?.trim() || session.sessionId?.trim();
  return safeId(tenantId) && safeId(principalId) ? { tenantId, principalId } : undefined;
}

function safeId(value: string | undefined): value is string {
  return Boolean(value && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value));
}

function safeSegment(value: string) {
  return value.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 160);
}

function publicEntry(entry: Entry): PrivateAlertMedia {
  return { alertId: entry.alertId, kind: entry.kind, uri: entry.uri, expiresAt: entry.expiresAt };
}

function responseFailure(status: number, kind: AlertMediaKind): MobileApiResult<never> {
  if (status === 401)
    return failure('MOBILE_SESSION_EXPIRED', 'Your session has expired.', false, status);
  if (status === 403)
    return failure(
      'MOBILE_PERMISSION_DENIED',
      'Evidence is not available for this account.',
      false,
      status,
    );
  if (status === 404)
    return failure(
      'MOBILE_MEDIA_UNAVAILABLE',
      kind === 'preview' ? 'No still evidence is available.' : 'No video evidence is available.',
      false,
      status,
    );
  return failure('MOBILE_UPSTREAM_UNAVAILABLE', 'Evidence could not be loaded.', true, status);
}

function failure(
  code: string,
  message: string,
  retryable = false,
  status?: number,
): MobileApiResult<never> {
  return { ok: false, error: { code, message, retryable, status }, meta: {} };
}

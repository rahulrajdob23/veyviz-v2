import { UNCONFIGURED_API_BASE_URL, type MobileApiResult } from './mobileApiClient';
import type { FileSystemModule } from './mobileRecordingMediaRuntime';
import type { AuthSession } from './veyvizPorts';

export type PrivateThumbnailReference = {
  owner: 'alerts' | 'recordings';
  resourceId: string;
  path: `/api/mobile/v1/${string}`;
};

export type PrivateThumbnail = {
  resourceId: string;
  uri: string;
  expiresAt: string;
};

type CacheEntry = PrivateThumbnail & { cacheKey: string; bytes: number; expiresAtMs: number };

const PRIVATE_DIRECTORY = 'veyviz-private-thumbnails';
const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 48;
const DEFAULT_MAX_BYTES = 24 * 1024 * 1024;

export class MobilePrivateThumbnailCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly clock: () => Date;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private generation = 0;

  constructor(
    private readonly options: {
      apiBaseUrl: string;
      fileSystemLoader: () => Promise<FileSystemModule>;
      clock?: () => Date;
      ttlMs?: number;
      maxEntries?: number;
      maxBytes?: number;
    },
  ) {
    this.clock = options.clock ?? (() => new Date());
    this.ttlMs = Math.max(1, options.ttlMs ?? DEFAULT_TTL_MS);
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
    this.maxBytes = Math.max(1, options.maxBytes ?? DEFAULT_MAX_BYTES);
  }

  async load(input: {
    session: AuthSession;
    reference: PrivateThumbnailReference;
  }): Promise<MobileApiResult<PrivateThumbnail>> {
    const scope = sessionScope(input.session);
    const reference = validReference(input.reference);
    const token = input.session.accessToken?.trim();
    if (!scope || !reference || !token) return failure('MOBILE_VALIDATION_FAILED', 'A scoped authenticated thumbnail reference is required.');
    await this.cleanupExpired();
    const cacheKey = `${scope.tenantId}\u0000${scope.principalId}\u0000${reference.owner}\u0000${reference.resourceId}`;
    const cached = this.entries.get(cacheKey);
    if (cached && cached.expiresAtMs > this.clock().getTime()) {
      this.entries.delete(cacheKey);
      this.entries.set(cacheKey, cached);
      return { ok: true, data: publicEntry(cached), meta: { cached: true } };
    }
    const fileSystem = await this.options.fileSystemLoader().catch(() => undefined);
    const root = fileSystem?.cacheDirectory?.trim().replace(/\/+$/, '');
    const endpoint = resolveEndpoint(this.options.apiBaseUrl, reference.path);
    if (!fileSystem || !root || !endpoint) return failure('MOBILE_UPSTREAM_UNAVAILABLE', 'Private thumbnail storage is unavailable.', true);
    const generation = this.generation;
    const directory = `${root}/${PRIVATE_DIRECTORY}/${safeSegment(scope.tenantId)}/${safeSegment(scope.principalId)}`;
    const uri = `${directory}/${safeSegment(reference.owner)}-${safeSegment(reference.resourceId)}-${Date.now()}.img`;
    try {
      await fileSystem.makeDirectoryAsync(directory, { intermediates: true });
      const response = await fileSystem.downloadAsync(endpoint, uri, {
        headers: {
          accept: 'image/jpeg,image/png,image/webp',
          authorization: `Bearer ${token}`,
          'cache-control': 'no-store',
        },
      });
      if (generation !== this.generation) {
        await fileSystem.deleteAsync(response.uri || uri, { idempotent: true }).catch(() => undefined);
        return failure('MOBILE_OPERATION_CANCELLED', 'Thumbnail request was cancelled.');
      }
      if (response.status !== 200) {
        await fileSystem.deleteAsync(response.uri || uri, { idempotent: true }).catch(() => undefined);
        return responseFailure(response.status);
      }
      const info = await fileSystem.getInfoAsync(response.uri, { size: true });
      const bytes = Number(info.size);
      if (!info.exists || !Number.isFinite(bytes) || bytes <= 0 || bytes > this.maxBytes) {
        await fileSystem.deleteAsync(response.uri || uri, { idempotent: true }).catch(() => undefined);
        return failure('MOBILE_MEDIA_UNAVAILABLE', 'Thumbnail bytes were invalid.');
      }
      const entry: CacheEntry = {
        cacheKey,
        resourceId: reference.resourceId,
        uri: response.uri,
        bytes,
        expiresAtMs: this.clock().getTime() + this.ttlMs,
        expiresAt: new Date(this.clock().getTime() + this.ttlMs).toISOString(),
      };
      this.entries.set(cacheKey, entry);
      await this.enforceBounds(fileSystem);
      return { ok: true, data: publicEntry(entry), meta: { cached: false } };
    } catch {
      await fileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      return failure('MOBILE_UPSTREAM_UNAVAILABLE', 'Thumbnail request failed.', true);
    }
  }

  async cleanupExpired() {
    const now = this.clock().getTime();
    const fileSystem = await this.options.fileSystemLoader().catch(() => undefined);
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (entry.expiresAtMs > now) continue;
      this.entries.delete(key);
      await fileSystem?.deleteAsync(entry.uri, { idempotent: true }).catch(() => undefined);
    }
  }

  async clear() {
    this.generation += 1;
    this.entries.clear();
    const fileSystem = await this.options.fileSystemLoader().catch(() => undefined);
    const root = fileSystem?.cacheDirectory?.trim().replace(/\/+$/, '');
    if (root) await fileSystem?.deleteAsync(`${root}/${PRIVATE_DIRECTORY}`, { idempotent: true }).catch(() => undefined);
  }

  handleAppStateChange(state: 'active' | 'background' | 'inactive') {
    return state === 'active' ? this.cleanupExpired() : this.clear();
  }

  private async enforceBounds(fileSystem: FileSystemModule) {
    let bytes = Array.from(this.entries.values()).reduce((total, entry) => total + entry.bytes, 0);
    while (this.entries.size > this.maxEntries || bytes > this.maxBytes) {
      const oldest = this.entries.entries().next().value as [string, CacheEntry] | undefined;
      if (!oldest) break;
      this.entries.delete(oldest[0]);
      bytes -= oldest[1].bytes;
      await fileSystem.deleteAsync(oldest[1].uri, { idempotent: true }).catch(() => undefined);
    }
  }
}

export function createMobilePrivateThumbnailCacheFromEnv(options: { apiBaseUrl?: string } = {}) {
  return new MobilePrivateThumbnailCache({
    apiBaseUrl: options.apiBaseUrl ?? process.env.EXPO_PUBLIC_API_BASE_URL ?? UNCONFIGURED_API_BASE_URL,
    fileSystemLoader: () => import('expo-file-system'),
  });
}

function sessionScope(session: AuthSession) {
  const tenantId = session.tenantId?.trim();
  const principalId = session.principalId?.trim() || session.sessionId?.trim();
  return safeId(tenantId) && safeId(principalId) ? { tenantId, principalId } : undefined;
}

function validReference(value: PrivateThumbnailReference) {
  if (!safeId(value.resourceId)) return undefined;
  const prefix = value.owner === 'alerts' ? '/api/mobile/v1/alerts/' : '/api/mobile/v1/recordings/';
  const suffix = value.owner === 'alerts' ? '/preview' : '/thumbnail';
  return value.path.startsWith(prefix) && value.path.endsWith(suffix) ? value : undefined;
}

function resolveEndpoint(base: string, path: string) {
  try {
    const parsed = new URL(base.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    return `${parsed.origin}${path}`;
  } catch {
    return undefined;
  }
}

function safeId(value: string | undefined): value is string {
  return Boolean(value && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value));
}

function safeSegment(value: string) {
  return value.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 160);
}

function publicEntry(entry: CacheEntry): PrivateThumbnail {
  return { resourceId: entry.resourceId, uri: entry.uri, expiresAt: entry.expiresAt };
}

function responseFailure(status: number): MobileApiResult<never> {
  if (status === 401) return failure('MOBILE_SESSION_EXPIRED', 'Your session expired. Sign in again.', false, status);
  if (status === 403) return failure('MOBILE_PERMISSION_DENIED', 'You no longer have access to this thumbnail.', false, status);
  if (status === 404) return failure('MOBILE_MEDIA_UNAVAILABLE', 'No thumbnail is available.', false, status);
  return failure('MOBILE_UPSTREAM_UNAVAILABLE', 'Thumbnail request failed.', true, status);
}

function failure(code: string, message: string, retryable = false, status?: number): MobileApiResult<never> {
  return { ok: false, error: { code, message, retryable, status }, meta: {} };
}

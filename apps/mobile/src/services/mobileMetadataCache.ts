import { canPersistMobileResourceOffline } from './mobileApiClient';

export type PersistentMobileMetadataStorage = {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
  keys(): Promise<string[]> | string[];
};

type AsyncStorageModule = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
};

declare const require: (specifier: string) => AsyncStorageModule | { default: AsyncStorageModule };

export type CachedMobileMetadata<T = unknown> = {
  data: T;
  cachedAt: string;
  stale: true;
};

export type PersistentSanitizedMetadataCacheOptions = {
  storage: PersistentMobileMetadataStorage;
  clock?: () => Date;
  maxBytes?: number;
};

type StoredMetadataEnvelope = {
  version: 1;
  path: string;
  cachedAt: string;
  data: unknown;
};

const CACHE_PREFIX = 'veyviz.mobile.metadata.v1:';
const DEFAULT_MAX_BYTES = 256 * 1024;
const MAX_MAX_BYTES = 1024 * 1024;
const MAX_DEPTH = 8;
const MAX_ARRAY_ITEMS = 200;

const FORBIDDEN_KEY_PATTERNS = [
  /auth/i,
  /token/i,
  /session/i,
  /credential/i,
  /password/i,
  /secret/i,
  /pkce/i,
  /code.*verifier/i,
  /cookie/i,
  /media/i,
  /stream/i,
  /playback/i,
  /recording/i,
  /export/i,
  /download/i,
  /signed/i,
  /thumbnail/i,
  /snapshot/i,
  /image/i,
  /video/i,
  /storage/i,
  /bucket/i,
  /object.*(key|ref|name|path)/i,
];

const FORBIDDEN_STRING_PATTERNS = [
  /bearer\s+[a-z0-9._~-]+/i,
  /access_token=/i,
  /refresh_token=/i,
  /x-goog-signature/i,
  /x-amz-signature/i,
  /cloudfront-(signature|policy|key-pair-id)/i,
  /[?&](?:sig|signature|token)=/i,
  /rtsp:\/\//i,
  /rtmp:\/\//i,
  /mediamtx/i,
  /\/web-api\/media\//i,
  /\/api\/media\//i,
  /\.(?:m3u8|mpd|mp4|mov|webm|jpe?g|png|gif)(?:[?#]|$)/i,
  /ExponentPushToken\[/i,
];

export class PersistentSanitizedMetadataCache {
  private readonly storage: PersistentMobileMetadataStorage;
  private readonly clock: () => Date;
  private readonly maxBytes: number;

  constructor(options: PersistentSanitizedMetadataCacheOptions) {
    this.storage = options.storage;
    this.clock = options.clock ?? (() => new Date());
    this.maxBytes = clampInteger(
      options.maxBytes,
      1,
      MAX_MAX_BYTES,
      DEFAULT_MAX_BYTES,
    );
  }

  async write<T>(path: string, data: T, method = 'GET') {
    if (!canPersistMobileResourceOffline(path, method)) {
      return false;
    }

    const canonicalPath = canonicalMetadataPath(path);
    const sanitized = sanitizePersistentMobileMetadata(data);
    const envelope: StoredMetadataEnvelope = {
      version: 1,
      path: canonicalPath,
      cachedAt: this.clock().toISOString(),
      data: sanitized,
    };
    const serialized = JSON.stringify(envelope);
    if (serialized.length > this.maxBytes) {
      return false;
    }

    await this.storage.setItem(cacheKey(canonicalPath), serialized);
    return true;
  }

  async read<T>(path: string): Promise<CachedMobileMetadata<T> | null> {
    if (!canPersistMobileResourceOffline(path)) {
      return null;
    }

    const canonicalPath = canonicalMetadataPath(path);
    const key = cacheKey(canonicalPath);
    const stored = await this.storage.getItem(key);
    if (!stored) {
      return null;
    }

    try {
      const parsed = JSON.parse(stored) as Partial<StoredMetadataEnvelope>;
      if (
        parsed.version !== 1 ||
        parsed.path !== canonicalPath ||
        typeof parsed.cachedAt !== 'string' ||
        !Number.isFinite(Date.parse(parsed.cachedAt))
      ) {
        throw new Error('Invalid metadata envelope.');
      }

      return {
        data: sanitizePersistentMobileMetadata(parsed.data) as T,
        cachedAt: parsed.cachedAt,
        stale: true,
      };
    } catch {
      await this.storage.removeItem(key);
      return null;
    }
  }

  async clear() {
    const keys = await this.storage.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX))
        .map((key) => this.storage.removeItem(key)),
    );
  }
}

export function createAsyncStorageMetadataStorage(): PersistentMobileMetadataStorage {
  const loaded = require('@react-native-async-storage/async-storage');
  const storage = 'default' in loaded ? loaded.default : loaded;
  return {
    getItem: (key) => storage.getItem(key),
    setItem: (key, value) => storage.setItem(key, value),
    removeItem: (key) => storage.removeItem(key),
    keys: async () => [...(await storage.getAllKeys())],
  };
}

export function sanitizePersistentMobileMetadata(value: unknown): unknown {
  return sanitizeValue(value, 0);
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) {
    return '[truncated]';
  }

  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) => sanitizeValue(item, depth + 1))
      .filter((item) => item !== undefined);
  }

  if (typeof value === 'string') {
    return FORBIDDEN_STRING_PATTERNS.some((pattern) => pattern.test(value))
      ? undefined
      : value;
  }

  if (!value || typeof value !== 'object') {
    return value;
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEY_PATTERNS.some((pattern) => pattern.test(key))) {
      continue;
    }
    const sanitizedChild = sanitizeValue(child, depth + 1);
    if (sanitizedChild !== undefined) {
      sanitized[key] = sanitizedChild;
    }
  }
  return sanitized;
}

function canonicalMetadataPath(path: string) {
  const normalized = path.trim().replace(/^\/+/, '').toLowerCase();
  const withoutPrefix = normalized.startsWith('api/mobile/v1/')
    ? normalized.slice('api/mobile/v1/'.length)
    : normalized;
  return `/${withoutPrefix}`;
}

function cacheKey(path: string) {
  return `${CACHE_PREFIX}${encodeURIComponent(path)}`;
}

function clampInteger(
  value: number | undefined,
  minimum: number,
  maximum: number,
  fallback: number,
) {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(maximum, Math.max(minimum, Math.floor(value as number)));
}

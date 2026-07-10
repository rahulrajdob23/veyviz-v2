export type MobileApiError = {
  code: string;
  message: string;
  requestId?: string;
  retryable: boolean;
};

export type MobileApiResult<T> =
  | { ok: true; data: T; meta: Record<string, unknown> }
  | { ok: false; error: MobileApiError; meta: Record<string, unknown> };

export type MobileApiClientOptions = {
  baseUrl: string;
  accessToken?: string;
  fetchImpl?: typeof fetch;
  requestTimeoutMs?: number;
  maxGetRetries?: number;
  retryBackoffMs?: number;
  sleepImpl?: (delayMs: number) => Promise<void>;
};

export type MobileRequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  retry?: boolean;
  cacheableOffline?: boolean;
};

const READ_METHODS = new Set(['GET']);
const MOBILE_API_PREFIX = '/api/mobile/v1';
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const MAX_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_GET_RETRIES = 1;
const MAX_GET_RETRIES = 2;
const DEFAULT_RETRY_BACKOFF_MS = 200;
const MAX_RETRY_BACKOFF_MS = 1_000;
const SENSITIVE_PATH_PARTS = [
  '/auth/',
  '/alerts',
  '/analytics',
  '/cameras',
  '/dashboard',
  '/live/',
  '/lnpr',
  '/notifications',
  '/occupancy',
  '/stream-token',
  '/export',
  '/media/',
  '/recordings/',
];
const OFFLINE_METADATA_PATHS = new Set([
  '/app/config',
  '/me',
  '/sites',
]);

export class MobileApiClient {
  private readonly fetchImpl: typeof fetch;
  private readonly requestTimeoutMs: number;
  private readonly maxGetRetries: number;
  private readonly retryBackoffMs: number;
  private readonly sleepImpl: (delayMs: number) => Promise<void>;

  constructor(private readonly options: MobileApiClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.requestTimeoutMs = clampInteger(
      options.requestTimeoutMs,
      1,
      MAX_REQUEST_TIMEOUT_MS,
      DEFAULT_REQUEST_TIMEOUT_MS,
    );
    this.maxGetRetries = clampInteger(
      options.maxGetRetries,
      0,
      MAX_GET_RETRIES,
      DEFAULT_MAX_GET_RETRIES,
    );
    this.retryBackoffMs = clampInteger(
      options.retryBackoffMs,
      0,
      MAX_RETRY_BACKOFF_MS,
      DEFAULT_RETRY_BACKOFF_MS,
    );
    this.sleepImpl = options.sleepImpl ?? sleep;
  }

  async request<T>(
    path: string,
    options: MobileRequestOptions = {},
  ): Promise<MobileApiResult<T>> {
    if (this.isForbiddenPlatformPath(path) || this.hasUnsafePathSegments(path)) {
      return {
        ok: false,
        error: {
          code: 'MOBILE_VALIDATION_FAILED',
          message:
            'Native mobile requests must use /api/mobile/v1 resources, not web or platform API paths.',
          retryable: false,
        },
        meta: {},
      };
    }

    const method = options.method ?? 'GET';
    const retryCount =
      READ_METHODS.has(method) && options.retry !== false
        ? this.maxGetRetries
        : 0;
    const attempts = retryCount + 1;
    let lastFailure: MobileApiError | undefined;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const controller = new AbortController();
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, this.requestTimeoutMs);

      try {
        const response = await this.fetchImpl(this.url(path), {
          method,
          headers: {
            accept: 'application/json',
            ...(options.body === undefined
              ? {}
              : { 'content-type': 'application/json' }),
            ...(this.options.accessToken
              ? { authorization: `Bearer ${this.options.accessToken}` }
              : {}),
            'cache-control': this.isSensitivePath(path) ? 'no-store' : 'no-cache',
          },
          body:
            options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: controller.signal,
        });
        const payload = await readJson(response);
        if (!response.ok) {
          const error = normalizeError(payload, response.status);
          if (attempt < attempts && isRetryableHttpStatus(response.status)) {
            lastFailure = error;
            clearTimeout(timeout);
            await this.backoff(attempt);
            continue;
          }
          return {
            ok: false,
            error,
            meta: metaFrom(payload),
          };
        }
        if (hasError(payload)) {
          return {
            ok: false,
            error: normalizeError(payload, response.status),
            meta: metaFrom(payload),
          };
        }
        return {
          ok: true,
          data: (payload as { data?: T }).data as T,
          meta: metaFrom(payload),
        };
      } catch (error) {
        lastFailure = networkError(error, timedOut);
        if (attempt < attempts) {
          clearTimeout(timeout);
          await this.backoff(attempt);
          continue;
        }
      } finally {
        clearTimeout(timeout);
      }
    }

    return {
      ok: false,
      error: lastFailure ?? networkError(undefined, false),
      meta: {},
    };
  }

  canPersistOffline(path: string, method = 'GET') {
    return canPersistMobileResourceOffline(path, method);
  }

  private isSensitivePath(path: string) {
    const mobilePath = this.mobilePath(path);
    return SENSITIVE_PATH_PARTS.some((part) => mobilePath.includes(part));
  }

  private isForbiddenPlatformPath(path: string) {
    const resourcePath = this.resourcePath(path);
    const firstSegment = resourcePath.split('/').filter(Boolean)[0];
    return isForbiddenPlatformSegment(firstSegment);
  }

  private hasUnsafePathSegments(path: string) {
    if (path.includes('\\')) {
      return true;
    }

    return this.resourcePath(path)
      .split('/')
      .filter(Boolean)
      .some((segment) => isUnsafePathSegment(segment));
  }

  private url(path: string) {
    return `${this.baseUrl()}${this.mobilePath(path)}`;
  }

  private baseUrl() {
    const baseUrl = this.options.baseUrl.trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
    const apiPathBase = baseUrl.match(
      /^(https?:\/\/[^/]+)(?:\/(?:api\/mobile\/v1|web-api|api)(?:\/.*)?)$/i,
    );

    if (apiPathBase) {
      return apiPathBase[1];
    }

    return baseUrl;
  }

  private mobilePath(path: string) {
    const suffix = this.resourcePath(path);
    return suffix === '/' ? MOBILE_API_PREFIX : `${MOBILE_API_PREFIX}${suffix}`;
  }

  private resourcePath(path: string) {
    const normalized = path.trim().replace(/^\/+/, '');
    const suffix = normalized.toLowerCase().startsWith('api/mobile/v1/')
      ? normalized.slice('api/mobile/v1/'.length)
      : normalized === 'api/mobile/v1'
        ? ''
        : normalized;
    return suffix ? `/${suffix}` : '/';
  }

  private async backoff(attempt: number) {
    const delayMs = Math.min(
      this.retryBackoffMs * 2 ** Math.max(0, attempt - 1),
      MAX_RETRY_BACKOFF_MS,
    );
    if (delayMs > 0) {
      await this.sleepImpl(delayMs);
    }
  }
}

export function canPersistMobileResourceOffline(path: string, method = 'GET') {
  return (
    READ_METHODS.has(method) &&
    !isForbiddenPlatformPath(path) &&
    !hasUnsafePathSegments(path) &&
    OFFLINE_METADATA_PATHS.has(resourcePath(path))
  );
}

async function readJson(response: Response) {
  const text = await response.text();
  if (!text) {
    return {};
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function hasError(payload: unknown): payload is { error: unknown } {
  return Boolean(payload && typeof payload === 'object' && 'error' in payload);
}

function normalizeError(payload: unknown, status: number): MobileApiError {
  const error =
    payload && typeof payload === 'object'
      ? (payload as { error?: Record<string, unknown> }).error
      : undefined;
  return {
    code:
      typeof error?.code === 'string' && error.code.trim()
        ? error.code.trim()
        : `HTTP_${status}`,
    message:
      typeof error?.message === 'string' && error.message.trim()
        ? error.message.trim()
        : 'Request failed.',
    requestId:
      typeof error?.requestId === 'string' && error.requestId.trim()
        ? error.requestId.trim()
        : undefined,
    retryable: error?.retryable === true || isRetryableHttpStatus(status),
  };
}

function networkError(error: unknown, timedOut: boolean): MobileApiError {
  return {
    code: timedOut ? 'REQUEST_TIMEOUT' : 'NETWORK_UNAVAILABLE',
    message: timedOut
      ? 'Mobile request timed out.'
      : error instanceof Error && error.message.trim()
        ? error.message
        : 'Network request failed.',
    retryable: true,
  };
}

function isRetryableHttpStatus(status: number) {
  return status === 429 || status >= 500;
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

function sleep(delayMs: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, delayMs));
}

function metaFrom(payload: unknown) {
  return payload && typeof payload === 'object' && (payload as { meta?: unknown }).meta
    ? ((payload as { meta: Record<string, unknown> }).meta)
    : {};
}

function isUnsafePathSegment(segment: string) {
  const decoded = decodePathSegment(segment);

  if (!decoded) {
    return true;
  }

  return (
    decoded === '.' ||
    decoded === '..' ||
    decoded.includes('/') ||
    decoded.includes('\\') ||
    isForbiddenPlatformSegment(decoded)
  );
}

function isForbiddenPlatformPath(path: string) {
  const firstSegment = resourcePath(path).split('/').filter(Boolean)[0];
  return isForbiddenPlatformSegment(firstSegment);
}

function hasUnsafePathSegments(path: string) {
  if (path.includes('\\')) {
    return true;
  }

  return resourcePath(path)
    .split('/')
    .filter(Boolean)
    .some((segment) => isUnsafePathSegment(segment));
}

function resourcePath(path: string) {
  const normalized = path.trim().replace(/^\/+/, '');
  const suffix = normalized.toLowerCase().startsWith('api/mobile/v1/')
    ? normalized.slice('api/mobile/v1/'.length)
    : normalized === 'api/mobile/v1'
      ? ''
      : normalized;
  return suffix ? `/${suffix}` : '/';
}

function isForbiddenPlatformSegment(segment?: string) {
  if (!segment) {
    return false;
  }

  const decoded = decodePathSegment(segment);
  return decoded === 'api' || decoded === 'web-api';
}

function decodePathSegment(segment: string) {
  let decoded = segment.trim().toLowerCase();

  for (let index = 0; index < 10; index += 1) {
    try {
      const next = decodeURIComponent(decoded).trim().toLowerCase();
      if (next === decoded) {
        return next;
      }
      decoded = next;
    } catch {
      return undefined;
    }
  }

  return undefined;
}

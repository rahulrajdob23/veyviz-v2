export type MobileApiError = {
  code: string;
  message: string;
  requestId?: string;
  retryable: boolean;
  status?: number;
  details?: unknown;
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
  cameraHealthVersion?: 1;
  lastFrameVersion?: 1;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  retry?: boolean;
  idempotencyKey?: string;
  cacheableOffline?: boolean;
  signal?: AbortSignal;
};

export const UNCONFIGURED_API_BASE_URL = 'https://mobile-api-unconfigured.invalid';

const READ_METHODS = new Set(['GET']);
const CANONICAL_API_ROOTS = new Set([
  'analytics',
  'alerts',
  'cameras',
  'dashboard',
  'iam',
  'lpr',
  'media',
  'operations-ledger',
  'recordings',
  'sites',
  'zones',
]);
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const MAX_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_GET_RETRIES = 1;
const MAX_GET_RETRIES = 2;
const DEFAULT_RETRY_BACKOFF_MS = 200;
const MAX_RETRY_BACKOFF_MS = 1_000;
const SENSITIVE_API_ROOTS = new Set([
  'analytics',
  'alerts',
  'cameras',
  'dashboard',
  'iam',
  'lpr',
  'media',
  'operations-ledger',
  'recordings',
]);
const OFFLINE_METADATA_PATHS = new Set([
  '/api/sites',
  '/api/mobile/v1/sites',
  '/app/config',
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

  async request<T>(path: string, options: MobileRequestOptions = {}): Promise<MobileApiResult<T>> {
    const canonicalPath = normalizeCanonicalPath(path);
    if (!canonicalPath) {
      return validationFailure(
        'Native mobile requests must use an approved canonical /api resource.',
      );
    }

    const baseUrl = this.baseUrl();
    if (!baseUrl) {
      return validationFailure('Native mobile API requests require an HTTPS base URL.');
    }

    const method = options.method ?? 'GET';
    if (decodePathSegment(pathnameFrom(canonicalPath).split('/')[2] ?? '') === 'operations-ledger') {
      const permitted = canonicalPath === '/api/operations-ledger/v2/incidents/task-status' && method === 'POST';
      if (!permitted) return validationFailure('This Ledger operation is unavailable on mobile.');
    }
    const recordingDelete = method === 'DELETE' && /^\/api\/mobile\/v1\/recordings\/[^/?#]+$/.test(canonicalPath);
    if (options.idempotencyKey !== undefined && (!recordingDelete || typeof options.idempotencyKey !== 'string' || !/^[\x21-\x7e]{1,128}$/.test(options.idempotencyKey))) {
      return validationFailure('An idempotency key is supported only for a canonical recording deletion.');
    }
    const retryCount = READ_METHODS.has(method) && options.retry !== false ? this.maxGetRetries : 0;
    const attempts = retryCount + 1;
    let lastFailure: MobileApiError | undefined;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      if (options.signal?.aborted) return cancelledFailure();
      const controller = new AbortController();
      const cancelRequest = () => controller.abort();
      options.signal?.addEventListener('abort', cancelRequest, { once: true });
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, this.requestTimeoutMs);

      try {
        const response = await this.fetchImpl(`${baseUrl}${canonicalPath}`, {
          method,
          headers: {
            accept: 'application/json',
            ...(recordingDelete && options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
            ...(options.cameraHealthVersion === 1 && method === 'GET' && canonicalPath.split('?')[0] === '/api/mobile/v1/live/cameras'
              ? { 'x-veyviz-camera-health-version': '1' } : {}),
            ...(options.lastFrameVersion === 1 && method === 'GET' && canonicalPath.split('?')[0] === '/api/mobile/v1/live/cameras'
              ? { 'x-veyviz-last-frame-version': '1' } : {}),
            ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
            ...(this.options.accessToken
              ? { authorization: `Bearer ${this.options.accessToken}` }
              : {}),
            'cache-control': isSensitivePath(canonicalPath) ? 'no-store' : 'no-cache',
          },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: controller.signal,
        });
        const payload = await readJson(response);
        if (options.signal?.aborted) return cancelledFailure();
        if (response.ok && response.status !== 204 && payload === undefined) {
          return invalidResponseFailure(response.status);
        }
        if (!response.ok || hasErrorEnvelope(payload)) {
          const error = normalizeError(payload, response.status);
          if (attempt < attempts && isRetryableHttpStatus(response.status)) {
            lastFailure = error;
            clearTimeout(timeout);
            await this.backoff(attempt);
            continue;
          }
          return { ok: false, error, meta: metaFrom(payload) };
        }
        return {
          ok: true,
          data: dataFrom<T>(payload),
          meta: metaFrom(payload),
        };
      } catch (error) {
        if (options.signal?.aborted) return cancelledFailure();
        lastFailure = networkError(error, timedOut);
        if (attempt < attempts) {
          clearTimeout(timeout);
          await this.backoff(attempt);
          continue;
        }
      } finally {
        clearTimeout(timeout);
        options.signal?.removeEventListener('abort', cancelRequest);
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

  private baseUrl() {
    try {
      const parsed = new URL(this.options.baseUrl.trim());
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        return undefined;
      }
      return parsed.origin;
    } catch {
      return undefined;
    }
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

function cancelledFailure<T>(): MobileApiResult<T> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_REQUEST_CANCELLED',
      message: 'The mobile request was cancelled because its screen or session changed.',
      retryable: false,
    },
    meta: {},
  };
}
export function canPersistMobileResourceOffline(path: string, method = 'GET') {
  const canonicalPath = normalizeCanonicalPath(path);
  const logicalPath = normalizeLogicalMetadataPath(path);
  return Boolean(
    READ_METHODS.has(method) &&
      ((canonicalPath && OFFLINE_METADATA_PATHS.has(pathnameFrom(canonicalPath))) ||
        (logicalPath && OFFLINE_METADATA_PATHS.has(logicalPath))),
  );
}

export function mobileUnsupported<T>(capability: string, message: string): MobileApiResult<T> {
  return {
    ok: false,
    error: {
      code: `MOBILE_UNSUPPORTED_${capability.toUpperCase()}`,
      message,
      retryable: false,
    },
    meta: {},
  };
}

export function mobileLocalFailure<T>(message: string): MobileApiResult<T> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_LOCAL_STATE_UNAVAILABLE',
      message,
      retryable: false,
    },
    meta: {},
  };
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function invalidResponseFailure<T>(status: number): MobileApiResult<T> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_INVALID_RESPONSE',
      message: 'The mobile service returned an invalid response.',
      status,
      retryable: false,
    },
    meta: {},
  };
}

function dataFrom<T>(payload: unknown): T {
  if (isRecord(payload) && Object.prototype.hasOwnProperty.call(payload, 'data')) {
    return payload.data as T;
  }
  return payload as T;
}

function hasErrorEnvelope(payload: unknown) {
  if (!isRecord(payload) || !Object.prototype.hasOwnProperty.call(payload, 'error')) {
    return false;
  }
  return payload.error !== undefined && payload.error !== null;
}

function normalizeError(payload: unknown, status: number): MobileApiError {
  if (status === 428) {
    return {
      code: 'LEGAL_ACCEPTANCE_REQUIRED',
      message: readErrorMessage(payload) ?? 'Legal acceptance is required.',
      requestId: readRequestId(payload),
      retryable: false,
      status,
      details: payload,
    };
  }

  const nestedError = isRecord(payload) && isRecord(payload.error) ? payload.error : undefined;
  const code =
    readNonEmptyString(nestedError?.code) ??
    (isRecord(payload) ? readNonEmptyString(payload.code) : undefined) ??
    `HTTP_${status}`;
  return {
    code,
    message: readErrorMessage(payload) ?? 'Request failed.',
    requestId: readRequestId(payload),
    retryable: nestedError?.retryable === true || isRetryableHttpStatus(status),
    status,
    details: payload,
  };
}

// A failure answer from the gateway is an RFC 7807 problem document whose title
// and detail are translation KEYS, and the translator hands the key straight
// back whenever the phone's language has no entry for it. A real 502 captured
// off the handset carried {"title":"problem.title.error","detail":
// "problem.detail.internalServerError"} - and the recording player puts this
// message on screen word for word, so what the owner read under "Could not open
// recording" was `problem.detail.internalServerError`. That is a machine key
// where a sentence belongs, which this product forbids everywhere else.
//
// Told apart by shape, which is reliable in both directions: a machine name is
// one unbroken run of words joined by dots, underscores or hyphens, and a
// sentence written for a person always has a space in it. The underscore form
// matters as much as the dotted one - a 4xx refusal from an owner service
// arrives as a raw exception message the gateway has no translation for, so
// `mobile_tenant_mismatch` would otherwise land on screen word for word.
// A rejected candidate falls through to the next field, and if every field is
// a key the caller's own plain wording is used instead.
function readableText(value: unknown) {
  const text = readNonEmptyString(value);
  if (!text || /^[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)+$/.test(text)) return undefined;
  return text;
}

function readErrorMessage(payload: unknown) {
  if (!isRecord(payload)) return undefined;
  const nestedError = isRecord(payload.error) ? payload.error : undefined;
  return (
    readableText(nestedError?.message) ??
    readableText(payload.message) ??
    readableText(payload.detail) ??
    readableText(payload.title) ??
    (typeof payload.error === 'string' ? readableText(payload.error) : undefined)
  );
}

function readRequestId(payload: unknown) {
  if (!isRecord(payload)) return undefined;
  const nestedError = isRecord(payload.error) ? payload.error : undefined;
  return readNonEmptyString(nestedError?.requestId) ?? readNonEmptyString(payload.requestId);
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
  if (!Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.floor(value as number)));
}

function sleep(delayMs: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, delayMs));
}

function metaFrom(payload: unknown) {
  return isRecord(payload) && isRecord(payload.meta) ? payload.meta : {};
}

function normalizeCanonicalPath(path: string) {
  const value = path.trim();
  if (!value.startsWith('/') || value.includes('\\') || /^\/\//.test(value)) {
    return undefined;
  }
  const pathname = pathnameFrom(value);
  if (!pathname.startsWith('/api/')) {
    return undefined;
  }
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length < 2 || segments[0] !== 'api') return undefined;
  const decoded = segments.map(decodePathSegment);
  if (
    decoded.some(
      (segment) =>
        !segment ||
        segment === '.' ||
        segment === '..' ||
        segment.includes('/') ||
        segment.includes('\\'),
    )
  ) {
    return undefined;
  }
  if (decoded[1] === 'mobile') {
    if (decoded[2] !== 'v1') return undefined;
    return value;
  }
  if (!CANONICAL_API_ROOTS.has(decoded[1] as string)) return undefined;
  return value;
}

function pathnameFrom(path: string) {
  return path.split(/[?#]/, 1)[0] ?? path;
}

function normalizeLogicalMetadataPath(path: string) {
  const value = pathnameFrom(path.trim());
  if (!/^\/[a-z-]+(?:\/[a-z-]+)*$/i.test(value)) return undefined;
  return value.toLowerCase();
}

function decodePathSegment(segment: string) {
  let decoded = segment.trim().toLowerCase();
  for (let index = 0; index < 10; index += 1) {
    try {
      const next = decodeURIComponent(decoded).trim().toLowerCase();
      if (next === decoded) return next;
      decoded = next;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function isSensitivePath(path: string) {
  const root = pathnameFrom(path).split('/').filter(Boolean)[1];
  return root === 'mobile' || Boolean(root && SENSITIVE_API_ROOTS.has(root));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function readNonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function validationFailure<T>(message: string): MobileApiResult<T> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_VALIDATION_FAILED',
      message,
      retryable: false,
    },
    meta: {},
  };
}

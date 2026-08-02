import {
  assertAllowedOutboundUrl,
  type OutboundUrlPolicy,
} from './outbound-target-policy';

type RetryableRequestInit = RequestInit & {
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
  policy?: OutboundUrlPolicy;
};

const DEFAULT_TIMEOUT_MS = readPositiveIntEnv(
  process.env.INTERNAL_FETCH_TIMEOUT_MS,
  5000,
);
const DEFAULT_RETRIES = readPositiveIntEnv(
  process.env.INTERNAL_FETCH_RETRIES,
  1,
);
const DEFAULT_RETRY_DELAY_MS = readPositiveIntEnv(
  process.env.INTERNAL_FETCH_RETRY_DELAY_MS,
  200,
);

export async function fetchWithTimeoutAndRetry(
  url: string,
  init: RetryableRequestInit = {},
): Promise<Response> {
  const timeoutMs =
    typeof init.timeoutMs === 'number' && Number.isFinite(init.timeoutMs)
      ? Math.max(100, Math.floor(init.timeoutMs))
      : DEFAULT_TIMEOUT_MS;
  const retries =
    typeof init.retries === 'number' && Number.isFinite(init.retries)
      ? Math.max(0, Math.floor(init.retries))
      : DEFAULT_RETRIES;
  const retryDelayMs =
    typeof init.retryDelayMs === 'number' && Number.isFinite(init.retryDelayMs)
      ? Math.max(0, Math.floor(init.retryDelayMs))
      : DEFAULT_RETRY_DELAY_MS;

  const request = { ...init } as RequestInit & RetryableRequestInit;
  delete request.timeoutMs;
  delete request.retries;
  delete request.retryDelayMs;
  const policy = request.policy;
  delete request.policy;

  assertAllowedOutboundUrl(url, policy);

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        ...request,
        redirect: request.redirect ?? 'error',
        signal: controller.signal,
      });
      if (response.status >= 500 && attempt < retries) {
        await wait(retryDelayMs * (attempt + 1));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt >= retries) {
        throw error;
      }
      await wait(retryDelayMs * (attempt + 1));
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('internal fetch failed');
}

function readPositiveIntEnv(
  value: string | undefined,
  fallback: number,
): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.floor(parsed);
}

function wait(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

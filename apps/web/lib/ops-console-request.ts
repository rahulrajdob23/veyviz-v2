const JSON_HEADERS = { Accept: 'application/json' };

/**
 * Surfaces the upstream's own wording so an operator sees why a write was refused, rather than
 * a generic status code. `error` wins over `message` because that is the envelope our services
 * use; `fallback` is the last resort, never the first.
 */
function normalizeErrorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const error = (payload as { error?: unknown }).error;
    const message = (payload as { message?: unknown }).message;
    if (typeof error === 'string' && error.trim()) return error.trim();
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  if (typeof payload === 'string' && payload.trim()) return payload.trim();
  return fallback;
}

/**
 * Shared JSON fetch for the admin ops consoles (service clients, Redis publishers). Reads the
 * body once as text so an empty 204 does not throw, and always raises on a non-2xx.
 */
export async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    cache: 'no-store',
    headers: {
      ...JSON_HEADERS,
      ...(init.headers ?? {}),
    },
  });
  const raw = await response.text();
  const payload = raw ? JSON.parse(raw) : null;
  if (!response.ok) {
    throw new Error(normalizeErrorMessage(payload, `Request failed (${response.status})`));
  }
  return payload as T;
}

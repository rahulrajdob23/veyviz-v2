/**
 * Shared plumbing for the viewer's HD and SD-H264 lease hooks. The two lease kinds are separate
 * on purpose — different endpoints, TTLs and payloads — but they must agree on the tab identity,
 * because the backend uses it to decide which surface currently owns a stream.
 */

const TAB_ID_STORAGE_KEY = 'veyviz-live-tab-id';

export function createTabId() {
  const fallback = `tab-${Math.random().toString(36).slice(2)}`;
  if (typeof window === 'undefined') {
    return fallback;
  }
  try {
    const existing = window.sessionStorage.getItem(TAB_ID_STORAGE_KEY)?.trim();
    if (existing) {
      return existing;
    }
    const next =
      typeof window.crypto?.randomUUID === 'function'
        ? `tab-${window.crypto.randomUUID()}`
        : fallback;
    window.sessionStorage.setItem(TAB_ID_STORAGE_KEY, next);
    return next;
  } catch {
    return fallback;
  }
}

/**
 * Lease responses can be empty, non-JSON, or a bare `null`/array on failure; the caller decides
 * what that means. The object check is what makes the return type true rather than asserted — a
 * `null` body used to satisfy the compiler and then throw on the caller's first property read.
 */
export async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await response.json();
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * The upstream's own sentence when it sent one, otherwise the caller's. The fallback stays a
 * caller argument because HD and SD-H264 failures mean different things to the viewer.
 */
export function leaseErrorMessage(payload: Record<string, unknown>, fallback: string) {
  return typeof payload.error === 'string' && payload.error.trim()
    ? payload.error.trim()
    : fallback;
}

import type { MobileApiError } from '../../services/mobileApiClient';

export type ResourceStatus =
  | 'loading'
  | 'ready'
  | 'empty'
  | 'partial'
  | 'stale'
  | 'offline'
  | 'reauthenticate'
  | 'denied'
  | 'unavailable'
  | 'error';

export type ResourceState<T> = {
  status: ResourceStatus;
  data: T | null;
  error: { code: string; message: string; retryable: boolean } | null;
  truncated: { shown: number } | null;
  // A capped list already spends `status` on 'partial', so the enum alone could
  // never also admit the numbers were old. This carries that alongside it.
  // Optional because every state built by hand before it existed means "fresh".
  stale?: boolean;
};

export type ResolveResourceInput<T> = {
  result: { ok: true; data: T } | { ok: false; error: MobileApiError } | null;
  isOffline?: boolean;
  isStale?: boolean;
  isEmpty?: (data: T) => boolean;
  truncation?: { shown: number; capped: boolean };
};

// A 401 means the session ended and the user can sign back in; a 403 means the
// account is not allowed. Collapsing the first into the second (as an earlier
// draft did) strands a signed-out user with a dead-end "not allowed" screen
// and no path back to the login flow. Code fallbacks mirror the naming already
// used across the mobile services (see mobileScreenState.mobileErrorScreen)
// for error payloads that omit an HTTP status.
export function statusForError(error: MobileApiError): ResourceStatus {
  const code = error.code.trim().toUpperCase();
  if (error.status === 401 || /UNAUTHENTICATED|SESSION_EXPIRED|TOKEN_EXPIRED|HTTP_401/.test(code)) {
    return 'reauthenticate';
  }
  if (error.status === 403 || /PERMISSION_DENIED|FORBIDDEN|HTTP_403/.test(code)) {
    return 'denied';
  }
  if (
    error.status === 404 ||
    error.status === 501 ||
    /NOT_FOUND|UNSUPPORTED|UNAVAILABLE|HTTP_404|HTTP_501/.test(code)
  ) {
    return 'unavailable';
  }
  return 'error';
}

export function resolveResourceState<T>(input: ResolveResourceInput<T>): ResourceState<T> {
  const base: ResourceState<T> = { status: 'loading', data: null, error: null, truncated: null };

  if (input.result === null) return base;

  if (!input.result.ok) {
    const error = input.result.error;
    // Offline is the honest reason and outranks whatever the transport reported.
    const status = input.isOffline ? 'offline' : statusForError(error);
    return {
      ...base,
      status,
      error: { code: error.code, message: error.message, retryable: error.retryable },
    };
  }

  const data = input.result.data;

  if (input.isEmpty?.(data)) return { ...base, status: 'empty', data };
  if (input.truncation?.capped) {
    return {
      ...base,
      status: 'partial',
      data,
      truncated: { shown: input.truncation.shown },
      stale: Boolean(input.isStale),
    };
  }
  if (input.isStale) return { ...base, status: 'stale', data, stale: true };

  return { ...base, status: 'ready', data };
}

export function formatCountLabel(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '\u2014';
}

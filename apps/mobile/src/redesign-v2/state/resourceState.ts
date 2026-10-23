import type { MobileApiError } from '../../services/mobileApiClient';
import { localizedNumber } from './localizedFormatting';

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
  // Updated terms are waiting to be accepted. Its own status because it is the
  // one refusal the owner can actually clear themselves, and because it must
  // never be softened into "showing saved information" - see keepLastGood.
  | 'terms'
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
// and no path back to the login flow. The code fallbacks below exist for error
// payloads that carry no HTTP status at all, and match the code names that
// actually reach here - the server's own, plus mobileApiClient.ts's
// `HTTP_<status>` fallback and its LEGAL_ACCEPTANCE_REQUIRED.
export function statusForError(error: MobileApiError): ResourceStatus {
  const code = error.code.trim().toUpperCase();
  if (error.status === 401 || /UNAUTHENTICATED|SESSION_EXPIRED|TOKEN_EXPIRED|HTTP_401/.test(code)) {
    return 'reauthenticate';
  }
  if (error.status === 403 || /PERMISSION_DENIED|FORBIDDEN|HTTP_403/.test(code)) {
    return 'denied';
  }
  // The server holds this screen back until someone on the account accepts the
  // updated terms (mobileApiClient.ts:292). Falling through to the generic
  // error told the owner Veyviz had broken, offered no button, and left the
  // last numbers on screen looking current - so the one thing they could do
  // about it was the one thing nothing on the phone mentioned.
  if (error.status === 428 || /LEGAL_ACCEPTANCE_REQUIRED|HTTP_428/.test(code)) {
    return 'terms';
  }
  if (error.status === 404 || error.status === 501) return 'unavailable';
  // These are transport failures from mobileApiClient, not absent or unsupported
  // resources. In particular NETWORK_UNAVAILABLE must not match the broader
  // UNAVAILABLE fallback below and strand a recovered connection without Retry.
  if (code === 'NETWORK_UNAVAILABLE' || code === 'REQUEST_TIMEOUT') return 'error';
  if (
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

  // A connection lost with nothing in flight tells the same lie as one lost
  // mid-request, and it is the commoner of the two: the owner opens the tab,
  // reads it, walks into a lift, and the counts in front of them go on looking
  // live because nothing had to fail for the phone to go quiet. The failed
  // request path already refuses to soften that into a caption (useResource's
  // keepLastGood), and this is the same rule where no request failed. Nothing
  // is thrown away - the held rows come straight back when the signal does.
  if (input.isOffline) return { ...base, status: 'offline' };

  const data = input.result.data;

  // "There is nothing to show" and "we could not ask" must never look the same.
  // A list that was already quiet when the connection went is still empty, but
  // the green all-clear painted over it is a claim the app cannot make - on a
  // security app that reads as "everything is fine" at the one moment nobody
  // knows whether it is. The empty state carries the same out-of-date flag
  // every other state does, and the boundary says so above the tick. Only set
  // when true so a fresh empty list keeps the exact shape it always had.
  if (input.isEmpty?.(data)) {
    return { ...base, status: 'empty', data, ...(input.isStale ? { stale: true } : {}) };
  }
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

export function formatCountLabel(value: number | null | undefined, locale?: string): string {
  return localizedNumber(value, locale);
}

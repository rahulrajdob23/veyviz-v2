export type RequestFailure = { code: string; retryable?: boolean };

const SESSION_EXPIRED = new Set(['MOBILE_SESSION_EXPIRED']);
const PERMISSION_DENIED = new Set(['MOBILE_PERMISSION_DENIED', 'HTTP_403']);
const CONNECTION = new Set(['NETWORK_UNAVAILABLE', 'NETWORK_ERROR', 'REQUEST_TIMEOUT']);
const PLURAL_SUBJECT = /s$/i;

/**
 * One decision about what a failed request is allowed to say.
 *
 * A status code is not a diagnosis. `401` used to become "Your session has
 * expired" on every screen that met one, which is how Plates and Notifications
 * came to contradict four working screens running on the same session. Only a
 * reason the server actually states may name a cause; everything else says what
 * happened and offers the one action that might help.
 */
export function failureMessage(error: RequestFailure, subject: string): string {
  const verb = PLURAL_SUBJECT.test(subject) ? 'are' : 'is';
  if (SESSION_EXPIRED.has(error.code)) return 'Your session has expired. Sign in again.';
  if (PERMISSION_DENIED.has(error.code)) {
    return `${subject} ${verb} not available for this account.`;
  }
  if (CONNECTION.has(error.code)) {
    return `${subject} could not be loaded. Check your connection and retry.`;
  }
  return `${subject} could not be loaded. Retry.`;
}

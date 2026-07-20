import type { MobileApiError } from '../../services/mobileApiClient';
import type { NotificationResolverState } from '../screens/NotificationResolverScreen';

export type NotificationResolverFailure = {
  readonly state: Exclude<
    NotificationResolverState,
    'resolving' | 'deferred-auth' | 'site-switch-required'
  >;
  readonly retryable: boolean;
};

export function notificationResolverFailureFromError(
  error: MobileApiError,
): NotificationResolverFailure {
  const code = error.code.toUpperCase();
  if (error.status === 0 || /NETWORK|OFFLINE|TIMEOUT|CONNECTION/.test(code))
    return { state: 'offline', retryable: true };
  if (/WRONG_TENANT|TENANT_MISMATCH|TENANT_SCOPE/.test(code))
    return { state: 'wrong-tenant', retryable: false };
  if (error.status === 403 || /DENIED|FORBIDDEN|PERMISSION/.test(code))
    return { state: 'denied', retryable: false };
  if (error.status === 404 || /NOT_FOUND|UNAVAILABLE|EXPIRED/.test(code))
    return { state: 'unavailable', retryable: false };
  return { state: 'retryable-error', retryable: true };
}

export function notificationResolverCanRetry(state: NotificationResolverState): boolean {
  return state === 'retryable-error' || state === 'offline';
}

export const NOTIFICATION_RESOLVER_ACCEPTANCE_IDS = [
  'NOTIFICATION-RESOLVER-RESOLVING',
  'NOTIFICATION-RESOLVER-DEFERRED-AUTH',
  'NOTIFICATION-RESOLVER-SITE-SWITCH-REQUIRED',
  'NOTIFICATION-RESOLVER-RETRYABLE-ERROR',
  'NOTIFICATION-RESOLVER-OFFLINE',
  'NOTIFICATION-RESOLVER-WRONG-TENANT',
  'NOTIFICATION-RESOLVER-DENIED',
  'NOTIFICATION-RESOLVER-UNAVAILABLE',
] as const;

import { useEffect, useRef, useSyncExternalStore } from 'react';

import type { AuthSession, MobileNotificationResolution, VeyvizApiPorts } from '../../services/veyvizPorts';
import { resolveNotificationRoute } from '../navigation/linking';
import { REGISTERED_ROUTES } from '../navigation/routes';
import { pushRegistrationEnabled } from './registerDeviceForPush';

declare const require: (specifier: string) => unknown;
type NotificationsModule = typeof import('expo-notifications');

export type PushReadiness = {
  configured: boolean;
  listener: 'inactive' | 'active' | 'unavailable';
  permission: 'unknown' | 'granted' | 'denied' | 'undetermined';
  foregroundReceived: boolean;
};

let readiness: PushReadiness = {
  configured: pushRegistrationEnabled(),
  listener: 'inactive',
  permission: 'unknown',
  foregroundReceived: false,
};
const subscribers = new Set<() => void>();
function publish(patch: Partial<PushReadiness>) {
  readiness = { ...readiness, ...patch };
  subscribers.forEach((subscriber) => subscriber());
}
function subscribe(subscriber: () => void) {
  subscribers.add(subscriber);
  return () => { subscribers.delete(subscriber); };
}
export function usePushReadiness(): PushReadiness {
  return useSyncExternalStore(subscribe, () => readiness, () => readiness);
}

export function pushReadinessCopy(state: PushReadiness): string {
  if (!state.configured) return 'Push is not configured in this build. Your in-app inbox remains available.';
  if (state.listener === 'unavailable') return 'Push could not be initialized on this device. Your in-app inbox remains available.';
  if (state.permission === 'denied') return 'This device has not allowed notification permission. Your in-app inbox remains available.';
  if (state.permission === 'undetermined') return 'Notification permission has not been granted on this device.';
  if (state.listener !== 'active' || state.permission === 'unknown') return 'Checking notification capability on this device.';
  return 'Notification permission is granted and the listener is active. Device registration and provider delivery have not been verified.';
}

export function notificationIdFromData(data: unknown): string | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const id = (data as Record<string, unknown>).notificationId;
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(id) ? id : null;
}

export function permittedResolution(resolution: MobileNotificationResolution, session: AuthSession): boolean {
  if (!resolution || typeof resolution !== 'object') return false;
  const { notification, target } = resolution;
  if (!notification?.resource || !notification.scope || typeof notification.scope !== 'object' || Array.isArray(notification.scope)) return false;
  if (notification.scope.siteId != null && typeof notification.scope.siteId !== 'string') return false;
  // The authenticated resolver scopes the inbox; its projection can omit tenantId.
  if (!session.tenantId || (notification.tenantId && notification.tenantId !== session.tenantId) || !target) return false;
  if (!['alert', 'camera', 'recording', 'lnpr'].includes(target.resourceType) || typeof target.resourceId !== 'string') return false;
  if (target.resourceType !== notification.resource.resourceType || target.resourceId !== notification.resource.resourceId || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(target.resourceId)) return false;
  if (notification.expiresAt != null && (typeof notification.expiresAt !== 'string' || !Number.isFinite(Date.parse(notification.expiresAt)) || Date.parse(notification.expiresAt) <= Date.now())) return false;
  const destination = resolveNotificationRoute({ type: target.resourceType, id: target.resourceId });
  return destination !== null && (REGISTERED_ROUTES[destination.tab] as readonly string[]).includes(destination.screen);
}

export function useNativePushListeners(options: {
  session: AuthSession | null;
  api: Pick<VeyvizApiPorts, 'resolveNotification'>;
  onResolved: (resolution: MobileNotificationResolution) => void;
}): void {
  const current = useRef(options);
  current.current = options;
  const configured = pushRegistrationEnabled();
  useEffect(() => {
    publish({ configured, foregroundReceived: false });
    if (!configured) return;
    let active = true;
    let generation = 0;
    const handled = new Set<string>();
    const subscriptions: Array<{ remove(): void }> = [];
    const resolveTap = async (response: Awaited<ReturnType<NotificationsModule['getLastNotificationResponseAsync']>>) => {
      if (!active || !response) return;
      const notificationId = notificationIdFromData(response.notification.request.content.data);
      const requestId = response.notification.request.identifier;
      if (!notificationId || handled.has(requestId)) return;
      const held = current.current;
      const session = held.session;
      if (!session) return;
      const attempt = ++generation;
      try {
        const result = await held.api.resolveNotification(session, notificationId);
        if (!active || attempt !== generation || current.current.session !== session) return;
        if (!result.ok || result.data.notification.id !== notificationId || !permittedResolution(result.data, session)) return;
        handled.add(requestId);
        current.current.onResolved(result.data);
      } catch {
        // A refused or unavailable inbox lookup cannot authorize navigation.
      }
    };
    try {
      const notifications = require('expo-notifications') as NotificationsModule;
      subscriptions.push(notifications.addNotificationReceivedListener(() => {
        if (active) publish({ foregroundReceived: true });
      }));
      subscriptions.push(notifications.addNotificationResponseReceivedListener((response) => { void resolveTap(response); }));
      publish({ listener: 'active' });
      void notifications.getPermissionsAsync().then((permission) => {
        if (active) publish({ permission: permission.granted ? 'granted' : permission.status === 'denied' ? 'denied' : 'undetermined' });
      }).catch(() => { if (active) publish({ permission: 'unknown' }); });
      const initialGeneration = generation;
      void notifications.getLastNotificationResponseAsync().then((response) => {
        if (active && generation === initialGeneration) void resolveTap(response);
      }).catch(() => { /* No cold response is available. */ });
    } catch {
      subscriptions.forEach((subscription) => subscription.remove());
      subscriptions.length = 0;
      publish({ listener: 'unavailable', permission: 'unknown' });
    }
    return () => {
      active = false;
      generation += 1;
      subscriptions.forEach((subscription) => subscription.remove());
      publish({ listener: 'inactive', permission: 'unknown', foregroundReceived: false });
    };
  }, [configured]);
}

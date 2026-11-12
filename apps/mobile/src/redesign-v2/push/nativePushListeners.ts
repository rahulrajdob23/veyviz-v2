import { useEffect, useSyncExternalStore } from 'react';

import type { AuthSession, MobileNotificationResolution } from '../../services/veyvizPorts';
import { resolveNotificationRoute } from '../navigation/linking';
import { REGISTERED_ROUTES } from '../navigation/routes';
import { pushRegistrationEnabled } from './registerDeviceForPush';
import { t } from '../i18n/instance';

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
  if (!state.configured) return t('push.notConfigured', {}, 'shell');
  if (state.listener === 'unavailable') return t('push.unavailable', {}, 'shell');
  if (state.permission === 'denied') return t('push.denied', {}, 'shell');
  if (state.permission === 'undetermined') return t('push.undetermined', {}, 'shell');
  if (state.listener !== 'active' || state.permission === 'unknown') return t('push.checking', {}, 'shell');
  return t('push.active', {}, 'shell');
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

export function useNativePushListeners(): void {
  const configured = pushRegistrationEnabled();
  useEffect(() => {
    publish({ configured, foregroundReceived: false });
    if (!configured) return;
    let active = true;
    const subscriptions: Array<{ remove(): void }> = [];
    try {
      const notifications = require('expo-notifications') as NotificationsModule;
      subscriptions.push(notifications.addNotificationReceivedListener(() => {
        if (active) publish({ foregroundReceived: true });
      }));
      publish({ listener: 'active' });
      void notifications.getPermissionsAsync().then((permission) => {
        if (active) publish({ permission: permission.granted ? 'granted' : permission.status === 'denied' ? 'denied' : 'undetermined' });
      }).catch(() => { if (active) publish({ permission: 'unknown' }); });
    } catch {
      subscriptions.forEach((subscription) => subscription.remove());
      subscriptions.length = 0;
      publish({ listener: 'unavailable', permission: 'unknown' });
    }
    return () => {
      active = false;
      subscriptions.forEach((subscription) => subscription.remove());
      publish({ listener: 'inactive', permission: 'unknown', foregroundReceived: false });
    };
  }, [configured]);
}

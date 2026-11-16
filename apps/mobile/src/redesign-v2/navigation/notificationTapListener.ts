import type {
  NativeNotificationTapResult,
  NativeNotificationTap,
} from '../../services/mobileNotificationTapRuntime';
import { resolveNotificationRoute } from './linking';

type NotificationResponse = {
  notification?: {
    request?: {
      identifier?: unknown;
      content?: { data?: unknown };
    };
  };
};

export type NotificationResponseSource = {
  getLastNotificationResponseAsync(): Promise<unknown>;
  clearLastNotificationResponseAsync?(): Promise<void>;
  addNotificationResponseReceivedListener(
    listener: (response: unknown) => void,
  ): { remove(): void };
};

export type NotificationTapRuntimePort = {
  handleColdStartTap(tap: NativeNotificationTap): Promise<NativeNotificationTapResult>;
  handleWarmTap(tap: NativeNotificationTap): Promise<NativeNotificationTapResult>;
};

export type NotificationNavigationAction = {
  name: 'Tabs';
  params: {
    screen: string;
    params: { screen: string; params: Record<string, string> };
  };
};

export function notificationIdFromResponse(response: unknown): string | undefined {
  if (!response || typeof response !== 'object') return undefined;
  const data = (response as NotificationResponse).notification?.request?.content?.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const value = (data as Record<string, unknown>).notificationId;
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized && normalized.length <= 128 && /^[a-z0-9._:-]+$/i.test(normalized)
    ? normalized
    : undefined;
}

export function navigationActionForTapResult(
  result: NativeNotificationTapResult,
): NotificationNavigationAction | null {
  if (result.status !== 'resolved') return null;
  const destination = resolveNotificationRoute({
    type: result.target.resourceType,
    id: result.target.resourceId,
  });
  if (!destination) return null;
  return {
    name: 'Tabs',
    params: {
      screen: destination.tab,
      params: { screen: destination.screen, params: destination.params },
    },
  };
}

export type NotificationTapListenerHandle = (() => void) & { markConsumed(notificationId: string): void; release(notificationId: string): void };

export function startNotificationTapListener(options: {
  notifications: NotificationResponseSource;
  runtime: NotificationTapRuntimePort;
  authority?: () => object;
  onResult: (result: NativeNotificationTapResult) => void | 'pending-navigation' | Promise<void | 'pending-navigation'>;
}): NotificationTapListenerHandle {
  let active = true;
  const handledNotificationIds = new Set<string>();
  const inFlight = new Set<string>();

  async function handle(response: unknown, source: 'cold' | 'warm') {
    const notificationId = notificationIdFromResponse(response);
    if (!notificationId || !active) return;
    if (handledNotificationIds.has(notificationId) || inFlight.has(notificationId)) return;
    const authority = options.authority?.();
    inFlight.add(notificationId);
    let keepInFlight = false;
    try {
      const result = await (source === 'cold'
        ? options.runtime.handleColdStartTap({ notificationId })
        : options.runtime.handleWarmTap({ notificationId }));
      if (!active || authority !== options.authority?.()) return;
      if (result.status === 'resolved' || result.status === 'deferred' || result.status === 'informational') {
        handledNotificationIds.add(notificationId);
        if (handledNotificationIds.size > 32) handledNotificationIds.delete(handledNotificationIds.values().next().value as string);
      }
      const disposition = await options.onResult(result);
      keepInFlight = result.status === 'site-switch-required' && disposition === 'pending-navigation' && !handledNotificationIds.has(notificationId);
    } finally { if (!keepInFlight) inFlight.delete(notificationId); }
  }

  const subscription = options.notifications.addNotificationResponseReceivedListener((response) => {
    void handle(response, 'warm').catch(() => undefined);
  });
  void options.notifications
    .getLastNotificationResponseAsync()
    .then((response) => handle(response, 'cold'))
    .catch(() => undefined);

  const stop = () => {
    active = false;
    subscription.remove();
  };
  return Object.assign(stop, { markConsumed(notificationId: string) {
    if (!active || !notificationId) return;
    inFlight.delete(notificationId);
    handledNotificationIds.add(notificationId);
    if (handledNotificationIds.size > 32) handledNotificationIds.delete(handledNotificationIds.values().next().value as string);
    // Leave cold-start responses available through background/auth handoff until navigation takes them.
    void options.notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (active && notificationIdFromResponse(response) === notificationId) {
          return options.notifications.clearLastNotificationResponseAsync?.();
        }
      }).catch(() => undefined);
  }, release(notificationId: string) { inFlight.delete(notificationId); } });
}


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

export function startNotificationTapListener(options: {
  notifications: NotificationResponseSource;
  runtime: NotificationTapRuntimePort;
  onResult: (result: NativeNotificationTapResult) => void | Promise<void>;
}): () => void {
  let active = true;
  const handledResponseIds = new Set<string>();

  async function handle(response: unknown, source: 'cold' | 'warm') {
    const notificationId = notificationIdFromResponse(response);
    if (!notificationId || !active) return;
    const responseId = responseIdentifier(response);
    if (responseId && handledResponseIds.has(responseId)) return;
    if (responseId) {
      handledResponseIds.add(responseId);
      if (handledResponseIds.size > 32) {
        handledResponseIds.delete(handledResponseIds.values().next().value as string);
      }
    }
    const result = await (source === 'cold'
      ? options.runtime.handleColdStartTap({ notificationId })
      : options.runtime.handleWarmTap({ notificationId }));
    if (active) await options.onResult(result);
  }

  const subscription = options.notifications.addNotificationResponseReceivedListener((response) => {
    void handle(response, 'warm').catch(() => undefined);
  });
  void options.notifications
    .getLastNotificationResponseAsync()
    .then((response) => handle(response, 'cold'))
    .catch(() => undefined)
    .finally(() =>
      options.notifications.clearLastNotificationResponseAsync?.().catch(() => undefined),
    );

  return () => {
    active = false;
    subscription.remove();
  };
}

function responseIdentifier(response: unknown): string | undefined {
  if (!response || typeof response !== 'object') return undefined;
  const value = (response as NotificationResponse).notification?.request?.identifier;
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 256) : undefined;
}

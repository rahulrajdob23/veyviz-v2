export type NativePushPermissionStatus = 'granted' | 'denied' | 'unavailable';

export type NativePushPermissionResponse = {
  status?: string;
  granted?: boolean;
  canAskAgain?: boolean;
};

export type NativePushPermissionPort = {
  getPermissionsAsync(): Promise<NativePushPermissionResponse>;
  requestPermissionsAsync(): Promise<NativePushPermissionResponse>;
};

export type NativePushIntent = {
  notificationId: string;
};

const REDACTED = '[REDACTED]';
const IDENTIFIER_PATTERN = /^[a-z0-9._:-]+$/i;
const SENSITIVE_KEY_PATTERN = /(?:authorization|credential|push.?token|secret|token)$/i;
const EXPO_TOKEN_PATTERN = /Expo(?:nent)?PushToken\[[^\]\s]+\]/gi;
const BEARER_TOKEN_PATTERN = /Bearer\s+[^\s,;]+/gi;
const MAX_INTENT_DEPTH = 8;

export async function requestNativePushPermission(
  notifications: NativePushPermissionPort,
): Promise<NativePushPermissionStatus> {
  try {
    const current = await notifications.getPermissionsAsync();
    if (permissionGranted(current)) return 'granted';
    if (current.canAskAgain === false) return 'denied';

    const requested = await notifications.requestPermissionsAsync();
    return permissionGranted(requested) ? 'granted' : 'denied';
  } catch {
    return 'unavailable';
  }
}

export function normalizeNativePushIntent(value: unknown): NativePushIntent | null {
  const notificationId = normalizeNotificationId(
    findNotificationId(value, new WeakSet<object>(), 0),
  );
  return notificationId ? { notificationId } : null;
}

export function redactNativePushToken(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? REDACTED : undefined;
}

export function redactNativePushText(value: string): string {
  return value
    .replace(EXPO_TOKEN_PATTERN, REDACTED)
    .replace(BEARER_TOKEN_PATTERN, `Bearer ${REDACTED}`);
}

export function redactNativePushValue(value: unknown): unknown {
  return redactValue(value, new WeakSet<object>());
}

function permissionGranted(permission: NativePushPermissionResponse) {
  return permission.granted === true || permission.status === 'granted';
}

function findNotificationId(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (depth > MAX_INTENT_DEPTH) return undefined;
  if (typeof value === 'string') {
    return notificationIdFromUrl(value) ?? value;
  }
  if (!isRecord(value)) return undefined;
  if (seen.has(value)) return undefined;
  seen.add(value);

  const direct = value.notificationId ?? value.notification_id;
  if (direct !== undefined) return direct;

  if (typeof value.url === 'string') {
    const fromUrl = notificationIdFromUrl(value.url);
    if (fromUrl) return fromUrl;
  }

  return (
    findNotificationId(value.data, seen, depth + 1) ??
    findNotificationId(value.content, seen, depth + 1) ??
    findNotificationId(value.request, seen, depth + 1) ??
    findNotificationId(value.notification, seen, depth + 1)
  );
}

function notificationIdFromUrl(value: string) {
  const candidate = value.trim();
  if (!candidate.includes('://')) return undefined;

  try {
    const url = new URL(candidate);
    const protocol = url.protocol.toLowerCase();
    const isVeyvizScheme = protocol === 'veyviz:';
    const isVeyvizWebLink =
      protocol === 'https:' &&
      url.hostname === 'app.veyviz.com';
    if (!isVeyvizScheme && !isVeyvizWebLink) return undefined;

    const queryId =
      url.searchParams.get('notificationId') ?? url.searchParams.get('notification_id');
    if (queryId) return queryId;

    const segments = [url.hostname, ...url.pathname.split('/')].filter(Boolean);
    const marker = segments.findIndex(
      (segment) => segment === 'notification' || segment === 'notifications',
    );
    return marker >= 0 ? segments[marker + 1] : undefined;
  } catch {
    return undefined;
  }
}

function normalizeNotificationId(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized && normalized.length <= 128 && IDENTIFIER_PATTERN.test(normalized)
    ? normalized
    : undefined;
}

function redactValue(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') {
    return redactNativePushText(value);
  }
  if (!value || typeof value !== 'object') return value;
  if (seen.has(value)) return REDACTED;
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((entry) => redactValue(entry, seen));
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      SENSITIVE_KEY_PATTERN.test(key)
        ? (redactNativePushToken(entry) ?? REDACTED)
        : redactValue(entry, seen),
    ]),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

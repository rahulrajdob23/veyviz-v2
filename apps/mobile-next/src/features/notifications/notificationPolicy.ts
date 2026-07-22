import type { MobileNotification, MobileNotificationResolution } from '@veyviz/mobile-runtime';
export type { MobileNotification } from '@veyviz/mobile-runtime';

export type NotificationDestination =
  | { pathname: '/alert/[alertId]'; params: { alertId: string } }
  | { pathname: '/camera/[cameraResourceId]'; params: { cameraResourceId: string } }
  | { pathname: '/recording/[recordingId]'; params: { recordingId: string } }
  | { pathname: '/lnpr/[visitId]'; params: { visitId: string } };

const RESOURCE_TYPES = new Set(['alert', 'camera', 'recording', 'lnpr']);

export function validNotifications(
  rows: readonly MobileNotification[],
  tenantId: string,
  now = Date.now(),
) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (!validNotification(row) || seen.has(row.id)) return false;
    if (row.tenantId && row.tenantId !== tenantId) return false;
    if (row.expiresAt && Date.parse(row.expiresAt) <= now) return false;
    seen.add(row.id);
    return true;
  });
}

export function notificationDestination(
  resolution: MobileNotificationResolution,
  tenantId: string,
  now = Date.now(),
): NotificationDestination | null {
  const notification = resolution.notification;
  if (!validNotification(notification)) return null;
  if (notification.tenantId && notification.tenantId !== tenantId) return null;
  if (notification.expiresAt && Date.parse(notification.expiresAt) <= now) return null;
  if (!resolution.target) return null;
  if (
    resolution.target.resourceType !== notification.resource.resourceType ||
    resolution.target.resourceId !== notification.resource.resourceId
  ) {
    return null;
  }
  const resourceId = resolution.target.resourceId;
  switch (resolution.target.resourceType) {
    case 'alert':
      return { pathname: '/alert/[alertId]', params: { alertId: resourceId } };
    case 'camera':
      return {
        pathname: '/camera/[cameraResourceId]',
        params: { cameraResourceId: resourceId },
      };
    case 'recording':
      return { pathname: '/recording/[recordingId]', params: { recordingId: resourceId } };
    case 'lnpr':
      return { pathname: '/lnpr/[visitId]', params: { visitId: resourceId } };
    case 'report-delivery':
      return null;
  }
  return null;
}

export function notificationFailureMessage(code: string) {
  if (code === 'HTTP_401' || code === 'MOBILE_SESSION_EXPIRED') {
    return 'Your session has expired. Sign in again to view notifications.';
  }
  if (code === 'HTTP_403' || code === 'MOBILE_PERMISSION_DENIED') {
    return 'Notifications are not available for this account.';
  }
  if (code === 'HTTP_404' || code === 'MOBILE_NOT_FOUND') {
    return 'This notification is no longer available.';
  }
  return 'Notifications could not be loaded. Check your connection and retry.';
}

function validNotification(row: MobileNotification) {
  return Boolean(
    safeId(row.id) &&
      RESOURCE_TYPES.has(row.type) &&
      row.resource?.resourceType === row.type &&
      safeId(row.resource.resourceId) &&
      boundedText(row.title, 160) &&
      boundedText(row.message, 500) &&
      (!row.occurredAt || validDate(row.occurredAt)) &&
      (!row.expiresAt || validDate(row.expiresAt)),
  );
}

function safeId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(value);
}

function boundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function validDate(value: string) {
  return value.length <= 40 && Number.isFinite(Date.parse(value));
}

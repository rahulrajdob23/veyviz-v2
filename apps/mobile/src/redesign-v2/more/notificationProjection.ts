import { resolveAlertDisplayLabel, isTestReplay, withTestReplay } from '../../services/operatorPresentation';
import { getAppLanguage } from '../i18n/translate';
// Projects a raw MobileNotification (veyvizPorts.ts:249-269) into what the
// Notifications and Reports screens show. A report-delivery notification gets
// its neutral fallback from mobileReportDeliveryPresentation.ts rather than its
// own title/message. The wire has no handoff outcome field, so the shared
// presenter withholds that outcome instead of deriving it from severity.
import { reportDeliveryPresentation } from '../../services/mobileReportDeliveryPresentation';
import type { MobileNotification } from '../../services/veyvizPorts';
import { resolveNotificationRoute, type NotificationDestination } from '../navigation/linking';
import type { ServiceNameMaps } from '../state/ServicesContext';

/**
 * The four the unread dot can be painted. `dangerHigh` is High severity and is
 * separate from `danger` because Critical is the row worth waking up for and
 * High is not - while they shared one colour, a night of routine High
 * notifications looked exactly like the arrival of the one that was not.
 */
export type NotificationTone = 'danger' | 'dangerHigh' | 'warning' | 'neutral';

export type NotificationListItem = {
  id: string;
  title: string;
  message: string;
  /** The design's `where` line, or null when nothing in scope resolves to a name. */
  where: string | null;
  tone: NotificationTone;
  occurredAt: string | null;
  read: boolean;
  isReportDelivery: boolean;
  testReplay?: boolean;
  destination: NotificationDestination | null;
};

function isReportDeliveryResource(notification: MobileNotification): boolean {
  return notification.resource.resourceType === 'report-delivery';
}

// The design's row carries a `where` line - "Apex Warehouse - Loading Dock"
// (prototype 924). It is the one thing on the row that tells an owner which
// camera to walk to, so it is worth resolving. The wire sends scope ids and
// never names, so every level that cannot be named is dropped rather than shown
// as its identifier; when nothing resolves the line is null and the row omits
// it. Floor is never resolvable - there is no listFloors port - so floorId is
// not read, matching the sibling tabs' resolveLocation.
function resolveWhere(names: ServiceNameMaps, scope: MobileNotification['scope']): string | null {
  const parts = [
    scope.siteId ? names.site.get(scope.siteId) : undefined,
    scope.zoneId ? names.zone.get(scope.zoneId) : undefined,
    scope.cameraId ? names.camera.get(scope.cameraId) : undefined,
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(' · ') : null;
}

// The design colours the unread dot by severity (prototype 1364) so a critical
// notification cannot look like a routine one. A severity string this map does
// not recognise is neutral - never guessed upward, which would cry wolf, and
// never guessed downward, which would hide something urgent.
export function notificationTone(severity: string | null | undefined): NotificationTone {
  if (severity === 'critical') return 'danger';
  if (severity === 'high') return 'dangerHigh';
  if (severity === 'medium') return 'warning';
  return 'neutral';
}

export function projectNotification(
  notification: MobileNotification,
  names: ServiceNameMaps,
): NotificationListItem {
  const presentation = reportDeliveryPresentation(notification);
  const isReportDelivery = isReportDeliveryResource(notification);
  const replay = isTestReplay(notification);
  const contextWarning = notification.replayContextUnavailable ? (getAppLanguage() === 'ar' ? 'سياق الاختبار أو إعادة التشغيل غير متاح.' : 'Test/replay context unavailable.') : '';
  const label = resolveAlertDisplayLabel({ key: notification.alertType, configuredLabel: notification.typeLabel, locale: getAppLanguage() });
  return {
    id: notification.id,
    title: withTestReplay(presentation?.title ?? (notification.resource.resourceType === 'alert' ? label : notification.title), replay),
    message: withTestReplay(presentation?.message ?? (notification.resource.resourceType !== 'alert' ? notification.message : getAppLanguage() === 'ar' ? 'افتح التنبيه لمراجعة التفاصيل المصرح بها الحالية.' : 'Open the alert to review current authorized details.') + (contextWarning ? ` ${contextWarning}` : ''), replay),
    where: resolveWhere(names, notification.scope),
    // A report delivery's severity is the mail handoff's outcome in disguise -
    // the owner service maps accepted to info, retrying to warning and failed
    // to critical (alert-fact-consumer.service.ts:240). Colouring the row from
    // it would say "failed" in red while the row's own copy says the outcome is
    // unknown, so a report is always neutral. Alerts keep their severity.
    tone: isReportDelivery ? 'neutral' : notificationTone(notification.severity),
    occurredAt: notification.occurredAt ?? null,
    read: notification.read,
    isReportDelivery,
    testReplay: replay,
    // report-delivery has no NOTIFICATION_ROUTES entry, so this resolves to
    // null for it - there is nowhere for a report-delivery tap to go, only
    // the lifecycle copy above.
    destination: resolveNotificationRoute({
      type: notification.resource.resourceType,
      id: notification.resource.resourceId,
    }),
  };
}

export function projectNotifications(
  rows: readonly MobileNotification[],
  names: ServiceNameMaps,
): NotificationListItem[] {
  return rows.map((row) => projectNotification(row, names));
}

// The Notifications row on the More hub carries an unread badge (prototype
// 1297) - it is the reason to open the row at all; without it the row answers
// nothing the list does not. The gateway sends no unread total, so this counts
// what actually loaded and says `capped` when the page hit its limit, which the
// caller renders as "5+". A number is never rounded up to look urgent and a
// failed or still-loading page produces no badge rather than a confident zero.
export function unreadCount(items: readonly NotificationListItem[] | null): number {
  if (!items) return 0;
  return items.filter((item) => !item.read).length;
}

export function unreadBadgeLabel(count: number, capped: boolean): string | null {
  if (count <= 0) return null;
  return capped ? `${count}+` : String(count);
}

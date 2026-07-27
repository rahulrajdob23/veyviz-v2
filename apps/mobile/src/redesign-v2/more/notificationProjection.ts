// Projects a raw MobileNotification (veyvizPorts.ts:249-269) into what the
// Notifications and Reports screens show. A report-delivery notification gets
// its lifecycle copy from mobileReportDeliveryPresentation.ts rather than its
// own title/message, because that copy already carries the "accepted, not
// proven delivered" language the product owner signed off on - duplicating it
// here would risk the two texts drifting apart.
import { reportDeliveryPresentation } from '../../services/mobileReportDeliveryPresentation';
import type { MobileNotification } from '../../services/veyvizPorts';
import { resolveNotificationRoute, type NotificationDestination } from '../navigation/linking';

export type NotificationListItem = {
  id: string;
  title: string;
  message: string;
  occurredAt: string | null;
  read: boolean;
  isReportDelivery: boolean;
  destination: NotificationDestination | null;
};

function isReportDeliveryResource(notification: MobileNotification): boolean {
  return notification.resource.resourceType === 'report-delivery';
}

export function projectNotification(notification: MobileNotification): NotificationListItem {
  const presentation = reportDeliveryPresentation(notification);
  return {
    id: notification.id,
    title: presentation?.title ?? notification.title,
    message: presentation?.message ?? notification.message,
    occurredAt: notification.occurredAt ?? null,
    read: notification.read,
    isReportDelivery: isReportDeliveryResource(notification),
    // report-delivery has no NOTIFICATION_ROUTES entry, so this resolves to
    // null for it - there is nowhere for a report-delivery tap to go, only
    // the lifecycle copy above.
    destination: resolveNotificationRoute({
      type: notification.resource.resourceType,
      id: notification.resource.resourceId,
    }),
  };
}

export function projectNotifications(rows: readonly MobileNotification[]): NotificationListItem[] {
  return rows.map(projectNotification);
}

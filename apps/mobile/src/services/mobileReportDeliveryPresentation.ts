import type { MobileNotification } from './veyvizPorts';

// Reserved for a real server outcome once MobileNotification carries one.
export type MobileReportDeliveryLifecycle = 'accepted' | 'retrying' | 'failed';

export function reportDeliveryPresentation(notification: MobileNotification) {
  if (notification.resource?.resourceType !== 'report-delivery') return undefined;
  return {
    lifecycle: null,
    title: 'Report handoff status unknown',
    message: 'No delivery outcome was provided for this report.',
  };
}

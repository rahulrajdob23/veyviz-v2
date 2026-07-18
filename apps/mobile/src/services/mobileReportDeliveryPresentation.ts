import type { MobileNotification } from './veyvizPorts';

export type MobileReportDeliveryLifecycle = 'accepted' | 'retrying' | 'failed';

export function reportDeliveryPresentation(notification: MobileNotification) {
  if (notification.resource?.resourceType !== 'report-delivery') return undefined;
  const severity = notification.severity?.trim().toLowerCase();
  const lifecycle: MobileReportDeliveryLifecycle =
    severity === 'critical' || severity === 'high'
      ? 'failed'
      : severity === 'warning' || severity === 'medium'
        ? 'retrying'
        : 'accepted';
  if (lifecycle === 'failed') {
    return {
      lifecycle,
      title: 'Report delivery failed',
      message:
        'The provider handoff failed. The report remains in your requester-scoped history.',
    };
  }
  if (lifecycle === 'retrying') {
    return {
      lifecycle,
      title: 'Report delivery delayed',
      message: 'The provider handoff is delayed and will retry automatically.',
    };
  }
  return {
    lifecycle,
    title: 'Report accepted by mail provider',
    message:
      'The configured mail provider accepted the report. Recipient delivery is not yet proven.',
  };
}

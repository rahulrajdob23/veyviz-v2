import { alertLogHash } from './alerts-log-safety';

export const NOTIFICATION_DELIVERY_FAILURE_METRIC =
  'notification_delivery_failures_total';

type NotificationFailureMetricInput = {
  channel: 'email' | 'whatsapp';
  provider: 'smtp' | 'twilio' | 'aisensy' | 'meta';
  recipient?: string;
  error?: unknown;
  correlationId?: unknown;
};

export function createNotificationDeliveryFailureMetric(
  input: NotificationFailureMetricInput,
) {
  return {
    service: 'alerts',
    event: 'metric_event',
    metric: NOTIFICATION_DELIVERY_FAILURE_METRIC,
    channel: input.channel,
    provider: input.provider,
    reason: errorType(input.error),
    recipientHash: alertLogHash(input.recipient),
    correlationId: sanitizeCorrelationId(input.correlationId),
  };
}

export function notificationCorrelationId(value: Record<string, unknown>) {
  return (
    sanitizeCorrelationId(value.id) ??
    sanitizeCorrelationId(value.eventId) ??
    sanitizeCorrelationId(value.alertId) ??
    sanitizeCorrelationId(value.createdAt) ??
    'unavailable'
  );
}

function errorType(error: unknown) {
  if (error instanceof Error) {
    return sanitizeMetricLabel(error.name || 'Error');
  }
  return sanitizeMetricLabel(typeof error || 'unknown');
}

function sanitizeMetricLabel(value: unknown) {
  const normalized = String(value ?? 'unknown')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return normalized || 'unknown';
}

function sanitizeCorrelationId(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }
  const normalized = String(value)
    .trim()
    .replace(/[^\w:.-]+/g, '_')
    .slice(0, 120);
  return normalized || undefined;
}

import { createHash } from 'node:crypto';

export const REPORT_DELIVERY_FAILURE_METRIC = 'report_delivery_failures_total';

type ReportDeliveryFailureMetricInput = {
  channel: 'email';
  flow: 'generated_report' | 'attachment_only';
  recipientCount: number;
  error?: unknown;
  correlationId?: unknown;
  tenantId?: unknown;
};

export function createReportDeliveryFailureMetric(input: ReportDeliveryFailureMetricInput) {
  return {
    service: 'reports',
    event: 'metric_event',
    metric: REPORT_DELIVERY_FAILURE_METRIC,
    channel: input.channel,
    flow: input.flow,
    reason: errorType(input.error),
    recipientCount: Math.max(0, Math.floor(input.recipientCount)),
    tenantHash: hashValue(input.tenantId),
    correlationId: sanitizeCorrelationId(input.correlationId),
  };
}

function errorType(error: unknown) {
  if (error instanceof Error) {
    return sanitizeMetricLabel(error.name || 'Error');
  }
  return sanitizeMetricLabel(typeof error || 'unknown');
}

function hashValue(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    return 'none';
  }
  return createHash('sha256').update(value.trim()).digest('hex').slice(0, 16);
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

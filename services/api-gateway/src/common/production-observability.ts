import { createHash } from 'node:crypto';
import {
  forensicsCallbackStatusTotal,
  forensicsProcessorDisabledTotal,
  downstreamCommandFailuresTotal,
  lprIngestLagMilliseconds,
  lprNativeCutoverState,
  lprSessionizationLagMilliseconds,
  notificationDeliveryFailuresTotal,
  operationsLedgerDeadLettersTotal,
  operationsLedgerOutboxLagMilliseconds,
  operationsLedgerReplayFailuresTotal,
  providerCanaryFailuresTotal,
  queueBreachIngestionTotal,
  reportDeliveryFailuresTotal,
} from './metrics';

const LABEL_MAX_LENGTH = 80;

export function safeMetricLabel(value: unknown, fallback = 'unknown') {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, LABEL_MAX_LENGTH);
  return normalized || fallback;
}

export function safeErrorReason(error: unknown) {
  if (error instanceof Error) {
    return safeMetricLabel(error.name || 'error');
  }
  return safeMetricLabel(typeof error || 'unknown');
}

export function hashTenantId(tenantId: unknown) {
  const value = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (!value) {
    return 'none';
  }
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

export function tenantSafeLogFields(input: {
  tenantId?: unknown;
  requestId?: unknown;
  correlationId?: unknown;
}) {
  return {
    tenantHash: hashTenantId(input.tenantId),
    requestId: sanitizeLogToken(input.requestId),
    correlationId: sanitizeLogToken(input.correlationId),
  };
}

export function observeLprIngestLag(timestampMs: unknown, nowMs = Date.now()) {
  const lagMs = nonNegativeLagMilliseconds(timestampMs, nowMs);
  if (lagMs === undefined) {
    return undefined;
  }
  lprIngestLagMilliseconds.set({ source: 'recognition_ingest' }, lagMs);
  return lagMs;
}

export function observeLprSessionizationLag(
  referenceTimestampMs: unknown,
  nowMs = Date.now(),
) {
  const lagMs = nonNegativeLagMilliseconds(referenceTimestampMs, nowMs);
  if (lagMs === undefined) {
    return undefined;
  }
  lprSessionizationLagMilliseconds.set(
    { operation: 'visit_session_rebuild' },
    lagMs,
  );
  return lagMs;
}

export function observeNativeLprCutoverState(state: unknown) {
  const normalizedState = safeMetricLabel(state, 'unknown');
  lprNativeCutoverState.set({ state: normalizedState }, 1);
  return normalizedState;
}

export function observeOperationsLedgerOutboxLag(
  oldestDueAtMs: unknown,
  nowMs = Date.now(),
) {
  const lagMs = nonNegativeLagMilliseconds(oldestDueAtMs, nowMs);
  if (lagMs === undefined) {
    return undefined;
  }
  operationsLedgerOutboxLagMilliseconds.set(
    { queue: 'operation_outbox' },
    lagMs,
  );
  return lagMs;
}

export function recordQueueBreachIngestion(
  event: Record<string, unknown>,
  status: 'accepted' | 'rejected' = 'accepted',
) {
  if (event.intent !== 'queue_zone') {
    return false;
  }
  queueBreachIngestionTotal.inc({
    source: 'ai_rule_measurement',
    status: safeMetricLabel(status),
  });
  return true;
}

export function recordNotificationDeliveryFailure(input: {
  channel: unknown;
  provider: unknown;
  error?: unknown;
}) {
  notificationDeliveryFailuresTotal.inc({
    channel: safeMetricLabel(input.channel),
    provider: safeMetricLabel(input.provider),
    reason: safeErrorReason(input.error),
  });
}

export function recordReportDeliveryFailure(input: {
  channel: unknown;
  flow: unknown;
  error?: unknown;
}) {
  reportDeliveryFailuresTotal.inc({
    channel: safeMetricLabel(input.channel),
    flow: safeMetricLabel(input.flow),
    reason: safeErrorReason(input.error),
  });
}

export function recordForensicsProcessorDisabled(source = 'start_search') {
  forensicsProcessorDisabledTotal.inc({ source: safeMetricLabel(source) });
}

export function recordForensicsCallbackStatus(
  status: unknown,
  outcome: 'accepted' | 'rejected',
) {
  forensicsCallbackStatusTotal.inc({
    status: safeMetricLabel(status),
    outcome: safeMetricLabel(outcome),
  });
}

export function recordOperationsLedgerDeadLetter(
  source: unknown,
  reason: unknown,
) {
  operationsLedgerDeadLettersTotal.inc({
    source: safeMetricLabel(source),
    reason: safeErrorReason(reason),
  });
}

export function recordOperationsLedgerReplayFailure(
  source: unknown,
  reason: unknown,
) {
  operationsLedgerReplayFailuresTotal.inc({
    source: safeMetricLabel(source),
    reason: safeErrorReason(reason),
  });
}

export function recordProviderCanaryFailure(input: {
  provider: unknown;
  surface: unknown;
  error?: unknown;
}) {
  providerCanaryFailuresTotal.inc({
    provider: safeMetricLabel(input.provider),
    surface: safeMetricLabel(input.surface),
    reason: safeErrorReason(input.error),
  });
}

export function recordApiGatewayDownstreamCommandFailure(input: {
  service: unknown;
  command: unknown;
  error?: unknown;
}) {
  downstreamCommandFailuresTotal.inc({
    service: safeMetricLabel(input.service),
    command: safeMetricLabel(input.command),
    reason: safeErrorReason(input.error),
  });
}

function nonNegativeLagMilliseconds(timestampMs: unknown, nowMs: number) {
  const parsed =
    typeof timestampMs === 'number' ? timestampMs : Number(timestampMs);
  if (!Number.isFinite(parsed) || !Number.isFinite(nowMs)) {
    return undefined;
  }
  return Math.max(0, Math.floor(nowMs - parsed));
}

function sanitizeLogToken(value: unknown) {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value
    .trim()
    .replace(/[^\w:.-]+/g, '_')
    .slice(0, 120);
  return trimmed || undefined;
}

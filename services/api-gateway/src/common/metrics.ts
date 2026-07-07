import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
} from 'prom-client';

export const metricsRegistry = new Registry();
collectDefaultMetrics({
  register: metricsRegistry,
  prefix: 'veyviz_api_',
});

export const httpRequestDuration = new Histogram({
  name: 'veyviz_api_http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status'],
  registers: [metricsRegistry],
  buckets: [0.025, 0.05, 0.1, 0.2, 0.5, 1, 2, 5],
});

export const notificationDeliveryFailuresTotal = new Counter({
  name: 'veyviz_api_notification_delivery_failures_total',
  help: 'Tenant-safe count of notification provider delivery failures.',
  labelNames: ['channel', 'provider', 'reason'],
  registers: [metricsRegistry],
});

export const reportDeliveryFailuresTotal = new Counter({
  name: 'veyviz_api_report_delivery_failures_total',
  help: 'Tenant-safe count of report delivery failures.',
  labelNames: ['channel', 'flow', 'reason'],
  registers: [metricsRegistry],
});

export const lprIngestLagMilliseconds = new Gauge({
  name: 'veyviz_api_lpr_ingest_lag_milliseconds',
  help: 'Last observed LPR recognition ingest lag in milliseconds.',
  labelNames: ['source'],
  registers: [metricsRegistry],
});

export const lprSessionizationLagMilliseconds = new Gauge({
  name: 'veyviz_api_lpr_sessionization_lag_milliseconds',
  help: 'Last observed LPR visit-session sessionization lag in milliseconds.',
  labelNames: ['operation'],
  registers: [metricsRegistry],
});

export const lprNativeCutoverState = new Gauge({
  name: 'veyviz_api_lpr_native_cutover_state',
  help: 'Current native LPR cutover state. One means the labelled state is active.',
  labelNames: ['state'],
  registers: [metricsRegistry],
});

export const operationsLedgerOutboxLagMilliseconds = new Gauge({
  name: 'veyviz_api_operations_ledger_outbox_lag_milliseconds',
  help: 'Oldest due Operations Ledger outbox lag in milliseconds.',
  labelNames: ['queue'],
  registers: [metricsRegistry],
});

export const operationsLedgerDeadLettersTotal = new Counter({
  name: 'veyviz_api_operations_ledger_dead_letters_total',
  help: 'Tenant-safe count of Operations Ledger dead-letter writes observed by source.',
  labelNames: ['source', 'reason'],
  registers: [metricsRegistry],
});

export const operationsLedgerReplayFailuresTotal = new Counter({
  name: 'veyviz_api_operations_ledger_replay_failures_total',
  help: 'Tenant-safe count of Operations Ledger outbox replay failures.',
  labelNames: ['source', 'reason'],
  registers: [metricsRegistry],
});

export const queueBreachIngestionTotal = new Counter({
  name: 'veyviz_api_queue_breach_ingestion_total',
  help: 'Tenant-safe count of accepted queue-breach measurement ingestions.',
  labelNames: ['source', 'status'],
  registers: [metricsRegistry],
});

export const forensicsProcessorDisabledTotal = new Counter({
  name: 'veyviz_api_forensics_processor_disabled_total',
  help: 'Tenant-safe count of forensics requests blocked because the processor is disabled.',
  labelNames: ['source'],
  registers: [metricsRegistry],
});

export const forensicsCallbackStatusTotal = new Counter({
  name: 'veyviz_api_forensics_callback_status_total',
  help: 'Tenant-safe count of forensics callback statuses accepted or rejected at the API edge.',
  labelNames: ['status', 'outcome'],
  registers: [metricsRegistry],
});

export const providerCanaryFailuresTotal = new Counter({
  name: 'veyviz_api_provider_canary_failures_total',
  help: 'Tenant-safe count of provider canary failures by provider and surface.',
  labelNames: ['provider', 'surface', 'reason'],
  registers: [metricsRegistry],
});

export const downstreamCommandFailuresTotal = new Counter({
  name: 'veyviz_api_downstream_command_failures_total',
  help: 'Tenant-safe count of API Gateway downstream command failures.',
  labelNames: ['service', 'command', 'reason'],
  registers: [metricsRegistry],
});

import {
  recordNotificationDeliveryFailure,
  recordReportDeliveryFailure,
  observeNativeLprCutoverState,
  observeOperationsLedgerOutboxLag,
  recordApiGatewayDownstreamCommandFailure,
  recordForensicsCallbackStatus,
  recordForensicsProcessorDisabled,
  recordOperationsLedgerDeadLetter,
  recordProviderCanaryFailure,
  recordOperationsLedgerReplayFailure,
  observeLprIngestLag,
  observeLprSessionizationLag,
  recordQueueBreachIngestion,
  safeMetricLabel,
  tenantSafeLogFields,
} from './production-observability';
import { metricsRegistry } from './metrics';

describe('production observability helpers', () => {
  it('keeps labels low-cardinality and tenant-safe', () => {
    expect(safeMetricLabel(' SMTP auth failed! ')).toBe('smtp_auth_failed');
    expect(safeMetricLabel('tenant-a@example.com')).toBe(
      'tenant-a_example_com',
    );

    const fields = tenantSafeLogFields({
      tenantId: 'tenant-a',
      requestId: 'req-1',
      correlationId: 'corr-1',
    });

    expect(fields).toEqual({
      tenantHash: expect.stringMatching(/^[a-f0-9]{16}$/),
      requestId: 'req-1',
      correlationId: 'corr-1',
    });
    expect(JSON.stringify(fields)).not.toContain('tenant-a');
  });

  it('observes LPR ingest and sessionization lag without tenant labels', async () => {
    expect(observeLprIngestLag(10_000, 13_250)).toBe(3250);
    expect(observeLprSessionizationLag(9_000, 13_250)).toBe(4250);

    const metricNames = (await metricsRegistry.getMetricsAsJSON()).map(
      (metric) => metric.name,
    );

    expect(metricNames).toEqual(
      expect.arrayContaining([
        'veyviz_api_lpr_ingest_lag_milliseconds',
        'veyviz_api_lpr_sessionization_lag_milliseconds',
      ]),
    );
    expect(metricNames.join('\n')).not.toMatch(/tenant/i);
  });

  it('records queue breach ingestion only for queue-zone events', () => {
    expect(recordQueueBreachIngestion({ intent: 'lpr_gate' })).toBe(false);
    expect(recordQueueBreachIngestion({ intent: 'queue_zone' })).toBe(true);
  });

  it('exposes final-production ownership gauges without tenant labels', async () => {
    expect(observeNativeLprCutoverState('analytics_compatibility')).toBe(
      'analytics_compatibility',
    );
    expect(observeOperationsLedgerOutboxLag(20_000, 25_250)).toBe(5250);
    recordOperationsLedgerReplayFailure('outbox_replay', new TypeError('boom'));
    recordApiGatewayDownstreamCommandFailure({
      service: 'analytics',
      command: 'analytics.lpr_visit_sessions',
      error: new Error('timeout'),
    });

    const metricNames = (await metricsRegistry.getMetricsAsJSON()).map(
      (metric) => metric.name,
    );

    expect(metricNames).toEqual(
      expect.arrayContaining([
        'veyviz_api_lpr_native_cutover_state',
        'veyviz_api_operations_ledger_outbox_lag_milliseconds',
        'veyviz_api_operations_ledger_replay_failures_total',
        'veyviz_api_downstream_command_failures_total',
      ]),
    );
    expect(metricNames.join('\n')).not.toMatch(/tenant/i);
  });

  it('records every final-production failure metric without raw tenant labels', async () => {
    recordNotificationDeliveryFailure({
      channel: 'email',
      provider: 'smtp',
      error: new Error('smtp password rejected for tenant-a'),
    });
    recordReportDeliveryFailure({
      channel: 'email',
      flow: 'generated_report',
      error: new Error('recipient tenant-a@example.com failed'),
    });
    recordProviderCanaryFailure({
      provider: 'brevo',
      surface: 'report_email',
      error: new TypeError('provider token refused'),
    });
    recordOperationsLedgerDeadLetter('analytics_ingest', 'tenant-a payload');
    recordForensicsProcessorDisabled('start_search');
    recordForensicsCallbackStatus('complete', 'accepted');

    const metrics = await metricsRegistry.metrics();

    expect(metrics).toContain(
      'veyviz_api_notification_delivery_failures_total',
    );
    expect(metrics).toContain('veyviz_api_report_delivery_failures_total');
    expect(metrics).toContain('veyviz_api_provider_canary_failures_total');
    expect(metrics).toContain(
      'veyviz_api_operations_ledger_dead_letters_total',
    );
    expect(metrics).toContain('veyviz_api_forensics_processor_disabled_total');
    expect(metrics).toContain('veyviz_api_forensics_callback_status_total');
    expect(metrics).not.toMatch(
      /tenant-a|tenant-a@example.com|password|token/i,
    );
  });
});

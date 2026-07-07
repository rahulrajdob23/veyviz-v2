import {
  REPORT_DELIVERY_FAILURE_METRIC,
  createReportDeliveryFailureMetric,
} from './report-delivery-observability';

describe('report delivery observability', () => {
  it('builds tenant-safe report delivery failure metric events', () => {
    const payload = createReportDeliveryFailureMetric({
      channel: 'email',
      flow: 'generated_report',
      recipientCount: 2,
      error: new Error('SMTP password leaked in provider message'),
      correlationId: 'RPT tenant 1',
      tenantId: 'tenant-1',
    });
    const serialized = JSON.stringify(payload);

    expect(payload).toEqual(
      expect.objectContaining({
        service: 'reports',
        event: 'metric_event',
        metric: REPORT_DELIVERY_FAILURE_METRIC,
        channel: 'email',
        flow: 'generated_report',
        reason: 'error',
        recipientCount: 2,
        tenantHash: expect.stringMatching(/^[a-f0-9]{16}$/),
        correlationId: 'RPT_tenant_1',
      }),
    );
    expect(serialized).not.toContain('tenant-1');
    expect(serialized).not.toContain('password leaked');
  });
});

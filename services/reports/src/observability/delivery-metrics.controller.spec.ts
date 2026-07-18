import { ReportsDeliveryMetricsController } from './delivery-metrics.controller';

describe('ReportsDeliveryMetricsController', () => {
  it('requires the internal token and emits durable tenant-safe gauges', async () => {
    const previous = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-metrics-token';
    const outbox = {
      readRuntimeMetrics: jest.fn().mockResolvedValue({
        statusCounts: {
          queued: 1,
          sending: 0,
          sent: 5,
          failed: 1,
          retry_scheduled: 2,
          retry_dead: 1,
        },
        due: 2,
        indeterminate: 0,
      }),
    };
    const controller = new ReportsDeliveryMetricsController(outbox as never);

    try {
      await expect(controller.metrics()).rejects.toThrow('metrics access denied');
      await expect(controller.metrics({ internalToken: 'wrong-token' })).rejects.toThrow(
        'metrics access denied',
      );

      const metrics = await controller.metrics({
        internalToken: 'test-internal-metrics-token',
      });

      expect(metrics).toContain('veyviz_reports_delivery_jobs{status="sent"} 5');
      expect(metrics).toContain('veyviz_reports_delivery_due_jobs 2');
      expect(metrics).toContain('veyviz_reports_delivery_indeterminate_jobs 0');
      expect(metrics).not.toMatch(/tenant|recipient|payload|token|password|signed/i);
    } finally {
      if (previous === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
      else process.env.INTERNAL_SERVICE_TOKEN = previous;
    }
  });
});

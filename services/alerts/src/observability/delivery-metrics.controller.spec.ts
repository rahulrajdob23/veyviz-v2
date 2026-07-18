import { AlertsDeliveryMetricsController } from './delivery-metrics.controller';

describe('AlertsDeliveryMetricsController', () => {
  it('requires the internal token and emits durable tenant-safe gauges', async () => {
    const previous = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-metrics-token';
    const outbox = {
      readRuntimeMetrics: jest.fn().mockResolvedValue({
        statusCounts: {
          queued: 2,
          sending: 1,
          sent: 7,
          failed: 0,
          retry_scheduled: 3,
          retry_dead: 1,
        },
        due: 4,
        indeterminate: 1,
      }),
    };
    const controller = new AlertsDeliveryMetricsController(outbox as never);

    try {
      await expect(controller.metrics()).rejects.toThrow(
        'metrics access denied',
      );
      await expect(
        controller.metrics({ internalToken: 'wrong-token' }),
      ).rejects.toThrow('metrics access denied');

      const metrics = await controller.metrics({
        internalToken: 'test-internal-metrics-token',
      });

      expect(metrics).toContain('veyviz_alerts_delivery_jobs{status="sent"} 7');
      expect(metrics).toContain('veyviz_alerts_delivery_due_jobs 4');
      expect(metrics).toContain('veyviz_alerts_delivery_indeterminate_jobs 1');
      expect(metrics).not.toMatch(
        /tenant|recipient|payload|token|password|signed/i,
      );
    } finally {
      if (previous === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
      else process.env.INTERNAL_SERVICE_TOKEN = previous;
    }
  });
});

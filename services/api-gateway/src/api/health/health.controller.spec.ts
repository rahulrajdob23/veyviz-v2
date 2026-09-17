import type { Response } from 'express';
import type { HealthStatus } from '@veyviz/contracts';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('keeps the probe paths unconditionally 200-shaped', () => {
    const controller = new HealthController();

    expect(controller.getHealth()).toMatchObject({ ok: true });
    expect(controller.getCompatibilityHealth()).toMatchObject({ ok: true });
  });

  // Nothing tested this mapping, which is the only place the deep verdict becomes an HTTP
  // status the post-deploy smoke can read. A `fail` that answered 200 would put the smoke
  // straight back to passing over a dead component.
  it('answers 503 for a failing deep verdict and 200 for pass or warn', async () => {
    const controller = new HealthController();
    const publicDeepSummary = jest.fn();
    (
      controller as unknown as { gatewayHealth: { publicDeepSummary: unknown } }
    ).gatewayHealth = { publicDeepSummary };

    const cases: [HealthStatus, number][] = [
      ['fail', 503],
      ['warn', 200],
      ['pass', 200],
    ];

    for (const [status, expected] of cases) {
      const response = { status: jest.fn() } as unknown as Response;
      publicDeepSummary.mockResolvedValue({
        status,
        failing:
          status === 'fail'
            ? [
                {
                  name: 'api-gateway.downstream.reports.deep',
                  reasonCode: 'reports-deep-unreachable',
                },
              ]
            : [],
      });

      const body = await controller.getDeepHealth(response);

      expect(response.status).toHaveBeenCalledWith(expected);
      expect(body).toMatchObject({ status });
    }
  });
});

import { AnalyticsCoreController } from './analytics-core.controller';

describe('AnalyticsCoreController dashboard read-model ownership', () => {
  it('routes authenticated internal machine authority to the exact owner and rejects extra authority fields', async () => {
    const oldToken = process.env.INTERNAL_SERVICE_TOKEN, oldFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = 'machine-intake-test-token'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const intake = { submit: jest.fn(async () => ({ status: 'accepted', sourceEventId: 'event' })) };
    const controller = new AnalyticsCoreController({} as never, undefined, undefined, intake as never);
    const body = { sourceEventId: 'event' };
    try {
      expect(await controller.submitCrossingObservation({ tenantId: 'tenant-a', publisherId: 'client-a',
        body, internalToken: 'machine-intake-test-token' })).toEqual({ status: 'accepted', sourceEventId: 'event' });
      expect(intake.submit).toHaveBeenCalledWith('tenant-a', 'client-a', body);
      expect(() => controller.submitCrossingObservation({ tenantId: 'tenant-a', publisherId: 'client-a', body,
        internalToken: 'wrong' })).toThrow();
      expect(() => controller.submitCrossingObservation({ tenantId: 'tenant-a', publisherId: 'client-a', body,
        internalToken: 'machine-intake-test-token', generation: 'forged' })).toThrow();
      expect(intake.submit).toHaveBeenCalledTimes(1);
    } finally {
      if (oldToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = oldToken;
      if (oldFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = oldFile;
    }
  });

  it('exposes dashboard read-model commands from analytics-core', () => {
    const analyticsService = {
      dashboardSnapshot: jest.fn().mockReturnValue({ ok: 'snapshot' }),
      dashboardHistory: jest.fn().mockReturnValue({ ok: 'history' }),
      dashboardEvents: jest.fn().mockReturnValue({ ok: 'events' }),
    };
    const controller = new AnalyticsCoreController(analyticsService as never);
    const payload = {
      tenantId: 'tenant-a',
      authContext: { permissionId: 'dashboard.snapshots.read' },
    };

    expect(controller.dashboardSnapshot(payload as never)).toEqual({ ok: 'snapshot' });
    expect(controller.dashboardHistory(payload as never)).toEqual({ ok: 'history' });
    expect(controller.dashboardEvents(payload as never)).toEqual({ ok: 'events' });
    expect(analyticsService.dashboardSnapshot).toHaveBeenCalledWith(payload);
    expect(analyticsService.dashboardHistory).toHaveBeenCalledWith(payload);
    expect(analyticsService.dashboardEvents).toHaveBeenCalledWith(payload);
  });

  it('exposes queue breach analytics reads from the registered analytics-core controller', () => {
    const analyticsService = {
      analyticsQueueBreaches: jest.fn().mockReturnValue({ total: 1, openTotal: 1 }),
    };
    const controller = new AnalyticsCoreController(analyticsService as never);
    const payload = {
      tenantId: 'tenant-a',
      query: {
        ruleIntent: 'queue_zone',
        allowedCameraIds: ['cam-1'],
      },
    };
    const queueBreaches = (
      controller as unknown as {
        analyticsQueueBreaches?: (input: typeof payload) => unknown;
      }
    ).analyticsQueueBreaches;

    expect(typeof queueBreaches).toBe('function');
    expect(queueBreaches?.call(controller, payload)).toEqual({ total: 1, openTotal: 1 });
    expect(analyticsService.analyticsQueueBreaches).toHaveBeenCalledWith(payload);
  });
});

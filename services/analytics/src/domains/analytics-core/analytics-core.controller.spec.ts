import { AnalyticsCoreController } from './analytics-core.controller';

describe('AnalyticsCoreController dashboard read-model ownership', () => {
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

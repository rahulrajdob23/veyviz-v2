import { AnalyticsController } from './analytics.controller';
import type { AnalyticsService } from './analytics.service';
import type { LprAuthorityRoutingService } from '../lpr/lpr-authority-routing.service';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';

describe('AnalyticsController LPR compatibility routes', () => {
  const requestUser = {
    sub: 'operator-1',
    principalType: 'user',
  } as RequestUser;
  const request = {
    ip: '203.0.113.10',
    socket: {},
    user: requestUser,
  } as unknown as Request & { user?: RequestUser };

  const siteRoutes = [
    { name: 'getLnprEvents', call: (controller: AnalyticsController, siteId?: string) => controller.getLnprEvents('tenant-a', request, undefined, undefined, undefined, undefined, undefined, undefined, siteId) },
    { name: 'getLnprStats', call: (controller: AnalyticsController, siteId?: string) => controller.getLnprStats('tenant-a', request, undefined, undefined, undefined, undefined, siteId) },
    { name: 'getLprVisitSessions', call: (controller: AnalyticsController, siteId?: string) => controller.getLprVisitSessions('tenant-a', request, undefined, undefined, undefined, undefined, undefined, undefined, undefined, siteId) },
    { name: 'getLprVisitSummary', call: (controller: AnalyticsController, siteId?: string) => controller.getLprVisitSummary('tenant-a', request, undefined, undefined, undefined, undefined, siteId) },
  ] as const;

  it.each(siteRoutes)('$name forwards only a validated selected site and preserves owner errors', async ({ name, call }) => {
    const read = jest.fn().mockResolvedValue({ data: [] });
    const controller = new AnalyticsController({} as never, { [name]: read } as never);
    await call(controller, ' site-a ');
    expect(read).toHaveBeenLastCalledWith('tenant-a', expect.objectContaining({ siteId: 'site-a' }), requestUser, request.ip);
    await call(controller);
    expect(read.mock.calls.at(-1)![1]).not.toHaveProperty('siteId');
    for (const siteId of ['', '   ', ['site-a', 'site-b'], { id: 'site-a' }, 'x'.repeat(501)]) {
      read.mockClear();
      await expect(call(controller, siteId as never)).rejects.toMatchObject({ status: 400 });
      expect(read).not.toHaveBeenCalled();
    }
    const denied = new Error('owner refused selected site');
    read.mockRejectedValueOnce(denied);
    await expect(call(controller, 'site-a')).rejects.toBe(denied);
  });

  it('routes the operator fact screen through the scoped analytics reader', async () => {
    const analyticsService = {
      getOperatorFacts: jest
        .fn()
        .mockResolvedValue({ responseVersion: 'operator.site-facts.v1' }),
    };
    const controller = new AnalyticsController(
      analyticsService as unknown as AnalyticsService,
      {} as LprAuthorityRoutingService,
    );

    await controller.getOperatorFacts('tenant-a', request, 'site-a');

    expect(analyticsService.getOperatorFacts).toHaveBeenCalledWith(
      'tenant-a',
      'site-a',
      request.user,
      request.ip,
    );
  });

  it('forwards an exact incident interval and site without altering the authenticated scope', async () => {
    const getInfrastructure = jest.fn().mockResolvedValue({ alertsByFloor: [] });
    const controller = new AnalyticsController({ getInfrastructure } as never, {} as never);
    await controller.getInfrastructure('tenant-a', request, 'floor-a', { from: '1000', to: '35000', siteId: 'site-a', allowedCameraIds: ['guessed'] });
    expect(getInfrastructure).toHaveBeenCalledWith('tenant-a', 'floor-a', requestUser, '203.0.113.10', { from: 1000, to: 35000, siteId: 'site-a' });
    await controller.getInfrastructure('tenant-a', request);
    expect(getInfrastructure).toHaveBeenLastCalledWith('tenant-a', undefined, requestUser, '203.0.113.10', {});
  });

  it.each([
    { from: '1' }, { to: '2' }, { from: '', to: '2' },
    { from: ['1', '1'], to: '2' }, { from: '1', to: ['2', '2'] },
    { from: '2', to: '1' }, { from: '1.5', to: '2' },
    { from: 'NaN', to: '2' }, { from: '1', to: '8640000000000001' },
    { siteId: ['site-a', 'site-a'] }, { siteId: '' },
  ])('rejects invalid incident selectors before the service call: %j', async (query) => {
    const getInfrastructure = jest.fn();
    const controller = new AnalyticsController({ getInfrastructure } as never, {} as never);
    await expect(controller.getInfrastructure('tenant-a', request, undefined, query)).rejects.toMatchObject({ status: 400 });
    expect(getInfrastructure).not.toHaveBeenCalled();
  });

  it('routes legacy analytics LPR reads through native authority routing', async () => {
    const analyticsService = {} as AnalyticsService;
    const lprAuthorityRouting = {
      getLnprEvents: jest.fn().mockResolvedValue({ data: [] }),
      getLnprStats: jest.fn().mockResolvedValue({ totalDetections: 0 }),
      getLprVisitSessions: jest.fn().mockResolvedValue({ data: [] }),
      getLprVisitSession: jest.fn().mockResolvedValue({ id: 'visit-1' }),
      getLprVisitSummary: jest.fn().mockResolvedValue({ totalVisits: 0 }),
    };
    const controller = new AnalyticsController(
      analyticsService,
      lprAuthorityRouting as unknown as LprAuthorityRoutingService,
    );

    await controller.getLnprEvents(
      'kgf-studio',
      request,
      'camera-1',
      'agent-1',
      'from',
      'to',
      '2',
      '25',
    );
    await controller.getLnprStats(
      'kgf-studio',
      request,
      'camera-1',
      'agent-1',
      'from',
      'to',
    );
    await controller.getLprVisitSessions(
      'kgf-studio',
      request,
      'camera-1',
      'agent-1',
      'VV123',
      'from',
      'to',
      '2',
      '25',
    );
    await controller.getLprVisitSession('kgf-studio', 'visit-1', request);
    await controller.getLprVisitSummary(
      'kgf-studio',
      request,
      'camera-1',
      'agent-1',
      'from',
      'to',
    );

    expect(lprAuthorityRouting.getLnprEvents).toHaveBeenCalledWith(
      'kgf-studio',
      {
        cameraId: 'camera-1',
        agentId: 'agent-1',
        from: 'from',
        to: 'to',
        page: '2',
        limit: '25',
      },
      request.user,
      request.ip,
    );
    expect(lprAuthorityRouting.getLnprStats).toHaveBeenCalled();
    expect(lprAuthorityRouting.getLprVisitSessions).toHaveBeenCalledWith(
      'kgf-studio',
      {
        cameraId: 'camera-1',
        agentId: 'agent-1',
        plateText: 'VV123',
        from: 'from',
        to: 'to',
        page: '2',
        limit: '25',
      },
      request.user,
      request.ip,
    );
    expect(lprAuthorityRouting.getLprVisitSession).toHaveBeenCalledWith(
      'kgf-studio',
      'visit-1',
      request.user,
      request.ip,
    );
    expect(lprAuthorityRouting.getLprVisitSummary).toHaveBeenCalled();
  });
});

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

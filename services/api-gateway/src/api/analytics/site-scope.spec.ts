jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { AnalyticsService } from './analytics.service';

describe('Analytics selected site forwarding', () => {
  const prior = process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'scope-test'; });
  afterAll(() => { if (prior === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = prior; });
  it('carries selected site and independent IAM scope through all affected readers', async () => {
    const send = jest.fn().mockReturnValue(of({ ok: true }));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    const resolveAllowedCameraIds = jest.fn().mockResolvedValue(['canonical-a']);
    const service = new AnalyticsService({ resolveAllowedCameraIds } as never);
    const user = { sub: 'u', principalType: 'user', tenantId: 't' } as never;
    await service.getGlobalKpis('t', undefined, user, undefined, 'a');
    await service.getLeaderboards('t', undefined, user, undefined, 'a');
    await service.getHotColdZones('t', undefined, user, undefined, 'a');
    await service.getDirectory('t', undefined, user, undefined, 'a');
    await service.getTrends('t', 'day', undefined, undefined, user, undefined, 'a');
    expect(send).toHaveBeenCalledTimes(5);
    for (const [, payload] of send.mock.calls) expect(payload).toMatchObject({ tenantId: 't', siteId: 'a', allowedCameraIds: ['canonical-a'] });
  });
});

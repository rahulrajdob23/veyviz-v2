import type { MobileAnalyticsRequest, MobilePrincipal } from './contracts';
import { MobileOwnerClients } from './internal-tcp-client';
import { MobileExperienceService } from './mobile-experience.service';
import { MobileExperiencePolicy } from './policy.service';

describe('R1A mobile count meaning', () => {
  const originalEnabled = process.env.MOBILE_API_V1_ENABLED;
  const originalTenants = process.env.MOBILE_API_V1_ALLOWED_TENANTS;

  beforeEach(() => {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'tenant-a';
    delete process.env.MOBILE_LNPR_ENABLED;
  });

  afterAll(() => {
    restoreEnv('MOBILE_API_V1_ENABLED', originalEnabled);
    restoreEnv('MOBILE_API_V1_ALLOWED_TENANTS', originalTenants);
  });

  it('does not expose the ambiguous legacy currentOccupancy metric', async () => {
    const send = jest.fn(async (owner: string, command: string) => {
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          data: [{ tenantId: 'tenant-a', id: 'camera-a', siteId: 'site-a', status: 'online' }],
        };
      }
      if (owner === 'analytics' && command === 'analytics.kpis') {
        return { totalVisitors: 12, currentOccupancy: 4, avgDwellMinutes: 8, activeZones: 2 };
      }
      if (owner === 'analytics' && command === 'analytics.trends') return { data: [] };
      if (owner === 'analytics' && command === 'analytics.floor_traffic') return { data: [] };
      if (owner === 'analytics' && command === 'live.cameras') return { data: [] };
      return { data: [] };
    });
    const service = new MobileExperienceService(
      { send } as unknown as MobileOwnerClients,
      new MobileExperiencePolicy(new MobileOwnerClients()),
      {} as never,
      {} as never,
    );
    const principal: MobilePrincipal = {
      tenantId: 'tenant-a',
      sub: 'user-1',
      principalType: 'user',
      principalIds: ['user-1'],
      roles: ['operator'],
      permissions: ['mobile.read', 'analytics.kpis.read'],
      scopedPermissions: [],
      allowedCameraIds: ['camera-a'],
      permissionCameraIds: { 'analytics.kpis.read': ['camera-a'] },
    };
    const request: MobileAnalyticsRequest = {
      internalToken: 'test-token',
      tenantId: 'tenant-a',
      principal,
      query: { siteId: 'site-a', window: '7d' },
    };

    const result = await service.analytics(request);

    expect(JSON.stringify(result)).not.toContain('currentOccupancy');
    expect(result.sections.overview.metrics).toContainEqual({ key: 'totalVisitors', value: 12 });
    expect(result.sections.occupancy.metrics).toEqual([
      { key: 'avgDwellMinutes', value: 8 },
      { key: 'activeZones', value: 2 },
    ]);
  });
});

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

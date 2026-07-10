import 'reflect-metadata';
import { HEADERS_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { MobileCoreController } from './mobile-core.controller';
import { MobileDashboardQuerySchema } from './mobile-dashboard.schemas';
import { MobileFeatureFlagsService } from './mobile-feature-flags.service';

describe('MobileCoreController route contracts', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('does not expose tenant-enabled flags from unauthenticated app config query hints', () => {
    process.env = {
      ...originalEnv,
      MOBILE_API_V1_ENABLED: 'true',
      MOBILE_API_V1_ALLOWED_TENANTS: 'tenant-a',
    };
    const controller = new MobileCoreController(
      {} as never,
      new MobileFeatureFlagsService(),
      {} as never,
    );
    const res = { setHeader: jest.fn() };

    const result = controller.appConfig(
      'tenant-a',
      { id: 'req-config-public' } as never,
      res as never,
    );

    expect(res.setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'private, max-age=60',
    );
    expect(result.data.featureFlags.mobileApiV1).toBe(false);
    expect(result.meta.requestId).toBe('req-config-public');
  });

  it('uses only the authenticated tenant for tenant-specific app config flags', () => {
    process.env = {
      ...originalEnv,
      MOBILE_API_V1_ENABLED: 'true',
      MOBILE_API_V1_ALLOWED_TENANTS: 'tenant-a',
    };
    const controller = new MobileCoreController(
      {} as never,
      new MobileFeatureFlagsService(),
      {} as never,
    );
    const res = { setHeader: jest.fn() };

    const allowed = controller.appConfig(
      'tenant-a',
      { id: 'req-config-auth', user: { tenantId: 'tenant-a' } } as never,
      res as never,
    );
    const mismatched = controller.appConfig(
      'tenant-a',
      { id: 'req-config-mismatch', user: { tenantId: 'tenant-b' } } as never,
      res as never,
    );

    expect(allowed.data.featureFlags.mobileApiV1).toBe(true);
    expect(mismatched.data.featureFlags.mobileApiV1).toBe(false);
  });

  it('declares backend permissions for site and dashboard reads', () => {
    expectPermission('sites', 'topology.sites.read');
    expectPermission('selectedSite', 'topology.sites.read');
    expectPermission('selectSite', 'topology.sites.read');
    expectPermission('preferences', 'topology.sites.read');
    expectPermission('updatePreferences', 'topology.sites.read');
    expectPermission('pins', 'topology.sites.read');
    expectPermission('upsertPin', 'topology.sites.read');
    expectPermission('deletePin', 'topology.sites.read');
    expectPermission('dashboardSummary', 'dashboard.snapshots.read');
    expectPermission('dashboard', 'dashboard.snapshots.read');
  });

  it('marks dashboard reads as no-store because they include alerts and camera state', () => {
    expectNoStoreHeader('selectSite');
    expectNoStoreHeader('preferences');
    expectNoStoreHeader('updatePreferences');
    expectNoStoreHeader('pins');
    expectNoStoreHeader('upsertPin');
    expectNoStoreHeader('deletePin');
    expectNoStoreHeader('dashboardSummary');
    expectNoStoreHeader('dashboard');
  });

  it('validates and normalizes dashboard scope and include query values', () => {
    expect(
      MobileDashboardQuerySchema.parse({
        siteId: ' site-a ',
        floorId: ' floor-1 ',
        include: 'recentRecordings,occupancyBreaches,operationsAnomalies',
      }),
    ).toEqual({
      siteId: 'site-a',
      floorId: 'floor-1',
      include: ['recordings', 'occupancy', 'operations'],
    });
    expect(() =>
      MobileDashboardQuerySchema.parse({ include: 'recordings,unknown' }),
    ).toThrow();
    expect(() =>
      MobileDashboardQuerySchema.parse({ include: [], unexpected: 'value' }),
    ).toThrow();
  });

  it('passes the validated dashboard query into the composer', async () => {
    process.env = {
      ...originalEnv,
      MOBILE_API_V1_ENABLED: 'true',
    };
    const dashboardComposer = {
      compose: jest
        .fn()
        .mockResolvedValue({ data: { sections: {} }, meta: {} }),
    };
    const controller = new MobileCoreController(
      {} as never,
      new MobileFeatureFlagsService(),
      dashboardComposer as never,
    );
    const query = MobileDashboardQuerySchema.parse({
      siteId: 'site-a',
      floorId: 'floor-1',
      include: 'recordings,occupancy',
    });
    const user = {
      sub: 'operator-1',
      tenantId: 'tenant-a',
      roles: ['viewer'],
      permissions: ['dashboard.snapshots.read'],
      raw: {},
    };

    await controller.dashboard('tenant-a', query, {
      id: 'req-dashboard',
      ip: '10.0.0.5',
      headers: {},
      user,
    } as never);

    expect(dashboardComposer.compose).toHaveBeenCalledWith(
      'tenant-a',
      user,
      '10.0.0.5',
      query,
    );
  });
});

function expectPermission(methodName: string, permission: string) {
  const method = (
    MobileCoreController.prototype as unknown as Record<string, object>
  )[methodName];
  expect(Reflect.getMetadata(PERMISSIONS_KEY, method)).toEqual([permission]);
}

function expectNoStoreHeader(methodName: string) {
  const method = (
    MobileCoreController.prototype as unknown as Record<string, object>
  )[methodName];
  const headers = Reflect.getMetadata(HEADERS_METADATA, method);

  expect(headers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'Cache-Control',
        value: 'no-store',
      }),
    ]),
  );
}

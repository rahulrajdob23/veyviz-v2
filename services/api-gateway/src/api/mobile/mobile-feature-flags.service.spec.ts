import { MobileFeatureFlagsService } from './mobile-feature-flags.service';

describe('MobileFeatureFlagsService', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('keeps mobile API v1 disabled by default', () => {
    delete process.env.MOBILE_API_V1_ENABLED;
    const service = new MobileFeatureFlagsService();

    expect(service.isMobileApiEnabledForTenant('tenant-a')).toBe(false);
    expect(service.appConfig('tenant-a').featureFlags.mobileApiV1).toBe(false);
  });

  it('supports explicit tenant allowlists', () => {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'tenant-a, tenant-b';
    const service = new MobileFeatureFlagsService();

    expect(service.isMobileApiEnabledForTenant('tenant-a')).toBe(true);
    expect(service.isMobileApiEnabledForTenant('tenant-c')).toBe(false);
  });

  it('supports wildcard allowlists for non-production local runs', () => {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = '*';
    const service = new MobileFeatureFlagsService();

    expect(service.isMobileApiEnabledForTenant('tenant-any')).toBe(true);
  });
});


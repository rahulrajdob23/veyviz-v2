import { NotFoundException, type ExecutionContext } from '@nestjs/common';
import { MobileAvailabilityGuard } from './mobile-availability.guard';

function context(request: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('MobileAvailabilityGuard', () => {
  const original = {
    api: process.env.MOBILE_API_V1_ENABLED,
    tenants: process.env.MOBILE_API_V1_ALLOWED_TENANTS,
    stream: process.env.MOBILE_STREAM_TOKEN_ENABLED,
    exports: process.env.MOBILE_RECORDING_EXPORT_ENABLED,
    lpr: process.env.MOBILE_LNPR_ENABLED,
    push: process.env.MOBILE_PUSH_ENABLED,
  };

  afterEach(() => {
    process.env.MOBILE_API_V1_ENABLED = original.api;
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = original.tenants;
    process.env.MOBILE_STREAM_TOKEN_ENABLED = original.stream;
    process.env.MOBILE_RECORDING_EXPORT_ENABLED = original.exports;
    process.env.MOBILE_LNPR_ENABLED = original.lpr;
    process.env.MOBILE_PUSH_ENABLED = original.push;
  });

  function enableBase() {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'kgf,pukalakkatt';
  }

  it('fails closed when the API flag is absent', () => {
    delete process.env.MOBILE_API_V1_ENABLED;
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'kgf';
    const guard = new MobileAvailabilityGuard();

    expect(() =>
      guard.canActivate(
        context({ url: '/api/mobile/v1/cameras', user: { tenantId: 'kgf' } }),
      ),
    ).toThrow(NotFoundException);
  });

  it('fails closed when the tenant allowlist is empty or does not match', () => {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    const guard = new MobileAvailabilityGuard();

    for (const tenants of ['', 'pukalakkatt']) {
      process.env.MOBILE_API_V1_ALLOWED_TENANTS = tenants;
      expect(() =>
        guard.canActivate(
          context({ url: '/api/mobile/v1/cameras', user: { tenantId: 'kgf' } }),
        ),
      ).toThrow(NotFoundException);
    }
  });

  it('allows a base route only for an enabled allowlisted tenant', () => {
    enableBase();
    const guard = new MobileAvailabilityGuard();

    expect(
      guard.canActivate(
        context({ url: '/api/mobile/v1/cameras', user: { tenantId: 'KGF' } }),
      ),
    ).toBe(true);
  });

  it('resolves the public auth tenant from query or body', () => {
    enableBase();
    const guard = new MobileAvailabilityGuard();

    expect(
      guard.canActivate({
        ...context({}),
        switchToHttp: () => ({
          getRequest: () => ({
            url: '/api/mobile/v1/auth/config?tenantId=kgf',
            query: { tenantId: 'kgf' },
          }),
        }),
      } as ExecutionContext),
    ).toBe(true);
    expect(
      guard.canActivate(
        context({
          url: '/api/mobile/v1/auth/login',
          body: { tenantId: 'pukalakkatt' },
        }),
      ),
    ).toBe(true);
  });

  it.each([
    ['/api/mobile/v1/live/sessions', 'MOBILE_STREAM_TOKEN_ENABLED'],
    [
      '/api/mobile/v1/recordings/recording-1/exports',
      'MOBILE_RECORDING_EXPORT_ENABLED',
    ],
    [
      '/api/mobile/v1/recording-exports/job-1',
      'MOBILE_RECORDING_EXPORT_ENABLED',
    ],
    ['/api/mobile/v1/lpr/visits', 'MOBILE_LNPR_ENABLED'],
    ['/api/mobile/v1/devices', 'MOBILE_PUSH_ENABLED'],
  ])('requires its capability flag for %s', (url, flag) => {
    enableBase();
    const guard = new MobileAvailabilityGuard();
    const request = context({ url, user: { tenantId: 'kgf' } });

    delete process.env[flag];
    expect(() => guard.canActivate(request)).toThrow(NotFoundException);
    process.env[flag] = 'true';
    expect(guard.canActivate(request)).toBe(true);
  });
});

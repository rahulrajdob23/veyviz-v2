import 'reflect-metadata';

import { RequestMethod, UnauthorizedException } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

const originalWsTicketSecret = process.env.WS_TICKET_SECRET;
process.env.WS_TICKET_SECRET = originalWsTicketSecret ?? 'mobile-test-secret';

import { OidcGuard } from '../../auth/oidc.guard';
import { MobileAuthController } from './mobile-auth.controller';

type RequestLike = {
  method: string;
  url: string;
  path?: string;
  headers: Record<string, string>;
  user?: unknown;
};

function contextFor(request: RequestLike) {
  // Express always populates `req.path` (`parseurl(req).pathname`), so a fixture carrying only
  // `url` is a shape the wire never produces — and OidcGuard now refuses a request whose route it
  // cannot name. Derived here, in place, because the guard writes back to the request.
  if (typeof request.path !== 'string') {
    request.path = new URL(request.url, 'http://localhost').pathname;
  }
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as never;
}

function createGuard(payload: Record<string, unknown> = {}) {
  const revocations = { isRevoked: jest.fn().mockResolvedValue(false) };
  const audit = {
    recordAuditEvent: jest.fn().mockResolvedValue(undefined),
  };
  const verifier = {
    verifyAssertion: jest.fn().mockResolvedValue({
      ok: true,
      payload,
      protectedHeaderAlg: 'RS256',
    }),
  };
  return {
    guard: new OidcGuard(
      revocations as never,
      audit as never,
      verifier as never,
    ),
    verifier,
  };
}

describe('mobile auth security contract', () => {
  const originalClientId = process.env.KEYCLOAK_CLIENT_ID_API;
  const originalIssuer = process.env.KEYCLOAK_ISSUER;
  const originalJwksUrl = process.env.KEYCLOAK_JWKS_URL;
  const originalAllowedTenants = process.env.KEYCLOAK_ALLOWED_TENANTS;
  const originalBaseUrl = process.env.KEYCLOAK_BASE_URL;
  const originalMobileEnabled = process.env.MOBILE_API_V1_ENABLED;
  const originalMobileTenants = process.env.MOBILE_API_V1_ALLOWED_TENANTS;

  afterEach(() => {
    process.env.WS_TICKET_SECRET = originalWsTicketSecret;
    process.env.KEYCLOAK_CLIENT_ID_API = originalClientId;
    process.env.KEYCLOAK_ISSUER = originalIssuer;
    process.env.KEYCLOAK_JWKS_URL = originalJwksUrl;
    process.env.KEYCLOAK_ALLOWED_TENANTS = originalAllowedTenants;
    process.env.KEYCLOAK_BASE_URL = originalBaseUrl;
    process.env.MOBILE_API_V1_ENABLED = originalMobileEnabled;
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = originalMobileTenants;
    jest.clearAllMocks();
  });

  it('requires a bearer token for mobile reads and logout', async () => {
    const { guard, verifier } = createGuard();

    for (const url of ['/api/mobile/v1/me', '/api/mobile/v1/auth/logout']) {
      const request: RequestLike = { method: 'GET', url, headers: {} };
      await expect(
        guard.canActivate(contextFor(request)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }

    expect(verifier.verifyAssertion).not.toHaveBeenCalled();
  });

  it('keeps only exact mobile auth config/login/refresh paths public', async () => {
    const { guard } = createGuard();
    const publicPaths = [
      '/api/mobile/v1/auth/config?tenantId=demo',
      '/api/mobile/v1/auth/login',
      '/api/mobile/v1/auth/refresh',
    ];

    for (const url of publicPaths) {
      await expect(
        guard.canActivate(contextFor({ method: 'POST', url, headers: {} })),
      ).resolves.toBe(true);
    }

    for (const url of [
      '/api/mobile/v1/auth/config/extra',
      '/api/mobile/v1/auth/login/extra',
      '/api/mobile/v1/auth/logout',
    ]) {
      await expect(
        guard.canActivate(contextFor({ method: 'POST', url, headers: {} })),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    }
  });

  it('adds discovery on POST config and keeps native and PKCE login on POST login', () => {
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        MobileAuthController.prototype.discoverTenants,
      ),
    ).toBe('config');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        MobileAuthController.prototype.discoverTenants,
      ),
    ).toBe(RequestMethod.POST);
    expect(
      Reflect.getMetadata(PATH_METADATA, MobileAuthController.prototype.config),
    ).toBe('config');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        MobileAuthController.prototype.config,
      ),
    ).toBe(RequestMethod.GET);
    expect(
      Reflect.getMetadata(PATH_METADATA, MobileAuthController.prototype.login),
    ).toBe('login');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        MobileAuthController.prototype.login,
      ),
    ).toBe(RequestMethod.POST);
  });

  it('keeps pre-auth discovery default-off without requiring a tenant body', () => {
    const guards = Reflect.getMetadata(
      '__guards__',
      MobileAuthController.prototype.discoverTenants,
    ) as Array<{ canActivate(context: unknown): boolean }>;
    expect(guards).toHaveLength(1);

    process.env.MOBILE_API_V1_ENABLED = 'false';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'kgf';
    expect(() => guards[0].canActivate({})).toThrow('mobile_api_unavailable');

    process.env.MOBILE_API_V1_ENABLED = 'true';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = '';
    expect(guards[0].canActivate({})).toBe(true);
  });

  it('rejects query-token attempts even on otherwise public auth routes', async () => {
    const { guard } = createGuard();

    await expect(
      guard.canActivate(
        contextFor({
          method: 'GET',
          url: '/api/mobile/v1/auth/config?tenantId=demo&access_token=leak',
          headers: {},
        }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a verified bearer whose tenant claim crosses the issuer realm', async () => {
    process.env.KEYCLOAK_CLIENT_ID_API = 'hub-api';
    process.env.KEYCLOAK_ISSUER =
      'https://hub.example/keycloak/realms/tenant-a';
    process.env.KEYCLOAK_JWKS_URL =
      'http://keycloak:8080/keycloak/realms/tenant-a/protocol/openid-connect/certs';
    process.env.KEYCLOAK_BASE_URL = 'http://keycloak:8080/keycloak';
    process.env.KEYCLOAK_ALLOWED_TENANTS = 'tenant-a,tenant-b';

    const issuer = 'https://hub.example/keycloak/realms/tenant-b';
    const { guard } = createGuard({
      iss: issuer,
      aud: 'hub-api',
      sub: 'user-b',
      tenant_id: 'tenant-a',
    });
    const request: RequestLike = {
      method: 'GET',
      url: '/api/mobile/v1/me',
      headers: { authorization: 'Bearer verified-token' },
    };

    await expect(guard.canActivate(contextFor(request))).rejects.toMatchObject({
      name: 'ForbiddenException',
    });
  });

  /**
   * The warning rides `meta`, and `data` stays exactly the contract shape.
   *
   * Both halves matter. Put in `data`, "we could not search everything" becomes a discovery field
   * the phone has to parse — a wire change this lane does not own. Dropped entirely, an unreadable
   * control plane reads to the customer as "your workspace does not exist".
   */
  it('carries an incomplete discovery search in meta, never in the discovery data', async () => {
    const mobileAuth = {
      discoverTenants: jest.fn().mockResolvedValue({
        tenants: [{ tenantId: 'kgf', displayLabel: 'KGF Studio' }],
        warnings: ['catalog_unavailable'],
      }),
    };
    const controller = new MobileAuthController(mobileAuth as never);

    const response = await controller.discoverTenants(
      { email: 'alice@example.com' },
      { id: 'request-1' } as never,
    );

    expect(response.data).toEqual({
      tenants: [{ tenantId: 'kgf', displayLabel: 'KGF Studio' }],
    });
    expect(response.meta.warnings).toEqual(['catalog_unavailable']);
  });

  it('sends no warning when the discovery search was complete', async () => {
    const mobileAuth = {
      discoverTenants: jest.fn().mockResolvedValue({
        tenants: [{ tenantId: 'kgf', displayLabel: 'KGF Studio' }],
      }),
    };
    const controller = new MobileAuthController(mobileAuth as never);

    const response = await controller.discoverTenants(
      { email: 'alice@example.com' },
      { id: 'request-1' } as never,
    );

    expect(response.meta.warnings).toBeUndefined();
  });

  it('keeps mobile auth controller cache policy non-cacheable for sessions and logout', () => {
    for (const handler of [
      MobileAuthController.prototype.discoverTenants,
      MobileAuthController.prototype.login,
      MobileAuthController.prototype.refresh,
      MobileAuthController.prototype.logout,
    ]) {
      expect(Reflect.getMetadata('__headers__', handler)).toEqual([
        { name: 'Cache-Control', value: 'no-store' },
      ]);
    }
  });
});

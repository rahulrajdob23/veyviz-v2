import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  MobileV1AuthLoginSchema,
  MobileV1TenantDiscoverySchema,
  MobileV1TenantDiscoveryResponseSchema,
} from '@veyviz/contracts';
import { createMobileAuthRateLimitMiddleware } from '../../common/rate-limit.middleware';
import {
  TENANT_SERVING_LIFECYCLE_STATES,
  TENANT_STOPPED_LIFECYCLE_STATES,
  tenantState,
  type TenantStateVerdict,
} from '../../auth/tenant-state';
import { MobileAuthService } from './mobile-auth.service';

describe('MobileAuthService', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;
  const iam = {
    logoutOwnSessions: jest.fn(),
    createRevocation: jest.fn(),
    discoverTenantsByUserEmail: jest.fn(),
  };
  const jwtVerifier = {
    verifyAssertion: jest.fn(),
  };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      KEYCLOAK_ALLOWED_TENANTS: 'kgf,pukalakkatt',
      KEYCLOAK_BASE_URL: 'http://keycloak:8080/keycloak',
      KEYCLOAK_PUBLIC_BASE_URL: 'https://hub.veyviz.com/keycloak',
      MOBILE_OIDC_TOKEN_BASE_URL: 'https://id.veyviz.com/keycloak',
      MOBILE_OIDC_ALLOW_INSECURE_HTTP_FOR_DEVELOPMENT: 'false',
      MOBILE_OIDC_CLIENT_ID: 'hub-mobile',
      MOBILE_OIDC_REDIRECT_URIS: 'veyviz://auth/callback',
      MOBILE_API_V1_ALLOWED_TENANTS: 'kgf,pukalakkatt',
      TENANT_DISCOVERY_CONFIG_JSON: JSON.stringify({
        tenants: [
          { realm: 'kgf', displayName: 'KGF Studio' },
          { realm: 'pukalakkatt', displayName: 'Pukalakkatt Builders' },
          { realm: 'disabled', displayName: 'Disabled Tenant' },
        ],
      }),
    };
    iam.logoutOwnSessions.mockReset().mockResolvedValue({
      success: true,
      deletedSessionCount: 1,
      revokedSessionCount: 1,
    });
    iam.createRevocation.mockReset().mockResolvedValue({ created: true });
    iam.discoverTenantsByUserEmail.mockReset();
    jwtVerifier.verifyAssertion.mockReset();
    // A READABLE catalog that happens to name nobody, so the ordinary fixture is a healthy cell.
    // Left unstubbed it is an unreadable one — `withInternalToken` throws with no internal token
    // mounted — which is a control-plane OUTAGE, a distinct case the discovery tests below stub
    // for by hand. Every test here that is about labels or roles means the healthy cell.
    jest.spyOn(tenantState, 'catalogDiscoveryTenants').mockResolvedValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('normalizes discovery email and validates a strict native credential payload', () => {
    expect(
      MobileV1TenantDiscoverySchema.parse({ email: ' Alice@Example.COM ' }),
    ).toEqual({ email: 'alice@example.com' });
    const input = MobileV1AuthLoginSchema.parse({
      tenantId: 'kgf',
      email: ' Alice@Example.COM ',
      password: ' secret ',
      device: {
        deviceId: 'device-identifier-1234',
        platform: 'android',
        appVersion: '1.0.0',
      },
    });
    expect(input).toMatchObject({
      email: 'alice@example.com',
      password: ' secret ',
    });
    expect(
      MobileV1AuthLoginSchema.safeParse({
        tenantId: 'kgf',
        email: 'alice@example.com',
        operatorId: 'alice',
        password: 'secret',
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android',
          appVersion: '1.0.0',
        },
      }).success,
    ).toBe(false);
    expect(
      MobileV1AuthLoginSchema.safeParse({
        tenantId: 'kgf',
        operatorId: 'alice',
        password: 'x'.repeat(129),
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android',
          appVersion: '1.0.0',
        },
      }).success,
    ).toBe(false);
    expect(
      MobileV1AuthLoginSchema.safeParse({
        tenantId: 'kgf',
        operatorId: 'alice',
        password: 'secret',
        otp: '123456',
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android',
          appVersion: '1.0.0',
        },
      }).success,
    ).toBe(false);
  });

  it('discovers only exact IAM matches from enabled tenant candidates', async () => {
    iam.discoverTenantsByUserEmail.mockResolvedValue({
      status: 'multiple',
      tenants: [
        { realm: 'pukalakkatt', displayName: 'untrusted label' },
        { realm: 'disabled', displayName: 'Disabled Tenant' },
        { realm: 'rogue', displayName: 'Rogue Tenant' },
      ],
    });
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.discoverTenants({ email: 'shared@example.com' }),
    ).resolves.toEqual({
      tenants: [
        {
          tenantId: 'pukalakkatt',
          displayLabel: 'Pukalakkatt Builders',
        },
      ],
      warnings: ['discovery_incomplete'],
    });
    expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledWith(
      'shared@example.com',
      [
        { realm: 'kgf', displayName: 'KGF Studio' },
        { realm: 'pukalakkatt', displayName: 'Pukalakkatt Builders' },
      ],
      expect.any(Number),
    );
  });

  it('returns the role the owner supplies for a known address', async () => {
    // Exactly the shape KeycloakAdminService.discoverTenantsByUserEmail returns.
    iam.discoverTenantsByUserEmail.mockResolvedValue({
      status: 'single',
      tenant: {
        realm: 'kgf',
        displayName: 'untrusted label',
        role: 'Site Manager',
      },
    });
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.discoverTenants({ email: 'known@example.com' }),
    ).resolves.toEqual({
      tenants: [
        {
          tenantId: 'kgf',
          displayLabel: 'KGF Studio',
          role: 'Site Manager',
        },
      ],
    });
    expect(
      MobileV1TenantDiscoveryResponseSchema.safeParse({
        tenants: [
          {
            tenantId: 'kgf',
            displayLabel: 'KGF Studio',
            role: 'Site Manager',
          },
        ],
      }).success,
    ).toBe(true);
    // No owner on this pre-auth path holds a site count, so the contract has none.
    expect(
      MobileV1TenantDiscoveryResponseSchema.safeParse({
        tenants: [
          { tenantId: 'kgf', displayLabel: 'KGF Studio', siteCount: 3 },
        ],
      }).success,
    ).toBe(false);
  });

  it('omits the role rather than fabricating one when IAM cannot answer', async () => {
    iam.discoverTenantsByUserEmail.mockResolvedValue({
      status: 'multiple',
      tenants: [
        { realm: 'kgf', displayName: 'KGF Studio' },
        {
          realm: 'pukalakkatt',
          displayName: 'Pukalakkatt Builders',
          role: '   ',
        },
      ],
    });
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.discoverTenants({ email: 'unknown-role@example.com' }),
    ).resolves.toEqual({
      tenants: [
        { tenantId: 'kgf', displayLabel: 'KGF Studio' },
        { tenantId: 'pukalakkatt', displayLabel: 'Pukalakkatt Builders' },
      ],
    });
    // The response is returned without a schema parse, so the bound has to hold
    // in the service: an over-long or non-integer owner value never ships.
    expect(
      MobileV1TenantDiscoveryResponseSchema.safeParse({
        tenants: [
          {
            tenantId: 'kgf',
            displayLabel: 'KGF Studio',
            role: 'x'.repeat(61),
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('serves a repeated probe for the same address from a short-TTL cache', async () => {
    iam.discoverTenantsByUserEmail.mockResolvedValue({
      status: 'single',
      tenant: { realm: 'kgf', displayName: 'KGF Studio', role: 'viewer' },
    });
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    const first = await service.discoverTenants({ email: 'probe@example.com' });
    const second = await service.discoverTenants({
      email: 'probe@example.com',
    });

    expect(second).toEqual(first);
    expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(1);

    await service.discoverTenants({ email: 'other@example.com' });
    expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(2);
  });

  it('joins simultaneous probes for one address onto a single owner call', async () => {
    let release: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    iam.discoverTenantsByUserEmail.mockImplementation(async () => {
      await pending;
      return {
        status: 'single',
        tenant: { realm: 'kgf', displayName: 'KGF Studio', role: 'viewer' },
      };
    });
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    const probes = Promise.all([
      service.discoverTenants({ email: 'burst@example.com' }),
      service.discoverTenants({ email: 'burst@example.com' }),
      service.discoverTenants({ email: 'burst@example.com' }),
    ]);
    release(undefined);
    const [first, second, third] = await probes;

    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(1);
  });

  it('does not cache a degraded owner answer, so recovery is not hidden', async () => {
    iam.discoverTenantsByUserEmail.mockResolvedValue({
      status: 'none',
      degraded: true,
      reason: 'keycloak_user_lookup_error',
    });
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(service.discoverTenants({ email: 'degraded@example.com' })).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(service.discoverTenants({ email: 'degraded@example.com' })).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(2);
  });

  it('keeps the discovery endpoint inside the mobile auth rate-limit buckets', async () => {
    const consume = jest.fn().mockResolvedValue({
      allowed: true,
      limit: 10,
      remaining: 9,
      resetMs: 0,
    });
    const middleware = createMobileAuthRateLimitMiddleware({
      service: { consume },
    });
    const next = jest.fn();
    const res = { setHeader: jest.fn(), status: jest.fn(), json: jest.fn() };

    await middleware(
      {
        method: 'POST',
        path: '/api/mobile/v1/auth/config',
        body: { email: 'probe@example.com' },
        socket: { remoteAddress: '203.0.113.7' },
        headers: {},
      } as never,
      res as never,
      next,
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(consume.mock.calls.map(([input]) => input.scope)).toEqual([
      'mobile-auth:/api/mobile/v1/auth/config:ip',
      'mobile-auth:/api/mobile/v1/auth/config:tenant',
      'mobile-auth:/api/mobile/v1/auth/config:account',
    ]);
    expect(consume.mock.calls[0][0].limit).toBe(10);
  });

  it('warns and falls back to the realm id when no display name is configured', async () => {
    // Pins the production defect: the suite above passes only because it sets
    // TENANT_DISCOVERY_CONFIG_JSON, which the api-gateway pod is not given.
    delete process.env.TENANT_DISCOVERY_CONFIG_JSON;
    iam.discoverTenantsByUserEmail.mockResolvedValue({
      status: 'single',
      tenant: { realm: 'pukalakkatt' },
    });
    const service = new MobileAuthService(iam as never, jwtVerifier as never);
    const warn = jest
      .spyOn(service['logger'], 'warn')
      .mockImplementation(() => undefined);

    const response = await service.discoverTenants({
      email: 'shared@example.com',
    });

    expect(response).toEqual({
      tenants: [{ tenantId: 'pukalakkatt', displayLabel: 'pukalakkatt' }],
    });
    expect(response.tenants[0].displayLabel).toBe(response.tenants[0].tenantId);
    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(' ')).not.toContain(
      'shared@example.com',
    );
    warn.mockRestore();
  });

  it('reports IAM discovery outage as retryable service unavailability', async () => {
    iam.discoverTenantsByUserEmail.mockRejectedValue(
      new Error('admin credential detail'),
    );
    const service = new MobileAuthService(iam as never, jwtVerifier as never);
    await expect(
      service.discoverTenants({ email: 'missing@example.com' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('keeps native credentials disabled by default', async () => {
    global.fetch = jest.fn() as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);
    await expect(
      service.loginWithCredentials({
        tenantId: 'kgf',
        email: 'alice@example.com',
        password: 'secret',
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android',
          appVersion: '1.0.0',
        },
      }),
    ).rejects.toMatchObject({ message: 'mobile authentication unavailable' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('uses the tenant-scoped confidential client and preserves the password bytes', async () => {
    process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED = 'true';
    process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS = 'kgf';
    process.env.MOBILE_OIDC_NATIVE_CLIENT_ID = 'hub-mobile-native-direct';
    process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'broker-secret';
    jwtVerifier.verifyAssertion.mockResolvedValue({
      ok: true,
      protectedHeaderAlg: 'RS256',
      payload: {
        iss: 'https://hub.veyviz.com/keycloak/realms/kgf',
        tenant_id: 'kgf',
        sid: 'session-native',
        sub: 'user-native',
        aud: ['hub-api'],
        azp: 'hub-mobile-native-direct',
      },
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'signed.jwt.value',
        refresh_token: 'refresh-token-value',
      }),
    }) as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);
    const input = MobileV1AuthLoginSchema.parse({
      tenantId: 'kgf',
      email: 'Alice@Example.COM',
      password: ' secret ',
      device: {
        deviceId: 'device-identifier-1234',
        platform: 'android',
        appVersion: '1.0.0',
      },
    });
    if ('code' in input) throw new Error('expected native credential input');

    await expect(service.loginWithCredentials(input)).resolves.toMatchObject({
      tenantId: 'kgf',
      sessionId: 'session-native',
      authMode: 'native-credential',
    });
    const request = (global.fetch as jest.Mock).mock.calls[0][1];
    const body = new URLSearchParams(String(request.body));
    expect(body.get('grant_type')).toBe('password');
    expect(body.get('client_id')).toBe('hub-mobile-native-direct');
    expect(body.get('client_secret')).toBe('broker-secret');
    expect(body.get('username')).toBe('alice@example.com');
    expect(body.get('password')).toBe(' secret ');
    expect(jwtVerifier.verifyAssertion).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: 'hub-api',
        expectedTokenUse: 'access',
      }),
    );
  });

  it('uses the confidential client and dedicated tenant allowlist for native refresh', async () => {
    process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED = 'true';
    process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS = 'kgf';
    process.env.MOBILE_OIDC_NATIVE_CLIENT_ID = 'hub-mobile-native-direct';
    process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'broker-secret';
    jwtVerifier.verifyAssertion.mockResolvedValue({
      ok: true,
      protectedHeaderAlg: 'RS256',
      payload: {
        iss: 'https://hub.veyviz.com/keycloak/realms/kgf',
        tenant_id: 'kgf',
        sid: 'session-native',
        sub: 'user-native',
        aud: ['hub-api'],
        azp: 'hub-mobile-native-direct',
      },
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'signed.jwt.value',
        refresh_token: 'rotated-refresh-token',
      }),
    }) as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.refresh({
        tenantId: 'kgf',
        refreshToken: 'refresh-token-value',
        sessionId: 'session-native',
        deviceId: 'device-identifier-1234',
        authMode: 'native-credential',
      }),
    ).resolves.toMatchObject({
      tenantId: 'kgf',
      authMode: 'native-credential',
      refreshToken: 'rotated-refresh-token',
    });
    const request = (global.fetch as jest.Mock).mock.calls[0][1];
    const body = new URLSearchParams(String(request.body));
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('client_id')).toBe('hub-mobile-native-direct');
    expect(body.get('client_secret')).toBe('broker-secret');
  });

  it('rejects native refresh outside its tenant allowlist before contacting identity', async () => {
    process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED = 'true';
    process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS = 'kgf';
    process.env.MOBILE_OIDC_NATIVE_CLIENT_ID = 'hub-mobile-native-direct';
    global.fetch = jest.fn() as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.refresh({
        tenantId: 'pukalakkatt',
        refreshToken: 'refresh-token-value',
        sessionId: 'session-native',
        deviceId: 'device-identifier-1234',
        authMode: 'native-credential',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('requires the confidential-client secret file outside tests', async () => {
    process.env.NODE_ENV = 'production';
    process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED = 'true';
    process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS = 'kgf';
    process.env.MOBILE_OIDC_NATIVE_CLIENT_ID = 'hub-mobile-native-direct';
    process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'must-not-be-used';
    delete process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET_FILE;
    global.fetch = jest.fn() as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.loginWithCredentials({
        tenantId: 'kgf',
        email: 'alice@example.com',
        password: 'secret',
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android',
          appVersion: '1.0.0',
        },
      }),
    ).rejects.toMatchObject({ message: 'mobile identity service unavailable' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('returns a generic failure and never logs the account, password, or client secret', async () => {
    process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED = 'true';
    process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS = 'kgf';
    process.env.MOBILE_OIDC_NATIVE_CLIENT_ID = 'hub-mobile-native-direct';
    process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'broker-secret';
    global.fetch = jest.fn().mockResolvedValue({ ok: false }) as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);
    const logger = { log: jest.fn(), warn: jest.fn() };
    Object.defineProperty(service, 'logger', { value: logger });

    await expect(
      service.loginWithCredentials({
        tenantId: 'kgf',
        email: 'sensitive@example.com',
        password: 'never-log-this-password',
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android',
          appVersion: '1.0.0',
        },
      }),
    ).rejects.toMatchObject({ message: 'mobile authentication failed' });
    const auditText = JSON.stringify([
      ...logger.log.mock.calls,
      ...logger.warn.mock.calls,
    ]);
    expect(auditText).not.toContain('sensitive@example.com');
    expect(auditText).not.toContain('never-log-this-password');
    expect(auditText).not.toContain('broker-secret');
  });

  describe('token endpoint failure classification', () => {
    const device = {
      deviceId: 'device-identifier-1234',
      platform: 'android' as const,
      appVersion: '1.0.0',
    };
    const requests = {
      code: (service: MobileAuthService) =>
        service.exchangeCode({
          tenantId: 'kgf',
          code: 'authorization-code',
          codeVerifier: 'a'.repeat(43),
          nonce: 'n'.repeat(32),
          redirectUri: 'veyviz://auth/callback',
          device,
        }),
      credentials: (service: MobileAuthService) =>
        service.login({
          tenantId: 'kgf',
          email: 'sensitive@example.com',
          password: 'never-log-this-password',
          device,
        }),
      refresh: (service: MobileAuthService) =>
        service.refresh({
          tenantId: 'kgf',
          refreshToken: 'refresh-token-value',
          sessionId: 'session-1',
          deviceId: device.deviceId,
          authMode: 'native-credential',
        }),
    };

    beforeEach(() => {
      process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED = 'true';
      process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS = 'kgf';
      process.env.MOBILE_OIDC_NATIVE_CLIENT_ID = 'hub-mobile-native-direct';
      process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'broker-secret';
      jest.spyOn(tenantState, 'verdictFor').mockResolvedValue({
        decision: 'serve',
        lifecycleState: 'ACTIVE',
        reason: 'ACTIVE',
      });
    });

    describe.each(Object.entries(requests))('%s', (_mode, request) => {
      it.each([
        [401, '{"error":"invalid_client","error_description":"broker-secret"}', 503],
        [400, '{"error":"unauthorized_client","error_description":"sensitive@example.com"}', 503],
        [400, '{"error":"invalid_grant","error_description":"never-log-this-password"}', 401],
        [401, '{"error":"invalid_grant"}', 401],
        [400, '{"error":"invalid_request"}', 401],
        [400, '{"error_description":"invalid_client"}', 401],
        [400, '{"error":{"invalid_client":true}}', 401],
        [400, 'not-json', 401],
        [400, 'null', 401],
        [429, '{"error":"invalid_grant"}', 503],
        [429, 'not-json', 503],
        [500, '{"error":"invalid_grant"}', 503],
        [503, 'not-json', 503],
        [200, 'not-json', 503],
        [200, 'null', 503],
      ])('maps HTTP %s body %s to %s safely', async (status, body, expectedStatus) => {
        global.fetch = jest.fn().mockResolvedValue(
          new Response(body as string, { status: status as number }),
        ) as typeof fetch;
        const service = new MobileAuthService(iam as never, jwtVerifier as never);
        const logger = { log: jest.fn(), warn: jest.fn() };
        Object.defineProperty(service, 'logger', { value: logger });

        await expect(request(service)).rejects.toMatchObject({
          status: expectedStatus,
          message:
            status === 200
              ? body === 'null'
                ? 'mobile identity response incomplete'
                : 'mobile identity response invalid'
              : expectedStatus === 503
                ? 'mobile identity service unavailable'
                : 'mobile authentication failed',
        });
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(jwtVerifier.verifyAssertion).not.toHaveBeenCalled();
        expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(
          /sensitive@example\.com|never-log-this-password|broker-secret|refresh-token-value/,
        );
      });
    });
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('exchanges an authorization code only with the fixed tenant token endpoint', async () => {
    const accessToken = 'signed.jwt.value';
    jwtVerifier.verifyAssertion.mockResolvedValue({
      ok: true,
      protectedHeaderAlg: 'RS256',
      payload: {
        iss: 'https://hub.veyviz.com/keycloak/realms/kgf',
        tenant_id: 'kgf',
        sid: 'session-1',
        sub: 'user-1',
        aud: ['hub-api'],
        azp: 'hub-mobile',
        scope: 'openid profile',
        nonce: 'n'.repeat(32),
      },
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: accessToken,
        id_token: 'signed.id.token',
        refresh_token: 'refresh-token-value',
        expires_in: 300,
        refresh_expires_in: 3600,
      }),
    }) as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    const result = await service.exchangeCode({
      tenantId: 'kgf',
      code: 'authorization-code',
      codeVerifier: 'a'.repeat(43),
      nonce: 'n'.repeat(32),
      redirectUri: 'veyviz://auth/callback',
      device: {
        deviceId: 'device-identifier-1234',
        platform: 'android',
        appVersion: '1.0.0',
      },
    });

    expect(global.fetch).toHaveBeenCalledWith(
      'https://id.veyviz.com/keycloak/realms/kgf/protocol/openid-connect/token',
      expect.objectContaining({ method: 'POST', cache: 'no-store' }),
    );
    const request = (global.fetch as jest.Mock).mock.calls[0][1];
    expect(String(request.body)).toContain('client_id=hub-mobile');
    expect(String(request.body)).not.toContain('client_secret');
    expect(jwtVerifier.verifyAssertion).toHaveBeenCalledWith({
      token: accessToken,
      issuer: 'https://hub.veyviz.com/keycloak/realms/kgf',
      audience: 'hub-api',
      jwksUrl:
        'https://hub.veyviz.com/keycloak/realms/kgf/protocol/openid-connect/certs',
      allowedAlgorithms: ['RS256'],
      expectedTokenUse: 'access',
    });
    expect(result).toMatchObject({
      tenantId: 'kgf',
      principalId: 'user-1',
      sessionId: 'session-1',
      deviceId: 'device-identifier-1234',
    });
  });

  it('rejects a plaintext token endpoint before sending credentials', async () => {
    process.env.MOBILE_OIDC_TOKEN_BASE_URL = 'http://keycloak:8080/keycloak';
    global.fetch = jest.fn() as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.exchangeCode({
        tenantId: 'kgf',
        code: 'authorization-code',
        codeVerifier: 'a'.repeat(43),
        nonce: 'n'.repeat(32),
        redirectUri: 'veyviz://auth/callback',
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android',
          appVersion: '1.0.0',
        },
      }),
    ).rejects.toMatchObject({ message: 'mobile identity service unavailable' });

    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('does not permit the development HTTP exception in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.MOBILE_OIDC_TOKEN_BASE_URL = 'http://keycloak:8080/keycloak';
    process.env.MOBILE_OIDC_ALLOW_INSECURE_HTTP_FOR_DEVELOPMENT = 'true';
    global.fetch = jest.fn() as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.refresh({
        tenantId: 'kgf',
        refreshToken: 'refresh-token-value',
        sessionId: 'session-1',
        deviceId: 'device-identifier-1234',
      }),
    ).rejects.toMatchObject({ message: 'mobile identity service unavailable' });

    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('allows an explicitly opted-in plaintext endpoint only in development', async () => {
    process.env.NODE_ENV = 'development';
    process.env.MOBILE_OIDC_TOKEN_BASE_URL = 'http://keycloak:8080/keycloak';
    process.env.MOBILE_OIDC_ALLOW_INSECURE_HTTP_FOR_DEVELOPMENT = 'true';
    jwtVerifier.verifyAssertion.mockResolvedValue({
      ok: true,
      protectedHeaderAlg: 'RS256',
      payload: {
        iss: 'https://hub.veyviz.com/keycloak/realms/kgf',
        tenant_id: 'kgf',
        sid: 'session-1',
        sub: 'user-1',
        aud: ['hub-api'],
        azp: 'hub-mobile',
      },
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'signed.jwt.value',
        refresh_token: 'refresh-token-value',
      }),
    }) as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.refresh({
        tenantId: 'kgf',
        refreshToken: 'refresh-token-value',
        sessionId: 'session-1',
        deviceId: 'device-identifier-1234',
      }),
    ).resolves.toMatchObject({ sessionId: 'session-1' });

    expect(global.fetch).toHaveBeenCalledWith(
      'http://keycloak:8080/keycloak/realms/kgf/protocol/openid-connect/token',
      expect.objectContaining({ method: 'POST', cache: 'no-store' }),
    );
  });

  it('rejects an unknown tenant and an unregistered redirect URI', async () => {
    const service = new MobileAuthService(iam as never, jwtVerifier as never);
    await expect(
      service.exchangeCode({
        tenantId: 'other',
        code: 'authorization-code',
        codeVerifier: 'a'.repeat(43),
        nonce: 'n'.repeat(32),
        redirectUri: 'veyviz://auth/callback',
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android',
          appVersion: '1.0.0',
        },
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      service.exchangeCode({
        tenantId: 'kgf',
        code: 'authorization-code',
        codeVerifier: 'a'.repeat(43),
        nonce: 'n'.repeat(32),
        redirectUri: 'evil://auth/callback',
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android',
          appVersion: '1.0.0',
        },
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects a token issued for a different client or API audience', async () => {
    jwtVerifier.verifyAssertion.mockResolvedValue({
      ok: true,
      protectedHeaderAlg: 'RS256',
      payload: {
        iss: 'https://hub.veyviz.com/keycloak/realms/kgf',
        tenant_id: 'kgf',
        sid: 'session-1',
        sub: 'user-1',
        aud: ['other-api'],
        azp: 'hub-web',
        scope: 'openid profile',
        nonce: 'n'.repeat(32),
      },
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'signed.jwt.value',
        id_token: 'signed.id.token',
        refresh_token: 'refresh-token-value',
      }),
    }) as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.exchangeCode({
        tenantId: 'kgf',
        code: 'authorization-code',
        codeVerifier: 'a'.repeat(43),
        nonce: 'n'.repeat(32),
        redirectUri: 'veyviz://auth/callback',
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android',
          appVersion: '1.0.0',
        },
      }),
    ).rejects.toMatchObject({ message: 'mobile authentication failed' });
  });

  it('rejects a token whose signature cannot be verified', async () => {
    jwtVerifier.verifyAssertion.mockResolvedValue({
      ok: false,
      reason: 'unsigned_token',
      detail: 'unsigned JWT assertions are rejected',
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        access_token: 'unsigned.jwt.value',
        id_token: 'unsigned.id.value',
        refresh_token: 'refresh-token-value',
      }),
    }) as typeof fetch;
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.exchangeCode({
        tenantId: 'kgf',
        code: 'authorization-code',
        codeVerifier: 'a'.repeat(43),
        nonce: 'n'.repeat(32),
        redirectUri: 'veyviz://auth/callback',
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android',
          appVersion: '1.0.0',
        },
      }),
    ).rejects.toMatchObject({ message: 'mobile authentication failed' });
  });

  it('fails closed when IAM cannot confirm session termination', async () => {
    iam.logoutOwnSessions.mockResolvedValueOnce({
      success: false,
      degraded: true,
    });
    const service = new MobileAuthService(iam as never, jwtVerifier as never);

    await expect(
      service.logout(
        { mode: 'all' },
        {
          sub: 'user-1',
          tenantId: 'kgf',
          roles: ['viewer'],
          permissions: [],
          sid: 'bearer-session',
          jti: 'token-1',
          raw: {},
        },
      ),
    ).rejects.toMatchObject({
      message: 'mobile session termination incomplete',
    });
    expect(iam.createRevocation).not.toHaveBeenCalled();
    expect(iam.logoutOwnSessions).toHaveBeenCalledWith(
      'kgf',
      'user-1',
      'all',
      'bearer-session',
    );
  });

  it('delegates exact revocation ownership to IAM and returns counts only', async () => {
    const service = new MobileAuthService(iam as never, jwtVerifier as never);
    const result = await service.logout(
      { mode: 'all' },
      {
        sub: 'user-1',
        tenantId: 'kgf',
        roles: ['viewer'],
        permissions: [],
        sid: 'session-1',
        jti: 'token-1',
        raw: {},
      },
    );

    expect(iam.logoutOwnSessions).toHaveBeenCalledWith(
      'kgf',
      'user-1',
      'all',
      'session-1',
    );
    expect(result).toEqual({
      success: true,
      deletedSessionCount: 1,
      revokedSessionCount: 1,
    });
    expect(iam.createRevocation).not.toHaveBeenCalled();
  });

  /**
   * THE DOOR THAT REFUSED A CUSTOMER THE OPERATOR CONSOLE HAD ALREADY ACTIVATED.
   *
   * `KEYCLOAK_ALLOWED_TENANTS` is a four-name list Helm renders once per deploy. Every case here
   * uses a realm that is NOT in the fixture's `'kgf,pukalakkatt'`, so each one fails on the build
   * that shipped: the phone was told `mobile tenant is not enabled` for a workspace whose Keycloak
   * realm existed, whose catalog entry said `ACTIVE`, and whose people could sign in on the web.
   */
  describe('a realm the deploy never named but the catalog publishes', () => {
    const CATALOG_REALM = 'manga';
    const active: TenantStateVerdict = {
      decision: 'serve',
      lifecycleState: 'ACTIVE',
      reason: 'ACTIVE',
    };
    const suspended: TenantStateVerdict = {
      decision: 'stop',
      lifecycleState: 'SUSPENDED',
      reason: 'SUSPENDED',
    };
    const unreadable: TenantStateVerdict = {
      decision: 'unresolved',
      reason: 'catalog_unavailable',
    };
    const nativeInput = {
      tenantId: CATALOG_REALM,
      email: 'alice@example.com',
      password: 'secret',
      device: {
        deviceId: 'device-identifier-1234',
        platform: 'android' as const,
        appVersion: '1.0.0',
      },
    };

    function enableNativeCredentialsForPilotOnly() {
      process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED = 'true';
      // AUTH-001's per-tenant allowlist naming ONLY the pilot studio — never this catalog customer.
      process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS = 'kgf';
      process.env.MOBILE_OIDC_NATIVE_CLIENT_ID = 'hub-mobile-native-direct';
      process.env.MOBILE_OIDC_NATIVE_CLIENT_SECRET = 'broker-secret';
    }

    let verdict: jest.SpyInstance;
    let realms: jest.SpyInstance;

    beforeEach(() => {
      verdict = jest.spyOn(tenantState, 'verdictFor');
      realms = jest.spyOn(tenantState, 'catalogRealms');
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('is admitted at the mobile config door', async () => {
      verdict.mockResolvedValue(active);
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      await expect(service.config(CATALOG_REALM)).resolves.toMatchObject({
        tenantId: CATALOG_REALM,
        issuer: `https://hub.veyviz.com/keycloak/realms/${CATALOG_REALM}`,
      });
    });

    it('is admitted at the session doors, which the env list alone refused', async () => {
      verdict.mockResolvedValue(active);
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => 'invalid_grant',
      }) as unknown as typeof fetch;
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      // The refusal is now Keycloak's, on the credential — NOT this pod's, on the realm. That
      // difference is the whole fix, so it is asserted as "not Forbidden" plus a reached token
      // request rather than as a successful sign-in, which would need a live realm.
      await expect(
        service.refresh({
          tenantId: CATALOG_REALM,
          refreshToken: 'refresh-token-value',
          sessionId: 'session-1',
          deviceId: 'device-identifier-1234',
        }),
      ).rejects.not.toBeInstanceOf(ForbiddenException);
      expect(global.fetch).toHaveBeenCalledWith(
        `https://id.veyviz.com/keycloak/realms/${CATALOG_REALM}/protocol/openid-connect/token`,
        expect.objectContaining({ method: 'POST' }),
      );
    });

    it('is refused, and told WHY, when the catalog says the customer is suspended', async () => {
      verdict.mockResolvedValue(suspended);
      global.fetch = jest.fn() as unknown as typeof fetch;
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      // The reason this door keys on lifecycle PRESENCE and not on the ACTIVE-only discovery
      // roster. Keyed on ACTIVE, a suspended customer would be told "mobile tenant is not enabled"
      // — a sentence about the product that reads as our misconfiguration. Admitting them here
      // hands the refusal to the suspension check, which names the real reason.
      await expect(
        service.refresh({
          tenantId: CATALOG_REALM,
          refreshToken: 'refresh-token-value',
          sessionId: 'session-1',
          deviceId: 'device-identifier-1234',
        }),
      ).rejects.toMatchObject({
        response: { code: 'tenant_suspended' },
      });
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('is refused when the catalog cannot be read, so an outage cannot open this door', async () => {
      verdict.mockResolvedValue(unreadable);
      global.fetch = jest.fn() as unknown as typeof fetch;
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      await expect(service.config(CATALOG_REALM)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      // A cold pod, an unreachable tenancy and a malformed document all land here: `verdictFor`
      // carries `lifecycleState` only when a snapshot exists AND names the realm.
      await expect(
        service.refresh({
          tenantId: CATALOG_REALM,
          refreshToken: 'refresh-token-value',
          sessionId: 'session-1',
          deviceId: 'device-identifier-1234',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('is refused on an unsafe realm name however active the catalog claims it is', async () => {
      verdict.mockResolvedValue(active);
      global.fetch = jest.fn() as unknown as typeof fetch;
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      // `lifecycle` is a raw string map — `readLifecycleMap` validates the VALUES, not the KEYS —
      // so an unsafe realm published upstream must not become a path segment in the Keycloak URL
      // this pod builds. The wire schemas pin `tenantId` to the same charset; this is the brace
      // behind that belt, and it is checked BEFORE the catalog is consulted at all.
      await expect(service.config('../master')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(verdict).not.toHaveBeenCalled();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    /**
     * WALL 4, AND THE HALF OF AUTH-001 THE OWNER SUPERSEDED.
     *
     * This block used to assert the opposite — "never lets the catalog widen the AUTH-001
     * native-credential controls" — and that was the right reading of AUTH-001 until 2026-08-19,
     * when the owner ruled: "THE phone app MUST switch on automatically for every ACTIVE customer."
     * The per-tenant allowlist was written for a two-studio pilot and had become a manual config
     * edit standing between every new customer and their phone. The GLOBAL kill switch is what
     * survives, and the last case here is what proves it survived.
     */
    it('opens the in-app credential form for a catalog customer with no allowlist edit', async () => {
      verdict.mockResolvedValue(active);
      realms.mockResolvedValue([CATALOG_REALM]);
      enableNativeCredentialsForPilotOnly();
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => 'invalid_grant',
      }) as unknown as typeof fetch;
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      // The refusal is Keycloak's, on the credential — NOT this pod's, on the realm. Asserted the
      // same way as the session-door case above rather than as a successful sign-in, which would
      // need a live realm.
      await expect(
        service.loginWithCredentials(nativeInput),
      ).rejects.not.toBeInstanceOf(ForbiddenException);
      expect(global.fetch).toHaveBeenCalledWith(
        `https://id.veyviz.com/keycloak/realms/${CATALOG_REALM}/protocol/openid-connect/token`,
        expect.objectContaining({ method: 'POST' }),
      );
    });

    it('refuses the credential form when the catalog cannot be read', async () => {
      verdict.mockResolvedValue(active);
      realms.mockResolvedValue(undefined);
      enableNativeCredentialsForPilotOnly();
      global.fetch = jest.fn() as unknown as typeof fetch;
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      // The two spies are independent here ON PURPOSE — in the pod both read one snapshot, and
      // separating them is what isolates wall 4's own fail-closed rule from wall 2's. A
      // control-plane outage must leave exactly the env-list behaviour, with no password sent.
      await expect(
        service.loginWithCredentials(nativeInput),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('still fails closed on the AUTH-001 GLOBAL kill switch, catalog customer or not', async () => {
      verdict.mockResolvedValue(active);
      realms.mockResolvedValue([CATALOG_REALM]);
      enableNativeCredentialsForPilotOnly();
      // The emergency stop the owner's decision explicitly keeps. Everything else about this
      // customer says yes; this one switch must still refuse every tenant on the cell.
      process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED = 'false';
      global.fetch = jest.fn() as unknown as typeof fetch;
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      await expect(
        service.loginWithCredentials(nativeInput),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(
        service.refresh({
          tenantId: CATALOG_REALM,
          refreshToken: 'refresh-token-value',
          sessionId: 'session-1',
          deviceId: 'device-identifier-1234',
          authMode: 'native-credential',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    /**
     * THE ORACLE THE PREVIOUS LANE RECORDED, CLOSED AT EVERY DOOR RATHER THAN AT ONE.
     *
     * `GET /auth/config` is the one unauthenticated door of the four and answers
     * `Cache-Control: public, max-age=60`. The moment wall 1 admits catalog realms, a 200 here for
     * a realm mid-deletion and a 404 for a name the catalog does not carry is a probe for which
     * customers exist and which are being erased. Closing it at `config` alone left it open by
     * CORRELATION: 404 at `config` beside 403 `tenant_suspended` at `exchange` — reachable with a
     * junk code and no credential — says the same thing in two answers instead of one.
     *
     * DRIVEN OFF THE TWO EXPORTED PARTITIONS, because a single-state case is a partial control: the
     * previous shape of this block stayed GREEN when `PURGING` and `DELETED` were added to the
     * service's exception set. `tenant-state.spec.ts` already proves these two arrays cover
     * `TENANT_LIFECYCLE_STATES` exactly, so a seventeenth state upstream lands in one of the loops
     * below and has to be answered rather than silently skipped.
     *
     * THE SUSPENSION PAIR IS WRITTEN OUT HERE RATHER THAN IMPORTED FROM THE SERVICE, deliberately.
     * Importing it would let a widened exception set move the expectation along with the code and
     * agree with itself — the exact survivor this table exists to redden.
     */
    describe('every stopped state answers one way at every door', () => {
      const SUSPENSION_PAIR: readonly string[] = ['SUSPENDING', 'SUSPENDED'];
      const deletionChain = TENANT_STOPPED_LIFECYCLE_STATES.filter(
        (state) => !SUSPENSION_PAIR.includes(state),
      );
      const stopAt = (state: string): TenantStateVerdict => ({
        decision: 'stop',
        lifecycleState: state as TenantStateVerdict['lifecycleState'],
        reason: state,
      });
      const junkExchange = {
        tenantId: CATALOG_REALM,
        code: 'authorization-code',
        codeVerifier: 'a'.repeat(43),
        nonce: 'n'.repeat(32),
        redirectUri: 'veyviz://auth/callback',
        device: {
          deviceId: 'device-identifier-1234',
          platform: 'android' as const,
          appVersion: '1.0.0',
        },
      };

      it.each(deletionChain)(
        '%s is the guard own 404 at BOTH config and the token doors',
        async (state) => {
          verdict.mockResolvedValue(stopAt(state));
          // So the in-app credential door reaches the choke point rather than stopping at wall 4 —
          // it is the door the product app actually posts to, and a phone holding a guessed realm
          // name plus any password is exactly the caller this refusal is for.
          realms.mockResolvedValue([CATALOG_REALM]);
          enableNativeCredentialsForPilotOnly();
          global.fetch = jest.fn() as unknown as typeof fetch;
          const service = new MobileAuthService(
            iam as never,
            jwtVerifier as never,
          );

          // The SAME status and the SAME message wall 1 gives a realm it has never heard of. A 403,
          // a different message, or a different answer at one of the two doors restores the oracle
          // in another form — correlating two doors is all it ever took.
          const refusal = {
            status: 404,
            response: { message: 'mobile_api_unavailable' },
          };
          await expect(service.config(CATALOG_REALM)).rejects.toMatchObject(
            refusal,
          );
          await expect(
            service.exchangeCode(junkExchange),
          ).rejects.toMatchObject(refusal);
          await expect(
            service.loginWithCredentials(nativeInput),
          ).rejects.toMatchObject(refusal);
          expect(global.fetch).not.toHaveBeenCalled();
        },
      );

      it.each(SUSPENSION_PAIR)(
        '%s keeps its sign-in screen and the honest 403 the app branches on',
        async (state) => {
          verdict.mockResolvedValue(stopAt(state));
          global.fetch = jest.fn() as unknown as typeof fetch;
          const service = new MobileAuthService(
            iam as never,
            jwtVerifier as never,
          );

          // Refusing config here would replace a clear "this workspace is suspended" at sign-in
          // with an app that cannot start — `requestToken`'s own argument for leaving it served.
          await expect(service.config(CATALOG_REALM)).resolves.toMatchObject({
            tenantId: CATALOG_REALM,
          });
          await expect(
            service.exchangeCode(junkExchange),
          ).rejects.toMatchObject({
            status: 403,
            response: { code: 'tenant_suspended' },
          });
          expect(global.fetch).not.toHaveBeenCalled();
        },
      );

      it.each(TENANT_SERVING_LIFECYCLE_STATES)(
        '%s is served a sign-in configuration',
        async (state) => {
          verdict.mockResolvedValue({
            decision: 'serve',
            lifecycleState: state,
            reason: state,
          });
          const service = new MobileAuthService(
            iam as never,
            jwtVerifier as never,
          );

          await expect(service.config(CATALOG_REALM)).resolves.toMatchObject({
            tenantId: CATALOG_REALM,
          });
        },
      );
    });

    it('takes ONE catalog decision per config request, not one per check', async () => {
      verdict.mockResolvedValue(active);
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      await service.config(CATALOG_REALM);

      // `veyviz_api_tenant_state_decisions_total` increments once per `verdictFor`, so admitting
      // the realm and then judging its state through two reads double-counted every catalog
      // customer at the one endpoint a phone polls.
      expect(verdict).toHaveBeenCalledTimes(1);
    });

    it('offers a catalog customer in the phone workspace picker, under their real name', async () => {
      jest
        .spyOn(tenantState, 'catalogDiscoveryTenants')
        .mockResolvedValue([
          { realm: CATALOG_REALM, displayName: 'Manga Retail' },
        ]);
      iam.discoverTenantsByUserEmail.mockResolvedValue({
        status: 'single',
        tenant: { realm: CATALOG_REALM },
      });
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      await expect(
        service.discoverTenants({ email: 'alice@example.com' }),
      ).resolves.toEqual({
        tenants: [{ tenantId: CATALOG_REALM, displayLabel: 'Manga Retail' }],
      });
      // The deploy realms first and unchanged, the catalog customer appended — and named by the
      // catalog rather than shown their realm id, which is what the roster carries a display name
      // for.
      expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledWith(
        'alice@example.com',
        [
          { realm: 'kgf', displayName: 'KGF Studio' },
          { realm: 'pukalakkatt', displayName: 'Pukalakkatt Builders' },
          { realm: CATALOG_REALM, displayName: 'Manga Retail' },
        ],
      expect.any(Number),
      );
    });

    /**
     * "COULD NOT CHECK" BECAME "NO SUCH WORKSPACE" IN THE PHONE'S PICKER.
     *
     * Measured before this: a catalog customer, a healthy cell, only the discovery surface
     * unreadable — and the phone was handed `{"tenants":[]}`. The env list alone had decided, and
     * nothing in the answer said a surface had been skipped, so a customer whose workspace exists
     * was told it does not and had nothing to retry past.
     */
    it('says it could not search everything rather than answering an empty list', async () => {
      jest
        .spyOn(tenantState, 'catalogDiscoveryTenants')
        .mockResolvedValue(undefined);
      iam.discoverTenantsByUserEmail.mockResolvedValue({
        status: 'single',
        tenant: { realm: 'kgf' },
      });
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      // The env realms are still offered — an unreadable catalog must not cost a phone the
      // workspaces this deploy names — and the warning is what makes the gap visible.
      await expect(
        service.discoverTenants({ email: 'alice@example.com' }),
      ).resolves.toEqual({
        tenants: [{ tenantId: 'kgf', displayLabel: 'KGF Studio' }],
        warnings: ['catalog_unavailable', 'discovery_incomplete'],
      });
    });

    it('warns even when the incomplete search found nobody at all', async () => {
      // The empty-candidate early return is a second exit, and it is the one a cell with no env
      // realms takes — where "we could not look" and "there is nobody" are hardest to tell apart.
      process.env.MOBILE_API_V1_ALLOWED_TENANTS = '';
      jest
        .spyOn(tenantState, 'catalogDiscoveryTenants')
        .mockResolvedValue(undefined);
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      await expect(
        service.discoverTenants({ email: 'alice@example.com' }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(iam.discoverTenantsByUserEmail).not.toHaveBeenCalled();
    });

    it('adds no warning when every surface was readable', async () => {
      jest
        .spyOn(tenantState, 'catalogDiscoveryTenants')
        .mockResolvedValue([
          { realm: CATALOG_REALM, displayName: 'Manga Retail' },
        ]);
      iam.discoverTenantsByUserEmail.mockResolvedValue({
        status: 'single',
        tenant: { realm: CATALOG_REALM },
      });
      const service = new MobileAuthService(iam as never, jwtVerifier as never);

      // `toEqual` rather than `toMatchObject`: a warning on a complete search would teach a phone
      // to ignore the field, which costs the case above its whole value.
      await expect(
        service.discoverTenants({ email: 'alice@example.com' }),
      ).resolves.toEqual({
        tenants: [{ tenantId: CATALOG_REALM, displayLabel: 'Manga Retail' }],
      });
    });
  });

  describe('full trusted mobile roster with bounded discovery', () => {
    function roster(count: number) {
      process.env.KEYCLOAK_ALLOWED_TENANTS = '';
      process.env.MOBILE_API_V1_ALLOWED_TENANTS = '';
      const rows = Array.from({ length: count }, (_, index) => ({ realm: `r${index + 1}`, displayName: `Business ${index + 1}` }));
      jest.spyOn(tenantState, 'catalogDiscoveryTenants').mockResolvedValue(rows);
      return rows;
    }
    it('finds candidate51 and preserves all boundary memberships without early stop, duplicates or owner labels', async () => {
      const rows = roster(101);
      jest.spyOn(tenantState, 'catalogDiscoveryTenants').mockResolvedValue([...rows, rows[50]]);
      iam.discoverTenantsByUserEmail.mockImplementation(async (_email, batch) => ({
        status: 'multiple',
        tenants: batch.filter((row: { realm: string }) => ['r50', 'r51', 'r101'].includes(row.realm))
          .flatMap((row: { realm: string }) => [{ realm: row.realm, displayName: 'untrusted' }, { realm: row.realm }]),
      }));
      const service = new MobileAuthService(iam as never, jwtVerifier as never);
      // Empty matches use the owner's actual none shape.
      const answer = await service.discoverTenants({ email: 'person@example.com' });
      expect(answer).toEqual({ tenants: [
        { tenantId: 'r50', displayLabel: 'Business 50' },
        { tenantId: 'r51', displayLabel: 'Business 51' },
        { tenantId: 'r101', displayLabel: 'Business 101' },
      ] });
      expect(iam.discoverTenantsByUserEmail.mock.calls.map((call) => call[1].length)).toEqual([50, 50, 1]);
      expect(iam.discoverTenantsByUserEmail.mock.calls.flatMap((call) => call[1]).map((row: { realm: string }) => row.realm)).toEqual(rows.map((row) => row.realm));
      expect(iam.discoverTenantsByUserEmail.mock.calls.map((call) => call[0])).toEqual(Array(3).fill('person@example.com'));
      expect(iam.discoverTenantsByUserEmail.mock.calls.every((call) => call.length === 3)).toBe(true);
    });
    it('finds a sole match only beyond first50 and invalidates cached misses when the tail roster changes', async () => {
      const rows = roster(50);
      iam.discoverTenantsByUserEmail.mockImplementation(async (_email, batch) => batch.some((row: { realm: string }) => row.realm === 'r51')
        ? { status: 'single', tenant: { realm: 'r51' } } : { status: 'none' });
      const service = new MobileAuthService(iam as never, jwtVerifier as never);
      await expect(service.discoverTenants({ email: 'person@example.com' })).resolves.toEqual({ tenants: [] });
      jest.spyOn(tenantState, 'catalogDiscoveryTenants').mockResolvedValue([...rows, { realm: 'r51', displayName: 'Business 51' }]);
      await expect(service.discoverTenants({ email: 'person@example.com' })).resolves.toEqual({ tenants: [{ tenantId: 'r51', displayLabel: 'Business 51' }] });
      expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(3);
    });
    it('invalidates complete cached membership when trusted display metadata changes', async () => {
      const rows = roster(1);
      iam.discoverTenantsByUserEmail.mockResolvedValue({ status: 'single', tenant: { realm: 'r1' } });
      const service = new MobileAuthService(iam as never, jwtVerifier as never);
      await service.discoverTenants({ email: 'person@example.com' });
      jest.spyOn(tenantState, 'catalogDiscoveryTenants').mockResolvedValue([{ ...rows[0], displayName: 'Renamed business' }]);
      await expect(service.discoverTenants({ email: 'person@example.com' })).resolves.toEqual({ tenants: [{ tenantId: 'r1', displayLabel: 'Renamed business' }] });
      expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(2);
    });
    it.each(['rejected', 'malformed', 'degraded', 'foreign', 'bad-degraded', 'contradictory-none'])('later batch %s is partial, never cached, and cannot inject a workspace', async (failure) => {
      roster(51);
      iam.discoverTenantsByUserEmail.mockImplementation(async (_email, batch) => {
        if (batch[0].realm === 'r1') return { status: 'single', tenant: { realm: 'r1' } };
        if (failure === 'rejected') throw Error('owner not available');
        if (failure === 'malformed') return {};
        if (failure === 'foreign') return { status: 'single', tenant: { realm: 'r1' } };
        if (failure === 'bad-degraded') return { status: 'none', degraded: 'true' };
        if (failure === 'contradictory-none') return { status: 'none', tenants: [{ realm: 'r51' }] };
        return { status: 'none', degraded: true };
      });
      const service = new MobileAuthService(iam as never, jwtVerifier as never);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await expect(service.discoverTenants({ email: 'person@example.com' })).resolves.toEqual({
          tenants: [{ tenantId: 'r1', displayLabel: 'Business 1' }], warnings: ['discovery_incomplete'],
        });
      }
      expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(4);
    });
    it.each(['rejected', 'malformed'])('settled %s first batch still checks candidate51 within budget', async (failure) => {
      roster(51);
      iam.discoverTenantsByUserEmail.mockImplementation(async (_email, batch) => {
        if (batch[0].realm === 'r51') return { status: 'single', tenant: { realm: 'r51' } };
        if (failure === 'rejected') throw Error('owner not available');
        return {};
      });
      const service = new MobileAuthService(iam as never, jwtVerifier as never);
      await expect(service.discoverTenants({ email: 'person@example.com' })).resolves.toEqual({
        tenants: [{ tenantId: 'r51', displayLabel: 'Business 51' }], warnings: ['discovery_incomplete'],
      });
      expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(2);
    });
    it('incomplete without a match is retryable unavailable, never confident empty', async () => {
      roster(51);
      iam.discoverTenantsByUserEmail.mockResolvedValue({ status: 'none', degraded: true });
      const service = new MobileAuthService(iam as never, jwtVerifier as never);
      await expect(service.discoverTenants({ email: 'person@example.com' })).rejects.toMatchObject({ message: 'mobile tenant discovery unavailable' });
    });
    it('later batch deadline retains known choices with explicit partial warning and no further scheduling', async () => {
      jest.useFakeTimers();
      try {
        roster(101);
        iam.discoverTenantsByUserEmail.mockImplementation(async (_email, batch) => batch[0].realm === 'r1'
          ? { status: 'single', tenant: { realm: 'r1' } } : await new Promise(() => {}));
        const service = new MobileAuthService(iam as never, jwtVerifier as never);
        const pending = service.discoverTenants({ email: 'person@example.com' });
        await jest.advanceTimersByTimeAsync(5_001);
        await expect(pending).resolves.toEqual({ tenants: [{ tenantId: 'r1', displayLabel: 'Business 1' }], warnings: ['discovery_incomplete'] });
        expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(20_000);
        expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(2);
      } finally { jest.useRealTimers(); }
    });
    it('joins before capacity, bounds never-replying scans and releases all slots on timeout', async () => {
      jest.useFakeTimers();
      try {
        roster(51);
        iam.discoverTenantsByUserEmail.mockImplementation(() => new Promise(() => {}));
        const service = new MobileAuthService(iam as never, jwtVerifier as never);
        const start = (email: string) => service.discoverTenants({ email }).then(() => 'success', () => 'unavailable');
        const scans = ['a', 'b', 'c', 'd'].map((id) => start(`${id}@example.com`));
        const joined = start('a@example.com');
        await jest.advanceTimersByTimeAsync(0);
        expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(4);
        expect(await start('excess@example.com')).toBe('unavailable');
        await jest.advanceTimersByTimeAsync(5_001);
        expect(await Promise.all([...scans, joined])).toEqual(Array(5).fill('unavailable'));
        expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(4);
        iam.discoverTenantsByUserEmail.mockResolvedValue({ status: 'none' });
        expect(await start('recovered@example.com')).toBe('success');
      } finally { jest.useRealTimers(); }
    });
    it('bounds an older slow-catalog waiter by its own deadline without releasing or deleting the newer shared scan', async () => {
      jest.useFakeTimers();
      try {
        const rows = roster(1);
        jest.spyOn(tenantState, 'catalogDiscoveryTenants')
          .mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(rows), 10_000)))
          .mockResolvedValue(rows);
        iam.discoverTenantsByUserEmail.mockImplementation(() => new Promise((resolve) =>
          setTimeout(() => resolve({ status: 'none' }), 4_000)));
        const service = new MobileAuthService(iam as never, jwtVerifier as never);
        const start = (email: string) => service.discoverTenants({ email }).then(() => 'success', () => 'unavailable');
        const older = start('a@example.com');
        await jest.advanceTimersByTimeAsync(9_000);
        const newer = ['a', 'b', 'c', 'd'].map((id) => start(`${id}@example.com`));
        await jest.advanceTimersByTimeAsync(3_001);
        expect(await older).toBe('unavailable');
        expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(4);
        // Only the old caller expired: all four underlying scans still own their slots.
        expect(await start('excess@example.com')).toBe('unavailable');
        const joinedAfterExpiry = start('a@example.com');
        await jest.advanceTimersByTimeAsync(1_000);
        expect(await Promise.all([...newer, joinedAfterExpiry])).toEqual(Array(5).fill('success'));
        expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(4);
        iam.discoverTenantsByUserEmail.mockResolvedValue({ status: 'none' });
        expect(await start('recovered@example.com')).toBe('success');
      } finally { jest.useRealTimers(); }
    });
    it('overall12s includes catalog and bounds all batches without background continuation', async () => {
      jest.useFakeTimers();
      try {
        roster(201);
        jest.spyOn(tenantState, 'catalogDiscoveryTenants').mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(Array.from({ length: 201 }, (_, i) => ({ realm: `r${i + 1}`, displayName: `Business ${i + 1}` }))), 2_000)));
        iam.discoverTenantsByUserEmail.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ status: 'none' }), 4_000)));
        const service = new MobileAuthService(iam as never, jwtVerifier as never);
        const answer = service.discoverTenants({ email: 'person@example.com' }).then(() => 'success', () => 'unavailable');
        await jest.advanceTimersByTimeAsync(12_001);
        expect(await answer).toBe('unavailable');
        const calls = iam.discoverTenantsByUserEmail.mock.calls.length;
        expect(calls).toBe(3);
        await jest.advanceTimersByTimeAsync(20_000);
        expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledTimes(calls);
      } finally { jest.useRealTimers(); }
    });
    it('discovery never performs token/password fetches or JWT login verification', async () => {
      roster(51);
      global.fetch = jest.fn();
      iam.discoverTenantsByUserEmail.mockResolvedValue({ status: 'none' });
      const service = new MobileAuthService(iam as never, jwtVerifier as never);
      await service.discoverTenants({ email: 'person@example.com' });
      expect(global.fetch).not.toHaveBeenCalled();
      expect(jwtVerifier.verifyAssertion).not.toHaveBeenCalled();
    });
  });

});

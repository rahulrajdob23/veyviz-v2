import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  MobileV1AuthLoginSchema,
  MobileV1TenantDiscoverySchema,
  MobileV1TenantDiscoveryResponseSchema,
} from '@veyviz/contracts';
import { createMobileAuthRateLimitMiddleware } from '../../common/rate-limit.middleware';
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
    });
    expect(iam.discoverTenantsByUserEmail).toHaveBeenCalledWith(
      'shared@example.com',
      [
        { realm: 'kgf', displayName: 'KGF Studio' },
        { realm: 'pukalakkatt', displayName: 'Pukalakkatt Builders' },
      ],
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

    await service.discoverTenants({ email: 'degraded@example.com' });
    await service.discoverTenants({ email: 'degraded@example.com' });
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
});

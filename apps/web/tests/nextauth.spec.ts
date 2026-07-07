import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mockRotateAuthSession = jest.fn();
const mockRecordAuthSessionEvent = jest.fn();
const mockNextAuth = jest.fn();
const mockConsumeWebRateLimit = jest.fn();

jest.mock('next-auth', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockNextAuth(...args),
}));

jest.mock('@/lib/auth/session-store', () => ({
  deleteAuthSession: jest.fn(),
  rotateAuthSession: (...args: unknown[]) => mockRotateAuthSession(...args),
}));

jest.mock('@/lib/auth/session-history-events', () => ({
  recordAuthSessionEvent: (...args: unknown[]) => mockRecordAuthSessionEvent(...args),
}));

jest.mock('next-auth/providers/keycloak', () => {
  return jest.fn((config) => config);
});

jest.mock('@/lib/server/rate-limit', () => ({
  authRateLimitConfig: jest.fn().mockReturnValue({ enabled: true, limit: 10, windowMs: 60_000 }),
  authSessionRateLimitConfig: jest
    .fn()
    .mockReturnValue({ enabled: true, limit: 120, windowMs: 60_000 }),
  consumeWebRateLimit: (...args: unknown[]) => mockConsumeWebRateLimit(...args),
  nextApiRateLimitIdentifiers: jest.fn().mockReturnValue(['203.0.113.44', 'rate-limit-test']),
}));

import auth, { buildOptions } from '../pages/api/auth/[...nextauth]';

function buildJwt(payload: Record<string, unknown>): string {
  return ['header', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'signature'].join(
    '.',
  );
}

describe('nextauth auth session rotation', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    mockRotateAuthSession.mockReset();
    mockRecordAuthSessionEvent.mockReset();
    mockNextAuth.mockReset();
    mockConsumeWebRateLimit.mockReset();
    mockConsumeWebRateLimit.mockResolvedValue({
      allowed: true,
      remaining: 9,
      limit: 10,
      resetMs: 60_000,
      failOpen: false,
    });
    mockRecordAuthSessionEvent.mockResolvedValue(undefined);
    process.env.NODE_ENV = originalNodeEnv;
    delete process.env.NEXTAUTH_DEBUG;
    process.env.NEXT_PUBLIC_DEFAULT_TENANT = 'tenant-a';
    process.env.KEYCLOAK_BASE_URL = 'http://keycloak:8080';
    process.env.KEYCLOAK_PUBLIC_BASE_URL = 'https://hub.localtest.me';
    process.env.KEYCLOAK_CLIENT_ID_WEB = 'hub-web';
    process.env.KEYCLOAK_CLIENT_SECRET_WEB = 'secret';
    process.env.KEYCLOAK_SCOPE = 'openid profile email';
    delete process.env.KEYCLOAK_ISSUER;
    delete process.env.KEYCLOAK_DEFAULT_TENANT;
    delete process.env.KEYCLOAK_REALM;
    delete process.env.KEYCLOAK_CLIENT_SECRET_WEB_FILE;
    delete process.env.OIDC_CLIENT_SECRET;
    delete process.env.OIDC_CLIENT_SECRET_FILE;
    delete process.env.NEXTAUTH_SECRET;
    delete process.env.NEXTAUTH_SECRET_FILE;
    delete process.env.AUTH_ABSOLUTE_SESSION_MAX_SECONDS;
    delete process.env.AUTH_SESSION_TTL_SECONDS;
    delete process.env.AUTH_SESSION_JWT_UPDATE_AGE_SECONDS;
  });

  it('rotates the existing session handle when a fresh authentication arrives', async () => {
    mockRotateAuthSession.mockResolvedValue('rotated-session-handle');
    const options = buildOptions({ query: {}, cookies: {} } as never);
    const jwtCallback = options.callbacks?.jwt;

    if (!jwtCallback) {
      throw new Error('jwt callback missing');
    }

    const accessToken = buildJwt({
      realm_access: { roles: ['admin'] },
      preferred_username: 'alice',
      given_name: 'Alice',
      family_name: 'Tester',
      email: 'alice@example.com',
      name: 'Alice Tester',
    });
    const validIdToken = buildJwt({
      aud: 'hub-web',
      sub: 'alice-subject',
    });

    const token = {
      sessionHandle: 'previous-session-handle',
      roles: ['old-role'],
    };

    const result = await jwtCallback({
      token: token as never,
      account: {
        access_token: accessToken,
        refresh_token: 'refresh-token',
        id_token: validIdToken,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      } as never,
      profile: {
        preferred_username: 'alice',
        given_name: 'Alice',
        family_name: 'Tester',
      } as never,
    } as never);

    expect(mockRotateAuthSession).toHaveBeenCalledTimes(1);
    expect(mockRotateAuthSession).toHaveBeenCalledWith(
      'previous-session-handle',
      expect.objectContaining({
        accessToken,
        refreshToken: 'refresh-token',
        idToken: validIdToken,
        authMode: 'oidc',
        tenant: 'tenant-a',
      }),
    );
    expect(result.sessionHandle).toBe('rotated-session-handle');
    expect(mockRecordAuthSessionEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'alice-subject',
        action: 'auth.login.success',
      }),
    );
    expect(result.roles).toEqual(['admin']);
    expect(result.accessToken).toBeUndefined();
    expect(result.refreshToken).toBeUndefined();
    expect(result.idToken).toBe(validIdToken);
  });

  it('uses a host-only secure session cookie on HTTPS deployments', () => {
    process.env.KEYCLOAK_PUBLIC_BASE_URL = 'https://hub.localtest.me';

    const options = buildOptions({ query: {}, cookies: {} } as never);

    expect(options.cookies?.sessionToken?.name).toBe('__Host-next-auth.session-token');
    expect(options.cookies?.sessionToken?.options).toEqual(
      expect.objectContaining({
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: true,
      }),
    );
  });

  it('uses configured server-side session lifetimes', () => {
    process.env.AUTH_ABSOLUTE_SESSION_MAX_SECONDS = '1800';
    process.env.AUTH_SESSION_JWT_UPDATE_AGE_SECONDS = '120';

    const options = buildOptions({ query: {}, cookies: {} } as never);

    expect(options.session?.maxAge).toBe(1800);
    expect(options.session?.updateAge).toBe(120);
  });

  it('uses the edge tenant header when no static tenant is configured', () => {
    delete process.env.NEXT_PUBLIC_DEFAULT_TENANT;
    delete process.env.KEYCLOAK_DEFAULT_TENANT;
    delete process.env.KEYCLOAK_REALM;

    const options = buildOptions({
      query: {},
      cookies: {},
      headers: { 'x-veyviz-tenant': 'edge-tenant' },
    } as never);
    const provider = options.providers[0] as unknown as { issuer?: string; wellKnown?: string };

    expect(provider.issuer).toBe('https://hub.localtest.me/realms/edge-tenant');
    expect(provider.wellKnown).toBe(
      'http://keycloak:8080/realms/edge-tenant/.well-known/openid-configuration',
    );
  });

  it('uses the requested tenant realm when the static issuer points at a different tenant', () => {
    process.env.KEYCLOAK_ALLOWED_TENANTS = 'tenant-a, tenant-b, tenant-uat';
    process.env.KEYCLOAK_ISSUER = 'https://hub.localtest.me/realms/tenant-a';

    const options = buildOptions({
      query: { tenant: 'tenant-uat' },
      cookies: {},
      headers: {},
    } as never);
    const provider = options.providers[0] as unknown as {
      issuer?: string;
      wellKnown?: string;
    };

    expect(provider.issuer).toBe('https://hub.localtest.me/realms/tenant-uat');
    expect(provider.wellKnown).toBe(
      'http://keycloak:8080/realms/tenant-uat/.well-known/openid-configuration',
    );
  });

  it('forwards a normalized login_hint to Keycloak authorization params', () => {
    const options = buildOptions({
      query: { tenant: 'tenant-a', login_hint: ' Alice@Example.COM ' },
      cookies: {},
      headers: {},
    } as never);
    const provider = options.providers[0] as unknown as {
      authorization?: { params?: Record<string, string> };
    };

    expect(provider.authorization?.params).toEqual(
      expect.objectContaining({
        scope: 'openid profile email',
        login_hint: 'alice@example.com',
      }),
    );
  });

  it('does not forward malformed login_hint values to Keycloak', () => {
    const options = buildOptions({
      query: { tenant: 'tenant-a', login_hint: 'not-an-email' },
      cookies: {},
      headers: {},
    } as never);
    const provider = options.providers[0] as unknown as {
      authorization?: { params?: Record<string, string> };
    };

    expect(provider.authorization?.params?.login_hint).toBeUndefined();
  });

  it('reads OIDC and NextAuth secrets from mounted Secret Manager files', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'veyviz-auth-'));
    try {
      const oidcSecretPath = join(tempDir, 'OIDC_CLIENT_SECRET');
      const nextAuthSecretPath = join(tempDir, 'NEXTAUTH_SECRET');
      writeFileSync(oidcSecretPath, 'file-oidc-secret\n', 'utf8');
      writeFileSync(nextAuthSecretPath, 'file-nextauth-secret\n', 'utf8');

      delete process.env.KEYCLOAK_CLIENT_SECRET_WEB;
      process.env.OIDC_CLIENT_SECRET_FILE = oidcSecretPath;
      process.env.NEXTAUTH_SECRET_FILE = nextAuthSecretPath;

      const options = buildOptions({ query: {}, cookies: {}, headers: {} } as never);
      const provider = options.providers[0] as unknown as { clientSecret?: string };

      expect(provider.clientSecret).toBe('file-oidc-secret');
      expect(options.secret).toBe('file-nextauth-secret');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('falls back to a non-prefixed session cookie on HTTP development bases', () => {
    process.env.KEYCLOAK_PUBLIC_BASE_URL = 'http://127.0.0.1:3100';

    const options = buildOptions({ query: {}, cookies: {} } as never);

    expect(options.cookies?.sessionToken?.name).toBe('next-auth.session-token');
    expect(options.cookies?.sessionToken?.options).toEqual(
      expect.objectContaining({
        secure: false,
      }),
    );
  });

  it('keeps NextAuth debug disabled and redacts auth metadata in production', () => {
    const originalError = console.error;
    const originalDebug = console.debug;
    const errorSpy = jest.fn();
    const debugSpy = jest.fn();
    console.error = errorSpy;
    console.debug = debugSpy;
    process.env.NODE_ENV = 'production';
    process.env.NEXTAUTH_DEBUG = 'true';

    try {
      const options = buildOptions({ query: {}, cookies: {} } as never);

      expect(options.debug).toBe(false);
      options.logger?.debug?.('DEBUG_EVENT', {
        account: { access_token: 'header.payload.signature' },
      });
      options.logger?.error?.('ERROR_EVENT', {
        provider: {
          clientSecret: 'raw-client-secret',
        },
        account: {
          access_token: 'header.payload.signature',
          refresh_token: 'refresh-token',
          id_token: 'id.header.signature',
        },
      });

      expect(debugSpy).not.toHaveBeenCalled();
      const renderedError = JSON.stringify(errorSpy.mock.calls);
      expect(renderedError).not.toContain('raw-client-secret');
      expect(renderedError).not.toContain('header.payload.signature');
      expect(renderedError).not.toContain('refresh-token');
      expect(renderedError).toContain('[redacted]');
    } finally {
      console.error = originalError;
      console.debug = originalDebug;
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it('rejects authentication when ID token audience does not include configured client', async () => {
    mockRotateAuthSession.mockResolvedValue('rotated-session-handle');
    const options = buildOptions({ query: {}, cookies: {} } as never);
    const jwtCallback = options.callbacks?.jwt;

    if (!jwtCallback) {
      throw new Error('jwt callback missing');
    }

    const accessToken = buildJwt({
      realm_access: { roles: ['admin'] },
      preferred_username: 'alice',
      email: 'alice@example.com',
    });
    const invalidIdToken = buildJwt({
      aud: 'other-client',
      sub: 'alice-subject',
    });

    await expect(
      jwtCallback({
        token: {} as never,
        account: {
          access_token: accessToken,
          refresh_token: 'refresh-token',
          id_token: invalidIdToken,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        } as never,
        profile: {
          preferred_username: 'alice',
        } as never,
      } as never),
    ).rejects.toThrow('OIDC ID token audience validation failed');
  });

  it('returns 429 with Retry-After before NextAuth handles an abusive auth request', async () => {
    mockConsumeWebRateLimit.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 23,
      limit: 10,
      remaining: 0,
      resetMs: 23_000,
      failOpen: false,
    });
    const res = {
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };

    await auth(
      {
        query: {},
        cookies: {},
        headers: {
          'x-forwarded-for': '203.0.113.44',
          'user-agent': 'rate-limit-test',
        },
        socket: { remoteAddress: '10.0.0.1' },
      } as never,
      res as never,
    );

    expect(mockNextAuth).not.toHaveBeenCalled();
    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '23');
    expect(res.status).toHaveBeenCalledWith(429);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'Too Many Requests' }));
  });

  it('uses a separate rate-limit bucket for session polling', async () => {
    const res = {
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };

    await auth(
      {
        method: 'GET',
        query: { nextauth: ['session'] },
        cookies: {},
        headers: {
          'x-forwarded-for': '203.0.113.44',
          'user-agent': 'rate-limit-test',
        },
        socket: { remoteAddress: '10.0.0.1' },
      } as never,
      res as never,
    );

    expect(mockConsumeWebRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'auth-session',
        limit: 120,
        windowMs: 60_000,
      }),
    );
    expect(mockNextAuth).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalledWith(429);
  });
});

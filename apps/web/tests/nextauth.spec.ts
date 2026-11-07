import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mockRotateAuthSession = jest.fn();
const mockRecordAuthSessionEvent = jest.fn();
const mockNextAuth = jest.fn();
const mockConsumeWebRateLimit = jest.fn();
const mockIsTenantSuspended = jest.fn().mockResolvedValue(false);
const mockAdmitRealmFromCatalog = jest.fn().mockResolvedValue('unavailable');

jest.mock('@/lib/auth/catalog-realm-admission', () => ({
  admitRealmFromCatalog: (...args: unknown[]) => mockAdmitRealmFromCatalog(...args),
}));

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

jest.mock('@/lib/auth/tenant-suspension', () => ({
  isTenantSuspended: (...args: unknown[]) => mockIsTenantSuspended(...args),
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
  it('correlates callback errors with safe bounded details for each request', () => {
    const info = jest.spyOn(console, 'info').mockImplementation(() => {});
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const request = { query: { nextauth: ['callback', 'keycloak'] }, cookies: {}, headers: {} } as never;
      const first = buildOptions(request, 'tenant-a');
      const second = buildOptions(request, 'tenant-a');
      const firstId = (info.mock.calls[0][1] as { correlationId: string }).correlationId;
      expect(firstId).toMatch(/^[0-9a-f-]{36}$/);
      expect((info.mock.calls[1][1] as { correlationId: string }).correlationId).not.toBe(firstId);
      const native = new Error('secret-message');
      Object.assign(native, { error: 'invalid_grant', status: 400, token: 'secret-token' });
      first.logger?.error?.('OAUTH_CALLBACK_ERROR', { error: native });
      expect(error).toHaveBeenCalledWith('[auth-callback]', {
        phase: 'callback', event: 'error', correlationId: firstId,
        code: 'OAUTH_CALLBACK_ERROR', errorClass: 'Error', oauthError: 'invalid_grant', classificationOrigin: 'error_field', status: 400,
      });
      const providerError = new Error('hidden-provider-message');
      Object.defineProperty(providerError, 'response', { value: { statusCode: 503, body: 'secret-token', url: 'secret-url' } });
      first.logger?.error?.('OAUTH_CALLBACK_ERROR', { error: providerError });
      expect((error.mock.calls[1][1] as { status: number }).status).toBe(503);
      first.logger?.error?.('OAUTH_CALLBACK_ERROR', { error: Object.assign(new Error(), { statusCode: 429 }) });
      expect((error.mock.calls[2][1] as { status: number }).status).toBe(429);
      const circular: Record<string, unknown> = { name: 'private-name', error: 'secret-token', status: 999 };
      circular.cause = circular;
      expect(first.logger?.error).toBeDefined();
      Reflect.apply(first.logger!.error!, undefined, ['private-code', circular]);
      expect(error.mock.calls[3][1]).toEqual({ phase: 'callback', event: 'error', correlationId: firstId, code: 'OTHER', errorClass: 'OTHER', oauthError: 'OTHER', classificationOrigin: 'none', status: null });
      const hostile = Object.defineProperty({}, 'name', { get() { throw new Error('secret-message'); } });
      expect(() => Reflect.apply(first.logger!.error!, undefined, ['OAUTH_CALLBACK_ERROR', hostile])).not.toThrow();
      expect(JSON.stringify([...info.mock.calls, ...error.mock.calls])).not.toMatch(/secret-message|hidden-provider-message|secret-token|secret-url|private-name|private-code/);
      for (const [message, expected, origin] of [
        ['invalid_grant', 'invalid_grant', 'wrapped_message_prefix'],
        ['invalid_grant (secret-suffix)', 'invalid_grant', 'wrapped_message_prefix'],
        ['prefix invalid_grant (secret-suffix)', 'OTHER', 'none'],
        ['invalid_grant(secret-suffix)', 'OTHER', 'none'],
      ]) {
        first.logger?.error?.('OAUTH_CALLBACK_ERROR', new Error(message));
        expect(error.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({ oauthError: expected, classificationOrigin: origin }));
      }
      first.logger?.error?.('OAUTH_CALLBACK_ERROR', { error: Object.assign(new Error('invalid_grant (secret-suffix)'), { error: 'invalid_client' }) });
      expect(error.mock.calls.at(-1)?.[1]).toEqual(expect.objectContaining({ oauthError: 'invalid_client', classificationOrigin: 'error_field' }));
      expect(JSON.stringify(error.mock.calls)).not.toContain('secret-suffix');
      error.mockImplementation(() => { throw new Error('sink failure'); });
      expect(() => first.logger?.error?.('OAUTH_CALLBACK_ERROR', { error: native })).not.toThrow();
    } finally { info.mockRestore(); error.mockRestore(); }
  });

  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    mockRotateAuthSession.mockReset();
    mockRecordAuthSessionEvent.mockReset();
    mockNextAuth.mockReset();
    mockConsumeWebRateLimit.mockReset();
    mockIsTenantSuspended.mockReset().mockResolvedValue(false);
    mockConsumeWebRateLimit.mockResolvedValue({
      allowed: true,
      remaining: 9,
      limit: 10,
      resetMs: 60_000,
      failOpen: false,
    });
    mockRecordAuthSessionEvent.mockResolvedValue(undefined);
    process.env = { ...process.env, NODE_ENV: originalNodeEnv };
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

  it('exposes the authenticated subject without using email as the recovery identity', async () => {
    const callback = buildOptions({ query: {}, cookies: {} } as never).callbacks?.session;
    if (!callback) throw new Error('session callback missing');
    const invoke = async (sub: string | undefined, email: string) => (await callback({ session: { user: {} }, token: { sub, email, tenant: 'tenant-a' } } as never)) as { subject?: string };
    expect((await invoke('subject-a', 'first@example.test')).subject).toBe('subject-a');
    expect((await invoke('subject-a', 'renamed@example.test')).subject).toBe('subject-a');
    expect((await invoke('subject-b', 'first@example.test')).subject).toBe('subject-b');
    expect((await invoke(undefined, 'first@example.test')).subject).toBeUndefined();
    expect((await invoke('', 'first@example.test')).subject).toBeUndefined();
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
    process.env = { ...process.env, NODE_ENV: 'production' };
    process.env.NEXTAUTH_DEBUG = 'true';

    try {
      const options = buildOptions({ query: {}, cookies: {} } as never);

      expect(options.debug).toBe(false);
      options.logger?.debug?.('DEBUG_EVENT', {
        account: { access_token: 'header.payload.signature' },
      });
      options.logger?.error?.('ERROR_EVENT', {
        error: new Error('Test logger error'),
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
      process.env = { ...process.env, NODE_ENV: originalNodeEnv };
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

  /**
   * Pack 06 WI-1, and this is the ONLY place a browser sign-in can be stopped: the edge routes
   * `/api/auth` to this app and `/keycloak` to Keycloak, so the api-gateway is not in this path and
   * none of its guards run. Keycloak has already issued a valid token by the time this callback
   * sees it — it knows nothing about tenant lifecycle.
   */
  async function signInWith(idToken?: string) {
    mockRotateAuthSession.mockResolvedValue('rotated-session-handle');
    const options = buildOptions({ query: {}, cookies: {} } as never);
    const jwtCallback = options.callbacks?.jwt;
    if (!jwtCallback) throw new Error('jwt callback missing');

    return jwtCallback({
      token: {} as never,
      account: {
        access_token: buildJwt({
          realm_access: { roles: ['admin'] },
          preferred_username: 'alice',
          email: 'alice@example.com',
          sub: 'alice-subject',
        }),
        refresh_token: 'refresh-token',
        ...(idToken ? { id_token: idToken } : {}),
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      } as never,
      profile: { preferred_username: 'alice' } as never,
    } as never);
  }

  it('refuses a browser sign-in for an operator-suspended customer', async () => {
    mockIsTenantSuspended.mockResolvedValue(true);

    await expect(signInWith()).rejects.toThrow('tenant_suspended');
    // No session was minted for them.
    expect(mockRotateAuthSession).not.toHaveBeenCalled();
  });

  it('asks about the access token Keycloak just issued, not about anything else', async () => {
    mockIsTenantSuspended.mockResolvedValue(false);

    await signInWith();

    expect(mockIsTenantSuspended).toHaveBeenCalledTimes(1);
    expect(String(mockIsTenantSuspended.mock.calls[0][0])).toMatch(/^header\./);
    expect(mockRotateAuthSession).toHaveBeenCalled();
  });

  it('signs an unsuspended customer in exactly as before', async () => {
    mockIsTenantSuspended.mockResolvedValue(false);
    await expect(signInWith()).resolves.toBeDefined();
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

  /**
   * THE SIGN-IN DOOR, WHICH USED TO SUBSTITUTE SILENTLY.
   *
   * A request naming a realm the deploy does not list resolved to the cell's static tenant, so once
   * discovery started naming published realms the administrator was told their workspace had been
   * found and was then sent to KGF Studio's Keycloak with their own address as `login_hint`. It is
   * also why `/en/login?tenant=<slug>` never worked: the direct URL goes through this same fence.
   */
  describe('the workspace realm a sign-in is for', () => {
    function driver(
      query: Record<string, unknown>,
      cookies: Record<string, string> = {},
      headers: Record<string, string> = {},
    ) {
      return {
        req: {
          method: 'POST',
          query,
          cookies,
          headers: {
            'x-forwarded-for': '203.0.113.44',
            'user-agent': 'rate-limit-test',
            ...headers,
          },
          socket: { remoteAddress: '10.0.0.1' },
        },
        res: {
          setHeader: jest.fn(),
          status: jest.fn().mockReturnThis(),
          json: jest.fn().mockReturnThis(),
          redirect: jest.fn().mockReturnThis(),
        },
      };
    }

    /** What a browser sends when it submits the login screen's form. */
    const NAVIGATION = {
      'sec-fetch-dest': 'document',
      'sec-fetch-mode': 'navigate',
      accept: 'text/html,application/xhtml+xml',
    };

    beforeEach(() => {
      mockAdmitRealmFromCatalog.mockReset().mockResolvedValue('unavailable');
      process.env.KEYCLOAK_ALLOWED_TENANTS = 'tenant-a,sparemate';
    });

    afterEach(() => {
      delete process.env.KEYCLOAK_ALLOWED_TENANTS;
    });

    it('signs a catalog-only realm in against ITS OWN realm', async () => {
      mockAdmitRealmFromCatalog.mockResolvedValue('admitted');
      const { req, res } = driver({ tenant: 'test' });

      await auth(req as never, res as never);

      expect(mockAdmitRealmFromCatalog).toHaveBeenCalledWith('test');
      expect(res.status).not.toHaveBeenCalled();
      // The whole finding in one assertion: the issuer names `test`, not the static tenant.
      const options = mockNextAuth.mock.calls[0][2];
      expect(options.providers[0].issuer).toContain('/realms/test');
      expect(options.providers[0].issuer).not.toContain('tenant-a');
    });

    it('refuses rather than substituting when the platform does not admit the realm', async () => {
      mockAdmitRealmFromCatalog.mockResolvedValue('absent');
      const { req, res } = driver({ tenant: 'somebody-elses-idea' });

      await auth(req as never, res as never);

      expect(mockNextAuth).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'unknown_workspace' }),
      );
    });

    it('refuses with 503 when the catalog could not be read — could not check is not no', async () => {
      mockAdmitRealmFromCatalog.mockResolvedValue('unavailable');
      const { req, res } = driver({ tenant: 'test' });

      await auth(req as never, res as never);

      // Fail closed. Falling back here is the defect verbatim: an unreadable control plane would
      // send an unproven realm to the static tenant's Keycloak.
      expect(mockNextAuth).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ error: 'workspace_lookup_unavailable' }),
      );
    });

    it('asks nobody, and refuses nobody, for a realm the deploy already lists', async () => {
      const { req, res } = driver({ tenant: 'sparemate' });

      await auth(req as never, res as never);

      // The ordinary request must not grow a network call. This is every request on a statically
      // configured cell, and every session poll once the realm is admitted.
      expect(mockAdmitRealmFromCatalog).not.toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
      expect(mockNextAuth.mock.calls[0][2].providers[0].issuer).toContain('/realms/sparemate');
    });

    it('asks nobody when the request names no realm at all', async () => {
      const { req, res } = driver({});

      await auth(req as never, res as never);

      expect(mockAdmitRealmFromCatalog).not.toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
      expect(mockNextAuth.mock.calls[0][2].providers[0].issuer).toContain('/realms/tenant-a');
    });

    /**
     * A CORRECT REFUSAL RENDERED AS A STACK TRACE IS STILL A BROKEN SCREEN.
     *
     * The login screen builds a real `<form>` and submits it, so the browser NAVIGATES to this
     * route: answering `{"error":"unknown_workspace"}` painted raw JSON over the whole window with
     * no control on it and no way back. The refusal is unchanged — it is delivered to the screen
     * that has a sentence for it instead.
     */
    describe('how the refusal reaches the person', () => {
      it.each([
        ['absent' as const, 'unknown_workspace'],
        ['unavailable' as const, 'workspace_lookup_unavailable'],
      ])('sends a navigating browser to the login screen for %s', async (verdict, error) => {
        mockAdmitRealmFromCatalog.mockResolvedValue(verdict);
        const { req, res } = driver({ tenant: 'test' }, {}, NAVIGATION);

        await auth(req as never, res as never);

        // 303: the form arrived by POST and the login screen is a GET. The key is the one
        // `auth.login.errorMessages` carries, in both locales.
        expect(res.redirect).toHaveBeenCalledWith(303, `/en/login?error=${error}`);
        expect(res.json).not.toHaveBeenCalled();
        expect(mockNextAuth).not.toHaveBeenCalled();
      });

      it('answers in the language the sign-in was started from', async () => {
        mockAdmitRealmFromCatalog.mockResolvedValue('absent');
        const { req, res } = driver(
          { tenant: 'test' },
          {},
          {
            ...NAVIGATION,
            referer: 'https://staging.veyviz.com/ar/login?tenant=test',
          },
        );

        await auth(req as never, res as never);

        expect(res.redirect).toHaveBeenCalledWith(303, '/ar/login?error=unknown_workspace');
      });

      it('still answers JSON to the callers that parse it', async () => {
        mockAdmitRealmFromCatalog.mockResolvedValue('absent');
        const { req, res } = driver(
          { tenant: 'test' },
          {},
          {
            'sec-fetch-dest': 'empty',
            accept: 'application/json',
          },
        );

        await auth(req as never, res as never);

        // The session poll and the CSRF fetch reach this same handler. A redirect would deliver an
        // HTML page to `response.json()`, so the browser's fix must not become their bug.
        expect(res.redirect).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith(
          expect.objectContaining({ error: 'unknown_workspace' }),
        );
      });
    });

    it('fences the cookie too, not only the query string', async () => {
      mockAdmitRealmFromCatalog.mockResolvedValue('absent');
      const { req, res } = driver({}, { vv_tenant: 'test' });

      await auth(req as never, res as never);

      // An administrator returning with a session cookie must not be quietly moved to another
      // workspace on their second request either.
      expect(mockAdmitRealmFromCatalog).toHaveBeenCalledWith('test');
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });
});

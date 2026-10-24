jest.mock('@/lib/auth/nextauth-token', () => ({
  readNextAuthToken: jest.fn(),
}));

jest.mock('@/lib/auth/session-store', () => ({
  acquireAuthSessionRefreshLock: jest.fn(),
  readAuthSession: jest.fn(),
  releaseAuthSessionRefreshLock: jest.fn(),
  saveAuthSession: jest.fn(),
  touchAuthSession: jest.fn(async (_sessionHandle, session) => session),
  waitForAuthSessionRefresh: jest.fn(),
}));

jest.mock('@/lib/auth/keycloak', () => ({
  refreshStoredAuthSession: jest.fn(),
}));

jest.mock('@/lib/auth/local-e2e-auth', () => ({
  isLocalE2EAuthEnabled: jest.fn(() => false),
}));

jest.mock('@/lib/server/rate-limit', () => ({
  consumeWebRateLimit: jest.fn().mockResolvedValue({
    allowed: true,
    remaining: 99,
    limit: 100,
    resetMs: 60_000,
    failOpen: false,
  }),
  nextRequestRateLimitIdentifiers: jest.fn().mockReturnValue(['203.0.113.5']),
  webBffRateLimitConfig: jest.fn().mockReturnValue({ enabled: true, limit: 100, windowMs: 60_000 }),
}));

import {
  acquireAuthSessionRefreshLock,
  readAuthSession,
  releaseAuthSessionRefreshLock,
  saveAuthSession,
  touchAuthSession,
  type StoredAuthSession,
  waitForAuthSessionRefresh,
} from './session-store';
import { refreshStoredAuthSession } from './keycloak';
import { readNextAuthToken } from './nextauth-token';
import { requireRequestAuth } from './request-auth';
import { consumeWebRateLimit } from '@/lib/server/rate-limit';
import { authenticatedScope, AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';

const readNextAuthTokenMock = readNextAuthToken as jest.Mock;
const readAuthSessionMock = readAuthSession as jest.Mock;
const acquireRefreshLockMock = acquireAuthSessionRefreshLock as jest.Mock;
const releaseRefreshLockMock = releaseAuthSessionRefreshLock as jest.Mock;
const saveAuthSessionMock = saveAuthSession as jest.Mock;
const touchAuthSessionMock = touchAuthSession as jest.Mock;
const waitForAuthSessionRefreshMock = waitForAuthSessionRefresh as jest.Mock;
const refreshStoredAuthSessionMock = refreshStoredAuthSession as jest.Mock;
const consumeWebRateLimitMock = consumeWebRateLimit as jest.Mock;

function buildStoredSession(overrides: Partial<StoredAuthSession> = {}): StoredAuthSession {
  return {
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    idToken: 'id-token',
    accessTokenExpires: Date.now() + 60_000,
    accessTokenIssuedAt: Date.now(),
    authMode: 'oidc',
    tenant: 'demo',
    ...overrides,
  };
}

describe('requireRequestAuth', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.AUTH_ACCESS_TOKEN_REFRESH_SKEW_MS;
    consumeWebRateLimitMock.mockResolvedValue({
      allowed: true,
      remaining: 99,
      limit: 100,
      resetMs: 60_000,
      failOpen: false,
    });
    readNextAuthTokenMock.mockResolvedValue({
      sub: 'user-1',
      tenant: 'demo',
      roles: ['admin'],
      authMode: 'oidc',
      sessionHandle: 'session-handle',
    });
    releaseRefreshLockMock.mockResolvedValue(undefined);
    saveAuthSessionMock.mockResolvedValue(undefined);
  });

  it('uses a stored session without refreshing while the access token is outside the refresh skew', async () => {
    const stored = buildStoredSession({ accessTokenExpires: Date.now() + 60_000 });
    readAuthSessionMock.mockResolvedValue(stored);

    const auth = await requireRequestAuth({} as never);

    expect(auth).toMatchObject({
      subject: 'user-1',
      accessToken: 'access-token',
      tenant: 'demo',
    });
    expect(acquireRefreshLockMock).not.toHaveBeenCalled();
    expect(touchAuthSessionMock).toHaveBeenCalledWith('session-handle', stored);
    expect(refreshStoredAuthSessionMock).not.toHaveBeenCalled();
  });

  it.each([
    ['foreign tenant', { tenant: 'other' }],
    ['another user', { subject: 'other' }],
    ['another login', { sessionHandle: 'other' }],
  ] as const)('rejects a captured %s before reading credentials or forwarding data', async (_label, changed) => {
    const expected = authenticatedScope({ tenant: 'demo', subject: 'user-1', sessionHandle: 'session-handle', ...changed }, 'authenticated');
    const response = await requireRequestAuth({ headers: new Headers({ [AUTHENTICATED_SCOPE_HEADER]: expected! }) } as never);
    expect(response).toMatchObject({ status: 409 });
    expect((response as Response).headers.get(AUTHENTICATED_SCOPE_HEADER)).toBe('changed');
    expect(readAuthSessionMock).not.toHaveBeenCalled();
    expect(touchAuthSessionMock).not.toHaveBeenCalled();
  });

  it('accepts an exact browser lifetime without changing legacy machine admission', async () => {
    readAuthSessionMock.mockResolvedValue(buildStoredSession());
    const expected = authenticatedScope({ tenant: 'demo', subject: 'user-1', sessionHandle: 'session-handle' }, 'authenticated');
    const response = await requireRequestAuth({ headers: new Headers({ [AUTHENTICATED_SCOPE_HEADER]: expected! }) } as never);
    expect(response).toMatchObject({ subject: 'user-1', tenant: 'demo', accessToken: 'access-token' });
  });

  it('returns a 429 Retry-After response before auth when the BFF limit is exhausted', async () => {
    consumeWebRateLimitMock.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 15,
      limit: 100,
      remaining: 0,
      resetMs: 15_000,
      failOpen: false,
    });

    const response = await requireRequestAuth({
      nextUrl: { pathname: '/web-api/reports/summary' },
    } as never);

    expect(response).toMatchObject({ status: 429 });
    if (!('headers' in response)) throw new Error('Expected rate-limit response');
    expect(response.headers.get('Retry-After')).toBe('15');
    expect(readNextAuthTokenMock).not.toHaveBeenCalled();
  });

  it('refreshes a near-expiry stored session under a per-session lock', async () => {
    const stored = buildStoredSession({
      accessToken: 'old-access-token',
      accessTokenExpires: Date.now() + 1_000,
    });
    const refreshed = buildStoredSession({
      accessToken: 'new-access-token',
      accessTokenExpires: Date.now() + 60_000,
      accessTokenIssuedAt: Date.now() + 1_000,
    });
    readAuthSessionMock.mockResolvedValue(stored);
    acquireRefreshLockMock.mockResolvedValue('lock-token');
    refreshStoredAuthSessionMock.mockResolvedValue(refreshed);

    const auth = await requireRequestAuth({} as never);

    expect(refreshStoredAuthSessionMock).toHaveBeenCalledWith(stored);
    expect(saveAuthSessionMock).toHaveBeenCalledWith('session-handle', refreshed);
    expect(releaseRefreshLockMock).toHaveBeenCalledWith('session-handle', 'lock-token');
    expect(auth).toMatchObject({ accessToken: 'new-access-token' });
  });

  it('waits for a peer refresh instead of racing the same refresh token', async () => {
    const stored = buildStoredSession({
      accessToken: 'old-access-token',
      accessTokenExpires: Date.now() + 1_000,
      accessTokenIssuedAt: 100,
    });
    const refreshedByPeer = buildStoredSession({
      accessToken: 'peer-access-token',
      accessTokenExpires: Date.now() + 60_000,
      accessTokenIssuedAt: 200,
    });
    readAuthSessionMock.mockResolvedValue(stored);
    acquireRefreshLockMock.mockResolvedValue(null);
    waitForAuthSessionRefreshMock.mockResolvedValue(refreshedByPeer);

    const auth = await requireRequestAuth({} as never);

    expect(waitForAuthSessionRefreshMock).toHaveBeenCalledWith('session-handle', 100);
    expect(refreshStoredAuthSessionMock).not.toHaveBeenCalled();
    expect(auth).toMatchObject({ accessToken: 'peer-access-token' });
  });

  it('returns unauthorized when the Redis session expired by idle or absolute lifetime', async () => {
    readAuthSessionMock.mockResolvedValue(null);

    const response = await requireRequestAuth({} as never);

    expect(response).toMatchObject({ status: 401 });
    expect(touchAuthSessionMock).not.toHaveBeenCalled();
  });

  it('returns unauthorized when an expired stored session cannot be refreshed', async () => {
    const expired = buildStoredSession({
      accessTokenExpires: Date.now() - 1_000,
    });
    readAuthSessionMock.mockResolvedValue(expired);
    acquireRefreshLockMock.mockResolvedValue('lock-token');
    refreshStoredAuthSessionMock.mockResolvedValue(null);

    const response = await requireRequestAuth({} as never);

    expect(response).toMatchObject({ status: 401 });
  });
});

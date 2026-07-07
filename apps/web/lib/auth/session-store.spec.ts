const mockStore = new Map<string, string>();
const primaryRedis = {
  set: jest.fn(async (key: string, value: string) => {
    mockStore.set(key, value);
  }),
  get: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  del: jest.fn(async (key: string) => {
    const existed = mockStore.delete(key);
    return existed ? 1 : 0;
  }),
};
const replacementRedis = {
  set: jest.fn(async (key: string, value: string) => {
    mockStore.set(key, value);
  }),
  get: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  del: jest.fn(async (key: string) => {
    const existed = mockStore.delete(key);
    return existed ? 1 : 0;
  }),
};
const getAuthRedis = jest.fn((forceRefresh?: boolean) =>
  forceRefresh ? replacementRedis : primaryRedis,
);

jest.mock('@/lib/auth/auth-redis', () => ({
  getAuthRedis,
}));

import {
  createAuthSession,
  isAuthSessionExpired,
  readAuthSession,
  rotateAuthSession,
  type StoredAuthSession,
} from './session-store';

function buildSession(overrides: Partial<StoredAuthSession> = {}): StoredAuthSession {
  return {
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    idToken: 'id-token',
    accessTokenExpires: Date.now() + 60 * 60 * 1000,
    accessTokenIssuedAt: Date.now(),
    authMode: 'oidc',
    tenant: 'tenant-a',
    ...overrides,
  };
}

describe('auth session store', () => {
  beforeEach(() => {
    mockStore.clear();
    jest.clearAllMocks();
    getAuthRedis.mockImplementation((forceRefresh?: boolean) =>
      forceRefresh ? replacementRedis : primaryRedis,
    );
  });

  it('creates a high-entropy opaque handle', async () => {
    const sessionHandle = await createAuthSession(buildSession());

    expect(sessionHandle).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(sessionHandle).toHaveLength(43);
    expect(sessionHandle).not.toMatch(/^[0-9a-f]{32}$/);
    expect(await readAuthSession(sessionHandle)).toMatchObject({
      accessToken: 'access-token',
      authMode: 'oidc',
      tenant: 'tenant-a',
    });
  });

  it('rotates the handle and invalidates the previous session handle', async () => {
    const oldHandle = await createAuthSession(buildSession());
    const rotatedHandle = await rotateAuthSession(
      oldHandle,
      buildSession({ accessToken: 'access-token-rotated' }),
    );

    expect(rotatedHandle).toHaveLength(43);
    expect(rotatedHandle).not.toBe(oldHandle);
    expect(await readAuthSession(oldHandle)).toBeNull();
    expect(await readAuthSession(rotatedHandle)).toMatchObject({
      accessToken: 'access-token-rotated',
      authMode: 'oidc',
      tenant: 'tenant-a',
    });
  });

  it('recreates the Redis client when the connection is closed mid-command', async () => {
    primaryRedis.set.mockRejectedValueOnce(new Error('Connection is closed.'));

    const sessionHandle = await createAuthSession(buildSession());

    expect(getAuthRedis).toHaveBeenNthCalledWith(1);
    expect(getAuthRedis).toHaveBeenNthCalledWith(2, true);
    expect(await readAuthSession(sessionHandle)).toMatchObject({
      accessToken: 'access-token',
      authMode: 'oidc',
      tenant: 'tenant-a',
    });
  });

  it('rejects sessions past the absolute maximum lifetime', async () => {
    const now = Date.now();
    expect(
      isAuthSessionExpired(
        buildSession({
          createdAt: now - 9 * 60 * 60 * 1000,
          lastSeenAt: now,
        }),
        now,
      ),
    ).toBe(true);
  });

  it('rejects sessions idle beyond the server idle timeout', async () => {
    const now = Date.now();
    expect(
      isAuthSessionExpired(
        buildSession({
          createdAt: now - 10 * 60 * 1000,
          lastSeenAt: now - 31 * 60 * 1000,
        }),
        now,
      ),
    ).toBe(true);
  });
});

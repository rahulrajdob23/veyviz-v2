export {};
const redisCommands = {
  set: jest.fn(),
  incr: jest.fn(),
  pttl: jest.fn(),
  pexpire: jest.fn(),
};

const mockRedisConstructor = jest.fn(() => redisCommands);

jest.mock('ioredis', () => ({
  __esModule: true,
  default: mockRedisConstructor,
}));

async function loadRateLimit(env: Record<string, string | undefined>) {
  jest.resetModules();
  mockRedisConstructor.mockClear();
  delete (global as { webRateLimitRedis?: unknown }).webRateLimitRedis;
  delete (global as { webRateLimitErrorHandlerAttached?: unknown })
    .webRateLimitErrorHandlerAttached;
  Object.assign(process.env, {
    WEB_RATE_LIMIT_REDIS_URL: undefined,
    RATE_LIMIT_REDIS_URL: undefined,
    AUTH_REDIS_URL: undefined,
    REDIS_AUTH_URL: undefined,
    REDIS_URL: undefined,
    RATE_LIMIT_KEY_SALT: undefined,
    NEXTAUTH_SECRET: undefined,
    ...env,
  });
  return import('./rate-limit');
}

describe('web Redis abuse rate limit', () => {
  beforeEach(() => {
    Object.values(redisCommands).forEach((command) => command.mockReset());
    redisCommands.pttl.mockResolvedValue(60_000);
    redisCommands.pexpire.mockResolvedValue(1);
  });

  it('allows within the fixed window and stores only hashed identifiers in Redis keys', async () => {
    redisCommands.set.mockResolvedValue(null);
    redisCommands.incr.mockResolvedValue(2);
    const { consumeWebRateLimit } = await loadRateLimit({
      WEB_RATE_LIMIT_REDIS_URL: 'redis://web-rate-limit:6379/0',
      RATE_LIMIT_KEY_SALT: 'unit-test-salt',
    });

    const result = await consumeWebRateLimit({
      scope: 'web-bff',
      identifiers: ['203.0.113.24', 'user-123'],
      limit: 3,
      windowMs: 60_000,
    });

    expect(result).toMatchObject({ allowed: true, remaining: 1, failOpen: false });
    expect(mockRedisConstructor).toHaveBeenCalledWith(
      'redis://web-rate-limit:6379/0',
      expect.objectContaining({ lazyConnect: true }),
    );
    const key = redisCommands.set.mock.calls[0]?.[0] as string;
    expect(key).toMatch(/^rl:web:/);
    expect(key).not.toContain('203.0.113.24');
    expect(key).not.toContain('user-123');
  });

  it('returns Retry-After metadata when the window is exhausted', async () => {
    redisCommands.set.mockResolvedValue(null);
    redisCommands.incr.mockResolvedValue(4);
    redisCommands.pttl.mockResolvedValue(12_400);
    const { consumeWebRateLimit } = await loadRateLimit({
      WEB_RATE_LIMIT_REDIS_URL: 'redis://web-rate-limit:6379/0',
      RATE_LIMIT_KEY_SALT: 'unit-test-salt',
    });

    const result = await consumeWebRateLimit({
      scope: 'auth',
      identifiers: ['198.51.100.9'],
      limit: 3,
      windowMs: 60_000,
    });

    expect(result).toMatchObject({
      allowed: false,
      retryAfterSeconds: 13,
      remaining: 0,
      failOpen: false,
    });
  });

  it('fails open when Redis is unavailable or not configured', async () => {
    const { consumeWebRateLimit } = await loadRateLimit({});

    await expect(
      consumeWebRateLimit({
        scope: 'web-bff',
        identifiers: ['203.0.113.24'],
        limit: 1,
        windowMs: 60_000,
      }),
    ).resolves.toMatchObject({ allowed: true, failOpen: true });
    expect(mockRedisConstructor).not.toHaveBeenCalled();
  });

  it('fails open when Redis client construction fails', async () => {
    mockRedisConstructor.mockImplementationOnce(() => {
      throw new Error('invalid redis url');
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { consumeWebRateLimit } = await loadRateLimit({
      WEB_RATE_LIMIT_REDIS_URL: 'not-a-redis-url',
    });

    try {
      await expect(
        consumeWebRateLimit({
          scope: 'web-bff',
          identifiers: ['203.0.113.24'],
          limit: 1,
          windowMs: 60_000,
        }),
      ).resolves.toMatchObject({ allowed: true, failOpen: true });
    } finally {
      warn.mockRestore();
    }
  });

  it('uses a separate higher default for auth session polling', async () => {
    const { authRateLimitConfig, authSessionRateLimitConfig } = await loadRateLimit({});

    expect(authRateLimitConfig()).toMatchObject({ enabled: true, limit: 20, windowMs: 60_000 });
    expect(authSessionRateLimitConfig()).toMatchObject({
      enabled: true,
      limit: 120,
      windowMs: 60_000,
    });
  });

  it('allows auth session polling limits to be configured independently', async () => {
    const { authSessionRateLimitConfig } = await loadRateLimit({
      WEB_AUTH_RATE_LIMIT_ENABLED: 'false',
      WEB_AUTH_SESSION_RATE_LIMIT_ENABLED: 'true',
      WEB_AUTH_SESSION_RATE_LIMIT_LIMIT: '300',
      WEB_AUTH_SESSION_RATE_LIMIT_WINDOW_MS: '120000',
    });

    expect(authSessionRateLimitConfig()).toEqual({
      enabled: true,
      limit: 300,
      windowMs: 120_000,
    });
  });

  it('uses the trusted proxy position from X-Forwarded-For instead of spoofable first values', async () => {
    const { nextApiRateLimitIdentifiers, nextRequestRateLimitIdentifiers } = await loadRateLimit({
      RATE_LIMIT_TRUSTED_PROXY_HOPS: '1',
    });

    expect(
      nextApiRateLimitIdentifiers({
        headers: {
          'x-forwarded-for': '192.0.2.123, 203.0.113.24, 35.191.0.1',
          'user-agent': 'spoofable-agent',
          authorization: 'Bearer spoofable-token',
        },
        socket: { remoteAddress: '10.0.0.1' },
      } as never),
    ).toEqual(['ip:203.0.113.24']);

    expect(
      nextRequestRateLimitIdentifiers({
        headers: new Headers({
          'x-forwarded-for': '198.51.100.55, 203.0.113.24, 35.191.0.1',
          'user-agent': 'spoofable-agent',
        }),
      } as never),
    ).toEqual(['ip:203.0.113.24']);
  });

  it('falls back to socket IP for Next API routes when forwarded chain is not trusted', async () => {
    const { nextApiRateLimitIdentifiers, nextRequestRateLimitIdentifiers } = await loadRateLimit({
      RATE_LIMIT_TRUSTED_PROXY_HOPS: '1',
    });

    expect(
      nextApiRateLimitIdentifiers({
        headers: { 'x-forwarded-for': '192.0.2.123' },
        socket: { remoteAddress: '10.0.0.1' },
      } as never),
    ).toEqual(['ip:10.0.0.1']);

    expect(
      nextRequestRateLimitIdentifiers({
        headers: new Headers({ 'x-forwarded-for': '192.0.2.123' }),
      } as never),
    ).toEqual(['ip:unknown']);
  });
});

import { RedisRateLimitService } from './rate-limit.service';

describe('RedisRateLimitService', () => {
  const redis = {
    connect: jest.fn(),
    set: jest.fn(),
    incr: jest.fn(),
    pttl: jest.fn(),
    pexpire: jest.fn(),
  };

  beforeEach(() => {
    Object.values(redis).forEach((command) => command.mockReset());
    redis.connect.mockResolvedValue(undefined);
    redis.pttl.mockResolvedValue(60_000);
    redis.pexpire.mockResolvedValue(1);
  });

  it('limits by hashed keys without storing raw IPs or user identifiers', async () => {
    redis.set.mockResolvedValue(null);
    redis.incr.mockResolvedValue(2);
    const service = new RedisRateLimitService({
      redisFactory: () => redis,
      redisUrl: 'redis://gateway-rate-limit:6379/0',
      keySalt: 'unit-test-salt',
    });

    const result = await service.consume({
      scope: 'api',
      identifiers: ['203.0.113.10', 'user-123'],
      limit: 3,
      windowMs: 60_000,
    });

    expect(redis.connect).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      allowed: true,
      remaining: 1,
      failOpen: false,
    });
    const key = redis.set.mock.calls[0]?.[0] as string;
    expect(key).toMatch(/^rl:api-gateway:/);
    expect(key).not.toContain('203.0.113.10');
    expect(key).not.toContain('user-123');
  });

  it('returns Retry-After seconds when the fixed window is exhausted', async () => {
    redis.set.mockResolvedValue(null);
    redis.incr.mockResolvedValue(11);
    redis.pttl.mockResolvedValue(9_250);
    const service = new RedisRateLimitService({
      redisFactory: () => redis,
      redisUrl: 'redis://gateway-rate-limit:6379/0',
      keySalt: 'unit-test-salt',
    });

    const result = await service.consume({
      scope: 'api',
      identifiers: ['198.51.100.2'],
      limit: 10,
      windowMs: 60_000,
    });

    expect(result).toMatchObject({
      allowed: false,
      retryAfterSeconds: 10,
      remaining: 0,
      failOpen: false,
    });
  });

  it('fails open when Redis is not configured or unavailable', async () => {
    const warn = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    const unconfigured = new RedisRateLimitService({ redisUrl: '' });
    try {
      await expect(
        unconfigured.consume({
          scope: 'api',
          identifiers: ['203.0.113.10'],
          limit: 1,
          windowMs: 60_000,
        }),
      ).resolves.toMatchObject({ allowed: true, failOpen: true });

      redis.set.mockRejectedValue(new Error('redis down'));
      const unavailable = new RedisRateLimitService({
        redisFactory: () => redis,
        redisUrl: 'redis://gateway-rate-limit:6379/0',
      });
      await expect(
        unavailable.consume({
          scope: 'api',
          identifiers: ['203.0.113.10'],
          limit: 1,
          windowMs: 60_000,
        }),
      ).resolves.toMatchObject({ allowed: true, failOpen: true });
    } finally {
      warn.mockRestore();
    }
  });

  it('fails open when Redis client construction fails', async () => {
    const warn = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    const service = new RedisRateLimitService({
      redisFactory: () => {
        throw new Error('invalid redis url');
      },
      redisUrl: 'not-a-redis-url',
    });

    try {
      await expect(
        service.consume({
          scope: 'api',
          identifiers: ['203.0.113.10'],
          limit: 1,
          windowMs: 60_000,
        }),
      ).resolves.toMatchObject({ allowed: true, failOpen: true });
    } finally {
      warn.mockRestore();
    }
  });
});

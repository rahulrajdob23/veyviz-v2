export {};
const mockRedisConstructor = jest.fn().mockImplementation(function RedisMock(this: {
  status: string;
  on: jest.Mock;
}) {
  this.status = 'ready';
  this.on = jest.fn();
});

jest.mock('ioredis', () => ({
  __esModule: true,
  default: mockRedisConstructor,
}));

jest.mock('node:fs', () => ({
  existsSync: jest.fn((filePath: string) => filePath === '/run/secrets/veyviz/AUTH_REDIS_URL'),
  readFileSync: jest.fn(() => 'redis://auth-file:6379\n'),
}));

const ORIGINAL_ENV = process.env;

async function loadAuthRedis(env: Record<string, string | undefined>) {
  jest.resetModules();
  mockRedisConstructor.mockClear();
  delete (global as { authRedis?: unknown }).authRedis;
  delete (global as { authRedisErrorHandledClients?: unknown }).authRedisErrorHandledClients;
  process.env = {
    ...ORIGINAL_ENV,
    AUTH_REDIS_URL: undefined,
    AUTH_REDIS_URL_FILE: undefined,
    REDIS_AUTH_URL: undefined,
    REDIS_AUTH_URL_FILE: undefined,
    REDIS_URL: undefined,
    NODE_ENV: 'test',
    ...env,
  };
  return import('./auth-redis');
}

describe('auth Redis client', () => {
  afterEach(() => {
    process.env = ORIGINAL_ENV;
  });

  it('prefers AUTH_REDIS_URL over other Redis URLs', async () => {
    await loadAuthRedis({
      AUTH_REDIS_URL: 'redis://auth-primary:6379',
      REDIS_AUTH_URL: 'redis://auth-legacy:6379',
      REDIS_URL: 'redis://telemetry:6379',
    });

    expect(mockRedisConstructor).toHaveBeenCalledWith(
      'redis://auth-primary:6379',
      expect.objectContaining({ lazyConnect: true }),
    );
  });

  it('prefers Secret Manager file mounted AUTH_REDIS_URL for GKE', async () => {
    await loadAuthRedis({
      AUTH_REDIS_URL_FILE: '/run/secrets/veyviz/AUTH_REDIS_URL',
      AUTH_REDIS_URL: 'redis://auth-env:6379',
    });

    expect(mockRedisConstructor).toHaveBeenCalledWith(
      'redis://auth-file:6379',
      expect.objectContaining({ lazyConnect: true }),
    );
  });

  it('falls back to REDIS_AUTH_URL and then REDIS_URL', async () => {
    await loadAuthRedis({
      REDIS_AUTH_URL: 'redis://auth-legacy:6379',
      REDIS_URL: 'redis://telemetry:6379',
    });
    expect(mockRedisConstructor).toHaveBeenLastCalledWith(
      'redis://auth-legacy:6379',
      expect.any(Object),
    );

    await loadAuthRedis({
      REDIS_URL: 'redis://telemetry:6379',
    });
    expect(mockRedisConstructor).toHaveBeenLastCalledWith(
      'redis://telemetry:6379',
      expect.any(Object),
    );
  });

  it('creates a replacement client when forced', async () => {
    const { getAuthRedis } = await loadAuthRedis({
      AUTH_REDIS_URL: 'redis://auth-primary:6379',
    });

    const first = getAuthRedis();
    const second = getAuthRedis(true);

    expect(first).not.toBe(second);
    expect(mockRedisConstructor).toHaveBeenCalledTimes(2);
  });
});

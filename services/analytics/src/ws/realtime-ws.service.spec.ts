import Redis from 'ioredis';
import { WebSocket } from 'ws';
import { RealtimeWsService, type TenantWebSocket } from './realtime-ws.service';

jest.mock('ioredis', () => jest.fn());

describe('Analytics RealtimeWsService tenant isolation', () => {
  it('does not broadcast analytics events when tenant context is missing', () => {
    const service = new RealtimeWsService();
    const tenantClient = makeClient({ tenantId: 'tenant-a' });
    const otherTenantClient = makeClient({ tenantId: 'tenant-b' });
    service.setServer({ clients: new Set([tenantClient, otherTenantClient]) } as never);

    service.broadcast({ kind: 'analytics_update', items: [] });

    expect(tenantClient.send).not.toHaveBeenCalled();
    expect(otherTenantClient.send).not.toHaveBeenCalled();
  });

  it('broadcasts analytics events only to the matching tenant', () => {
    const service = new RealtimeWsService();
    const tenantClient = makeClient({ tenantId: 'tenant-a' });
    const otherTenantClient = makeClient({ tenantId: 'tenant-b' });
    service.setServer({ clients: new Set([tenantClient, otherTenantClient]) } as never);

    service.broadcast({ kind: 'analytics_update', items: [] }, 'tenant-a');

    expect(tenantClient.send).toHaveBeenCalledTimes(1);
    expect(otherTenantClient.send).not.toHaveBeenCalled();
  });
});

describe('Analytics RealtimeWsService Redis startup recovery', () => {
  const redisEnvironmentKeys = [
    'REDIS_URL',
    'REDIS_URL_FILE',
    'WATCHLIST_REDIS_URL',
    'WATCHLIST_REDIS_URL_FILE',
  ] as const;
  const originalEnvironment = Object.fromEntries(
    redisEnvironmentKeys.map((key) => [key, process.env[key]]),
  );

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    (Redis as unknown as jest.Mock).mockReset();
    delete process.env.REDIS_URL_FILE;
    delete process.env.WATCHLIST_REDIS_URL;
    delete process.env.WATCHLIST_REDIS_URL_FILE;
    process.env.REDIS_URL = 'redis://unused.invalid:6379';
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    for (const key of redisEnvironmentKeys) {
      const value = originalEnvironment[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('keeps boot alive when Redis is unavailable, then connects both clients on retry', async () => {
    const firstPublisher = makeRedisClient({
      connect: jest.fn().mockRejectedValue(new Error('connection unavailable')),
    });
    const publisher = makeRedisClient();
    const subscriber = makeRedisClient();
    (Redis as unknown as jest.Mock)
      .mockImplementationOnce(() => firstPublisher)
      .mockImplementationOnce(() => publisher)
      .mockImplementationOnce(() => subscriber);

    const service = new RealtimeWsService();
    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(firstPublisher.disconnect).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(10_000);

    expect(publisher.connect).toHaveBeenCalledTimes(1);
    expect(subscriber.connect).toHaveBeenCalledTimes(1);
    expect(subscriber.subscribe).toHaveBeenCalledWith('alerts:realtime');
    await service.onModuleDestroy();
  });

  it('cleans up both partial clients when subscriber startup fails', async () => {
    const publisher = makeRedisClient();
    const subscriber = makeRedisClient({
      connect: jest.fn().mockRejectedValue(new Error('connection unavailable')),
    });
    (Redis as unknown as jest.Mock)
      .mockImplementationOnce(() => publisher)
      .mockImplementationOnce(() => subscriber);

    const service = new RealtimeWsService();
    await expect(service.onModuleInit()).resolves.toBeUndefined();

    expect(publisher.disconnect).toHaveBeenCalledTimes(1);
    expect(subscriber.disconnect).toHaveBeenCalledTimes(1);
    await service.onModuleDestroy();
  });

  it('cancels a scheduled Redis retry during shutdown', async () => {
    const publisher = makeRedisClient({
      connect: jest.fn().mockRejectedValue(new Error('connection unavailable')),
    });
    (Redis as unknown as jest.Mock).mockImplementation(() => publisher);

    const service = new RealtimeWsService();
    await service.onModuleInit();
    await service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(10_000);

    expect(Redis).toHaveBeenCalledTimes(1);
  });
});

function makeClient(
  overrides: Partial<TenantWebSocket> = {},
): TenantWebSocket & { send: ReturnType<typeof jest.fn> } {
  return {
    readyState: WebSocket.OPEN,
    send: jest.fn(),
    ...overrides,
  } as unknown as TenantWebSocket & { send: ReturnType<typeof jest.fn> };
}

function makeRedisClient(overrides: Record<string, unknown> = {}) {
  return {
    connect: jest.fn().mockResolvedValue(undefined),
    disconnect: jest.fn(),
    on: jest.fn(),
    publish: jest.fn().mockResolvedValue(1),
    subscribe: jest.fn().mockResolvedValue(1),
    ...overrides,
  };
}

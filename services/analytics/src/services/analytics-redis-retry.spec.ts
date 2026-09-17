/* eslint-disable @typescript-eslint/no-explicit-any */

import Redis from 'ioredis';
import { ClientProxyFactory } from '@nestjs/microservices';
import { AnalyticsService } from './analytics.service';

jest.mock('ioredis', () => jest.fn());

/**
 * Every camera event this service records arrives on Redis streams, and the
 * health check reports that the process loaded rather than that the consumers
 * started. So a boot-time connection failure used to leave a pod that stayed
 * Ready for the rest of its life while recording nothing at all — dashboards
 * showing zero footfall, zero perimeter crossings and zero plates as fact —
 * until a human noticed and restarted it. This pins the retry that replaces it.
 */
describe('AnalyticsService Redis connection', () => {
  const buildService = () =>
    new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { broadcast: jest.fn() } as never,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    (Redis as unknown as jest.Mock).mockReset();
    jest.spyOn(ClientProxyFactory, 'create').mockReturnValue({
      close: jest.fn(),
      send: jest.fn(),
      emit: jest.fn(),
      connect: jest.fn(),
    } as any);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('retries a boot connection that failed instead of going permanently deaf', async () => {
    jest.useFakeTimers();
    const connect = jest
      .fn()
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValueOnce(undefined);
    const client = {
      connect,
      disconnect: jest.fn(),
      quit: jest.fn().mockResolvedValue(undefined),
      // Parks the stream consumers on their own backoff timer rather than
      // spinning, so the retry is what this test observes.
      xrevrange: jest.fn().mockResolvedValue([]),
      xread: jest.fn().mockRejectedValue(new Error('stream unavailable')),
    };
    (Redis as unknown as jest.Mock).mockImplementation(() => client);

    const service = buildService();
    await service.onModuleInit();

    expect(connect).toHaveBeenCalledTimes(1);
    expect(client.disconnect).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(10_000);
    expect(connect).toHaveBeenCalledTimes(2);

    await service.onModuleDestroy();
  });

  it('does not schedule a retry once connected', async () => {
    jest.useFakeTimers();
    const connect = jest.fn().mockResolvedValue(undefined);
    const client = {
      connect,
      disconnect: jest.fn(),
      quit: jest.fn().mockResolvedValue(undefined),
      xrevrange: jest.fn().mockResolvedValue([]),
      xread: jest.fn().mockRejectedValue(new Error('stream unavailable')),
    };
    (Redis as unknown as jest.Mock).mockImplementation(() => client);

    const service = buildService();
    await service.onModuleInit();

    jest.advanceTimersByTime(60_000);
    expect(connect).toHaveBeenCalledTimes(1);

    await service.onModuleDestroy();
  });

  it('does not restart consumers when a retry connects after shutdown', async () => {
    jest.useFakeTimers();
    let releaseSecondConnect: (() => void) | undefined;
    const connect = jest
      .fn()
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            releaseSecondConnect = resolve;
          }),
      );
    const client = {
      connect,
      disconnect: jest.fn(),
      quit: jest.fn().mockResolvedValue(undefined),
      xrevrange: jest.fn().mockResolvedValue([]),
      xread: jest.fn().mockRejectedValue(new Error('stream unavailable')),
    };
    (Redis as unknown as jest.Mock).mockImplementation(() => client);

    const service = buildService();
    await service.onModuleInit();

    jest.advanceTimersByTime(10_000);
    expect(connect).toHaveBeenCalledTimes(2);

    // Shutdown lands while the retry's connect() is still in flight.
    await service.onModuleDestroy();
    releaseSecondConnect?.();
    await Promise.resolve();
    await Promise.resolve();

    expect((service as any).running).toBe(false);
    expect((service as any).flushTimer).toBeNull();
    expect((service as any).registryRefreshTimer).toBeNull();
  });

  it('consumes the first event that arrives after an empty stream poll', async () => {
    const service = buildService();
    const internal = service as any;
    const fields = ['meta', JSON.stringify({ kind: 'perimeter_data', tenant_id: 'test1' })];
    const xread = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce([['analytics:perimeter', [['1-0', fields]]]])
      .mockImplementationOnce(async () => {
        internal.running = false;
        return null;
      });
    internal.redis = {
      xrevrange: jest.fn().mockResolvedValue([]),
      xread,
    };
    internal.running = true;
    const accumulate = jest.spyOn(internal, 'accumulate').mockResolvedValue(undefined);

    await internal.consumeStream({ key: 'analytics:perimeter', type: 'perimeter' });

    expect(internal.redis.xrevrange).toHaveBeenCalledWith(
      'analytics:perimeter',
      '+',
      '-',
      'COUNT',
      1,
    );
    expect(xread.mock.calls[0].at(-1)).toBe('0-0');
    expect(xread.mock.calls[1].at(-1)).toBe('0-0');
    expect(accumulate).toHaveBeenCalledWith(fields, 'perimeter', {
      sourceStreamName: 'analytics:perimeter',
      sourceMessageId: '1-0',
    });
  });

  it('starts after the existing tail so historical events are not replayed', async () => {
    const service = buildService();
    const internal = service as any;
    const xread = jest.fn().mockImplementationOnce(async () => {
      internal.running = false;
      return null;
    });
    internal.redis = {
      xrevrange: jest.fn().mockResolvedValue([['9-0', ['meta', '{}']]]),
      xread,
    };
    internal.running = true;
    const accumulate = jest.spyOn(internal, 'accumulate').mockResolvedValue(undefined);

    await internal.consumeStream({ key: 'analytics:perimeter', type: 'perimeter' });

    expect(xread.mock.calls[0].at(-1)).toBe('9-0');
    expect(accumulate).not.toHaveBeenCalled();
  });
});

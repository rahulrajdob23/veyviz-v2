import type { RedisPublisherRuntimeRegistry } from './redis-publisher-runtime-registry-client';
import { RedisPublisherRuntimeRegistryRefresh } from './redis-publisher-runtime-registry-refresh';

function registry(revisionCharacter: string): RedisPublisherRuntimeRegistry {
  return {
    publishers: [
      {
        publisherId: 'kgf-ai',
        tenantId: 'kgf-studio',
        username: 'redis_kgf_ai_writer',
        status: 'active',
        allowedStreams: ['analytics:lnpr'],
      },
    ],
    streams: ['tenant:kgf-studio:analytics:lnpr'],
    aclFragment: 'user redis_kgf_ai_writer on',
    revision: revisionCharacter.repeat(64),
  };
}

describe('RedisPublisherRuntimeRegistryRefresh', () => {
  it('retains the last-known-good registry and backs off a failed owner refresh', async () => {
    let now = 10_000;
    const initial = registry('a');
    const refreshed = registry('b');
    const loader = {
      loadRegistry: jest
        .fn<Promise<RedisPublisherRuntimeRegistry>, []>()
        .mockResolvedValueOnce(refreshed)
        .mockRejectedValueOnce({ message: 'Mongo temporarily unavailable' }),
    };
    const applyRegistry = jest.fn().mockResolvedValue({ appliedUsers: 1 });
    const refresh = new RedisPublisherRuntimeRegistryRefresh({
      loader,
      initialRegistry: initial,
      refreshMs: 60_000,
      applyRegistry,
      now: () => now,
    });

    await expect(refresh.refreshIfDue()).resolves.toEqual({
      status: 'refreshed',
      registry: refreshed,
      applyResult: { appliedUsers: 1 },
    });
    expect(refresh.currentRegistry).toBe(refreshed);

    now += 60_000;
    await expect(refresh.refreshIfDue()).resolves.toEqual({
      status: 'failed',
      stage: 'load',
      error: { message: 'Mongo temporarily unavailable' },
      consecutiveFailures: 1,
      retryMs: 1000,
    });
    expect(refresh.currentRegistry).toBe(refreshed);
    expect(applyRegistry).toHaveBeenCalledTimes(1);
    expect(refresh.msUntilNextAttempt()).toBe(1000);

    now += 999;
    await expect(refresh.refreshIfDue()).resolves.toEqual({ status: 'not_due' });
    expect(loader.loadRegistry).toHaveBeenCalledTimes(2);
  });

  it('retains the last-known-good registry when ACL application fails', async () => {
    const initial = registry('c');
    const candidate = registry('d');
    const error = new Error('ACL apply timed out');
    const refresh = new RedisPublisherRuntimeRegistryRefresh({
      loader: { loadRegistry: jest.fn().mockResolvedValue(candidate) },
      initialRegistry: initial,
      refreshMs: 10_000,
      applyRegistry: jest.fn().mockRejectedValue(error),
      now: () => 0,
    });

    await expect(refresh.refreshIfDue()).resolves.toEqual({
      status: 'failed',
      stage: 'apply',
      error,
      consecutiveFailures: 1,
      retryMs: 1000,
    });
    expect(refresh.currentRegistry).toBe(initial);
  });

  it('uses bounded exponential retries and resets the failure count after recovery', async () => {
    let now = 0;
    const recovered = registry('e');
    const loader = {
      loadRegistry: jest
        .fn<Promise<RedisPublisherRuntimeRegistry>, []>()
        .mockRejectedValueOnce(new Error('first'))
        .mockRejectedValueOnce(new Error('second'))
        .mockRejectedValueOnce(new Error('third'))
        .mockResolvedValueOnce(recovered)
        .mockRejectedValueOnce(new Error('after recovery')),
    };
    const refresh = new RedisPublisherRuntimeRegistryRefresh({
      loader,
      initialRegistry: registry('f'),
      refreshMs: 5000,
      applyRegistry: jest.fn().mockResolvedValue(undefined),
      now: () => now,
    });

    const retryDelays: number[] = [];
    for (const expectedDelay of [1000, 2000, 4000]) {
      const result = await refresh.refreshIfDue();
      expect(result.status).toBe('failed');
      if (result.status === 'failed') {
        retryDelays.push(result.retryMs);
      }
      now += expectedDelay;
    }
    expect(retryDelays).toEqual([1000, 2000, 4000]);

    await expect(refresh.refreshIfDue()).resolves.toEqual({
      status: 'refreshed',
      registry: recovered,
      applyResult: undefined,
    });
    now += 5000;
    await expect(refresh.refreshIfDue()).resolves.toEqual(
      expect.objectContaining({
        status: 'failed',
        consecutiveFailures: 1,
        retryMs: 1000,
      }),
    );
  });

  it('caps retries at the configured maximum', async () => {
    let now = 0;
    const refresh = new RedisPublisherRuntimeRegistryRefresh({
      loader: { loadRegistry: jest.fn().mockRejectedValue(new Error('offline')) },
      initialRegistry: registry('1'),
      refreshMs: 60_000,
      retryBaseMs: 1000,
      retryMaxMs: 2500,
      applyRegistry: jest.fn(),
      now: () => now,
    });

    const delays: number[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const result = await refresh.refreshIfDue();
      expect(result.status).toBe('failed');
      if (result.status === 'failed') {
        delays.push(result.retryMs);
        now += result.retryMs;
      }
    }
    expect(delays).toEqual([1000, 2000, 2500, 2500]);
  });
});

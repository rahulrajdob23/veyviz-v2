import { runConfiguredViewerRoutes } from './viewer-route-attempts';
import type { ViewerDeliveryPolicy } from '@veyviz/shared/dist/domain/viewer-delivery-policy';

const policy: ViewerDeliveryPolicy = {
  revision: 1, peerAttemptMs: 3000, fallbackDelayMs: 0, startupDeadlineMs: 15000,
  variants: { sd: ['p2p', 'turn', 'cloud', 'jpeg'], hd_source: ['p2p', 'cloud'] },
};

describe('product-configured viewer route attempts', () => {
  afterEach(() => jest.useRealTimers());

  it('uses the configured variant order and stops only on an accepted media route', async () => {
    const attempt = jest.fn(async (route) => {
      if (route === 'p2p') throw new Error('Direct path unavailable');
    });
    await expect(runConfiguredViewerRoutes(policy, 'hd_source', attempt, new AbortController().signal)).resolves.toBe('cloud');
    expect(attempt.mock.calls.map(([route]) => route)).toEqual(['p2p', 'cloud']);
  });

  it('does not invent TURN, cloud or JPEG when only P2P is configured', async () => {
    const attempt = jest.fn(async () => { throw new Error('No direct path'); });
    await expect(runConfiguredViewerRoutes({ ...policy, variants: { sd: ['p2p'], hd_source: ['p2p'] } }, 'sd', attempt, new AbortController().signal)).rejects.toThrow('No direct path');
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('aborts stalled peer attempts and still caps all attempts at the product startup deadline', async () => {
    jest.useFakeTimers();
    const signals: AbortSignal[] = [];
    const attempt = jest.fn(async (_route, signal: AbortSignal) => {
      signals.push(signal);
      await new Promise(() => {});
    });
    const result = runConfiguredViewerRoutes(policy, 'sd', attempt, new AbortController().signal);
    const rejected = expect(result).rejects.toThrow('timeout');
    await jest.advanceTimersByTimeAsync(15000);
    await rejected;
    expect(attempt.mock.calls.map(([route]) => route)).toEqual(['p2p', 'turn', 'cloud', 'jpeg']);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it('refreshes a stale policy instead of trying excluded or differently authorized routes', async () => {
    const attempt = jest.fn(async () => { throw Object.assign(new Error('Policy changed'), { status: 409 }); });
    await expect(runConfiguredViewerRoutes(policy, 'sd', attempt, new AbortController().signal)).rejects.toMatchObject({ status: 409 });
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('retains the accepted route until its viewer is cancelled', async () => {
    const viewer = new AbortController();
    let routeSignal: AbortSignal | undefined;
    await runConfiguredViewerRoutes(policy, 'sd', async (_route, signal) => { routeSignal = signal; }, viewer.signal);
    expect(routeSignal?.aborted).toBe(false);
    viewer.abort();
    expect(routeSignal?.aborted).toBe(true);
  });

  it('cancels a pending route without starting another fallback', async () => {
    const viewer = new AbortController();
    const attempt = jest.fn(async () => {
      viewer.abort();
      await new Promise<void>(() => {});
    });
    await expect(runConfiguredViewerRoutes(policy, 'sd', attempt, viewer.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('leaves time for configured peer routes even when cloud is first', async () => {
    jest.useFakeTimers();
    const attempt = jest.fn(async (route) => {
      if (route === 'cloud') await new Promise<void>(() => {});
    });
    const result = runConfiguredViewerRoutes({ ...policy, variants: { ...policy.variants, sd: ['cloud', 'p2p'] } }, 'sd', attempt, new AbortController().signal);
    await jest.advanceTimersByTimeAsync(12000);
    await expect(result).resolves.toBe('p2p');
    expect(attempt.mock.calls.map(([route]) => route)).toEqual(['cloud', 'p2p']);
  });
});

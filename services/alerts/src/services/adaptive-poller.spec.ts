import { startAdaptivePoller } from '@veyviz/shared';

describe('startAdaptivePoller', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('waits a jittered fraction of the start jitter before the first run', async () => {
    const tick = jest.fn().mockResolvedValue(true);
    const poller = startAdaptivePoller(
      { activeIntervalMs: 1_000, maxIdleIntervalMs: 8_000, random: () => 0.25 },
      tick,
    );

    await jest.advanceTimersByTimeAsync(249);
    expect(tick).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(1);

    poller.stop();
  });

  it('holds the active interval for as long as the tick reports work', async () => {
    const tick = jest.fn().mockResolvedValue(true);
    const poller = startAdaptivePoller(
      { activeIntervalMs: 1_000, maxIdleIntervalMs: 8_000, random: () => 0 },
      tick,
    );

    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(tick).toHaveBeenCalledTimes(6);

    poller.stop();
  });

  it('doubles the idle gap up to the ceiling and resets on the next hit', async () => {
    const tick = jest.fn().mockResolvedValue(false);
    const poller = startAdaptivePoller(
      { activeIntervalMs: 1_000, maxIdleIntervalMs: 8_000, random: () => 0 },
      tick,
    );

    await jest.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);

    // 2s, then 4s, then 8s, then pinned at the 8s ceiling.
    await jest.advanceTimersByTimeAsync(1_999);
    expect(tick).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(4_000);
    expect(tick).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(8_000);
    expect(tick).toHaveBeenCalledTimes(4);
    await jest.advanceTimersByTimeAsync(8_000);
    expect(tick).toHaveBeenCalledTimes(5);

    // A hit collapses the gap straight back to the active interval.
    tick.mockResolvedValue(true);
    await jest.advanceTimersByTimeAsync(8_000);
    expect(tick).toHaveBeenCalledTimes(6);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(tick).toHaveBeenCalledTimes(7);

    poller.stop();
  });

  it('treats a throwing tick as idle and keeps polling', async () => {
    const tick = jest.fn().mockRejectedValue(new Error('mongo unreachable'));
    const poller = startAdaptivePoller(
      { activeIntervalMs: 1_000, maxIdleIntervalMs: 4_000, random: () => 0 },
      tick,
    );

    await jest.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(2_000);
    expect(tick).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(4_000);
    expect(tick).toHaveBeenCalledTimes(3);

    poller.stop();
  });

  it('never overlaps a slow tick with the next run', async () => {
    let release: (() => void) | undefined;
    const tick = jest.fn().mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          release = () => resolve(true);
        }),
    );
    const poller = startAdaptivePoller(
      { activeIntervalMs: 1_000, maxIdleIntervalMs: 8_000, random: () => 0 },
      tick,
    );

    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(tick).toHaveBeenCalledTimes(1);

    release?.();
    await jest.advanceTimersByTimeAsync(1_000);
    expect(tick).toHaveBeenCalledTimes(2);

    poller.stop();
  });

  it('stops scheduling after stop(), which is idempotent', async () => {
    const tick = jest.fn().mockResolvedValue(true);
    const poller = startAdaptivePoller(
      { activeIntervalMs: 1_000, maxIdleIntervalMs: 8_000, random: () => 0 },
      tick,
    );

    await jest.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);

    poller.stop();
    poller.stop();

    await jest.advanceTimersByTimeAsync(60_000);
    expect(tick).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});

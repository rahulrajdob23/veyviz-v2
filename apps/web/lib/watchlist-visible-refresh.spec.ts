import {
  startWatchlistVisibleRefresh,
  type WatchlistRefreshEnvironment,
} from './watchlist-visible-refresh';

describe('Watchlist visible refresh', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function harness() {
    let visible = true;
    let online = true;
    let visibilityListener: () => void = () => undefined;
    let onlineListener: () => void = () => undefined;
    const environment: WatchlistRefreshEnvironment<ReturnType<typeof setTimeout>> = {
      isVisible: () => visible,
      isOnline: () => online,
      schedule: (callback, delayMs) => setTimeout(callback, delayMs),
      cancel: (timer) => clearTimeout(timer),
      subscribeVisibility: (callback) => {
        visibilityListener = callback;
        return () => {
          visibilityListener = () => undefined;
        };
      },
      subscribeOnline: (callback) => {
        onlineListener = callback;
        return () => {
          onlineListener = () => undefined;
        };
      },
    };
    return {
      environment,
      setVisible(value: boolean) {
        visible = value;
        visibilityListener();
      },
      setOnline(value: boolean) {
        online = value;
        onlineListener();
      },
    };
  }

  it('refreshes within eight seconds and pauses while hidden or offline', async () => {
    const refresh = jest.fn().mockResolvedValue(undefined);
    const state = harness();
    const stop = startWatchlistVisibleRefresh({ refresh, environment: state.environment });
    await jest.advanceTimersByTimeAsync(8_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    state.setVisible(false);
    await jest.advanceTimersByTimeAsync(16_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    state.setVisible(true);
    await Promise.resolve();
    expect(refresh).toHaveBeenCalledTimes(2);
    state.setOnline(false);
    await jest.advanceTimersByTimeAsync(8_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    state.setOnline(true);
    await Promise.resolve();
    expect(refresh).toHaveBeenCalledTimes(3);
    stop();
  });

  it('does not overlap a pending refresh and recovers after rejection', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const refresh = jest
      .fn()
      .mockReturnValueOnce(pending)
      .mockRejectedValueOnce(new Error('temporary outage'))
      .mockResolvedValue(undefined);
    const state = harness();
    const stop = startWatchlistVisibleRefresh({ refresh, environment: state.environment });
    await jest.advanceTimersByTimeAsync(8_000);
    state.setVisible(true);
    expect(refresh).toHaveBeenCalledTimes(1);
    release();
    await Promise.resolve();
    await jest.advanceTimersByTimeAsync(8_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(8_000);
    expect(refresh).toHaveBeenCalledTimes(3);
    stop();
  });
});

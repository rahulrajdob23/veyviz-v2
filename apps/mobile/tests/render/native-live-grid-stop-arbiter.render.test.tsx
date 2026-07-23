import { NativeLiveGridStopArbiter } from '../../src/native/media/nativeLiveGridStopArbiter';

describe('NativeLiveGridStopArbiter', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('cancels a recycled-card stop when its replacement reattaches', () => {
    const arbiter = new NativeLiveGridStopArbiter(750);
    const stop = jest.fn();
    arbiter.claim('resource-1', 'old-owner');
    arbiter.schedule('resource-1', 'old-owner', stop);
    jest.advanceTimersByTime(300);
    arbiter.claim('resource-1', 'new-owner');
    jest.advanceTimersByTime(1000);
    expect(stop).not.toHaveBeenCalled();
    expect(arbiter.size()).toBe(0);
  });

  it('executes a genuine offscreen stop after the bounded delay', () => {
    const arbiter = new NativeLiveGridStopArbiter(750);
    const stop = jest.fn();
    arbiter.claim('resource-1', 'owner-1');
    arbiter.schedule('resource-1', 'owner-1', stop);
    jest.advanceTimersByTime(749);
    expect(stop).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(arbiter.size()).toBe(0);
  });

  it('cancels every pending timer during immediate session cleanup', () => {
    const arbiter = new NativeLiveGridStopArbiter(750);
    const stop = jest.fn();
    arbiter.claim('resource-1', 'owner-1');
    arbiter.claim('resource-2', 'owner-2');
    arbiter.schedule('resource-1', 'owner-1', stop);
    arbiter.schedule('resource-2', 'owner-2', stop);
    arbiter.cancelAll();
    jest.runAllTimers();
    expect(stop).not.toHaveBeenCalled();
    expect(arbiter.size()).toBe(0);
  });
  it('ignores old-owner cleanup that arrives after the replacement start', () => {
    const arbiter = new NativeLiveGridStopArbiter(750);
    const stop = jest.fn();
    arbiter.claim('resource-1', 'new-owner');
    arbiter.schedule('resource-1', 'old-owner', stop);
    jest.runAllTimers();
    expect(stop).not.toHaveBeenCalled();
    expect(arbiter.size()).toBe(0);
  });

  it('claims the target surface before old-screen cleanup and preserves reclaimed cameras', () => {
    const arbiter = new NativeLiveGridStopArbiter(750, 2_000);
    const stop = jest.fn();
    arbiter.claim('resource-1', 'dashboard-card:resource-1');

    arbiter.handoff('preview-surface-handoff:Dashboard->Live', stop);
    arbiter.schedule('resource-1', 'dashboard-card:resource-1', stop);
    jest.advanceTimersByTime(1_500);
    arbiter.claim('resource-1', 'live-card:resource-1');
    jest.runAllTimers();

    expect(stop).not.toHaveBeenCalled();
    expect(arbiter.size()).toBe(0);
  });

  it('releases a handoff camera when the target surface does not reclaim it', () => {
    const arbiter = new NativeLiveGridStopArbiter(750, 2_000);
    const stop = jest.fn();
    arbiter.claim('resource-1', 'live-card:resource-1');

    arbiter.handoff('preview-surface-handoff:Live->Dashboard', stop);
    jest.advanceTimersByTime(1_999);
    expect(stop).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);

    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith('resource-1');
    expect(arbiter.size()).toBe(0);
  });
});

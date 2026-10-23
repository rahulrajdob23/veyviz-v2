import {
  beginAnalyticsRefresh,
  buildAnalyticsFloorOptions,
  isCurrentAnalyticsRefresh,
  settleAnalyticsRefresh,
  type AnalyticsRefreshCursor,
} from './analytics-refresh-scope';

describe('analytics refresh scope', () => {
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };

  it.each(['success', 'forbidden', 'failure'])('ignores old %s and old finally after a newer entity succeeds', async (outcome) => {
    const cursor: AnalyticsRefreshCursor = { requestId: 0, selectionKey: null };
    const a = deferred<string>();
    const old = { success: jest.fn(), error: jest.fn(), finally: jest.fn() };
    const current = { success: jest.fn(), error: jest.fn(), finally: jest.fn() };
    const pending = settleAnalyticsRefresh(cursor, beginAnalyticsRefresh(cursor, { agentId: 'A', range: 'Day' }), () => a.promise, old);
    await settleAnalyticsRefresh(cursor, beginAnalyticsRefresh(cursor, { agentId: 'B', range: 'Week' }), async () => 'B/week', current);
    if (outcome === 'success') a.resolve('A/day');
    else a.reject({ status: outcome === 'forbidden' ? 403 : 500 });
    await pending;
    expect(current.success).toHaveBeenCalledWith('B/week');
    expect(old.success).not.toHaveBeenCalled();
    expect(old.error).not.toHaveBeenCalled();
    expect(old.finally).not.toHaveBeenCalled();
  });

  it('keeps a newer range loading when the old request completes, and invalidates close/reopen', async () => {
    const cursor: AnalyticsRefreshCursor = { requestId: 0, selectionKey: null };
    const a = deferred<string>(); const b = deferred<string>();
    const old = { success: jest.fn(), error: jest.fn(), finally: jest.fn() };
    const current = { success: jest.fn(), error: jest.fn(), finally: jest.fn() };
    const first = settleAnalyticsRefresh(cursor, beginAnalyticsRefresh(cursor, { agentId: 'A', range: 'Day' }), () => a.promise, old);
    const second = settleAnalyticsRefresh(cursor, beginAnalyticsRefresh(cursor, { agentId: 'A', range: 'Month' }), () => b.promise, current);
    a.resolve('old'); await first;
    expect(old.finally).not.toHaveBeenCalled();
    expect(current.finally).not.toHaveBeenCalled();
    cursor.requestId += 1;
    beginAnalyticsRefresh(cursor, { agentId: 'A', range: 'Month' });
    b.resolve('closed request'); await second;
    expect(current.success).not.toHaveBeenCalled();
    expect(current.finally).not.toHaveBeenCalled();
  });

  it.each([403, 500])('delivers current error %s separately from a successful empty response', async (status) => {
    const cursor: AnalyticsRefreshCursor = { requestId: 0, selectionKey: null };
    const handlers = { success: jest.fn(), error: jest.fn(), finally: jest.fn() };
    await settleAnalyticsRefresh(cursor, beginAnalyticsRefresh(cursor, { range: 'Day' }), async () => { throw { status }; }, handlers);
    expect(handlers.error).toHaveBeenCalledWith({ status });
    expect(handlers.success).not.toHaveBeenCalled();
    expect(handlers.finally).toHaveBeenCalledTimes(1);
  });
  it('keeps identically named floors distinct and refuses the previous floor response', () => {
    const options = buildAnalyticsFloorOptions([
      { id: 'floor-a2', name: 'Controlled Acceptance' },
      { id: 'floor-a1', name: 'Controlled Acceptance' },
    ]);
    expect(options.slice(1).map((option) => option.label)).toEqual([
      'Controlled Acceptance',
      'Controlled Acceptance',
    ]);
    expect(options.slice(1).map((option) => option.value)).toEqual(['floor-a2', 'floor-a1']);
    const cursor: AnalyticsRefreshCursor = { requestId: 0, selectionKey: null };
    const previous = beginAnalyticsRefresh(cursor, { agentId: options[1]!.value, range: 'Week' });
    const selected = beginAnalyticsRefresh(cursor, { agentId: options[2]!.value, range: 'Week' });
    expect(selected.selectionChanged).toBe(true);
    expect(selected.selectionKey).toBe('floor-a1:week');
    expect(isCurrentAnalyticsRefresh(cursor, previous)).toBe(false);
    expect(isCurrentAnalyticsRefresh(cursor, selected)).toBe(true);
  });
  it('requires existing section values to be cleared when the selected floor or range changes', () => {
    const cursor: AnalyticsRefreshCursor = { requestId: 0, selectionKey: null };

    expect(beginAnalyticsRefresh(cursor, { range: 'Day' }).selectionChanged).toBe(true);
    expect(beginAnalyticsRefresh(cursor, { range: 'Day' }).selectionChanged).toBe(false);
    expect(
      beginAnalyticsRefresh(cursor, { agentId: 'floor-a', range: 'Day' }).selectionChanged,
    ).toBe(true);
    expect(
      beginAnalyticsRefresh(cursor, { agentId: 'floor-a', range: 'Week' }).selectionChanged,
    ).toBe(true);
  });

  it('refuses a late answer from the previous selection', () => {
    const cursor: AnalyticsRefreshCursor = { requestId: 0, selectionKey: null };
    const floorA = beginAnalyticsRefresh(cursor, { agentId: 'floor-a', range: 'Day' });
    const floorB = beginAnalyticsRefresh(cursor, { agentId: 'floor-b', range: 'Day' });

    expect(isCurrentAnalyticsRefresh(cursor, floorA)).toBe(false);
    expect(isCurrentAnalyticsRefresh(cursor, floorB)).toBe(true);
  });

  it('refuses a previous site answer even when the floor and period are unchanged', () => {
    const cursor: AnalyticsRefreshCursor = { requestId: 0, selectionKey: null };
    const previous = beginAnalyticsRefresh(cursor, { range: 'siteId=site-a&from=10&to=20' });
    const current = beginAnalyticsRefresh(cursor, { range: 'siteId=site-b&from=10&to=20' });
    expect(current.selectionChanged).toBe(true);
    expect(isCurrentAnalyticsRefresh(cursor, previous)).toBe(false);
    expect(isCurrentAnalyticsRefresh(cursor, current)).toBe(true);
  });
});

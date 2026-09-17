import {
  beginAnalyticsRefresh,
  isCurrentAnalyticsRefresh,
  type AnalyticsRefreshCursor,
} from './analytics-refresh-scope';

describe('analytics refresh scope', () => {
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
});

import {
  beginAnalyticsRefresh,
  buildAnalyticsFloorOptions,
  isCurrentAnalyticsRefresh,
  type AnalyticsRefreshCursor,
} from './analytics-refresh-scope';

describe('analytics refresh scope', () => {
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

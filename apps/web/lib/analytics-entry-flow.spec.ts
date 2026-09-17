import { buildEntryFlowTrendData } from './analytics-entry-flow';
import ar from '@/i18n/messages/ar.json';
import en from '@/i18n/messages/en.json';

describe('buildEntryFlowTrendData', () => {
  it('keeps returned entry counts, including a real zero, without inventing missing buckets', () => {
    const result = buildEntryFlowTrendData(
      [
        { _id: 10, entries: 12 },
        { _id: 11 },
        { _id: 12, entries: 0 },
        { _id: 13, entries: Number.NaN },
      ],
      'Day',
      'en',
    );

    expect(result).toEqual([
      { label: '10:00', _sortKey: 10, entries: 12 },
      { label: '12:00', _sortKey: 12, entries: 0 },
    ]);
    expect(result).toHaveLength(2);
    expect(result[0]).not.toHaveProperty('occupancy');
    expect(result[0]).not.toHaveProperty('avgDwell');
    expect(en.analytics.entryFlow.description).toContain('Sampled');
    expect(en.analytics.entryFlow.description).toContain('cannot be audited');
    expect(ar.analytics.entryFlow.description).toContain('بالعينة');
  });

  it('localizes week labels and preserves chronological order', () => {
    const result = buildEntryFlowTrendData(
      [
        { _id: 3, entries: 4 },
        { _id: 1, entries: 2 },
      ],
      'Week',
      'ar',
    );

    expect(result.map((point) => point._sortKey)).toEqual([1, 3]);
    expect(result.map((point) => point.label)).not.toEqual(['Sun', 'Tue']);
  });

  it('ships the entry-only meaning and missing-period explanation in English and Arabic', () => {
    expect(en.analytics.entryFlow.title).toBe('Historical entry crossings');
    expect(en.analytics.entryFlow.description).toContain('left blank');
    expect(ar.analytics.entryFlow.title).toBe('عمليات الدخول السابقة');
    expect(ar.analytics.entryFlow.description).toContain('فارغة');
  });
});

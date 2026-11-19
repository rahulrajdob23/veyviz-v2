import { buildEntryFlowTrendData } from './analytics-entry-flow';
import ar from '@/i18n/messages/ar.json';
import en from '@/i18n/messages/en.json';

describe('buildEntryFlowTrendData', () => {
  it('keeps counts in either direction, including a real zero, without inventing missing readings', () => {
    const result = buildEntryFlowTrendData(
      [
        { _id: 10, entries: 12, exits: 4 },
        { _id: 11 },
        { _id: 12, entries: 0, exits: 0 },
        { _id: 13, entries: Number.NaN, exits: -1 },
        { _id: 14, exits: 7 },
        { _id: 15, entries: 3 },
      ],
      'Day',
      'en',
    );

    expect(result).toEqual([
      { label: '10:00', _sortKey: 10, entries: 12, exits: 4 },
      { label: '12:00', _sortKey: 12, entries: 0, exits: 0 },
      { label: '14:00', _sortKey: 14, entries: null, exits: 7 },
      { label: '15:00', _sortKey: 15, entries: 3, exits: null },
    ]);
    expect(result).toHaveLength(4);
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

  it('ships the sampled crossing meaning and missing-period explanation in English and Arabic', () => {
    expect(en.analytics.entryFlow.title).toBe('People coming in and going out');
    expect(en.analytics.entryFlow.description).toContain('left blank');
    expect(ar.analytics.entryFlow.title).toBe('الأشخاص الداخلون والخارجون');
    expect(ar.analytics.entryFlow.description).toContain('فارغة');
  });
});

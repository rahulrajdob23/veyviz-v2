import { parseRecordedCrossingActivity, recordedEntryFlowPoints, type RecordedCrossingActivity } from './recorded-crossing-activity';

const projection = (): Extract<RecordedCrossingActivity, { status: 'available' }> => ({
  responseVersion: 'analytics.recorded-crossings.v1', status: 'available', tenantId: 'demo', siteId: 'lobby',
  fromInclusive: '2026-10-30T00:00:00.000Z', toExclusive: '2026-10-30T03:00:00.000Z', timezone: 'Asia/Kolkata',
  observedAt: '2026-10-30T02:30:00.000Z', coverage: 'partial', entries: 2, exits: 4,
  buckets: [
    { fromInclusive: '2026-10-30T00:00:00.000Z', toExclusive: '2026-10-30T01:00:00.000Z', label: '05:30', entries: 2, exits: 1 },
    { fromInclusive: '2026-10-30T02:00:00.000Z', toExclusive: '2026-10-30T03:00:00.000Z', label: '07:30', entries: 0, exits: 3 },
  ],
});
const parse = (value: unknown) => parseRecordedCrossingActivity(value, 'demo', 'lobby');

describe('recorded crossing history', () => {
  it('keeps saved readings without an expiry and preserves a real zero while leaving gaps blank', () => {
    const activity = parse(projection())!;
    expect(activity).toEqual(projection());
    const points = recordedEntryFlowPoints(activity, 'Day', 'en');
    expect(points.map((point) => [point.entries, point.exits])).toEqual([[2, 1], [null, null], [0, 3]]);
    expect(points[0].label).toBe('05:30');
    expect(points[1].label).toBe(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(new Date('2026-10-30T01:00:00.000Z')));
    expect(points[2].label).toBe('07:30');
  });

  it.each([undefined, null, {}, { responseVersion: 'analytics.recorded-crossings.v1', status: 'unavailable', tenantId: 'demo', siteId: 'lobby', reason: 'unavailable' }])('ignores absent or unavailable optional data: %p', (value) => {
    expect(parse(value)).toBeNull();
  });

  it.each(['tenantId', 'siteId', 'responseVersion', 'timezone'])('rejects a mismatched or invalid %s', (field) => {
    expect(parse({ ...projection(), [field]: 'other' })).toBeNull();
  });

  it('rejects inconsistent totals, malformed dates and unsafe counts', () => {
    expect(parse({ ...projection(), entries: 3 })).toBeNull();
    expect(parse({ ...projection(), observedAt: '2026-02-30T01:00:00Z' })).toBeNull();
    expect(parse({ ...projection(), entries: Number.MAX_SAFE_INTEGER + 1 })).toBeNull();
    expect(parse({ ...projection(), entries: null })).toBeNull();
    expect(parse({ ...projection(), entries: -1 })).toBeNull();
  });

  it('rejects reordered, overlapping and out-of-window buckets', () => {
    const source = projection();
    expect(parse({ ...source, buckets: [...source.buckets].reverse() })).toBeNull();
    expect(parse({ ...source, buckets: [source.buckets[0], { ...source.buckets[1], fromInclusive: source.fromInclusive }] })).toBeNull();
    expect(parse({ ...source, buckets: [{ ...source.buckets[0], fromInclusive: '2026-10-29T23:00:00.000Z' }, source.buckets[1]] })).toBeNull();
  });

  it('requires an explicit tenant and site and never creates zero-valued missing periods', () => {
    expect(parseRecordedCrossingActivity(projection(), undefined, 'lobby')).toBeNull();
    expect(parseRecordedCrossingActivity(projection(), 'demo', null)).toBeNull();
    const source = projection(); source.buckets = []; source.entries = 0; source.exits = 0;
    expect(recordedEntryFlowPoints(parse(source)!, 'Week', 'en').map((point) => point.entries)).toEqual([null]);
  });
});

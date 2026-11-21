import type { EntryFlowRange, EntryFlowTrendPoint } from './analytics-entry-flow';

type RecordedBucket = { fromInclusive: string; toExclusive: string; label: string; entries: number; exits: number };
type RecordedBase = {
  responseVersion: 'analytics.recorded-crossings.v1'; tenantId: string; siteId: string;
  fromInclusive: string; toExclusive: string; timezone: string; buckets: RecordedBucket[];
};
export type RecordedCrossingActivity = RecordedBase & (
  { status: 'available'; observedAt: string; coverage: 'complete' | 'partial'; entries: number; exits: number } |
  { status: 'unavailable'; observedAt: string | null; coverage: 'unknown'; entries: null; exits: null; reason?: string }
);
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const instant = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) return false;
  return new Date(value).toISOString() === value.replace(/(?:\.(\d{1,3}))?Z$/, (_, fraction: string | undefined) => `.${(fraction ?? '').padEnd(3, '0')}Z`);
};

/** An optional projection must not make older responses or independent metrics unusable. */
export function parseRecordedCrossingActivity(value: unknown, tenantId: string | undefined, siteId: string | null): RecordedCrossingActivity | null {
  if (object(value) && value.status === 'unavailable') return null;
  if (!tenantId || !siteId || !object(value) || value.responseVersion !== 'analytics.recorded-crossings.v1' ||
      value.tenantId !== tenantId || value.siteId !== siteId || !instant(value.fromInclusive) ||
      !instant(value.toExclusive) || Date.parse(value.fromInclusive) > Date.parse(value.toExclusive) ||
      typeof value.timezone !== 'string' || !Array.isArray(value.buckets) || value.buckets.length > 1000) return null;
  try { new Intl.DateTimeFormat('en', { timeZone: value.timezone }).format(0); } catch { return null; }
  const from = Date.parse(value.fromInclusive), to = Date.parse(value.toExclusive);
  let through = from, entries = 0, exits = 0;
  const buckets: RecordedBucket[] = [];
  for (const row of value.buckets) {
    if (!object(row) || !instant(row.fromInclusive) || !instant(row.toExclusive) ||
        typeof row.label !== 'string' || !row.label.trim() || !count(row.entries) || !count(row.exits) ||
        Date.parse(row.fromInclusive) < through || Date.parse(row.fromInclusive) >= Date.parse(row.toExclusive) ||
        Date.parse(row.toExclusive) > to) return null;
    entries += row.entries; exits += row.exits;
    if (!count(entries) || !count(exits)) return null;
    buckets.push({ fromInclusive: row.fromInclusive, toExclusive: row.toExclusive, label: row.label, entries: row.entries, exits: row.exits });
    through = Date.parse(row.toExclusive);
  }
  const common: RecordedBase = { responseVersion: 'analytics.recorded-crossings.v1', tenantId, siteId,
    fromInclusive: value.fromInclusive, toExclusive: value.toExclusive, timezone: value.timezone, buckets };
  if (value.status === 'unavailable') {
    if (value.entries !== null || value.exits !== null || value.coverage !== 'unknown' || buckets.length ||
        (value.observedAt !== null && !instant(value.observedAt))) return null;
    return { ...common, status: 'unavailable', entries: null, exits: null, coverage: 'unknown', observedAt: value.observedAt,
      ...(typeof value.reason === 'string' ? { reason: value.reason } : {}) };
  }
  if (value.status !== 'available' || !count(value.entries) || !count(value.exits) ||
      !['complete', 'partial'].includes(String(value.coverage)) || !instant(value.observedAt) ||
      Date.parse(value.observedAt) < from || Date.parse(value.observedAt) > to ||
      value.entries !== entries || value.exits !== exits) return null;
  return { ...common, status: 'available', entries, exits, coverage: value.coverage as 'complete' | 'partial', observedAt: value.observedAt };
}

export function recordedEntryFlowPoints(activity: RecordedCrossingActivity, range: EntryFlowRange, locale: string): EntryFlowTrendPoint[] {
  if (activity.status !== 'available') return [];
  const data: EntryFlowTrendPoint[] = [];
  const label = (at: string) => new Intl.DateTimeFormat(locale, { timeZone: activity.timezone,
    hour: '2-digit', minute: '2-digit', ...(range === 'Day' ? {} : { month: 'short', day: 'numeric' }) }).format(new Date(at));
  let through = activity.fromInclusive;
  for (const bucket of activity.buckets) {
    if (Date.parse(through) < Date.parse(bucket.fromInclusive)) data.push({ label: label(through), _sortKey: Date.parse(through), entries: null, exits: null });
    data.push({ label: bucket.label, _sortKey: Date.parse(bucket.fromInclusive), entries: bucket.entries, exits: bucket.exits });
    through = bucket.toExclusive;
  }
  if (Date.parse(through) < Date.parse(activity.toExclusive)) data.push({ label: label(through), _sortKey: Date.parse(through), entries: null, exits: null });
  return data;
}

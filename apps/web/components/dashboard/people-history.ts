import { buildEntryFlowTrendData, type EntryFlowApiRow } from '@/lib/analytics-entry-flow';
import type { RecordedCrossingActivity } from '@/lib/recorded-crossing-activity';

type OccupancyPoint = { ts: number; value: number | null };
type Crossings = { start: number; end: number; entries: number | null; exits: number | null };
export type PeopleHistoryPoint = OccupancyPoint & { crossings?: Crossings };

export type PeopleHistoryClick = { at: number; nearStart: number; nearEnd: number };

export function selectPeopleHistoryReading(
  data: PeopleHistoryPoint[],
  point: PeopleHistoryPoint | undefined,
  click: PeopleHistoryClick | null,
) {
  const at = click?.at ?? point?.ts;
  const occupancy = point && point.value !== null &&
    (!click || (point.ts >= click.nearStart && point.ts <= click.nearEnd))
    ? { ts: point.ts, value: point.value }
    : null;
  const crossings = at === undefined ? undefined : data.find(({ crossings }) =>
    crossings && at >= crossings.start && at < crossings.end,
  )?.crossings;
  return { occupancy, crossings };
}

export function buildPeopleHistory(
  occupancy: OccupancyPoint[],
  recorded: RecordedCrossingActivity | null,
  sampled: { data: EntryFlowApiRow[]; sampledThrough?: number } | null,
  from: number,
  to: number,
): PeopleHistoryPoint[] {
  const points = new Map<number, PeopleHistoryPoint>(occupancy.map((point) => [point.ts, point]));
  const intervals: Crossings[] = [];
  if (recorded?.status === 'available') {
    for (const bucket of recorded.buckets) {
      intervals.push({
        start: Date.parse(bucket.fromInclusive), end: Date.parse(bucket.toExclusive),
        entries: bucket.entries, exits: bucket.exits,
      });
    }
  } else if (sampled?.sampledThrough !== undefined && Number.isFinite(sampled.sampledThrough)) {
    const hour = 3_600_000;
    const dayStart = Math.floor(sampled.sampledThrough / (24 * hour)) * 24 * hour;
    const rows = sampled.data.filter(({ _id }) => typeof _id === 'number' && Number.isInteger(_id) && _id >= 0 && _id < 24);
    for (const { _sortKey, entries, exits } of buildEntryFlowTrendData(rows, 'Day', 'en')) {
      const start = dayStart + Number(_sortKey) * hour;
      intervals.push({ start, end: Math.min(start + hour, sampled.sampledThrough), entries, exits });
    }
  }
  for (const crossings of intervals) {
    if (crossings.start < from || crossings.end > to || crossings.start >= crossings.end) continue;
    const ts = crossings.start + (crossings.end - crossings.start) / 2;
    points.set(ts, { ts, value: points.get(ts)?.value ?? null, crossings });
  }
  return [...points.values()].sort((left, right) => left.ts - right.ts);
}

export type EntryFlowRange = 'Day' | 'Week' | 'Month';

export type EntryFlowApiRow = {
  _id?: number | string;
  entries?: number | null;
  exits?: number | null;
};

export type EntryFlowTrendPoint = {
  label: string;
  _sortKey: number | string;
  entries: number | null;
  exits: number | null;
};

function formatBucketLabel(
  rawBucket: number | string,
  index: number,
  range: EntryFlowRange,
  locale: string,
) {
  const numericBucket = typeof rawBucket === 'number' ? rawBucket : Number(rawBucket);
  if (range === 'Day') {
    const hour = Number.isFinite(numericBucket) ? numericBucket : index;
    return `${new Intl.NumberFormat(locale, { useGrouping: false }).format(hour)}:00`;
  }
  if (range === 'Week') {
    if (Number.isInteger(numericBucket) && numericBucket >= 1 && numericBucket <= 7) {
      const date = new Date(Date.UTC(2026, 7, 2 + numericBucket - 1));
      return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(date);
    }
    return String(rawBucket);
  }

  const date = new Date(`${String(rawBucket)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return String(rawBucket);
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date);
}

function parseCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function buildEntryFlowTrendData(
  rows: EntryFlowApiRow[],
  range: EntryFlowRange,
  locale: string,
): EntryFlowTrendPoint[] {
  return rows
    .flatMap<EntryFlowTrendPoint>((row, index) => {
      const entries = parseCount(row.entries);
      const exits = parseCount(row.exits);
      if (entries === null && exits === null) return [];
      const rawBucket = row._id ?? (range === 'Month' ? `missing-${index}` : index);
      const numericBucket = typeof rawBucket === 'number' ? rawBucket : Number(rawBucket);
      const sortKey: number | string =
        range === 'Month'
          ? String(rawBucket)
          : Number.isFinite(numericBucket)
            ? numericBucket
            : index;
      return [
        {
          label: formatBucketLabel(rawBucket, index, range, locale),
          _sortKey: sortKey,
          entries,
          exits,
        },
      ];
    })
    .sort((left, right) =>
      range === 'Month'
        ? String(left._sortKey).localeCompare(String(right._sortKey))
        : Number(left._sortKey) - Number(right._sortKey),
    );
}

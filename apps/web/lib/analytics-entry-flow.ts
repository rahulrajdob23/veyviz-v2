export type EntryFlowRange = 'Day' | 'Week' | 'Month';

export type EntryFlowApiRow = {
  _id?: number | string;
  entries?: number;
};

export type EntryFlowTrendPoint = {
  label: string;
  _sortKey: number | string;
  entries: number | null;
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

export function buildEntryFlowTrendData(
  rows: EntryFlowApiRow[],
  range: EntryFlowRange,
  locale: string,
): EntryFlowTrendPoint[] {
  return rows
    .flatMap<EntryFlowTrendPoint>((row, index) => {
      if (typeof row.entries !== 'number' || !Number.isFinite(row.entries) || row.entries < 0) {
        return [];
      }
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
          entries: row.entries,
        },
      ];
    })
    .sort((left, right) =>
      range === 'Month'
        ? String(left._sortKey).localeCompare(String(right._sortKey))
        : Number(left._sortKey) - Number(right._sortKey),
    );
}

// One copy of the report ordering rules. report-metrics, report-pdf and
// report-email-renderer each carried a byte-identical private copy; a report
// that sorts one way in the PDF and another way in the email is a defect, so
// the comparators live in one place and cannot drift apart.

export function compareText(left: string | undefined | null, right: string | undefined | null) {
  return (left ?? '').localeCompare(right ?? '', 'en-US', {
    numeric: true,
    sensitivity: 'base',
  });
}

export function compareNumberDesc(left: number | undefined, right: number | undefined) {
  return (right ?? Number.NEGATIVE_INFINITY) - (left ?? Number.NEGATIVE_INFINITY);
}

export function compareNumberAsc(left: number | undefined, right: number | undefined) {
  return (left ?? Number.POSITIVE_INFINITY) - (right ?? Number.POSITIVE_INFINITY);
}

export function stableSort<T>(items: readonly T[], compare: (left: T, right: T) => number) {
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => {
      const result = compare(left.item, right.item);
      return result !== 0 ? result : left.index - right.index;
    })
    .map(({ item }) => item);
}

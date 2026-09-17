export function formatReportReviewNumber(value: number | null | undefined, unavailableLabel = '-') {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return unavailableLabel;
  }
  return value.toLocaleString();
}

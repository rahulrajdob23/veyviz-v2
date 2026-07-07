export function getDashboardSideAlertsCount<T>(
  alerts: readonly T[] | null | undefined,
) {
  return Array.isArray(alerts) ? alerts.length : 0;
}

export function buildDashboardActiveAlertFilters({
  from,
  to,
}: {
  from: number;
  to: number;
}) {
  return {
    page: 1,
    limit: 200,
    from,
    to,
  };
}

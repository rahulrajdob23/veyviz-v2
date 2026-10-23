export function getDashboardSideAlertsCount<T>(alerts: readonly T[] | null | undefined) {
  return Array.isArray(alerts) ? alerts.length : null;
}

export type DashboardConditionTone = 'safe' | 'attention' | 'critical';

export function resolveDashboardConditionTone({
  alertEvidenceAvailable,
  criticalAlertsToday,
  hasAttentionAlerts,
  estimateCapacityPct,
}: {
  alertEvidenceAvailable: boolean;
  criticalAlertsToday: number;
  hasAttentionAlerts: boolean;
  estimateCapacityPct: number | null;
}): DashboardConditionTone | null {
  const estimateTone: DashboardConditionTone | null =
    estimateCapacityPct === null
      ? null
      : estimateCapacityPct < 70
        ? 'safe'
        : estimateCapacityPct < 90
          ? 'attention'
          : 'critical';

  if (!alertEvidenceAvailable) {
    return estimateTone === 'attention' || estimateTone === 'critical' ? estimateTone : null;
  }

  const alertTone: DashboardConditionTone =
    criticalAlertsToday > 0 ? 'critical' : hasAttentionAlerts ? 'attention' : 'safe';

  if (estimateTone === null && criticalAlertsToday === 0 && !hasAttentionAlerts) {
    return null;
  }

  const rank: Record<DashboardConditionTone, number> = { safe: 0, attention: 1, critical: 2 };
  return ([...(estimateTone ? [estimateTone] : []), alertTone] as DashboardConditionTone[]).sort(
    (a, b) => rank[b] - rank[a],
  )[0];
}

export function buildDashboardActiveAlertFilters({
  from,
  to,
  siteId,
}: {
  from: number;
  to: number;
  siteId?: string;
}) {
  return {
    page: 1,
    limit: 200,
    from,
    to,
    ...(siteId && siteId !== 'all' ? { siteId } : {}),
  };
}

export function buildDashboardIncidentHref({
  from,
  to,
  siteId,
  locale,
}: {
  from: number;
  to: number;
  siteId?: string;
  locale?: string;
}) {
  const params = new URLSearchParams({
    view: 'incidents',
    timeBasis: 'detection_event_time',
    from: String(from),
    to: String(to),
  });
  if (siteId && siteId !== 'all') params.set('siteId', siteId);
  return `${locale ? `/${locale}` : ''}/alerts?${params}`;
}

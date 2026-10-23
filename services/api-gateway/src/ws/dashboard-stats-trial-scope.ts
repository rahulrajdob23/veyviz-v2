export function resolveDashboardStatsTrialSite(
  tenantId: string,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const scope = env.DASHBOARD_STATS_TRIAL_SCOPE;
  if (
    env.DASHBOARD_STATS_STREAM_ENABLED !== '1' ||
    !scope ||
    scope.trim() !== scope
  ) {
    return null;
  }

  const [scopeTenantId, siteId, ...extra] = scope.split(':');
  if (
    extra.length > 0 ||
    !tenantId ||
    scopeTenantId !== tenantId ||
    !siteId ||
    siteId.trim() !== siteId ||
    siteId.length > 128 ||
    /[\u0000-\u001f\u007f]/.test(siteId)
  ) {
    return null;
  }

  return siteId;
}

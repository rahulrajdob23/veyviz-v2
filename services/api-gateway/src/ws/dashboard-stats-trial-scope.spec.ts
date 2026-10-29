import { isDashboardStatsSiteEnabled, isDashboardStatsTenantEnabled, resolveDashboardStatsTrialSite } from './dashboard-stats-trial-scope';

describe('resolveDashboardStatsTrialSite', () => {
  const enabledScope = {
    DASHBOARD_STATS_STREAM_ENABLED: '1',
    DASHBOARD_STATS_TRIAL_SCOPE: 'tenant-a:site-a',
  };

  it('allows normal tenant/site authorization when streaming is enabled without a trial restriction', () => {
    const env = { DASHBOARD_STATS_STREAM_ENABLED: '1' };
    expect(isDashboardStatsTenantEnabled('tenant-a', env)).toBe(true);
    expect(isDashboardStatsSiteEnabled('tenant-a', 'site-a', env)).toBe(true);
    expect(isDashboardStatsSiteEnabled('tenant-b', 'site-b', env)).toBe(true);
    expect(isDashboardStatsTenantEnabled('tenant-a', { ...env, DASHBOARD_STATS_TRIAL_SCOPE: '' })).toBe(true);
    expect(isDashboardStatsTenantEnabled('tenant-a', {})).toBe(false);
    expect(isDashboardStatsTenantEnabled('tenant-a', { DASHBOARD_STATS_STREAM_ENABLED: '0' })).toBe(false);
    for (const tenantId of ['', ' tenant-a', 'tenant:a', 'tenant\u0000a']) {
      expect(isDashboardStatsTenantEnabled(tenantId, env)).toBe(false);
    }
  });

  it('keeps an optional trial scope restrictive and rejects malformed scopes', () => {
    expect(isDashboardStatsSiteEnabled('tenant-a', 'site-a', enabledScope)).toBe(true);
    expect(isDashboardStatsSiteEnabled('tenant-a', 'site-b', enabledScope)).toBe(false);
    expect(isDashboardStatsTenantEnabled('tenant-b', enabledScope)).toBe(false);
    for (const scope of [' ', 'tenant-a:', 'tenant-a:site-a:extra', 'tenant-a:site-a ']) {
      expect(isDashboardStatsTenantEnabled('tenant-a', { ...enabledScope, DASHBOARD_STATS_TRIAL_SCOPE: scope })).toBe(false);
    }
  });

  it('returns the site only when the stream is enabled for the exact valid tenant/site', () => {
    expect(resolveDashboardStatsTrialSite('tenant-a', enabledScope)).toBe(
      'site-a',
    );
    expect(
      resolveDashboardStatsTrialSite('tenant-a', {
        ...enabledScope,
        DASHBOARD_STATS_STREAM_ENABLED: '0',
      }),
    ).toBeNull();
    expect(resolveDashboardStatsTrialSite('tenant-b', enabledScope)).toBeNull();

    for (const scope of [
      '',
      'tenant-a:',
      'tenant-a:site-a:extra',
      ' tenant-a:site-a',
      'tenant-a:site-a ',
      'tenant-a:site\u0000a',
    ]) {
      expect(
        resolveDashboardStatsTrialSite('tenant-a', {
          ...enabledScope,
          DASHBOARD_STATS_TRIAL_SCOPE: scope,
        }),
      ).toBeNull();
    }
  });
});

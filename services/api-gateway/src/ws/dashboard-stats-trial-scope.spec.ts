import { resolveDashboardStatsTrialSite } from './dashboard-stats-trial-scope';

describe('resolveDashboardStatsTrialSite', () => {
  const enabledScope = {
    DASHBOARD_STATS_STREAM_ENABLED: '1',
    DASHBOARD_STATS_TRIAL_SCOPE: 'tenant-a:site-a',
  };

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

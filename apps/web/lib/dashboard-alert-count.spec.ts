import {
  buildDashboardActiveAlertFilters,
  buildDashboardIncidentHref,
  getDashboardSideAlertsCount,
  resolveDashboardConditionTone,
} from './dashboard-alert-count';

describe('dashboard side alert count', () => {
  it('opens the incident list for the same detection window across all severities', () => {
    const url = new URL(
      buildDashboardIncidentHref({ from: 1000, to: 2000 }),
      'https://example.test',
    );
    expect(url.pathname).toBe('/alerts');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      view: 'incidents',
      timeBasis: 'detection_event_time',
      from: '1000',
      to: '2000',
    });
    expect(url.searchParams.has('severity')).toBe(false);
  });

  it('carries the selected site into both the incident query and the destination', () => {
    const url = new URL(
      buildDashboardIncidentHref({ from: 1000, to: 2000, siteId: 'site-1' }),
      'https://example.test',
    );
    expect(url.searchParams.get('siteId')).toBe('site-1');
    expect(buildDashboardActiveAlertFilters({ from: 1000, to: 2000, siteId: 'site-1' })).toEqual({
      page: 1,
      limit: 200,
      from: 1000,
      to: 2000,
      siteId: 'site-1',
    });
  });

  it('keeps the dashboard incident link inside the active locale route', () => {
    expect(buildDashboardIncidentHref({ from: 1000, to: 2000, locale: 'en' })).toBe(
      '/en/alerts?view=incidents&timeBasis=detection_event_time&from=1000&to=2000',
    );
  });

  it('counts the visible alert rows instead of the critical-only stats total', () => {
    const visibleAlerts = [
      { id: 'operational-1', category: 'operational', severity: 'medium' },
      { id: 'suspicious-1', category: 'suspicious', severity: 'high' },
      { id: 'operational-2', category: 'operational', severity: 'medium' },
    ];

    expect(getDashboardSideAlertsCount(visibleAlerts)).toBe(3);
  });

  it('keeps a missing alert answer distinct from a confirmed zero', () => {
    expect(getDashboardSideAlertsCount([])).toBe(0);
    expect(getDashboardSideAlertsCount(null)).toBeNull();
    expect(getDashboardSideAlertsCount(undefined)).toBeNull();
  });

  it('builds a current-window alert list filter for dashboard status counts', () => {
    expect(buildDashboardActiveAlertFilters({ from: 1000, to: 2000 })).toEqual({
      page: 1,
      limit: 200,
      from: 1000,
      to: 2000,
    });
  });

  it('withholds the site condition when current alert evidence is unavailable', () => {
    expect(
      resolveDashboardConditionTone({
        alertEvidenceAvailable: false,
        criticalAlertsToday: 0,
        hasAttentionAlerts: false,
        estimateCapacityPct: 23,
      }),
    ).toBeNull();
  });

  it('reports safe only when alert evidence and a low estimate are both available', () => {
    expect(
      resolveDashboardConditionTone({
        alertEvidenceAvailable: true,
        criticalAlertsToday: 0,
        hasAttentionAlerts: false,
        estimateCapacityPct: 23,
      }),
    ).toBe('safe');
  });

  it('keeps a known estimate warning even when alert evidence is unavailable', () => {
    expect(
      resolveDashboardConditionTone({
        alertEvidenceAvailable: false,
        criticalAlertsToday: 0,
        hasAttentionAlerts: false,
        estimateCapacityPct: 91,
      }),
    ).toBe('critical');
  });

  it('preserves the strongest available condition', () => {
    expect(
      resolveDashboardConditionTone({
        alertEvidenceAvailable: true,
        criticalAlertsToday: 1,
        hasAttentionAlerts: true,
        estimateCapacityPct: 75,
      }),
    ).toBe('critical');
  });
});

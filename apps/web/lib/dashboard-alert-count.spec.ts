import {
  buildDashboardActiveAlertFilters,
  getDashboardSideAlertsCount,
} from './dashboard-alert-count';

describe('dashboard side alert count', () => {
  it('counts the visible alert rows instead of the critical-only stats total', () => {
    const visibleAlerts = [
      { id: 'operational-1', category: 'operational', severity: 'medium' },
      { id: 'suspicious-1', category: 'suspicious', severity: 'high' },
      { id: 'operational-2', category: 'operational', severity: 'medium' },
    ];

    expect(getDashboardSideAlertsCount(visibleAlerts)).toBe(3);
  });

  it('treats missing alert rows as zero', () => {
    expect(getDashboardSideAlertsCount(null)).toBe(0);
    expect(getDashboardSideAlertsCount(undefined)).toBe(0);
  });

  it('builds a current-window alert list filter for dashboard status counts', () => {
    expect(buildDashboardActiveAlertFilters({ from: 1000, to: 2000 })).toEqual({
      page: 1,
      limit: 200,
      from: 1000,
      to: 2000,
    });
  });
});

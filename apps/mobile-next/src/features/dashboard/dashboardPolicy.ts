type DashboardSection = {
  availability: string;
  completeness: 'complete' | 'partial' | 'unavailable';
  total?: number;
  returned: number;
  displayed: number;
};

type DashboardFailure = { code: string; retryable: boolean };

export type DashboardAction = 'analytics' | 'online' | 'attention' | 'incidents' | 'recordings';

export function dashboardDestination(action: DashboardAction) {
  if (action === 'analytics') return { pathname: '/analytics' as const };
  if (action === 'online') {
    return { pathname: '/(tabs)/live' as const, params: { status: 'online' as const } };
  }
  if (action === 'attention') {
    return { pathname: '/(tabs)/live' as const, params: { attention: 'true' as const } };
  }
  if (action === 'incidents') {
    return {
      pathname: '/(tabs)/alerts' as const,
      params: { status: 'new,ack', incident: 'active' },
    };
  }
  return { pathname: '/(tabs)/recordings' as const };
}

export function dashboardTotalLabel(section: DashboardSection) {
  return section.total === undefined ? 'Not available' : String(section.total);
}

export function dashboardSectionSummary(section: DashboardSection) {
  if (section.total !== undefined) {
    return `Showing ${section.displayed} of ${section.total}`;
  }
  if (section.completeness === 'partial') return `Showing ${section.displayed}; total unavailable`;
  if (section.availability === 'denied') return 'Not available for this account';
  return 'Current total unavailable';
}

/**
 * Caption under a metric tile. A tile is a counter, not a list, so when the
 * total is known the big number already says everything and a second line only
 * contradicts it — an "Online 4" tile captioned "Showing 0 of 4" reads as a
 * fault. The caption is therefore reserved for explaining a total we do not
 * have. Sections that genuinely preview a list keep `dashboardSectionSummary`.
 */
export function dashboardTileCaption(section: DashboardSection): string | undefined {
  if (section.total !== undefined) return undefined;
  return dashboardSectionSummary(section);
}

export function dashboardFailureMessage(error: DashboardFailure) {
  if (error.code === 'HTTP_401') return 'Your session has expired. Sign in again to continue.';
  if (error.code === 'HTTP_403') return 'Dashboard data is not available for this account.';
  return error.retryable
    ? 'Dashboard data could not be loaded. Try again.'
    : 'Dashboard data is currently unavailable.';
}

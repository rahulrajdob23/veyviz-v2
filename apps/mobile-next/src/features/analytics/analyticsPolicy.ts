import type {
  MobileAnalyticsMetric,
  MobileAnalyticsResponse,
  MobileAnalyticsSection,
  MobileAnalyticsWindow,
} from '@veyviz/mobile-runtime';

export const ANALYTICS_SECTION_IDS = ['overview', 'alerts', 'cameras', 'occupancy', 'lpr'] as const;

export type AnalyticsSectionId = (typeof ANALYTICS_SECTION_IDS)[number];

export const ANALYTICS_WINDOWS = ['24h', '7d', '30d'] as const;

export const ANALYTICS_OWNER_SOURCE: Readonly<Record<AnalyticsSectionId, string>> = {
  overview: 'Analytics',
  alerts: 'Alerts',
  cameras: 'Analytics',
  occupancy: 'Analytics',
  lpr: 'License Plate Recognition',
};

export const ANALYTICS_SECTION_LABEL: Readonly<Record<AnalyticsSectionId, string>> = {
  overview: 'Overview',
  alerts: 'Alerts',
  cameras: 'Cameras',
  occupancy: 'Occupancy',
  lpr: 'LNPR',
};

const METRIC_LABELS: Readonly<Record<AnalyticsSectionId, Readonly<Record<string, string>>>> = {
  overview: {
    totalVisitors: 'Total visitors',
    currentOccupancy: 'Current occupancy',
    avgDwellMinutes: 'Average dwell',
    activeZones: 'Active zones',
  },
  alerts: { total: 'Total alerts' },
  cameras: {},
  occupancy: {
    currentOccupancy: 'Current occupancy',
    avgDwellMinutes: 'Average dwell',
    activeZones: 'Active zones',
  },
  lpr: {
    totalVisits: 'Vehicle visits',
    uniqueVehicles: 'Unique vehicles',
    monitoredHits: 'Vehicle watchlist hits',
    restrictedHits: 'Restricted vehicle hits',
    averageDwellMinutes: 'Average dwell',
  },
};

const MINUTE_METRICS = new Set(['avgDwellMinutes', 'averageDwellMinutes']);

export type AnalyticsSelection = Readonly<{
  section: AnalyticsSectionId;
  window: MobileAnalyticsWindow;
  siteId: string;
}>;

export type DisplayMetric = Readonly<{
  key: string;
  label: string;
  value: string;
}>;

export function selectAnalyticsSection(
  selection: AnalyticsSelection,
  section: AnalyticsSectionId,
): AnalyticsSelection {
  return { ...selection, section };
}

export function selectAnalyticsWindow(
  selection: AnalyticsSelection,
  window: MobileAnalyticsWindow,
): AnalyticsSelection {
  return { ...selection, window };
}

export function visibleAnalyticsSections(response: MobileAnalyticsResponse): AnalyticsSectionId[] {
  return ANALYTICS_SECTION_IDS.filter(
    (section) => response.sections[section].status !== 'unavailable',
  );
}

export function displayMetrics(
  section: AnalyticsSectionId,
  metrics: readonly MobileAnalyticsMetric[],
): DisplayMetric[] {
  const allowed = METRIC_LABELS[section];
  return metrics.flatMap((metric) => {
    const label = allowed[metric.key];
    if (!label) return [];
    const unit = metric.unit ?? (MINUTE_METRICS.has(metric.key) ? 'min' : undefined);
    return [{ key: metric.key, label, value: formatMetricValue(metric.value, unit) }];
  });
}

export function analyticsSectionMessage(section: MobileAnalyticsSection): string | undefined {
  if (section.status === 'partial') {
    return 'Some analytics data is temporarily unavailable. What is shown below is complete.';
  }
  if (!hasSectionData(section)) return 'No analytics data is available for this period.';
  return undefined;
}

export function analyticsFailureMessage(error: { code: string; retryable: boolean }): string {
  if (error.code === 'HTTP_401') return 'Your session has expired. Sign in again to continue.';
  if (error.code === 'HTTP_403') return 'Analytics is not available for this account.';
  return error.retryable
    ? 'Analytics could not be loaded. Check your connection and retry.'
    : 'Analytics is currently unavailable.';
}

export function assertAnalyticsScope(
  response: MobileAnalyticsResponse,
  expected: { tenantId?: string; siteId: string; window: MobileAnalyticsWindow },
): boolean {
  return (
    response.scope.siteId === expected.siteId &&
    response.scope.window === expected.window &&
    (!expected.tenantId || response.scope.tenantId === expected.tenantId)
  );
}

export function displayNamedCameras(section: MobileAnalyticsSection) {
  return section.cameras.filter((camera) => Boolean(camera.name?.trim()));
}

export function cameraStatusLabel(status: 'online' | 'offline' | 'degraded') {
  if (status === 'online') return 'Online';
  if (status === 'offline') return 'Offline';
  return 'Needs attention';
}

export function readableBucketLabel(value: string) {
  return value
    .replace(/[_.-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .trim();
}

export function trendRows(section: AnalyticsSectionId, owner: MobileAnalyticsSection) {
  if (section !== 'overview' && section !== 'occupancy') return [];
  return owner.points.flatMap((point) => {
    const values = Object.entries(point.values)
      .filter(([key]) => key === 'entries' || key === 'exits' || key === 'occupancy')
      .map(([key, value]) => ({ key, label: readableBucketLabel(key), value }));
    return values.length > 0 ? [{ key: String(point.key), values }] : [];
  });
}

export function alertBuckets(owner: MobileAnalyticsSection) {
  return owner.buckets.filter(
    (bucket) =>
      bucket.category === 'status' ||
      bucket.category === 'severity' ||
      bucket.category === 'category',
  );
}

function hasSectionData(section: MobileAnalyticsSection) {
  return (
    section.metrics.length > 0 ||
    section.points.length > 0 ||
    section.buckets.length > 0 ||
    section.cameras.length > 0
  );
}

function formatMetricValue(value: number | string, unit?: string) {
  const formatted =
    typeof value === 'number'
      ? Number.isInteger(value)
        ? String(value)
        : value.toLocaleString(undefined, { maximumFractionDigits: 2 })
      : value;
  return unit ? `${formatted} ${unit}` : formatted;
}

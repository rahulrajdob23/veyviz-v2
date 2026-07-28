// apps/mobile/src/redesign-v2/insights/analyticsProjection.ts
//
// Turns the already-parsed /analytics response (see veyvizPorts.ts's
// parseMobileAnalyticsResponse) into the shapes the design's Insights overlay
// actually draws - Veyviz Mobile v2.dc.html lines 566-685. The previous version
// of this file produced one generic "section" shape rendered five times, which
// is not a shape the design has: every card there answers a different owner
// question and therefore has a different form.
//
// The API is deliberately generic per section (metrics/points/buckets/cameras),
// so the work here is naming: mapping the keys the server is known to send onto
// the labels the design authored, and refusing to invent the many figures the
// design shows that no field carries. A section's `reason` ('owner_unavailable',
// 'disabled', 'forbidden', ...) is a diagnostic for support tooling, never
// customer copy - it is read here, and never carried into the output.
import type {
  MobileAnalyticsBucket,
  MobileAnalyticsCamera,
  MobileAnalyticsMetric,
  MobileAnalyticsResponse,
  MobileAnalyticsSection,
} from '../../services/veyvizPorts';

export type AnalyticsWindow = '24h' | '7d' | '30d';

// The design's segmented control, in its order, with its labels
// (Veyviz Mobile v2.dc.html line 576; `anWinOpts`, default '7d').
export const ANALYTICS_WINDOWS: readonly { key: AnalyticsWindow; label: string }[] = [
  { key: '24h', label: '24h' },
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
];

export const DEFAULT_ANALYTICS_WINDOW: AnalyticsWindow = '7d';

export function windowLabel(window: string): string {
  return ANALYTICS_WINDOWS.find((option) => option.key === window)?.label ?? window;
}

// A number renders as a number (with its unit appended); a string metric is passed
// through untouched; anything unreadable is an em dash, never a zero.
export function formatMetricValue(value: unknown, unit?: string): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return `${value}${unit ?? ''}`;
  return '—';
}

// camelCase / snake_case -> "Sentence case". Never Title Case, never raw. Bucket
// keys are always machine keys ('crowd_threshold_exceeded', 'suspicious'), so
// they always go through here before they can reach a screen - the same leak
// already caught on Alerts (context/CURRENT_TASK.md), fixed in one place.
export function humanizeKey(key: string | number): string {
  const raw = String(key);
  const spaced = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .trim();
  if (!spaced) return raw;
  const lower = spaced.toLowerCase();
  return lower[0].toUpperCase() + lower.slice(1);
}

// ---------------------------------------------------------------------------
// Header: "can I trust this comparison right now?" (design elements 5 and 2)
// ---------------------------------------------------------------------------

const MINUTE = 60_000;

// The design writes "Updated 4 min ago". `generatedAt` is stamped when the
// request is served, so in practice this reads "just now" today; it is still the
// honest field, and it starts telling the truth the moment the aggregate is
// cached rather than recomputed.
export function updatedLabel(
  generatedAt: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!generatedAt) return 'Updated — unknown';
  const generated = Date.parse(generatedAt);
  if (Number.isNaN(generated)) return 'Updated — unknown';
  const elapsed = now.getTime() - generated;
  if (elapsed < MINUTE) return 'Updated just now';
  const minutes = Math.floor(elapsed / MINUTE);
  if (minutes < 60) return `Updated ${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  return `Updated ${hours} hour${hours === 1 ? '' : 's'} ago`;
}

// A section the account is not entitled to is not a hole in the numbers - LNPR
// switched off for this tenant does not make the alert figures incomplete. Only
// a section that failed or arrived half-built does.
const NOT_ENTITLED_REASONS = new Set(['disabled', 'lpr_disabled', 'forbidden']);

export type ProjectedCompleteness = { label: string; complete: boolean };

export function projectCompleteness(
  response: MobileAnalyticsResponse | null | undefined,
): ProjectedCompleteness {
  const sections: (MobileAnalyticsSection | undefined)[] = response
    ? Object.values(response.sections)
    : [];
  const complete = sections.every((section) => {
    if (!section) return false;
    if (section.status === 'available') return true;
    if (section.status === 'partial') return false;
    return NOT_ENTITLED_REASONS.has(section.reason ?? '');
  });
  // The design's header carries one word after the dot. "Complete" implies its
  // counterpart exists; the counterpart names what it means rather than saying
  // "partial", which is a status value, not owner language.
  return { label: complete ? 'Complete' : 'Some parts missing', complete };
}

// ---------------------------------------------------------------------------
// Card 2: Alert analytics (design elements 10-18)
// ---------------------------------------------------------------------------

export type ProjectedShareRow = { key: string; label: string; count: number; share: number };

export type ProjectedShareGroup = { key: string; label: string; rows: ProjectedShareRow[] };

export type ProjectedAlertAnalytics = {
  total: string | null;
  // "How many still need me?" - separated from the historical total because it
  // is the only figure on the card that implies a task.
  activeNow: number | null;
  categories: ProjectedShareRow[];
  // The design groups the breakdown by category and lists alert *types* inside
  // each group. `alerts.stats` has no byType facet, so the only two dimensions
  // that exist on the wire are category and severity. They are shown as the two
  // groups rather than inventing the third.
  groups: ProjectedShareGroup[];
};

// Statuses that mean the alert is finished with. Anything else - including a
// status vocabulary this table has never seen - counts as still needing someone,
// which is the safe direction to be wrong in for a security product.
const RESOLVED_STATUSES = new Set(['resolved', 'closed', 'acknowledged', 'dismissed', 'cleared']);

function bucketsIn(section: MobileAnalyticsSection, category: string): MobileAnalyticsBucket[] {
  return section.buckets.filter((bucket) => bucket.category === category);
}

function toShareRows(buckets: MobileAnalyticsBucket[]): ProjectedShareRow[] {
  const rows = buckets
    .filter((bucket) => Number.isFinite(bucket.value))
    .sort((left, right) => right.value - left.value);
  const largest = rows[0]?.value ?? 0;
  return rows.map((bucket) => ({
    key: String(bucket.key),
    label: humanizeKey(bucket.key),
    count: bucket.value,
    // Share of the largest row, so the bars read as "which of these dominates".
    // Never share of a total the response did not send.
    share: largest > 0 ? bucket.value / largest : 0,
  }));
}

function metricValue(metrics: MobileAnalyticsMetric[], key: string): MobileAnalyticsMetric | null {
  return metrics.find((metric) => metric.key === key) ?? null;
}

export function projectAlertAnalytics(
  section: MobileAnalyticsSection | null | undefined,
): ProjectedAlertAnalytics | null {
  if (!section || section.status === 'unavailable') return null;
  const total = metricValue(section.metrics, 'total');
  const statusBuckets = bucketsIn(section, 'status');
  const categories = toShareRows(bucketsIn(section, 'category'));
  const severities = toShareRows(bucketsIn(section, 'severity'));
  return {
    total: total ? formatMetricValue(total.value, total.unit) : null,
    activeNow:
      statusBuckets.length === 0
        ? null
        : statusBuckets
            .filter((bucket) => !RESOLVED_STATUSES.has(String(bucket.key).toLowerCase()))
            .reduce((sum, bucket) => sum + bucket.value, 0),
    categories,
    groups: [
      // Owner-facing headings, authored here. The bucket `category` values
      // themselves ('category', 'severity') are wire vocabulary and never shown.
      { key: 'category', label: 'What triggered them', rows: categories },
      { key: 'severity', label: 'How serious', rows: severities },
    ].filter((group) => group.rows.length > 0),
  };
}

// ---------------------------------------------------------------------------
// Card 3: Camera availability (design elements 19-25)
// ---------------------------------------------------------------------------

export type ProjectedCameraAvailability = {
  available: number;
  total: number;
  offline: number;
  // The design's "3 are paused off-screen, not down" - a distinct state from
  // offline, and never folded into it.
  paused: number;
  // The response caps `cameras` at 100 (libs/contracts/src/mobile-v1.ts). Above
  // that, counting the array under-reports, so the screen must say "at least"
  // rather than print a portfolio total it cannot know.
  capped: boolean;
};

const CAMERA_PAGE_CAP = 100;

export function projectCameraAvailability(
  section: MobileAnalyticsSection | null | undefined,
): ProjectedCameraAvailability | null {
  if (!section || section.status === 'unavailable') return null;
  const cameras: MobileAnalyticsCamera[] = section.cameras;
  if (cameras.length === 0) return null;
  const count = (status: MobileAnalyticsCamera['status']) =>
    cameras.filter((camera) => camera.status === status).length;
  return {
    available: count('online'),
    total: cameras.length,
    offline: count('offline'),
    paused: count('degraded'),
    capped: cameras.length >= CAMERA_PAGE_CAP,
  };
}

// ---------------------------------------------------------------------------
// Card 4: Vehicle activity (design elements 26-34)
// ---------------------------------------------------------------------------

export type ProjectedMetric = { key: string; label: string; value: string; emphasis: boolean };

// The design authors every label on this surface; none is computed from a key.
// These four are the keys the LPR summary is known to send and that the design
// has somewhere to put. `monitoredHits` and `restrictedHits` are kept apart on
// purpose - the design draws one "watchlist hits" figure and the wire carries
// two fields, and merging them is a product decision nobody has made.
const VEHICLE_METRIC_LABELS: readonly { key: string; label: string; emphasis: boolean }[] = [
  { key: 'totalVisits', label: 'visits', emphasis: false },
  { key: 'uniqueVehicles', label: 'unique plates', emphasis: false },
  { key: 'monitoredHits', label: 'watchlist matches', emphasis: true },
  { key: 'restrictedHits', label: 'restricted matches', emphasis: true },
];

export function projectVehicleActivity(
  section: MobileAnalyticsSection | null | undefined,
): ProjectedMetric[] | null {
  if (!section || section.status === 'unavailable') return null;
  const named = VEHICLE_METRIC_LABELS.flatMap(({ key, label, emphasis }) => {
    const metric = metricValue(section.metrics, key);
    return metric
      ? [{ key, label, value: formatMetricValue(metric.value, metric.unit), emphasis }]
      : [];
  });
  // A key this table has never seen is still shown, de-slugged, rather than
  // dropped - hiding a number the server chose to send is its own kind of lie.
  const known = new Set(VEHICLE_METRIC_LABELS.map((entry) => entry.key));
  const rest = section.metrics
    .filter((metric) => !known.has(metric.key))
    .map((metric) => ({
      key: metric.key,
      label: humanizeKey(metric.key).toLowerCase(),
      value: formatMetricValue(metric.value, metric.unit),
      emphasis: false,
    }));
  const all = [...named, ...rest];
  return all.length > 0 ? all : null;
}

// ---------------------------------------------------------------------------
// Card 5: Occupancy (design elements 35-38)
// ---------------------------------------------------------------------------

export type ProjectedOccupancy = { peopleNow: string };

export function projectOccupancy(
  section: MobileAnalyticsSection | null | undefined,
): ProjectedOccupancy | null {
  if (!section || section.status === 'unavailable') return null;
  const current = metricValue(section.metrics, 'currentOccupancy');
  if (!current) return null;
  return { peopleNow: formatMetricValue(current.value, current.unit) };
}

// ---------------------------------------------------------------------------
// Unified section list: what InsightsHomeScreen actually renders. It draws one
// shape (name/partial/metrics/points) for every card rather than the five
// distinct shapes above, so this composes those existing per-domain
// projectors into that one shape instead of replacing them.
// ---------------------------------------------------------------------------

export type AnalyticsSectionName = 'overview' | 'alerts' | 'cameras' | 'occupancy' | 'lpr';

// Response.sections order. A card the account is not entitled to, or that
// failed outright ('unavailable'), is dropped here - never shown empty or
// disabled. There is no watchlist entry: the analytics contract has no
// watchlist section at all (matches surface inside Alerts, per the Planned
// panel below), and a biometric/watchlist match score is never carried by any
// section - it does not cross the service boundary by design.
const SECTION_ORDER: readonly AnalyticsSectionName[] = [
  'overview',
  'alerts',
  'cameras',
  'occupancy',
  'lpr',
];

export type ProjectedSectionMetric = { key: string; label: string; value: string };
export type ProjectedSectionPoint = { key: string | number; total: number };

export type ProjectedSection = {
  name: AnalyticsSectionName;
  visible: boolean;
  partial: boolean;
  metrics: ProjectedSectionMetric[];
  points: ProjectedSectionPoint[];
};

// A handful of keys the design gives their own owner-facing wording rather
// than the mechanical de-slug (Veyviz Mobile v2.dc.html: "142 now" / overview
// summary). Anything not listed here still gets a readable label, just the
// generic one.
const KNOWN_METRIC_LABELS: Partial<Record<AnalyticsSectionName, Record<string, string>>> = {
  overview: { totalVisitors: 'Visitors counted' },
  occupancy: { currentOccupancy: 'People now' },
};

function genericMetrics(
  name: AnalyticsSectionName,
  metrics: MobileAnalyticsMetric[],
): ProjectedSectionMetric[] {
  const overrides = KNOWN_METRIC_LABELS[name] ?? {};
  return metrics.map((metric) => ({
    key: metric.key,
    label: overrides[metric.key] ?? humanizeKey(metric.key),
    value: formatMetricValue(metric.value, metric.unit),
  }));
}

// Camera counts come from the camera list itself (see projectCameraAvailability),
// not a metric key - and only the states actually present are shown. A camera
// section with nothing offline does not get a "0 offline" line.
const CAMERA_STATE_LABELS: readonly { key: 'available' | 'offline' | 'paused'; label: string }[] = [
  { key: 'available', label: 'Cameras online' },
  { key: 'offline', label: 'Cameras offline' },
  { key: 'paused', label: 'Cameras with a problem' },
];

function cameraMetrics(section: MobileAnalyticsSection): ProjectedSectionMetric[] {
  const availability = projectCameraAvailability(section);
  if (!availability) return [];
  return CAMERA_STATE_LABELS.filter(({ key }) => availability[key] > 0).map(({ key, label }) => ({
    key,
    label,
    value: String(availability[key]),
  }));
}

// Every card's secondary breakdown (a trend by day, a bucket by category) is
// rendered as the same flat key/total list. `points` carries its own daily
// values (summed here into one figure per key); a section with no points but
// a bucket breakdown charts from the buckets instead, so an available section
// with only `buckets` populated still renders rather than reading as empty.
function sectionPoints(section: MobileAnalyticsSection): ProjectedSectionPoint[] {
  const points = section.points ?? [];
  if (points.length > 0) {
    return points.map((point) => ({
      key: point.key,
      total: Object.values(point.values ?? {}).reduce((sum, value) => sum + value, 0),
    }));
  }
  return (section.buckets ?? [])
    .filter((bucket) => Number.isFinite(bucket.value))
    .map((bucket) => ({ key: humanizeKey(bucket.key), total: bucket.value }));
}

// A section the server never sent, or one that failed/is not entitled, is
// hidden outright - never an empty or disabled card. `normalizeSection`
// defaults the array fields so the metric/point helpers above never have to
// guard against a field a partial fixture omitted.
function normalizeSection(section: MobileAnalyticsSection): MobileAnalyticsSection {
  return {
    ...section,
    metrics: section.metrics ?? [],
    points: section.points ?? [],
    buckets: section.buckets ?? [],
    cameras: section.cameras ?? [],
  };
}

export function projectSection(
  name: AnalyticsSectionName,
  section: MobileAnalyticsSection | null | undefined,
): Omit<ProjectedSection, 'name'> {
  if (!section || section.status === 'unavailable') {
    return { visible: false, partial: false, metrics: [], points: [] };
  }
  const normalized = normalizeSection(section);
  let metrics: ProjectedSectionMetric[];
  if (name === 'cameras') {
    metrics = [...cameraMetrics(normalized), ...genericMetrics(name, normalized.metrics)];
  } else if (name === 'lpr') {
    // Reuses the design's own vehicle-activity labels ("visits", "unique
    // plates", "watchlist matches") rather than de-slugging the wire keys.
    metrics = (projectVehicleActivity(normalized) ?? []).map(({ key, label, value }) => ({
      key,
      label,
      value,
    }));
  } else {
    metrics = genericMetrics(name, normalized.metrics);
  }
  return {
    visible: true,
    partial: section.status === 'partial',
    metrics,
    points: sectionPoints(normalized),
  };
}

export function projectAnalytics(
  response: MobileAnalyticsResponse | null | undefined,
): ProjectedSection[] {
  if (!response) return [];
  return SECTION_ORDER.map((name) => ({
    name,
    ...projectSection(name, response.sections[name]),
  })).filter((section) => section.visible);
}

// ---------------------------------------------------------------------------

// Insights is scoped to one site because getAnalytics's client refuses an empty
// siteId (veyvizPorts.ts requireIdentifier) - the server itself accepts none and
// the design's default scope is all sites. Until that client-side gate is
// widened this notice is the honest answer; it names the control to use rather
// than showing an empty dashboard.
export function analyticsScopeNotice(
  siteId: string | null | undefined,
): { title: string; body: string } | null {
  if (siteId) return null;
  return {
    title: 'Choose a site to see insights',
    body: 'Insights are scoped to a single site. Use the site selector to pick one.',
  };
}

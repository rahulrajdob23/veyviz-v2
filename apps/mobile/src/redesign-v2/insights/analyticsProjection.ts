// apps/mobile/src/redesign-v2/insights/analyticsProjection.ts
//
// Turns the already-parsed /analytics response (see veyvizPorts.ts's
// parseMobileAnalyticsResponse) into the shapes the design's Insights overlay
// actually draws - Veyviz Mobile v2.dc.html lines 566-685. Every card there
// answers a different owner question and therefore has a different form - do
// not collapse them into one generic "section" shape rendered five times, which
// is not a shape the design has.
//
// The API is deliberately generic per section (metrics/points/buckets/cameras),
// so the work here is naming: mapping the keys the server is known to send onto
// the labels the design authored, and refusing to invent the many figures the
// design shows that no field carries. Deliberately absent, in every card:
// every previous-period figure ("total · prev 12"), every delta ("↓ 18%"), the
// per-category alert *type* breakdown and the "Top contributor" line. None of
// them has a field on MobileAnalyticsResponse, and a plausible-looking number
// is worse than a missing one. A section's `reason` ('owner_unavailable',
// 'disabled', 'forbidden', ...) is a diagnostic for support tooling, never
// customer copy - it is read here, and never carried into the output.
import type {
  MobileAnalyticsBucket,
  MobileAnalyticsCamera,
  MobileAnalyticsMetric,
  MobileAnalyticsResponse,
  MobileAnalyticsSection,
} from '../../services/veyvizPorts';
import type { Scope } from '../state/ScopeContext';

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

// Every projector below starts here. A section the server never sent, or one
// that failed outright, has nothing to draw; and a payload that omitted an
// array field must not force each projector to guard the same four fields.
function readable(
  section: MobileAnalyticsSection | null | undefined,
): MobileAnalyticsSection | null {
  if (!section || section.status === 'unavailable') return null;
  return {
    ...section,
    metrics: section.metrics ?? [],
    points: section.points ?? [],
    buckets: section.buckets ?? [],
    cameras: section.cameras ?? [],
  };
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
// `camera_scope_empty` belongs here too: the server sends it on all five
// sections when the site has no cameras in scope at all - a known, correct
// absence (see mobile-experience.service.ts's dashboard/analytics handlers),
// not a section that failed to come back. Treating it as a failure printed
// five false "could not be loaded" cards for a site that simply has no
// cameras yet.
const NOT_ENTITLED_REASONS = new Set([
  'disabled',
  'lpr_disabled',
  'forbidden',
  'camera_scope_empty',
]);

// A section the account is not entitled to (feature switched off, or walled
// off by permission) is a normal, expected state and stays silent - that is
// the difference NOT_ENTITLED_REASONS already draws. A section that failed to
// parse or that the server marked unavailable for any other reason is not
// expected: the owner asked for five cards and only got four, and the missing
// one must say so on its own card rather than quietly not being there.
export function sectionCouldNotLoad(section: MobileAnalyticsSection | undefined): boolean {
  if (!section || section.status !== 'unavailable') return false;
  return !NOT_ENTITLED_REASONS.has(section.reason ?? '');
}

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
// Trend row: the little bar chart under Overview and Alert analytics
// ---------------------------------------------------------------------------

export type ProjectedTrendPoint = { label: string; total: number };

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

// A point's key is whatever the aggregation grouped by, and when that value is
// neither a string nor a number the server substitutes the row's own array
// index (mobile-experience.service.ts, settledAnalyticsPoints). An index is not
// a figure the owner can read, so it is never printed as if it were one: its
// position in the series is the only true thing left to say about it. A date
// key becomes a weekday, matching the design's `d.day` bar labels; anything
// else is de-slugged like every other machine key on this surface.
export function pointLabel(key: string | number, index: number): string {
  if (typeof key !== 'string') return `Day ${index + 1}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(key)) {
    const parsed = Date.parse(key);
    // getUTCDay, not getDay: a date-only key parses as UTC midnight, and reading
    // it back in the phone's local zone shifts the weekday by one either side of
    // the date line.
    if (!Number.isNaN(parsed)) return WEEKDAYS[new Date(parsed).getUTCDay()];
  }
  return humanizeKey(key);
}

export function projectTrend(
  section: MobileAnalyticsSection | null | undefined,
): ProjectedTrendPoint[] {
  const source = readable(section);
  if (!source) return [];
  return source.points.map((point, index) => ({
    label: pointLabel(point.key, index),
    total: Object.values(point.values ?? {}).reduce((sum, value) => sum + value, 0),
  }));
}

// ---------------------------------------------------------------------------
// Shared: naming metric keys
// ---------------------------------------------------------------------------

export type ProjectedMetric = { key: string; label: string; value: string; emphasis: boolean };

type MetricLabel = { key: string; label: string; emphasis?: boolean };

function metricValue(metrics: MobileAnalyticsMetric[], key: string): MobileAnalyticsMetric | null {
  return metrics.find((metric) => metric.key === key) ?? null;
}

// The design authors every label on this surface; none is computed from a key.
// A key the table has never seen is still shown, de-slugged, rather than
// dropped - hiding a number the server chose to send is its own kind of lie.
function namedMetrics(
  section: MobileAnalyticsSection,
  table: readonly MetricLabel[],
): ProjectedMetric[] {
  const named = table.flatMap(({ key, label, emphasis }) => {
    const metric = metricValue(section.metrics, key);
    if (!metric) return [];
    return [
      {
        key,
        label,
        value: formatMetricValue(metric.value, metric.unit),
        emphasis: emphasis === true,
      },
    ];
  });
  const known = new Set(table.map((entry) => entry.key));
  const rest = section.metrics
    .filter((metric) => !known.has(metric.key))
    .map((metric) => ({
      key: metric.key,
      label: humanizeKey(metric.key).toLowerCase(),
      value: formatMetricValue(metric.value, metric.unit),
      emphasis: false,
    }));
  return [...named, ...rest];
}

// ---------------------------------------------------------------------------
// Card 1: Overview - the design's "What changed this week" (elements 6-9)
// ---------------------------------------------------------------------------

const OVERVIEW_METRIC_LABELS: readonly MetricLabel[] = [
  { key: 'totalVisitors', label: 'visitors counted' },
];

// The server computes one kpi set and packs it into both `overview` and
// `occupancy` (mobile-experience.service.ts, kpiMetrics / occupancy filter), so
// these three keys sit in the Overview section's own metrics too. The design
// draws them once, in the Occupancy card - projectOccupancy below is where they
// belong. Left in here, namedMetrics' "show every key the server sent" fallback
// would print the same occupancy figure a second time under a different name.
const OVERVIEW_EXCLUDED_KEYS = new Set(['currentOccupancy', 'avgDwellMinutes', 'activeZones']);

export function projectOverview(
  section: MobileAnalyticsSection | null | undefined,
): ProjectedMetric[] | null {
  const source = readable(section);
  if (!source) return null;
  const metrics = namedMetrics(source, OVERVIEW_METRIC_LABELS).filter(
    (metric) => !OVERVIEW_EXCLUDED_KEYS.has(metric.key),
  );
  return metrics.length > 0 ? metrics : null;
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
  // each group. `alerts.stats` carries byType and previousWindow
  // (libs/contracts/src/mobile-v1.ts:181-195); this projection does not read
  // them yet, so category and severity are the only two dimensions shown. There
  // is no by-location facet on the wire at all, which is why the design's "Top
  // contributor" line is absent. The two that are shown stay two *separate*
  // labelled groups: flattening status, category and severity into one caption
  // list counts the same alerts three times over.
  groups: ProjectedShareGroup[];
};

// Statuses that mean the alert no longer needs the owner. Home's own canonical rule
// (homeProjection.ts CLOSED_STATUS) is that only 'closed' is resolved - 'ack' still
// counts as open, because someone taking an alert is not the same as it being done.
// This card used to fold 'ack' in here too, so on the captured tenant rollup
// (new:77, ack:1) Home read "78 open alerts" while this card read "77 still open" -
// the same alerts, two different answers, at the same moment. An unrecognised status
// is likewise never treated as resolved, for the same reason Home never does: the
// safe direction to be wrong in for a security product is to keep asking about it.
const RESOLVED_STATUSES = new Set(['closed']);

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

export function projectAlertAnalytics(
  section: MobileAnalyticsSection | null | undefined,
): ProjectedAlertAnalytics | null {
  const source = readable(section);
  if (!source) return null;
  const total = metricValue(source.metrics, 'total');
  const statusBuckets = bucketsIn(source, 'status');
  const categories = toShareRows(bucketsIn(source, 'category'));
  const severities = toShareRows(bucketsIn(source, 'severity'));
  // A bucket list that carries no `category` at all is still a breakdown, and
  // dropping it would render an available card blank. It becomes its own group
  // rather than being poured in with either named facet.
  const uncategorised =
    categories.length === 0 && severities.length === 0
      ? toShareRows(source.buckets.filter((bucket) => !bucket.category))
      : [];
  return {
    total: total ? formatMetricValue(total.value, total.unit) : null,
    activeNow:
      statusBuckets.length === 0
        ? null
        : statusBuckets
            .filter((bucket) => !RESOLVED_STATUSES.has(String(bucket.key).toLowerCase()))
            .reduce((sum, bucket) => sum + bucket.value, 0),
    categories: categories.length > 0 ? categories : uncategorised,
    groups: [
      // Owner-facing headings, authored here. The bucket `category` values
      // themselves ('category', 'severity') are wire vocabulary and never shown.
      { key: 'category', label: 'What triggered them', rows: categories },
      { key: 'severity', label: 'How serious', rows: severities },
      { key: 'breakdown', label: 'Breakdown', rows: uncategorised },
    ].filter((group) => group.rows.length > 0),
  };
}

// ---------------------------------------------------------------------------
// Card 3: Camera availability (design elements 19-25)
// ---------------------------------------------------------------------------

// A discriminated union, not one shape with nullable fields: a capped page can
// only honestly say how many cameras it saw, never how many of the whole estate
// are available. Counting a 100-camera sample and printing it as "80%" would be a
// portfolio figure dressed up from a page that is known to be incomplete - the
// same lie a floor total already refuses to tell elsewhere on this screen.
export type ProjectedCameraAvailability =
  | {
      capped: false;
      available: number;
      // Every camera on the page. Deliberately the same meaning `total` carries
      // on the capped branch below, so the field never says "the estate" on one
      // path and "the cameras that answered" on the other - Home counts the
      // estate the same way (homeProjection.ts's camerasTotal) and the two
      // screens must not disagree about how many cameras exist.
      total: number;
      // The cameras whose health the owner actually stated, and therefore the
      // only honest denominator for `available`: a camera sent as 'unknown' is
      // not a camera we can call unavailable.
      reported: number;
      offline: number;
      // A camera reporting a fault ('degraded' on the wire) - not the same state
      // as offline, and never folded into it. Never "paused": that word claims a
      // deliberate, harmless choice for what the wire calls a fault.
      notWorking: number;
      // Cameras the owner sent without a health state at all. Kept apart from
      // offline: reporting them as down would invent an outage the wire never
      // claimed, and the captured production tenant sends this for every camera
      // it has.
      statusNotReported: number;
      // available of reported, as a whole percentage - the design's ring. "4" on
      // its own means nothing; "4 of 5" and "80%" do. null when not one camera
      // reported a status, because there is then no denominator to be a share of.
      percentage: number | null;
    }
  // The response caps `cameras` at 100 (libs/contracts/src/mobile-v1.ts). Above
  // that, every other figure here would be counted from an incomplete page, so
  // only the one honest fact - there are at least this many - survives.
  | { capped: true; total: number };

const CAMERA_PAGE_CAP = 100;

export function projectCameraAvailability(
  section: MobileAnalyticsSection | null | undefined,
): ProjectedCameraAvailability | null {
  const source = readable(section);
  if (!source) return null;
  const cameras: MobileAnalyticsCamera[] = source.cameras;
  if (cameras.length === 0) return null;
  if (cameras.length >= CAMERA_PAGE_CAP) return { capped: true, total: cameras.length };
  const count = (status: MobileAnalyticsCamera['status']) =>
    cameras.filter((camera) => camera.status === status).length;
  const available = count('online');
  const statusNotReported = count('unknown');
  const reported = cameras.length - statusNotReported;
  return {
    capped: false,
    available,
    total: cameras.length,
    reported,
    offline: count('offline'),
    notWorking: count('degraded'),
    statusNotReported,
    percentage: reported > 0 ? Math.round((available / reported) * 100) : null,
  };
}

export type ProjectedSiteAvailability = {
  name: string;
  online: number;
  // Cameras at this site that stated a health, so `online of total` is a claim
  // only about cameras that answered. Zero means the whole site went unreported.
  total: number;
  statusNotReported: number;
};

// The design's "By site" list (elements 23-25). Each camera row already carries
// its own siteId, so this needs no new wire field - only a name per site. A site
// this account has no name for is grouped under plain words; a raw site id is
// never a label.
export const UNNAMED_SITE_LABEL = 'Site not named';

export function projectCameraSites(
  section: MobileAnalyticsSection | null | undefined,
  siteNames: ReadonlyMap<string, string>,
): ProjectedSiteAvailability[] {
  const source = readable(section);
  if (!source) return [];
  const groups = new Map<string, ProjectedSiteAvailability>();
  for (const camera of source.cameras) {
    const siteId = camera.siteId ?? '';
    const entry = groups.get(siteId) ?? {
      name: (siteId ? siteNames.get(siteId) : undefined) ?? UNNAMED_SITE_LABEL,
      online: 0,
      total: 0,
      statusNotReported: 0,
    };
    // A camera the owner sent no health state for cannot go on either side of
    // "2 of 3 online" - in the denominator alone it would read as a camera that
    // is not online. It is counted separately instead, because dropping it would
    // take a site whose cameras all went unreported off this list entirely, and
    // the owner would be left to notice a missing site name for themselves.
    if (camera.status === 'unknown') entry.statusNotReported += 1;
    else {
      entry.total += 1;
      if (camera.status === 'online') entry.online += 1;
    }
    groups.set(siteId, entry);
  }
  return Array.from(groups.values()).sort((left, right) => left.name.localeCompare(right.name));
}

// ---------------------------------------------------------------------------
// Card 4: Vehicle activity (design elements 26-34)
// ---------------------------------------------------------------------------

// `monitoredHits` and `restrictedHits` are kept apart on purpose - the design
// draws one "watchlist hits" figure and the wire carries two fields, and
// merging them is a product decision nobody has made.
const VEHICLE_METRIC_LABELS: readonly MetricLabel[] = [
  { key: 'totalVisits', label: 'visits' },
  { key: 'uniqueVehicles', label: 'unique plates' },
  { key: 'monitoredHits', label: 'watchlist matches', emphasis: true },
  { key: 'restrictedHits', label: 'restricted matches', emphasis: true },
];

export function projectVehicleActivity(
  section: MobileAnalyticsSection | null | undefined,
): ProjectedMetric[] | null {
  const source = readable(section);
  if (!source) return null;
  const metrics = namedMetrics(source, VEHICLE_METRIC_LABELS);
  return metrics.length > 0 ? metrics : null;
}

// The Plates tab's own stat card reads "N plate reads · M watchlist hits"
// (Veyviz Mobile v2.dc.html line 424). Both halves come from the same LPR
// section the Insights card uses, so there is one source of truth for the two
// screens rather than two ways of counting the same visits. Either half that
// the server did not send is omitted from the line, never defaulted to zero.
export type ProjectedPlateSummary = { headline: string | null; caption: string | null };

export function projectPlateSummary(
  section: MobileAnalyticsSection | null | undefined,
): ProjectedPlateSummary | null {
  const source = readable(section);
  if (!source) return null;
  const visits = metricValue(source.metrics, 'totalVisits');
  const monitored = metricValue(source.metrics, 'monitoredHits');
  const unique = metricValue(source.metrics, 'uniqueVehicles');
  if (!visits && !monitored && !unique) return null;
  const captionParts = [
    visits ? 'plate reads' : null,
    unique ? `${formatMetricValue(unique.value, unique.unit)} unique plates` : null,
    monitored ? `${formatMetricValue(monitored.value, monitored.unit)} watchlist matches` : null,
  ].filter((part): part is string => Boolean(part));
  return {
    headline: visits ? formatMetricValue(visits.value, visits.unit) : null,
    caption: captionParts.length > 0 ? captionParts.join(' · ') : null,
  };
}

// ---------------------------------------------------------------------------
// Card 5: Occupancy (design elements 35-38)
// ---------------------------------------------------------------------------

export type ProjectedOccupancy = {
  peopleNow: string;
  // The occupancy section carries these alongside currentOccupancy (same server
  // kpi computation, filtered to exactly these three keys). They belong here, not
  // in Overview's fallback list above - that pairing is what stops one occupancy
  // figure being printed twice on one scroll under two different names. Omitted,
  // never defaulted, when the section did not send them.
  avgDwellMinutes: string | null;
  activeZones: string | null;
};

export function projectOccupancy(
  section: MobileAnalyticsSection | null | undefined,
): ProjectedOccupancy | null {
  const source = readable(section);
  if (!source) return null;
  const current = metricValue(source.metrics, 'currentOccupancy');
  if (!current) return null;
  const dwell = metricValue(source.metrics, 'avgDwellMinutes');
  const zones = metricValue(source.metrics, 'activeZones');
  return {
    peopleNow: formatMetricValue(current.value, current.unit),
    avgDwellMinutes: dwell ? formatMetricValue(dwell.value, dwell.unit) : null,
    activeZones: zones ? formatMetricValue(zones.value, zones.unit) : null,
  };
}

// ---------------------------------------------------------------------------
// Empty states
// ---------------------------------------------------------------------------

export type AnalyticsSectionName = 'overview' | 'alerts' | 'cameras' | 'occupancy' | 'lpr';

// "Once activity is recorded here, insights appear" is the right answer to a
// genuinely quiet site and the wrong answer to every other reason the cards can
// come back empty - it sends the owner to watch a camera that is not there, or
// to wait for a permission they will never be granted. The section `reason`
// values that explain it are read here and never shown; only the copy is.
export type AnalyticsEmptyReason = { title: string; body: string };

export function analyticsEmptyReason(
  response: MobileAnalyticsResponse | null | undefined,
): AnalyticsEmptyReason {
  const sections: MobileAnalyticsSection[] = response
    ? Object.values(response.sections).filter((section): section is MobileAnalyticsSection =>
        Boolean(section),
      )
    : [];

  if (sections.length > 0 && sections.every((section) => section.reason === 'forbidden')) {
    return {
      title: 'Not available to you',
      body: 'This account cannot see insights for this site. An administrator can change that.',
    };
  }

  const cameras = response?.sections?.cameras;
  const noCameras =
    (cameras && cameras.status !== 'unavailable' && (cameras.cameras ?? []).length === 0) ||
    sections.some((section) => section.reason === 'camera_scope_empty');
  if (noCameras) {
    return {
      title: 'No cameras here yet',
      body: 'Insights are built from what the cameras see, and this site has none yet.',
    };
  }

  return {
    title: 'Nothing to show yet',
    body: 'Once activity is recorded at this site, insights appear here.',
  };
}

// ---------------------------------------------------------------------------
// Which site the figures are about
// ---------------------------------------------------------------------------

export type AnalyticsSite = { siteId: string; siteName: string; chosenByOwner: boolean };

// getAnalytics takes exactly one site (its client rejects an empty siteId,
// veyvizPorts.ts requireIdentifier) and the app's default scope is all sites.
// Refusing to fetch at that default is what left Insights showing "choose a
// site" and loading nothing the instant it opened. Both surfaces that ask for
// analytics - the Insights overlay and the Plates stat card - resolve the site
// through here so they can never end up showing two different sites' numbers at
// the same moment. Sorted by name because the server's own order is not
// guaranteed stable, and a site that silently changes between opens reads as a
// bug even when every figure in it is true.
export function resolveAnalyticsSite(
  scope: Scope,
  sites: readonly { id: string; name: string }[],
): AnalyticsSite | null {
  if (scope.kind === 'site') {
    return { siteId: scope.siteId, siteName: scope.siteName, chosenByOwner: true };
  }
  const first = [...sites].sort((left, right) => left.name.localeCompare(right.name))[0];
  return first ? { siteId: first.id, siteName: first.name, chosenByOwner: false } : null;
}

// Reached only when resolveAnalyticsSite found nothing at all - a real, and
// different, thing from "no activity here", so it says so rather than telling
// the owner to use a site selector that has nothing in it.
export function analyticsScopeNotice(
  siteId: string | null | undefined,
): { title: string; body: string } | null {
  if (siteId) return null;
  return {
    title: 'No sites to report on',
    body: 'Insights are reported one site at a time, and this account cannot see a site yet.',
  };
}

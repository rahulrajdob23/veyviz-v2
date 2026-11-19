import type { TFunction } from 'i18next';
import { alertText } from '../i18n/catalogs/alerts';
// apps/mobile/src/redesign-v2/alerts/alertFilters.ts
//
// The Alerts queue's own controls, as pure data. Built from the prototype markup
// (`Veyviz Mobile v2.dc.html` 379-417 for the chip rails, 514-547 for the Filter
// sheet), not from the extracted copy list.
//
// The design draws three chip rails and one bottom sheet. Two of the rails and
// half the sheet can be built truthfully today; the rest cannot, and the honest
// shape of "cannot" is an absent control, never a control that filters nothing:
//
//   * Category rail  - buildable. The alert *aggregate* reports `byCategory`
//     and the alerts *query* accepts `category`, so the server can both name and
//     filter the groups. Chips are therefore built from the buckets the server
//     actually returns, not from the prototype's two hardcoded labels: a chip for
//     a category this tenant does not use would filter to an empty list forever.
//   * Severity rail  - buildable, from `bySeverity` + the `severity` query.
//   * Type rail      - NOT buildable. Nothing returns the per-category type
//     taxonomy (plan M3), and the prototype's eight sample labels are one
//     tenant's configuration, not a product constant. The rail is omitted.
//   * Filter sheet   - Site and Zone only. There is no endpoint that enumerates
//     floors (plan M4), so the design's FLOOR group is omitted rather than drawn
//     from invented values.
//
// Every chip carries the server's *key* and renders a *label*. The two never
// swap: `MobileAlertFilterListSchema` rejects a value containing a space, so a
// label sent as a filter is refused at the gateway and the owner sees an empty
// list with no reason - and DESIGN_SYSTEM.md's language rule forbids the key
// reaching the screen.
import type { MobileAlertFilters } from '../../services/veyvizPorts';
import { formatCountLabel } from '../state/resourceState';
import { humanizeKey } from './alertProjection';

// The five the design draws (markup 391-393), in the design's order. `all` is a
// selection, not a severity, and is never sent to the server.
export const ALERT_SEVERITY_KEYS = ['all', 'critical', 'high', 'medium', 'low'] as const;
export type AlertSeverityKey = (typeof ALERT_SEVERITY_KEYS)[number];

// The design labels these Critical / High / Medium / Low. The prototype's own
// internal key for Medium is `mid` and it still renders "Medium" - the discipline
// this map keeps. The product's wire value is `medium` (projectAlert lowercases
// upstream severity), so `mid` is deliberately absent: a filter carrying it would
// match nothing, forever, silently.
const SEVERITY_LABEL: Record<AlertSeverityKey, import('../i18n/catalogs/alerts').AlertTextKey> = {
  all: 'all',
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
};

// Severity chips are tinted by the severity itself, so the shape of the queue is
// readable before a single row is. `high` used to share plain `danger` with
// `critical` - on this tenant that meant 77 identically-red "High" chips sitting
// under a header that only counts Critical (0), so nothing on screen looked
// different from a genuine Critical arriving. `dangerHigh` is a second, distinct
// tone key so a renderer can tell the two apart at all.
//
// It now resolves to its own colour: the prototype's burnt orange for High
// (`Veyviz Mobile v2.dc.html` line 1245, `sevMap.high`, used again for the High
// chip on line 1267), darkened in tokens.ts by the smallest step that clears the
// 4.5:1 floor the contract test holds every accent to.
//
// Colour is still not what separates the two, and must not become it. In the light
// theme that darkening leaves High and Critical at effectively the same darkness,
// differing only in hue - the one difference colour blindness removes. So
// AlertChipRail keeps separating them by mark and fill: the Critical chip alone
// carries a warning triangle and the `dangerSoft` tint.
//
// CROSS-FILE, still open: AlertCard.tsx paints High and Critical identically
// through the design system's `StatusTone` union. That union now carries a
// `dangerHigh` member, so the fix there is a one-line severity mapping.
export type ChipTone = 'neutral' | 'danger' | 'dangerHigh' | 'warning' | 'primary';

const SEVERITY_TONE: Record<AlertSeverityKey, ChipTone> = {
  all: 'neutral',
  critical: 'danger',
  high: 'dangerHigh',
  medium: 'warning',
  low: 'primary',
};

export type AlertFilterState = {
  // null means "All": the chip is selected, nothing is sent.
  category: string | null;
  severity: AlertSeverityKey;
  // The Filter sheet's two buildable facets. Both are identifiers; the sheet
  // renders the human name beside them and never shows these.
  siteId: string | null;
  zoneId: string | null;
  timeRange?: { hours: AlertRangeHours; appliedAt: number };
};

export const ALERT_RANGE_HOURS = [1, 6, 12, 24, 168, 720] as const;
type AlertRangeHours = (typeof ALERT_RANGE_HOURS)[number];

export function alertTimeWindow(
  range: AlertFilterState['timeRange'],
  bounds: { from?: number; to?: number },
) {
  if (!range || (bounds.from !== undefined && bounds.from >= range.appliedAt)) return bounds;
  // Today's site window may end at a future midnight. Anchor a recent range at now.
  const to = Math.min(bounds.to ?? range.appliedAt, range.appliedAt);
  return { from: Math.max(bounds.from ?? 0, to - range.hours * 3_600_000), to };
}

export function hasAlertFilters(filters: AlertFilterState) {
  return Boolean(filters.siteId || filters.zoneId || filters.category || filters.severity !== 'all' || filters.timeRange);
}

export const NO_ALERT_FILTERS: AlertFilterState = {
  category: null,
  severity: 'all',
  siteId: null,
  zoneId: null,
};

// The severity values that are actually sent. `all` is the "All" chip and travels as
// null, so it is not one of them.
export type AlertSeverityFilterKey = Exclude<AlertSeverityKey, 'all'>;

// Parameterised by its key so a rail built from a closed vocabulary keeps it all the
// way to the handler. The severity rail's four keys are a union the compiler knows;
// before this they widened to `string` at the chip and the screen cast them back with
// `as AlertSeverityKey` on the way out - a cast that would have accepted any string at
// all, including a category key handed to the severity handler by mistake. Categories
// come from the server's own buckets and are genuinely open, so they keep the default.
export type AlertChip<Key extends string = string> = {
  // The value sent to the server. null on the "All" chip, which sends nothing.
  key: Key | null;
  label: string;
  // The design puts a live count inside every severity chip so the rail doubles
  // as the queue's summary. null - never 0 - when the aggregate could not be
  // read: an unknown count renders a dash, and zero is a claim.
  count: number | null;
  selected: boolean;
  tone: ChipTone;
};

type SeverityBucket = { severity: string; count: number };
type CategoryBucket = { category: string; count: number };

// A bucket list the server did return, versus one it could not. `null` is "we do
// not know", `[]` is "we asked and there are none" - the two render differently
// and must not collapse into each other.
export type AlertFacetBuckets = {
  bySeverity: readonly SeverityBucket[] | null;
  byCategory: readonly CategoryBucket[] | null;
};

export const NO_ALERT_FACETS: AlertFacetBuckets = { bySeverity: null, byCategory: null };

function severityCount(buckets: readonly SeverityBucket[] | null, key: AlertSeverityKey) {
  if (!buckets) return null;
  if (key === 'all') return buckets.reduce((total, bucket) => total + bucket.count, 0);
  // The aggregate omitting a bucket is the server saying "none of these", which
  // is a real zero. Only an unreadable aggregate is unknown.
  return buckets.find((bucket) => bucket.severity === key)?.count ?? 0;
}

export function buildSeverityChips(
  facets: AlertFacetBuckets,
  selected: AlertSeverityKey,
  t?: TFunction,
): AlertChip<AlertSeverityFilterKey>[] {
  return ALERT_SEVERITY_KEYS.map((key) => ({
    key: key === 'all' ? null : key,
    label: alertText(SEVERITY_LABEL[key], t),
    count: severityCount(facets.bySeverity, key),
    selected: selected === key,
    tone: SEVERITY_TONE[key],
  }));
}

// The category rail exists to answer "is my business running badly, or is someone
// behaving badly" - two different owner mindsets. It is built only from
// categories the server reports, and disappears entirely when the aggregate
// cannot be read: a rail that cannot name the groups cannot answer the question,
// and a lone "All" chip would be a control that filters nothing.
export function buildCategoryChips(
  facets: AlertFacetBuckets,
  selected: string | null,
  t?: TFunction,
): AlertChip[] {
  const buckets = facets.byCategory;
  if (!buckets || buckets.length === 0) return [];
  return [
    { key: null, label: alertText('all', t), count: null, selected: selected === null, tone: 'primary' as const },
    ...buckets.map((bucket) => ({
      key: bucket.category,
      label: humanizeKey(bucket.category, t),
      count: null,
      selected: selected === bucket.category,
      tone: 'primary' as const,
    })),
  ];
}

// The design's header line names the categories that exist before it gives the
// number, so "Suspicious" is not a surprise the first time a row carries it. The
// prototype hardcodes "Operational & Suspicious"; here the names come from the
// same buckets the rail is built from, so the sentence can never name a group
// this tenant does not have. With no categories known it degrades to the count
// alone rather than claiming a taxonomy.
export function formatAlertsSubtitle(
  categoryChips: readonly AlertChip[],
  criticalCount: number | null,
  t?: TFunction,
): string {
  const tail = t ? (criticalCount === null ? t('alerts:criticalUnknown') : t('alerts:criticalNow', { count: criticalCount })) : `${formatCountLabel(criticalCount)} critical now`;
  const names = categoryChips.filter((chip) => chip.key !== null).map((chip) => chip.label);
  return names.length > 0 ? `${names.join(t ? t('alerts:categoryJoin') : ' & ')} · ${tail}` : tail;
}

// The `filterActive` dot (markup 383) is about *place*, not urgency: the chip
// rails are visible on screen and speak for themselves, while a site or zone
// chosen in a dismissed sheet is invisible. The dot exists so an owner can never
// read an empty list as "nothing happened" while a filter silently hides sites.
export function isPlaceFilterActive(state: AlertFilterState): boolean {
  return state.siteId !== null || state.zoneId !== null;
}

// The server has no `open` and does not drop `closed` rows unless asked
// (services/alerts/src/app.service.ts:1003-1006 only filters status when the
// query sends one). Left off, a tenant's whole history of settled alerts
// counts toward "N critical now" and pads the current queue forever. Every
// query below asks only for what is still live to work.
const LIVE_STATUS = 'new,ack';

// The alerts list query. `siteId` is passed separately by the caller because
// getAlerts takes it as its own argument.
export function toAlertQuery(state: AlertFilterState): MobileAlertFilters {
  return {
    severity: state.severity === 'all' ? undefined : state.severity,
    category: state.category ?? undefined,
    zoneId: state.zoneId ?? undefined,
    status: LIVE_STATUS,
  };
}

// The severity counts follow the category filter but not the severity filter, so
// the rail always shows the full distribution of the category being looked at -
// a count that responded to its own filter would only ever read itself. The
// category rail must not follow the category filter at all, or choosing a
// category would delete every other chip, so it reads a place-only scope.
export function toSeverityFacetQuery(state: AlertFilterState): MobileAlertFilters {
  return {
    category: state.category ?? undefined,
    zoneId: state.zoneId ?? undefined,
    status: LIVE_STATUS,
  };
}

export function toCategoryFacetQuery(state: AlertFilterState): MobileAlertFilters {
  return { zoneId: state.zoneId ?? undefined, status: LIVE_STATUS };
}

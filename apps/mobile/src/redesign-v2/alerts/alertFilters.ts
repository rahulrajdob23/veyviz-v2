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
const SEVERITY_LABEL: Record<AlertSeverityKey, string> = {
  all: 'All',
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

// Severity chips are tinted by the severity itself, so the shape of the queue is
// readable before a single row is. `high` used to share plain `danger` with
// `critical` - on this tenant that meant 77 identically-red "High" chips sitting
// under a header that only counts Critical (0), so nothing on screen looked
// different from a genuine Critical arriving. `dangerHigh` is a second, distinct
// tone key so a renderer can tell the two apart at all.
//
// It still resolves to the same red today, and that is deliberate. The prototype
// does define a sixth accent for High - a burnt orange with a tint of itself as
// the soft fill, at `Veyviz Mobile v2.dc.html` line 1245 (`sevMap.high`), and used
// again for the High chip on line 1267. Measured, it is 3.43:1 on `surface` and
// 2.85:1 on its own soft fill: both under the 4.5:1 floor tokens.contract.test.mjs
// holds every accent to, and the same reason six other design accents were darkened
// a step in tokens.ts. So AlertChipRail separates Critical from High by mark and
// fill instead of hue - the Critical chip alone carries a warning triangle and the
// `dangerSoft` tint.
//
// CROSS-FILE, still open: adding a real `dangerHigh`/`dangerHighSoft` pair to
// design-system/tokens.ts - the design's line-1245 value darkened by the smallest
// step that clears 4.5:1 against `surface` and against its own soft fill, hue and
// saturation unchanged, exactly as tokens.ts already did for six others - would let
// High take the design's own colour on top of the mark. That is tokens.ts's
// decision and this file must not make it. AlertCard.tsx has the identical problem
// on a separate `StatusTone` union and would need the same token plus its own tone
// added there.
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
};

export const NO_ALERT_FILTERS: AlertFilterState = {
  category: null,
  severity: 'all',
  siteId: null,
  zoneId: null,
};

export type AlertChip = {
  // The value sent to the server. null on the "All" chip, which sends nothing.
  key: string | null;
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
): AlertChip[] {
  return ALERT_SEVERITY_KEYS.map((key) => ({
    key: key === 'all' ? null : key,
    label: SEVERITY_LABEL[key],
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
): AlertChip[] {
  const buckets = facets.byCategory;
  if (!buckets || buckets.length === 0) return [];
  return [
    { key: null, label: 'All', count: null, selected: selected === null, tone: 'primary' as const },
    ...buckets.map((bucket) => ({
      key: bucket.category,
      label: humanizeKey(bucket.category),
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
): string {
  const tail = `${formatCountLabel(criticalCount)} critical now`;
  const names = categoryChips.filter((chip) => chip.key !== null).map((chip) => chip.label);
  return names.length > 0 ? `${names.join(' & ')} · ${tail}` : tail;
}

// The `filterActive` dot (markup 383) is about *place*, not urgency: the chip
// rails are visible on screen and speak for themselves, while a site or zone
// chosen in a dismissed sheet is invisible. The dot exists so an owner can never
// read an empty list as "nothing happened" while a filter silently hides sites.
export function isPlaceFilterActive(state: AlertFilterState): boolean {
  return state.siteId !== null || state.zoneId !== null;
}

// The alerts list query. `siteId` is passed separately by the caller because
// getAlerts takes it as its own argument.
export function toAlertQuery(state: AlertFilterState): MobileAlertFilters {
  return {
    severity: state.severity === 'all' ? undefined : state.severity,
    category: state.category ?? undefined,
    zoneId: state.zoneId ?? undefined,
  };
}

// The severity counts follow the category filter but not the severity filter, so
// the rail always shows the full distribution of the category being looked at -
// a count that responded to its own filter would only ever read itself. The
// category rail must not follow the category filter at all, or choosing a
// category would delete every other chip, so it reads a place-only scope.
export function toSeverityFacetQuery(state: AlertFilterState): MobileAlertFilters {
  return { category: state.category ?? undefined, zoneId: state.zoneId ?? undefined };
}

export function toCategoryFacetQuery(state: AlertFilterState): MobileAlertFilters {
  return { zoneId: state.zoneId ?? undefined };
}

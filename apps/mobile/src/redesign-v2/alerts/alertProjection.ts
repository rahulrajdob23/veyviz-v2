import { resolveAlertDisplayLabel, operatorTerm, isTestReplay, withTestReplay } from '../../services/operatorPresentation';
import { getAppLanguage } from '../i18n/translate';
import type { TFunction } from 'i18next';
import { alertText, en, ar, type AlertTextKey } from '../i18n/catalogs/alerts';
// apps/mobile/src/redesign-v2/alerts/alertProjection.ts
//
// Turns a raw getAlerts/getAlertDetail row into what the Alerts list and its card
// can safely show. `projectedAlertSchema` (ground truth spec section 1, "Alert") is
// `.strict()` and emits exactly fifteen fields:
//
//   { id?, title?, typeKey?, watchlistPersonName?, severity, status, cameraId?,
//     cameraName?, siteId?, floorId?, zoneId?, occurredAt?, acknowledgedAt?,
//     hasPreview: boolean, hasClip: boolean }
//
// There is no `type`, `alertTypeKey`, `category`, `payload`, `similarity`,
// `similarityThreshold` or `watchlistPersonId` on the wire, and none of those are
// read here. `typeKey` is the only machine-readable type; watchlist detection is
// `typeKey === 'watchlist_match'`. The biometric match score is deliberately
// withheld end to end - it is never displayed, inferred or approximated.
import { age } from '../state/freshness';
import { readBoolean, readString, resolveCameraName, resolveLocation } from '../state/records';
import type { NameMaps } from '../state/records';

export type ProjectedAlert = {
  id: string;
  // The row's own title arrives ready to display; typeKey is a machine key and is
  // never rendered in its place.
  title: string;
  titleKey?: AlertTextKey;
  testReplay?: boolean;
  // Required on the wire, but read defensively: an unreadable value is null, never
  // a fabricated default.
  severity: string | null;
  status: string | null;
  isWatchlistMatch: boolean;
  // Only meaningful when isWatchlistMatch is true. This is the field the watchlist
  // contract added specifically so the owner is told who was seen - never the
  // similarity score, which cannot cross the boundary at all.
  watchlistPersonName: string | null;
  // cameraName arrives directly on the alert row; the camera map is only a
  // fallback for a row that omits it.
  cameraName: string | null;
  // Pre-joined "Site · Zone" chain. Every level that cannot be named is omitted,
  // never replaced by a raw identifier.
  location: string;
  occurredAt: string | null;
  acknowledgedAt: string | null;
  hasPreview: boolean;
  hasClip: boolean;
};

const KEY_LABELS: Readonly<Record<string, AlertTextKey>> = {
  critical: 'critical', high: 'high', medium: 'medium', low: 'low', info: 'info',
  operational: 'operational', suspicious: 'suspicious', safety: 'safety', security: 'security',
  active: 'active', open: 'open', new: 'new', ack: 'acknowledged', acknowledged: 'acknowledged', closed: 'closed', resolved: 'resolved',
  very_high: 'veryHigh',
};
export const TITLE_KEYS: Readonly<Record<string, AlertTextKey>> = {
  ai_rule_restricted_presence: 'restrictedPresence', crowd_threshold_exceeded: 'crowdThreshold',
  watchlist_match: 'watchlistMatch', motion_detected: 'motionDetected', line_crossing: 'lineCrossing',
  intrusion_detected: 'intrusionDetected', loitering_detected: 'loiteringDetected', camera_offline: 'cameraOffline',
  fight: 'fightDetected',
  unattended_baggage: 'unattendedBaggage',
  ai_rule_queue_threshold: 'queueThreshold',
  ai_rule_dwell_threshold: 'dwellThreshold',
  perimeter: 'perimeterBreach',
  tamper: 'cameraTamper',
  cameras_offline: 'camerasOffline',
  video_publishing_blocked: 'videoPublishingBlocked',
  intrusion: 'intrusion',
  glass_break: 'glassBreak',
  fire: 'fireSmoke',
  escalator: 'escalatorAnomaly',
  lnpr_detection: 'plateDetected',
  lpr_monitored_vehicle: 'monitoredVehicle',
  lpr_restricted_vehicle: 'restrictedVehicle',
  lpr_authority_flagged: 'vehicleAuthorityFlagged',
  lpr_visit_escalated: 'vehicleVisitEscalated',
};

function normalizedClassificationSearch(value: string): string {
  return value.normalize('NFKC').replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

export function resolveAlertSearchTypeAliases(query: string): string[] | undefined {
  const search = normalizedClassificationSearch(query);
  if (!search) return undefined;
  const matches = Object.entries(TITLE_KEYS).filter(([code, key]) =>
    [en[key], ar[key]].some(label => normalizedClassificationSearch(label).includes(search)),
  ).map(([code]) => code);
  return matches.length > 0 ? matches : undefined;
}

export function alertTitleKey(title: string | null): AlertTextKey | undefined {
  return !title?.trim() ? 'needsReview' : TITLE_KEYS[title.trim()];
}

// A lowercase word joined to another by . _ or - and nothing else: `cam-03`,
// `crowd_threshold_exceeded`, `watchlist_match`. Both of those first two reached
// a real screen on a real phone. DESIGN_SYSTEM.md's language rule forbids camera
// resource ids and raw keys outright, so they are caught here, in the one place
// every Alerts surface reads through, rather than in each screen.
//
// The pattern is deliberately lowercase-only and separator-only: a human name
// like "Loading Dock" has a space, and "Gate-2" has a capital, so neither is
// mistaken for a key.
const MACHINE_TOKEN = /^[a-z0-9]+(?:[._-][a-z0-9]+)+$/;

// Classification terms use authored translations; unknown keys remain safely unavailable.
export function humanizeKey(key: string, t?: TFunction): string {
  const known = KEY_LABELS[key.trim().toLowerCase()];
  if (known) return alertText(known, t);
  return operatorTerm(key, getAppLanguage());
}

// Older rows can carry a type key as the title. Only known keys have a display fallback.
export function humanizeAlertTitle(title: string | null, t?: TFunction): string {
  const key = alertTitleKey(title);
  if (key) return alertText(key, t);
  // Human titles belong to their author, including titles equal to a product word.
  if (!MACHINE_TOKEN.test(title ?? '')) return title ?? '';
  return resolveAlertDisplayLabel({ key: title ?? '', locale: (t as (TFunction & { lng?: string }) | undefined)?.lng ?? getAppLanguage() });
}

// The camera registry is the authority on a camera's human name - it is what Home
// resolves against, and Home was right on the device where Alerts was wrong. The
// row's own `cameraName` is only a fallback, and never when it is the identifier
// repeated back or a machine token in its own right.
export function resolveDisplayCameraName(row: unknown, names: NameMaps): string | null {
  const cameraId = readString(row, 'cameraId');
  const resolved = resolveCameraName(names, cameraId);
  if (resolved) return resolved;

  const rowName = readString(row, 'cameraName')?.trim() ?? null;
  if (!rowName || rowName === cameraId || MACHINE_TOKEN.test(rowName)) return null;
  return rowName;
}

export function projectAlert(row: unknown, names: NameMaps): ProjectedAlert | null {
  const id = readString(row, 'id');
  // Without an identifier the card could not be opened, so the row is dropped
  // rather than shown unopenable (same rule as live/records.ts and
  // more/recordingProjection.ts).
  if (!id) return null;

  const cameraName = resolveDisplayCameraName(row, names);

  return {
    id,
    title: alertRowTitle(row),
    titleKey: readString(row, 'typeLabel') || isTestReplay(row) ? undefined : alertTitleKey(readString(row, 'title')),
    testReplay: isTestReplay(row),
    severity: readString(row, 'severity'),
    status: readString(row, 'status'),
    isWatchlistMatch: readString(row, 'typeKey') === 'watchlist_match',
    watchlistPersonName: readString(row, 'watchlistPersonName'),
    cameraName,
    location: resolveLocation(names, row),
    occurredAt: readString(row, 'occurredAt'),
    acknowledgedAt: readString(row, 'acknowledgedAt'),
    // hasPreview/hasClip are required booleans on the strict schema, but a
    // malformed or older row might still omit them. Unreadable defaults to false -
    // hiding the evidence affordance - never true, which would offer evidence that
    // cannot be proven to exist.
    hasPreview: readBoolean(row, 'hasPreview') ?? false,
    hasClip: readBoolean(row, 'hasClip') ?? false,
  };
}

export function projectAlerts(rows: readonly unknown[], names: NameMaps): ProjectedAlert[] {
  return rows
    .map((row) => projectAlert(row, names))
    .filter((alert): alert is ProjectedAlert => alert !== null);
}

// A raw timestamp is never shown unparsed, and a missing/unparseable one is never
// rendered as blank or as an invented time.
export function formatOccurredAt(value: string | null, t?: TFunction, locale?: string): string {
  if (!value) return alertText('timeUnknown', t);
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? alertText('timeUnknown', t) : parsed.toLocaleString(locale);
}

// The design's card carries age as a compact tabular token on the pill row -
// `34m`, `1h`, `2d` (markup 407, sample data 1249-1257). It answers one question
// while scrolling: is this still happening. `formatOccurredAt`'s full
// `toLocaleString()` wraps that row and makes the owner do the subtraction, which
// is why the two live side by side rather than one replacing the other: the exact
// time still belongs on the detail screen and in the screen-reader label.
//
// Home's `formatIncidentAge` says "4 min ago" and is deliberately not reused - it
// is prose for a card that has room for prose. This one has 30px.
//
// The ladder itself is `state/freshness.ts`'s `age()` - the same thresholds and
// the same tokens were written out a second time here, which is exactly how two
// screens end up disagreeing about what "2h" means. All that is left local is the
// unknown token: a card with 30px of pill row shows an em dash where a list row
// has room for the words "Time unknown".
export function formatAlertAge(occurredAt: string | null, now: Date = new Date(), locale?: string): string {
  if (!occurredAt || Number.isNaN(Date.parse(occurredAt))) return '—';
  return age(occurredAt, now, { locale });
}

export type AlertEvidenceState = 'clip' | 'still' | 'unavailable';

// hasClip and hasPreview are independent booleans; a clip outranks a still when
// both are true, because D3's own affordance ("Play video") is the richer one.
// Neither true means no evidence is available; these booleans cannot prove processing.
export function resolveAlertEvidenceState(
  alert: Pick<ProjectedAlert, 'hasPreview' | 'hasClip'>,
): AlertEvidenceState {
  if (alert.hasClip) return 'clip';
  if (alert.hasPreview) return 'still';
  return 'unavailable';
}

// The design's own words for the workflow state (markup 410, sample data
// 1249-1257: New / Acknowledged / Monitoring).
//
// The server's vocabulary is exactly `new | ack | closed` - read off the wire,
// not from a fixture. There is no `open`, so the entry that used to translate it
// was translating a value that never arrives; it only ever printed "New" for a
// real `new` by accident. `new` and `closed` already read "New" and "Closed"
// under humanizeKey and need no entry. `ack` does: humanizeKey turns it into
// "Ack", a clipped machine word, where the design calls that state Acknowledged.
//
// Every other status is humanized, never mapped: a status this map has not met
// is a real workflow state and must reach the owner in its own word rather than
// be silently dropped.


// The card's bottom line: what has been done about this alert, and what there is
// to look at. Together they are the two things that decide whether the row is
// worth a tap, and neither was on the card before - the evidence half lived only
// inside the thumbnail's screen-reader label, invisible to a sighted owner.
//
// `acknowledgedAt` outranks `status` because it is an event with a timestamp
// rather than a field that can lag behind one. Nothing is invented: an alert
// whose status cannot be read and which has not been acknowledged simply shows
// the evidence half alone.
export function formatAlertStatusLine(
  alert: Pick<ProjectedAlert, 'status' | 'acknowledgedAt' | 'hasPreview' | 'hasClip'>,
  t?: TFunction,
): string {
  const workflow = alert.acknowledgedAt
    ? alertText('acknowledged', t)
    : alert.status ? humanizeKey(alert.status, t) : null;
  const evidenceKey = alert.hasClip && alert.hasPreview ? 'videoAndStill'
    : alert.hasClip ? 'video' : alert.hasPreview ? 'stillLower' : 'noEvidenceLower';
  const evidence = alertText(evidenceKey, t);
  return workflow ? `${workflow} · ${evidence}` : evidence;
}

export function matchesAlertSearch(alert: ProjectedAlert, query: string, t?: TFunction): boolean {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return true;
  const heading = alert.titleKey ? alertText(alert.titleKey, t) : alert.title;
  return [heading, alert.title, alert.cameraName, alert.location]
    .some(value => value?.toLocaleLowerCase().includes(normalized));
}

export function alertRowTitle(row: unknown, t?: TFunction): string {
  const label = readString(row, 'typeLabel');
  const type = readString(row, 'typeKey');
  const title = readString(row, 'title');
  return withTestReplay(label || (type && type === title)
    ? resolveAlertDisplayLabel({ key: type, configuredLabel: label, locale: getAppLanguage() })
    : humanizeAlertTitle(title, t), isTestReplay(row));
}

import { alertRowTitle } from '../alerts/alertProjection';
import { isTestReplay } from '../../services/operatorPresentation';
import { projectIncident } from '../alerts/incidentProjection';
import type { TFunction } from 'i18next';
// apps/mobile/src/redesign-v2/home/attentionRanking.ts
//
// Decides what the owner is shown first. Pure logic, contract-tested.
//
import {
  readBoolean,
  readString,
  resolveCameraName,
  resolveLocation,
  type NameMaps,
} from '../state/records';
// Home's own health rule, which prefers the fresher `sourceStatus` over `status`.
// It is the one reader that is not shared - see home/records.ts.
import { readCameraHealth } from './records';
// Imported from the Alerts module rather than reimplemented, because both rules were
// already solved correctly there and the third copy is what broke Home: on the device
// Home printed `crowd_threshold_exceeded` as a card title and `cam-03` as a camera name
// while the Alerts tab, reading the same rows through these two functions, printed
// "Crowd threshold exceeded" and no identifier at all.
import { resolveDisplayCameraName } from '../alerts/alertProjection';

export type AttentionKind =
  | 'urgent-alert'
  | 'watchlist-match'
  | 'camera-fault'
  | 'vehicle-activity';

export type AttentionTarget =
  | { screen: 'IncidentDetail'; incidentId: string }
  | { screen: 'AlertDetail'; alertId: string }
  | { screen: 'CameraDetail'; cameraId: string };

// "Can I check this myself, and how?" - the design puts the answer on the card's footer
// so that a row leading to nothing watchable says so before the tap, not after
// (prototype line 246; design ground truth "Evidence-availability state").
export type AttentionEvidence = { label: string; icon: string; labelKey?: string };

export type AttentionItem = {
  id: string;
  kind: AttentionKind;
  title: string;
  titleKey?: string;
  rawTitle?: string | null;
  detail: string;
  // Which site this happened at, so a page about one site can show only its own
  // incidents. Without it Site overview rendered the whole portfolio's list under one
  // site's name - open MG Road Store and be shown Apex Warehouse's intruder. Null when
  // the row did not say, and a row that did not say is never attributed to a site.
  siteId: string | null;
  occurredAt: string | null;
  severityRank: number;
  evidence: AttentionEvidence;
  target: AttentionTarget | null;
};

// The card's tag answers "can this wait until morning?" - which is severity, not
// category. A low-severity alert wearing a red URGENT tag is a false alarm the owner
// learns to ignore, and then misses the real one.
export type AttentionTone = 'urgent' | 'attention' | 'watchlist';

export function attentionTone(item: AttentionItem): AttentionTone {
  if (item.kind === 'watchlist-match') return 'watchlist';
  // SEVERITY_RANK 0 and 1 are 'critical' and 'high'. An unreadable severity ranks 5 and
  // is therefore never called urgent.
  return item.kind === 'urgent-alert' && item.severityRank <= 1 ? 'urgent' : 'attention';
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// The design shows an incident's age as "4 min ago" (prototype line 244). This is not
// `formatFreshness`, which says "Last seen 4 minutes ago" - that phrasing is about a
// camera still being reachable, and reads as nonsense over an intruder.
export function formatIncidentAge(occurredAt: string | null, now: Date = new Date(), t?: TFunction<'home'>, locale = 'en'): string {
  if (!occurredAt) return t ? t('timeUnknown') : 'Time unknown';
  const occurred = Date.parse(occurredAt);
  if (Number.isNaN(occurred)) return t ? t('timeUnknown') : 'Time unknown';

  const elapsed = now.getTime() - occurred;
  if (elapsed < MINUTE) return t ? t('justNow') : 'Just now';
  if (elapsed < HOUR) { const count = Math.floor(elapsed / MINUTE); return t ? t('minutesAgo', { count, number: new Intl.NumberFormat(locale).format(count) }) : `${count} min ago`; }
  if (elapsed < DAY) { const count = Math.floor(elapsed / HOUR); return t ? t('hoursAgo', { count, number: new Intl.NumberFormat(locale).format(count) }) : `${count} hr ago`; }
  const days = Math.floor(elapsed / DAY);
  return t ? t('daysAgo', { count: days, number: new Intl.NumberFormat(locale).format(days) }) : `${days} day${days === 1 ? '' : 's'} ago`;
}

// hasPreview and hasClip are required booleans on projectedAlertSchema
// (contracts.ts:318-319) and already reach the device, so this needs no new contract.
function evidenceForAlert(alert: unknown): AttentionEvidence {
  const clip = readBoolean(alert, 'hasClip');
  const still = readBoolean(alert, 'hasPreview');
  if (clip && still) return { label: 'Video + still evidence', labelKey: 'videoStill', icon: 'videocam' };
  if (clip) return { label: 'Video evidence', labelKey: 'videoEvidence', icon: 'videocam' };
  if (still) return { label: 'Still image available', labelKey: 'stillEvidence', icon: 'image' };
  // Both absent is off-contract, and "nothing was recorded" is a different statement
  // from "we could not tell". Only one of them may be printed.
  if (clip === null && still === null) return { label: 'Evidence unknown', labelKey: 'evidenceUnknown', icon: 'help-outline' };
  return { label: 'No evidence recorded', labelKey: 'noEvidence', icon: 'block' };
}

const SEVERITY_RANK: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

// There is no category lookup table here on purpose. projectedAlertSchema is .strict()
// and carries no category/type/alertTypeKey, so a table keyed on one would never hit and
// every alert would render its fallback string.

// Builds the human location line for a row: site, then zone, then camera - the design's
// own order ("Apex Warehouse \u00B7 Loading Dock"), so the owner can always find the place
// name in the same spot while scanning a list instead of reading every row in full.
// Every level that cannot be named is dropped; an identifier is never substituted for
// a name. This used to read camera-first, which is why the same alert's location read
// backwards on Home from how Notifications and the Alerts card show it - see the UX
// finding on this file for the full cross-screen picture; the shared builder that fix
// calls for belongs in HumanLocationLabel, not here (cross-file, recorded separately).
function locate(names: NameMaps, cameraName: string | null, row: unknown): string {
  return [resolveLocation(names, row), cameraName].filter(Boolean).join(' \u00B7 ');
}

export function attentionFromAlert(names: NameMaps, alert: unknown): AttentionItem | null {
  // Single names only. projectedAlertSchema is .strict(), so alertId, type, category,
  // alertTypeKey, timestamp and createdAt cannot arrive; listing them would be dead code.
  const id = readString(alert, 'id');
  // Without an identifier the card could not be opened, so it is not shown at all.
  if (!id) return null;

  // typeKey is the only classification the row carries, and watchlist_match is the only
  // value this plan branches on.
  const watchlist = readString(alert, 'typeKey') === 'watchlist_match';
  const severity = readString(alert, 'severity');
  // The registry names the camera. The row's own cameraName is only a fallback, and never
  // when it is the identifier repeated back: the server emits `name || cameraId`, so an
  // unnamed camera arrives with its id sitting in the name field. Reading cameraName first
  // and unguarded is how `cam-03` reached the screen, in the card text and in the
  // accessibility label with it.
  const camera = resolveDisplayCameraName(alert, names);

  return {
    id,
    kind: watchlist ? 'watchlist-match' : 'urgent-alert',
    // The server sometimes puts its own type key in `title` - production sends
    // `crowd_threshold_exceeded` - so the same rule the Alerts list uses turns it back
    // into words instead of printing a machine key or discarding a real alert.
    title: alertRowTitle(alert),
    rawTitle: readString(alert, 'typeLabel') || isTestReplay(alert) ? undefined : readString(alert, 'title'),
    detail: locate(names, camera, alert),
    // projectedAlertSchema.siteId already reaches the device (contracts.ts:313).
    siteId: readString(alert, 'siteId'),
    occurredAt: readString(alert, 'occurredAt'),
    severityRank: severity ? (SEVERITY_RANK[severity] ?? 5) : 5,
    evidence: evidenceForAlert(alert),
    target: { screen: 'AlertDetail', alertId: id },
  };
}

export function attentionFromIncident(names: NameMaps, incident: unknown): AttentionItem | null {
  const id = readString(incident, 'incidentId');
  if (!id || readString(incident, 'incidentStatus') !== 'active') return null;
  const projected = projectIncident(incident, names);
  if (!projected) return null;
  const row = projected.alert;
  return {
    id: `incident:${id}`, kind: row.isWatchlistMatch ? 'watchlist-match' : 'urgent-alert',
    title: row.title, rawTitle: readString(incident, 'typeLabel') || isTestReplay(incident) ? undefined : row.titleKey ? readString(incident, 'type') : readString(incident, 'summary', 'ruleName', 'type'),
    detail: [row.location, row.cameraName].filter(Boolean).join(' · '),
    siteId: readString(incident, 'siteId'), occurredAt: row.occurredAt,
    severityRank: row.severity ? (SEVERITY_RANK[row.severity] ?? 5) : 5,
    evidence: projected.evidenceUnknown ? { label: 'Evidence unknown', labelKey: 'evidenceUnknown', icon: 'help-outline' }
      : evidenceForAlert({ hasPreview: row.hasPreview, hasClip: row.hasClip }),
    target: { screen: 'IncidentDetail', incidentId: id },
  };
}

export function attentionFromCameraFault(names: NameMaps, camera: unknown): AttentionItem | null {
  const id = readString(camera, 'id', 'cameraId');
  // Health is a three-state STRING enum, not a boolean (contracts.ts:303). 'offline' and
  // 'degraded' are both faults; only a status that could not be read at all is unknown,
  // and readCameraHealth returns null for that rather than inventing a fault.
  const health = readCameraHealth(camera);
  if (!id || health === null || health === 'online') return null;

  return {
    id: `camera-fault:${id}`,
    kind: 'camera-fault',
    title: health === 'offline' ? 'Camera unavailable' : 'Camera not working properly',
    titleKey: health === 'offline' ? 'cameraUnavailable' : 'cameraDegraded',
    detail: locate(names, resolveCameraName(names, id), camera),
    siteId: readString(camera, 'siteId'),
    // `updatedAt` is the only time a camera row carries (projectedCameraSchema, filled
    // from the health record's own updatedAt). This asked for `lastSeenAt`/`observedAt`,
    // which are not on the schema and never arrive, so every camera-fault card read
    // "Time unknown" even though the wire said when the fault was last observed.
    occurredAt: readString(camera, 'updatedAt'),
    severityRank: 2,
    // A camera fault has no recording to offer - what the owner needs to know is
    // whether looking at it now is even possible. Both statements are facts read off
    // the camera's own status.
    evidence:
      health === 'offline'
        ? { label: 'No live feed available', labelKey: 'noLiveFeed', icon: 'videocam-off' }
        : { label: 'Live feed is unreliable', labelKey: 'unreliableFeed', icon: 'warning' },
    target: { screen: 'CameraDetail', cameraId: id },
  };
}

export function rankAttention(items: readonly AttentionItem[]): AttentionItem[] {
  return [...items].sort((left, right) => {
    if (left.severityRank !== right.severityRank) return left.severityRank - right.severityRank;
    const leftTime = left.occurredAt ? Date.parse(left.occurredAt) : Number.NaN;
    const rightTime = right.occurredAt ? Date.parse(right.occurredAt) : Number.NaN;
    // An unknown time cannot claim to be the most recent, so it sorts last.
    if (Number.isNaN(leftTime) && Number.isNaN(rightTime)) return 0;
    if (Number.isNaN(leftTime)) return 1;
    if (Number.isNaN(rightTime)) return -1;
    return rightTime - leftTime;
  });
}

const INCOMPLETE = 'Some information could not be loaded, so this is not the full picture.';

// `items` is a page, never a total - a business holding more than the page limit in
// open alerts or cameras still hands this function a full page, and printing that
// page's length as the portfolio's count is a lie of precision ("50 things need your
// attention" over a business that has 78). This is the honest alternative: attention
// is owed, and the exact number cannot be stated.
const NEEDS_ATTENTION_UNCOUNTED =
  'Something needs your attention, but the number could not be confirmed';

// The one-glance answer to "do I need to do anything?" (SCREEN_INVENTORY.md Home
// contract). It counts attention ITEMS, not sites: the owner asking "what needs me"
// wants a number of things to look at, not a number of places. Reassurance ("looks
// normal") is a claim about the whole portfolio and may only be made when every source
// that could tell it otherwise actually answered - a failed fetch is not an absence of
// trouble, so it suppresses the claim instead of quietly defaulting to it.
// `knownTotal` is how many things need attention across the whole portfolio, when that can
// be established from the server's own rollup. It exists because `items` is ONE PAGE: the
// alerts request returns fifty rows at most, so Home announced "50 things need your
// attention" - the page limit, exactly - about a portfolio whose rollup said 78. Passing
// null keeps the old behaviour of counting what is in hand, for callers that have no rollup.
export function summariseAttention(
  items: readonly AttentionItem[],
  siteCount: number | null,
  unavailable: readonly string[],
  knownTotal?: number | null,
  t?: TFunction<'home'>,
  locale = 'en',
): string {
  // `undefined` (the caller never asked) still counts what is in hand, for callers
  // with no rollup at all. An explicit `null` is different: Home has a rollup
  // mechanism and it came back unable to say - the items in hand may be a capped
  // page, so they may not be printed as if they were the total.
  const totalUnconfirmed = knownTotal === null && items.length > 0;
  const count = knownTotal ?? items.length;
  const needing = totalUnconfirmed
    ? t ? t('attentionUncounted') : NEEDS_ATTENTION_UNCOUNTED
    : count > 0
      ? t ? t('attentionSummary', { count, number: new Intl.NumberFormat(locale).format(count) }) : count === 1
        ? '1 thing needs your attention'
        : `${count} things need your attention`
      : null;

  // Reassurance is a claim about everything, so it may only be made when everything
  // answered. A failed fetch is not an absence of trouble, and a portfolio the app
  // could not fully read is not a portfolio it can call normal.
  if (unavailable.length > 0) { const incomplete = t ? t('informationIncomplete') : INCOMPLETE; return needing ? `${needing}. ${incomplete}` : incomplete; }

  if (needing) return `${needing}.`;

  // Nothing is in trouble. Whether that is reassurance or ignorance depends entirely on
  // whether the site count itself is known - silence and an all-clear look identical on
  // a screen and mean opposite things.
  if (siteCount === null) return t ? t('nothingAttention') : 'Nothing needs your attention.';
  if (siteCount === 1) return t ? t('siteNormal') : 'Your site looks normal.';
  return t ? t('sitesNormal', { count: siteCount, number: new Intl.NumberFormat(locale).format(siteCount) }) : `All ${siteCount} sites look normal.`;
}

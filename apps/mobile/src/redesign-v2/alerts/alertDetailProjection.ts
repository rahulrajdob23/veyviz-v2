import type { TFunction } from 'i18next';
import { alertText, type AlertTextKey } from '../i18n/catalogs/alerts';
// apps/mobile/src/redesign-v2/alerts/alertDetailProjection.ts
//
// Turns the raw alert row inside CanonicalAlertDetail into what the Alert
// detail screen shows. Kept as a small local reader rather than importing
// home/records.ts - that file's own header note says it is scoped to the
// Home tab on purpose, so each feature plan keeps its own tiny copy instead
// of a five-way collision on a shared `state/` file that plan does not own.
//
// projectedAlertSchema (contracts.ts) is .strict(): the only fields that can
// ever arrive on an alert row are id, title, severity, status, cameraId,
// cameraName, siteId, floorId, zoneId, occurredAt, acknowledgedAt,
// hasPreview, hasClip, typeKey and watchlistPersonName. There is no
// description/summary field and no similarity/match-score field - the
// biometric match score is deliberately withheld before it ever reaches the
// device (see README.md "Missing contracts"). Floor is never resolvable -
// there is no listFloors port.
import type { StatusTone } from '../design-system/components';
// Two pure readers shared with the list projection on purpose: an identifier
// that leaks on the card leaks on the detail screen too, so both read the same
// rule from one place.
import { alertTitleKey, humanizeAlertTitle, humanizeKey, resolveDisplayCameraName } from './alertProjection';

export type AlertDetailNames = {
  camera: ReadonlyMap<string, string>;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};

export type AlertDetailModel = {
  id: string;
  title: string;
  titleKey?: AlertTextKey;
  tone: StatusTone;
  toneLabel: string;
  toneKey?: AlertTextKey;
  occurredAt: string | null;
  site: string | null;
  zone: string | null;
  camera: string | null;
  cameraId: string | null;
  watchlistPersonName: string | null;
  hasPreview: boolean;
  hasClip: boolean;
  // The workflow state, read defensively: unreadable is null, never a
  // fabricated "new". Both are here so the screen can tell whether there is
  // still anything to acknowledge - without them it offered the action on an
  // alert that had already been dealt with, or hid it on one that had not.
  status: string | null;
  acknowledgedAt: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

// Unknown is never fabricated: a row that is not an object, or a key that is
// missing or not a non-empty string, returns null rather than a made-up value.
function readString(record: unknown, key: string): string | null {
  const row = asRecord(record);
  if (!row) return null;
  const value = row[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function readBool(record: unknown, key: string): boolean {
  const row = asRecord(record);
  return Boolean(row && row[key] === true);
}

function toneFor(
  isWatchlist: boolean,
  severity: string | null,
  t?: TFunction,
): { tone: StatusTone; label: string; labelKey?: AlertTextKey } {
  // Watchlist is its own kind of attention (intel), regardless of severity -
  // matching home/attentionRanking.ts's own kind-first classification.
  if (isWatchlist) return { tone: 'intel', label: alertText('watchlistMatch', t), labelKey: 'watchlistMatch' };
  // Critical and High used to share this line, so opening either produced the
  // same screen: the same red pill saying "Urgent". On this tenant that put the
  // badge of the single alert that needed someone now onto seventy-seven that
  // did not. The word is what separates them here, because the pill's word is
  // the one part of it a colour-blind owner can read; the tone only reinforces
  // it. "High priority" rather than a bare "High" because this pill stands on
  // its own on the detail screen, with no severity column around it to lean on.
  if (severity === 'critical') return { tone: 'danger', label: alertText('urgent', t), labelKey: 'urgent' };
  if (severity === 'high') return { tone: 'dangerHigh', label: alertText('highPriority', t), labelKey: 'highPriority' };
  if (severity === 'medium') return { tone: 'warning', label: alertText('needsAttention', t), labelKey: 'needsAttention' };
  if (severity) return { tone: 'neutral', label: humanizeKey(severity, t), labelKey: severity === 'low' ? 'low' : severity === 'info' ? 'info' : undefined };
  return { tone: 'neutral', label: alertText('alert', t), labelKey: 'alert' };
}

// Without an identifier the screen has nothing to open, so it reads as "not
// found" rather than half-rendering a row with no destination.
export function projectAlertDetail(
  names: AlertDetailNames,
  alert: unknown,
  t?: TFunction,
): AlertDetailModel | null {
  const id = readString(alert, 'id');
  if (!id) return null;

  const isWatchlist = readString(alert, 'typeKey') === 'watchlist_match';
  const severity = readString(alert, 'severity');
  const { tone, label, labelKey } = toneFor(isWatchlist, severity, t);
  const cameraId = readString(alert, 'cameraId');
  const siteId = readString(alert, 'siteId');
  const zoneId = readString(alert, 'zoneId');

  return {
    id,
    // The row's own title is the only human headline that exists - typeKey is
    // a machine key and is never rendered. When the server puts its own key in
    // `title` anyway, humanizeAlertTitle turns it back into words rather than
    // letting `crowd_threshold_exceeded` reach a screen, which it did.
    title: humanizeAlertTitle(readString(alert, 'title'), t),
    titleKey: alertTitleKey(readString(alert, 'title')),
    tone,
    toneLabel: label,
    toneKey: labelKey,
    occurredAt: readString(alert, 'occurredAt'),
    site: siteId ? (names.site.get(siteId) ?? null) : null,
    zone: zoneId ? (names.zone.get(zoneId) ?? null) : null,
    // The registry name wins, and the row's own cameraName is only a fallback.
    // The other order put `cam-03` on screen: the row carries the identifier in
    // its name field, and the registry - which Home reads and gets right - was
    // never consulted.
    camera: resolveDisplayCameraName(alert, names),
    cameraId,
    // Never a match score: only typeKey and watchlistPersonName cross the
    // boundary for a watchlist match, and only when it really is one.
    watchlistPersonName: isWatchlist ? readString(alert, 'watchlistPersonName') : null,
    hasPreview: readBool(alert, 'hasPreview'),
    hasClip: readBool(alert, 'hasClip'),
    status: readString(alert, 'status'),
    acknowledgedAt: readString(alert, 'acknowledgedAt'),
  };
}

// Whether anything is left to acknowledge. `acknowledgedAt` outranks `status`
// because it is an event with a timestamp rather than a field that can lag
// behind one - the same rule the card's status line already follows.
//
// The server's status vocabulary is exactly `new | ack | closed` (captured off
// the wire, not from a fixture; there is no `open`). A closed alert is finished,
// so offering "Acknowledge" on it would be offering an action with no effect.
// `acknowledged` and `resolved` are here because the acknowledgement runtime
// treats them as terminal too, and an alert the phone has already been told is
// done must not be offered again.
const SETTLED = new Set(['ack', 'acknowledged', 'closed', 'resolved']);

export function isAlertAcknowledged(
  alert: Pick<AlertDetailModel, 'status' | 'acknowledgedAt'>,
): boolean {
  if (alert.acknowledgedAt) return true;
  return alert.status !== null && SETTLED.has(alert.status.trim().toLowerCase());
}

// `isAlertAcknowledged` above answers one question - is there still anything to
// do - and both terminal states answer it the same way. But "Acknowledged" says
// someone here reviewed it; "Closed" says the incident is over, which is not
// necessarily a claim this owner's staff ever made. Painting both with the same
// word tells the owner they personally cleared alerts nobody here acted on.
export function terminalStatusLabel(
  alert: Pick<AlertDetailModel, 'status' | 'acknowledgedAt'>,
  t?: TFunction,
): string | null {
  if (!isAlertAcknowledged(alert)) return null;
  return alertText(alert.status?.trim().toLowerCase() === 'closed' ? 'closed' : 'acknowledged', t);
}

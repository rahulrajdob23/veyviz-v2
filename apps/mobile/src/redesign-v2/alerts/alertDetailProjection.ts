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

export type AlertDetailNames = {
  camera: ReadonlyMap<string, string>;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};

export type AlertDetailModel = {
  id: string;
  title: string;
  tone: StatusTone;
  toneLabel: string;
  occurredAt: string | null;
  site: string | null;
  zone: string | null;
  camera: string | null;
  cameraId: string | null;
  watchlistPersonName: string | null;
  hasPreview: boolean;
  hasClip: boolean;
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

function capitalize(word: string): string {
  return word.length > 0 ? `${word[0].toUpperCase()}${word.slice(1)}` : word;
}

function toneFor(
  isWatchlist: boolean,
  severity: string | null,
): { tone: StatusTone; label: string } {
  // Watchlist is its own kind of attention (intel), regardless of severity -
  // matching home/attentionRanking.ts's own kind-first classification.
  if (isWatchlist) return { tone: 'intel', label: 'Watchlist match' };
  if (severity === 'critical' || severity === 'high') return { tone: 'danger', label: 'Urgent' };
  if (severity === 'medium') return { tone: 'warning', label: 'Needs attention' };
  if (severity) return { tone: 'neutral', label: capitalize(severity) };
  return { tone: 'neutral', label: 'Alert' };
}

// Without an identifier the screen has nothing to open, so it reads as "not
// found" rather than half-rendering a row with no destination.
export function projectAlertDetail(
  names: AlertDetailNames,
  alert: unknown,
): AlertDetailModel | null {
  const id = readString(alert, 'id');
  if (!id) return null;

  const isWatchlist = readString(alert, 'typeKey') === 'watchlist_match';
  const severity = readString(alert, 'severity');
  const { tone, label } = toneFor(isWatchlist, severity);
  const cameraId = readString(alert, 'cameraId');
  const siteId = readString(alert, 'siteId');
  const zoneId = readString(alert, 'zoneId');

  return {
    id,
    // The row's own title is the only human headline that exists - typeKey is
    // a machine key and is never rendered.
    title: readString(alert, 'title') ?? 'Something needs review',
    tone,
    toneLabel: label,
    occurredAt: readString(alert, 'occurredAt'),
    site: siteId ? (names.site.get(siteId) ?? null) : null,
    zone: zoneId ? (names.zone.get(zoneId) ?? null) : null,
    // The row's own cameraName is preferred; a camera row's own record never
    // carries this field, so the resolved name map is the fallback.
    camera:
      readString(alert, 'cameraName') ?? (cameraId ? (names.camera.get(cameraId) ?? null) : null),
    cameraId,
    // Never a match score: only typeKey and watchlistPersonName cross the
    // boundary for a watchlist match, and only when it really is one.
    watchlistPersonName: isWatchlist ? readString(alert, 'watchlistPersonName') : null,
    hasPreview: readBool(alert, 'hasPreview'),
    hasClip: readBool(alert, 'hasClip'),
  };
}

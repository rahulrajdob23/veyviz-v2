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
import { readBoolean, readString, resolveCameraName, resolveLocation } from './records';
import type { NameMaps } from './records';

export type ProjectedAlert = {
  id: string;
  // The row's own title arrives ready to display; typeKey is a machine key and is
  // never rendered in its place.
  title: string;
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

const FALLBACK_TITLE = 'Something needs review';

export function projectAlert(row: unknown, names: NameMaps): ProjectedAlert | null {
  const id = readString(row, 'id');
  // Without an identifier the card could not be opened, so the row is dropped
  // rather than shown unopenable (same rule as live/records.ts and
  // more/recordingProjection.ts).
  if (!id) return null;

  const cameraName =
    readString(row, 'cameraName') ?? resolveCameraName(names, readString(row, 'cameraId'));

  return {
    id,
    title: readString(row, 'title') ?? FALLBACK_TITLE,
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
export function formatOccurredAt(value: string | null): string {
  if (!value) return 'Time unknown';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 'Time unknown' : parsed.toLocaleString();
}

export type AlertEvidenceState = 'clip' | 'still' | 'preparing';

// hasClip and hasPreview are independent booleans; a clip outranks a still when
// both are true, because D3's own affordance ("Play video") is the richer one.
// Neither true means the evidence has not landed yet - "Evidence is being
// prepared" (DESIGN_SYSTEM.md language rules), never a blank thumbnail.
export function resolveAlertEvidenceState(
  alert: Pick<ProjectedAlert, 'hasPreview' | 'hasClip'>,
): AlertEvidenceState {
  if (alert.hasClip) return 'clip';
  if (alert.hasPreview) return 'still';
  return 'preparing';
}

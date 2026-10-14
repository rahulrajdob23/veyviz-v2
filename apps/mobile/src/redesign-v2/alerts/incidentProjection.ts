import { readString, readNumber, asRecord, resolveLocation, type NameMaps } from '../state/records';
import { formatOccurredAt, humanizeAlertTitle, resolveDisplayCameraName, type ProjectedAlert } from './alertProjection';

export const INCIDENT_EVIDENCE_HINT = 'Open an event to view available evidence';

function ownerTimestamp(row: unknown, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = readNumber(row, key);
    if (value === null || !Number.isSafeInteger(value) || value < 0) continue;
    const date = new Date(value);
    if (Number.isFinite(date.getTime())) return date.toISOString();
  }
  return null;
}

export function projectIncident(row: unknown, names: NameMaps): { alert: ProjectedAlert; timeRange: string; evidenceUnknown: boolean } | null {
  const id = readString(row, 'incidentId', 'id');
  if (!id) return null;
  const title = ['summary', 'ruleName', 'type'].map(key => readString(row, key)?.trim())
    .find(value => value && value !== 'snapshot' && !value.startsWith('{') && !value.startsWith('['));
  const firstSeenAt = ownerTimestamp(row, 'firstSeenAt');
  const lastSeenAt = ownerTimestamp(row, 'lastSeenAt', 'ts');
  const latestImage = asRecord(asRecord(row)?.latestImage);
  const hasPreview = Boolean(readString(row, 'snapshotUrl') || readString(latestImage, 'url'));
  const hasClip = Boolean(readString(row, 'alertRecordingUrl'));
  return {
    alert: { id, title: humanizeAlertTitle(title ?? null), severity: readString(row, 'severity'), status: readString(row, 'incidentStatus', 'status'),
      isWatchlistMatch: readString(row, 'type') === 'watchlist_match', watchlistPersonName: readString(row, 'watchlistPersonName'),
      cameraName: resolveDisplayCameraName(row, names), location: resolveLocation(names, row), occurredAt: lastSeenAt, acknowledgedAt: null, hasPreview, hasClip },
    timeRange: `First seen: ${formatOccurredAt(firstSeenAt)} · Last seen: ${formatOccurredAt(lastSeenAt)}`,
    // Representative media cannot establish absence across the incident's source events.
    evidenceUnknown: !hasPreview && !hasClip,
  };
}

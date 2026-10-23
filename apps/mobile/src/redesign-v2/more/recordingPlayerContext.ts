import { readRecord, readString, resolveCameraName, type NameMaps } from '../state/records';
import type { DateFormatting } from '../state/localizedFormatting';
import { formatStartedAt } from './recordingProjection';

export type RecordingPlayerContext = { cameraName?: string; momentLabel?: string };

// The detail producers use canonical UTC ISO timestamps. Reject malformed dates
// instead of turning a partial string or a rolled calendar date into a recording time.
function timestamp(row: unknown, key: string): string | null {
  const value = readString(row, key);
  const match = value?.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/);
  if (!value || !match || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString() === `${match[1]}.${(match[2] ?? '').padEnd(3, '0')}Z` ? value : null;
}

export function projectRecordingPlayerContext(
  detail: unknown,
  recordingId: string,
  names?: NameMaps,
  now = new Date(),
  formatting: DateFormatting = {},
  translate?: (key: string, options: { time: string }) => string,
): RecordingPlayerContext | null {
  const row = readRecord(detail, 'recording');
  if (!row || readString(row, 'id', 'recordingId') !== recordingId) return null;
  const cameraName = readString(row, 'cameraName')
    ?? (names ? resolveCameraName(names, readString(row, 'cameraId')) : null);
  const start = timestamp(row, 'startedAt');
  const rawEnd = timestamp(row, 'endedAt');
  const end = rawEnd && (!start || Date.parse(rawEnd) >= Date.parse(start)) ? rawEnd : null;
  const moments: string[] = [];
  if (start) {
    const time = formatStartedAt(start, now, formatting);
    moments.push(translate?.('started', { time }) ?? `Started ${time}`);
  }
  if (end) {
    const time = formatStartedAt(end, now, formatting);
    moments.push(translate?.('ended', { time }) ?? `Ended ${time}`);
  }
  if (!cameraName && moments.length === 0) return null;
  return { ...(cameraName ? { cameraName } : {}), ...(moments.length ? { momentLabel: moments.join(' \u00b7 ') } : {}) };
}

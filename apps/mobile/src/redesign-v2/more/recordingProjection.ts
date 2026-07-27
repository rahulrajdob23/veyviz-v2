// Projects a raw recording row into what the Recordings list and player can
// safely show. projectedRecordingSchema (contracts.ts:322-333) is .strict(),
// so the only fields that can ever arrive are: id, cameraId, cameraName,
// startedAt, endedAt, durationSeconds, status, hasClip. There is no siteId,
// zoneId, recordingId, startTime, createdAt or duration - the plan's Task 1
// table listed those, but the strict schema it also cites is the higher
// authority (see this task's report) and it does not send them.
import { readBoolean, readNumber, readString } from './records';

export type RecordingListItem = {
  id: string;
  cameraName: string | null;
  startedAt: string | null;
  durationSeconds: number | null;
  status: string | null;
  hasClip: boolean;
};

export function projectRecording(row: unknown): RecordingListItem | null {
  const id = readString(row, 'id');
  // Without an identifier there is no honest destination for a tap, so the
  // row is dropped rather than shown unopenable.
  if (!id) return null;
  return {
    id,
    cameraName: readString(row, 'cameraName'),
    startedAt: readString(row, 'startedAt'),
    durationSeconds: readNumber(row, 'durationSeconds'),
    status: readString(row, 'status'),
    // ponytail: hasClip is required (non-optional) on the strict schema, but a
    // row from an older or malformed payload might still omit it. Unreadable
    // defaults to false - hiding the "play" affordance - never true, which
    // would offer to play a clip that cannot be proven to exist.
    hasClip: readBoolean(row, 'hasClip') ?? false,
  };
}

export function projectRecordings(rows: readonly unknown[]): RecordingListItem[] {
  return rows.map(projectRecording).filter((item): item is RecordingListItem => item !== null);
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return '\u2014';
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

export function formatStartedAt(value: string | null): string {
  if (!value) return 'Start time unknown';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 'Start time unknown' : parsed.toLocaleString();
}

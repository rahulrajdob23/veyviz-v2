// Projects a raw recording row into what the Recordings list and player can
// safely show. projectedRecordingSchema (contracts.ts:322-333) is .strict(),
// so the only fields that can ever arrive are: id, cameraId, cameraName,
// startedAt, endedAt, durationSeconds, status, hasClip. There is no siteId,
// zoneId, recordingId, startTime, createdAt or duration - the plan's Task 1
// table listed those, but the strict schema it also cites is the higher
// authority (see this task's report) and it does not send them.
import { readBoolean, readNumber, readString } from '../state/records';
import { whenExact } from '../state/freshness';
import { calendarDay, localizedCalendarDate, localizedClock, type DateFormatting } from '../state/localizedFormatting';

export type RecordingListItem = {
  id: string;
  cameraName: string | null;
  startedAt: string | null;
  durationSeconds: number | null;
  hasClip: boolean;
};

// `status` is deliberately absent from the model above. It is free text on the
// wire - the schema enumerates nothing - and the previous list row printed it
// to the owner verbatim, which is the language rule's "never render a raw key"
// broken in plain sight. The design's pill has three words (Ready / Preparing /
// Expired) and nothing on the wire distinguishes the last two, so this maps the
// one signal that is trustworthy: hasClip.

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

/** The availability pill (prototype 905): can I press play on this, yes or no. */
export function recordingAvailability(recording: RecordingListItem): {
  tone: 'healthy' | 'neutral';
  icon: string;
  label: string;
} {
  return recording.hasClip
    ? { tone: 'healthy', icon: 'check-circle', label: 'Ready' }
    : { tone: 'neutral', icon: 'hourglass-empty', label: 'Not ready' };
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null) return '\u2014';
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

// Keep the shared relative-day labels and compact clock. Older recordings need
// the year as part of the regional date, so clips a year apart remain distinct.
export function formatStartedAt(
  value: string | null,
  now: Date = new Date(),
  context: DateFormatting = {},
): string {
  const short = whenExact(value, now, context);
  if (!value) return short;
  const parsed = new Date(value);
  const observedDay = calendarDay(parsed, context.timeZone);
  const currentDay = calendarDay(now, context.timeZone);
  if (observedDay === null || currentDay === null) return short;
  const dayDiff = currentDay - observedDay;
  // Yesterday across New Year is already unambiguous; do not attach a bare year.
  if (dayDiff === 0 || dayDiff === 1) return short;
  const civilYear = (day: number) => new Date(day * 86_400_000).getUTCFullYear();
  if (civilYear(observedDay) === civilYear(currentDay)) return short;
  const date = localizedCalendarDate(parsed, context, true);
  const time = localizedClock(parsed, context);
  return date === null || time === null ? short : `${date} \u00b7 ${time}`;
}

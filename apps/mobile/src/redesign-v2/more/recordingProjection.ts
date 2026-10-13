// Projects a raw recording row into what the Recordings list and player can
// safely show. projectedRecordingSchema (contracts.ts:322-333) is .strict(),
// so the only fields that can ever arrive are: id, cameraId, cameraName,
// startedAt, endedAt, durationSeconds, status, hasClip. There is no siteId,
// zoneId, recordingId, startTime, createdAt or duration - the plan's Task 1
// table listed those, but the strict schema it also cites is the higher
// authority (see this task's report) and it does not send them.
import { readBoolean, readNumber, readString } from '../state/records';
import { whenExact } from '../state/freshness';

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

// 'Today · 21:04' / 'Yesterday · 21:04' / '26 Jul · 21:04' / '26 Jul 2025 · 21:04' -
// never the machine locale string with seconds, which ran to two lines at this row's
// caption size and made the timestamp taller than the camera name above it. `whenExact`
// is the shared day-relative formatter every other screen's timestamp uses, but every
// other screen only ever shows something hours old - Recordings is the one list an
// owner scrolls back through across months and years, so a clip from last July and one
// from this July must not both read '26 Jul · 21:04' with nothing, spoken or printed,
// telling them apart. The year is layered on here rather than in `whenExact` itself so
// alerts and plates keep their short form; this is the only caller of `whenExact` that
// needs it.
export function formatStartedAt(value: string | null, now: Date = new Date()): string {
  const short = whenExact(value, now);
  if (!value) return short;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return short;
  if (parsed.getFullYear() === now.getFullYear()) return short;
  // 'Today'/'Yesterday' are unambiguous on their own - New Year's Day still
  // means "the day before" without a year attached, and appending one reads
  // as a garbled 'Yesterday 2025' rather than a date. Only the bare
  // 'DD Mon' form (the branch below) needs the year spliced in.
  // 'Today'/'Yesterday' are unambiguous on their own - New Year's Day still
  // means "the day before" without a year attached, and appending one reads
  // as a garbled 'Yesterday 2025' rather than a date. Only the bare
  // 'DD Mon' form (the branch below) needs the year spliced in.
  if (short.startsWith('Today') || short.startsWith('Yesterday')) return short;
  const separator = short.indexOf(' · ');
  if (separator === -1) return short;
  return `${short.slice(0, separator)} ${parsed.getFullYear()}${short.slice(separator)}`;
}

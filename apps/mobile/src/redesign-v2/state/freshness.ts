const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function plural(value: number, unit: string): string {
  return `${value} ${unit}${value === 1 ? '' : 's'}`;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

// Midnight of the day `d` falls on, in the device's own timezone - the only
// stable anchor for "is this today/yesterday" instead of a raw 24h subtraction,
// which would call 11pm-to-1am "yesterday" even though it is one hour ago.
function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

// The one word for "we never got a timestamp for this", shared by `age()` and
// `whenExact()` so the app never says "unknown" one place and blank another.
const TIME_UNKNOWN = 'Time unknown';

// Every screen that shows an incident, plate, or recording's own clock reads
// this pair, not a fourth or fifth wording of the same idea (see the UX
// finding this file is named for). `age()` is the compact form for a list row
// or card - 'now', '4m', '2h', '3d' - and deliberately not "Last seen": that
// phrasing is true only when the subject is a camera still checking in, which
// is what `formatFreshness` below is for.
export function age(observedAt: string | null | undefined, now: Date = new Date()): string {
  if (!observedAt) return TIME_UNKNOWN;
  const observed = Date.parse(observedAt);
  if (Number.isNaN(observed)) return TIME_UNKNOWN;

  // A clock skewed ahead of the server must not print a negative age, which
  // reads as an event from the future. Anything under a minute reads as 'now'.
  const elapsed = now.getTime() - observed;
  if (elapsed < MINUTE) return 'now';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}h`;
  return `${Math.floor(elapsed / DAY)}d`;
}

// The exact-time form for a detail screen header or a screen-reader label -
// 'Today \u00b7 21:04', 'Yesterday \u00b7 21:04', '26 Jul \u00b7 21:04'. Never seconds: a
// security event is not a stopwatch, and showing them invites the owner to
// trust a precision the ingest pipeline doesn't promise.
export function whenExact(observedAt: string | null | undefined, now: Date = new Date()): string {
  if (!observedAt) return TIME_UNKNOWN;
  const parsed = new Date(observedAt);
  if (Number.isNaN(parsed.getTime())) return TIME_UNKNOWN;

  const time = `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`;
  const dayDiff = Math.round((startOfDay(now) - startOfDay(parsed)) / DAY);
  if (dayDiff === 0) return `Today \u00b7 ${time}`;
  if (dayDiff === 1) return `Yesterday \u00b7 ${time}`;
  return `${parsed.getDate()} ${MONTH_ABBR[parsed.getMonth()]} \u00b7 ${time}`;
}

// Kept for the one place "Last seen" is true: a camera reporting its own
// liveness (design-system/components/FreshnessLabel.tsx). Every other
// timestamp on screen - an alert, a plate, a recording - is that thing's own
// clock, not a camera's, and reads with `age()` / `whenExact()` above instead.
export function formatFreshness(
  observedAt: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!observedAt) return 'Last seen \u2014 unknown';
  const observed = Date.parse(observedAt);
  if (Number.isNaN(observed)) return 'Last seen \u2014 unknown';

  const elapsed = now.getTime() - observed;
  if (elapsed < MINUTE) return 'Just now';
  if (elapsed < HOUR) return `Last seen ${plural(Math.floor(elapsed / MINUTE), 'minute')} ago`;
  if (elapsed < DAY) return `Last seen ${plural(Math.floor(elapsed / HOUR), 'hour')} ago`;
  return `Last seen ${plural(Math.floor(elapsed / DAY), 'day')} ago`;
}

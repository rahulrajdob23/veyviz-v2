import { t, getAppLocale } from '../i18n/translate';
import { calendarDay, localizedCalendarDate, localizedClock, localizedNumber, type DateFormatting } from './localizedFormatting';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function timeText(key: string, context: DateFormatting = {}, options: Record<string, unknown> = {}) {
  return t(key, { ...options, lng: (context.locale ?? getAppLocale()).toLowerCase().startsWith('ar') ? 'ar' : 'en' });
}

// The one word for "we never got a timestamp for this", shared by `age()` and
// `whenExact()` so the app never says "unknown" one place and blank another.
const timeUnknown = (context: DateFormatting = {}) => timeText('timeUnknown', context);

// Every screen that shows an incident, plate, or recording's own clock reads
// this pair, not a fourth or fifth wording of the same idea (see the UX
// finding this file is named for). `age()` is the compact form for a list row
// or card - 'now', '4m', '2h', '3d' - and deliberately not "Last seen": that
// phrasing is true only when the subject is a camera still checking in, which
// is what `formatFreshness` below is for.
export function age(observedAt: string | null | undefined, now: Date = new Date(), context: DateFormatting = {}): string {
  if (!observedAt) return timeUnknown(context);
  const observed = Date.parse(observedAt);
  if (Number.isNaN(observed)) return timeUnknown(context);

  // A clock skewed ahead of the server must not print a negative age, which
  // reads as an event from the future. Anything under a minute reads as 'now'.
  const elapsed = now.getTime() - observed;
  if (!Number.isFinite(elapsed)) return timeUnknown(context);
  if (elapsed < MINUTE) return timeText('now', context);
  const divisor = elapsed < HOUR ? MINUTE : elapsed < DAY ? HOUR : DAY;
  const key = elapsed < HOUR ? 'minuteShort' : elapsed < DAY ? 'hourShort' : 'dayShort';
  return timeText(key, context, { value: localizedNumber(Math.floor(elapsed / divisor), context.locale) });
}

// The exact-time form for a detail screen header or a screen-reader label -
// 'Today \u00b7 21:04', 'Yesterday \u00b7 21:04', or a regional calendar date. Never seconds: a
// security event is not a stopwatch, and showing them invites the owner to
// trust a precision the ingest pipeline doesn't promise.
export function whenExact(
  observedAt: string | null | undefined,
  now: Date = new Date(),
  context: DateFormatting = {},
): string {
  if (!observedAt) return timeUnknown(context);
  const parsed = new Date(observedAt);
  if (Number.isNaN(parsed.getTime())) return timeUnknown(context);

  const time = localizedClock(parsed, context);
  const currentDay = calendarDay(now, context.timeZone);
  const observedDay = calendarDay(parsed, context.timeZone);
  if (time === null || currentDay === null || observedDay === null) return timeUnknown(context);
  const dayDiff = currentDay - observedDay;
  if (dayDiff === 0) return timeText('dayTime', context, { day: timeText('today', context), time });
  if (dayDiff === 1) return timeText('dayTime', context, { day: timeText('yesterday', context), time });
  const date = localizedCalendarDate(parsed, context);
  return date === null ? timeUnknown(context) : timeText('dayTime', context, { day: date, time });
}

// Kept for the one place "Last seen" is true: a camera reporting its own
// liveness (design-system/components/FreshnessLabel.tsx). Every other
// timestamp on screen - an alert, a plate, a recording - is that thing's own
// clock, not a camera's, and reads with `age()` / `whenExact()` above instead.
export function formatFreshness(
  observedAt: string | null | undefined,
  now: Date = new Date(),
  context: DateFormatting = {},
): string {
  if (!observedAt) return timeText('lastSeenUnknown', context);
  const observed = Date.parse(observedAt);
  if (Number.isNaN(observed)) return timeText('lastSeenUnknown', context);

  const elapsed = now.getTime() - observed;
  if (!Number.isFinite(elapsed)) return timeText('lastSeenUnknown', context);
  if (elapsed < MINUTE) return timeText('justNow', context);
  const divisor = elapsed < HOUR ? MINUTE : elapsed < DAY ? HOUR : DAY;
  const key = elapsed < HOUR ? 'minuteAgo' : elapsed < DAY ? 'hourAgo' : 'dayAgo';
  const count = Math.floor(elapsed / divisor);
  return timeText('lastSeen', context, { relative: timeText(key, context, { count, value: localizedNumber(count, context.locale) }) });
}

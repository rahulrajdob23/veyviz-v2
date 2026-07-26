const DEFAULT_TIMEZONE = 'UTC';

function usable(timeZone: string | undefined): timeZone is string {
  const candidate = timeZone?.trim();
  if (!candidate) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return true;
  } catch {
    return false;
  }
}

/**
 * The site is authoritative about its own day. Until sites carry a timezone the
 * device is the next best witness — an operator standing at the site is in the
 * site's timezone — and UTC is the last resort, chosen because it is wrong
 * predictably rather than wrong invisibly.
 */
export function resolveTimezone(
  siteTimezone: string | undefined,
  deviceTimezone: string | undefined,
): string {
  if (usable(siteTimezone)) return siteTimezone.trim();
  if (usable(deviceTimezone)) return deviceTimezone.trim();
  return DEFAULT_TIMEZONE;
}

/**
 * Today, in the given zone, as an epoch-millisecond window.
 *
 * ponytail: the zone's offset is read at `now`, so a day containing a DST
 * transition is off by the transition size (usually an hour) until the
 * transition passes. Reading the offset at the candidate midnight instead would
 * fix it; no target site observes DST today.
 */
export function todayWindow(now: Date, timeZone: string): { from: number; to: number } {
  const zone = usable(timeZone) ? timeZone.trim() : DEFAULT_TIMEZONE;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    // h23 rather than `hour12: false`: some ICU builds render midnight as hour
    // 24 under the latter, which this arithmetic would have to undo.
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value ?? 0);

  // The wall clock in `zone`, read as if it were UTC. Subtracting the real
  // instant gives the zone's offset without hard-coding a table.
  const wallClock = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour') % 24,
    part('minute'),
    part('second'),
  );
  const offsetMs = wallClock - Math.floor(now.getTime() / 1000) * 1000;
  const localMidnight = Date.UTC(part('year'), part('month') - 1, part('day'));
  return { from: localMidnight - offsetMs, to: now.getTime() };
}

import { validSiteTimezone } from './homeProjection';

export function todayIncidentWindow(now = new Date()) {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return { from: midnight.getTime(), to: Math.floor(now.getTime() / 60_000) * 60_000 };
}

// Resolve each civil boundary independently; the offset at noon can differ from
// midnight on DST days. Portfolio deliberately retains its device-day function above.
export function siteIncidentDay(now = new Date(), siteTimezone?: string, deviceTimezone?: string) {
  try {
    let device = deviceTimezone;
    if (device === undefined) {
      try { device = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { device = undefined; }
    }
    const timezone = validSiteTimezone(siteTimezone) ?? validSiteTimezone(device) ?? 'UTC';
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, calendar: 'gregory', numberingSystem: 'latn',
      year: 'numeric', month: '2-digit', day: '2-digit',
    });
    const civilDay = (timestamp: number) => {
      const parts = formatter.formatToParts(timestamp);
      const part = (name: string) => Number(parts.find((entry) => entry.type === name)?.value);
      const day = Date.UTC(part('year'), part('month') - 1, part('day'));
      if (!Number.isFinite(day)) throw new Error('Site calendar unavailable');
      return day;
    };
    const timestamp = now.getTime();
    if (!Number.isFinite(timestamp)) return null;
    const today = civilDay(timestamp);
    const boundary = (lower: number, upper: number, next: boolean) => {
      while (upper - lower > 1) {
        const middle = Math.floor((lower + upper) / 2);
        if (next ? civilDay(middle) > today : civilDay(middle) >= today) upper = middle;
        else lower = middle;
      }
      return upper;
    };
    const from = boundary(timestamp - 48 * 3_600_000, timestamp, false);
    const nextDayAt = boundary(timestamp, timestamp + 48 * 3_600_000, true);
    return { from, to: Math.floor(timestamp / 60_000) * 60_000, nextDayAt, timezone };
  } catch { return null; } // Unsupported calendar data must not produce a guessed count.
}


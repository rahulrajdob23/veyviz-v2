const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function plural(value: number, unit: string): string {
  return `${value} ${unit}${value === 1 ? '' : 's'}`;
}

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

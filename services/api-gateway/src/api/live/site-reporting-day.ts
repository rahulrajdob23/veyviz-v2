type LocalParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function zonedParts(timestamp: number, timeZone: string): LocalParts | null {
  try {
    const parts = new Intl.DateTimeFormat('en', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(timestamp));
    const values = Object.fromEntries(
      parts.map(({ type, value }) => [type, Number(value)]),
    );
    return {
      year: values.year,
      month: values.month,
      day: values.day,
      hour: values.hour,
      minute: values.minute,
      second: values.second,
    };
  } catch {
    return null;
  }
}

/** Resolve the configured site business-day boundary without using the viewer's timezone. */
export function siteReportingDayStart(
  now: number,
  timeZone: string,
  businessDayStartsAt = '00:00',
) {
  const match = /^(\d{2}):(\d{2})$/.exec(businessDayStartsAt);
  const current = zonedParts(now, timeZone);
  if (!current || !match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;

  let { year, month, day } = current;
  if (current.hour * 60 + current.minute < hour * 60 + minute) {
    const previous = new Date(Date.UTC(year, month - 1, day - 1));
    year = previous.getUTCFullYear();
    month = previous.getUTCMonth() + 1;
    day = previous.getUTCDate();
  }

  const targetLocalAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  let candidate = targetLocalAsUtc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = zonedParts(candidate, timeZone);
    if (!local) return null;
    const localAsUtc = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
    );
    const next = targetLocalAsUtc - (localAsUtc - candidate);
    if (next === candidate) break;
    candidate = next;
  }

  const resolved = zonedParts(candidate, timeZone);
  if (
    !resolved ||
    resolved.year !== year ||
    resolved.month !== month ||
    resolved.day !== day ||
    resolved.hour !== hour ||
    resolved.minute !== minute ||
    resolved.second !== 0
  ) {
    return null;
  }
  return candidate;
}

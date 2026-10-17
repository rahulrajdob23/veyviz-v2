import { getAppLocale } from '../i18n/translate';
import { localeNumbering } from '../i18n/numberFormatting';

export type DateFormatting = { locale?: string; timeZone?: string };

export function localizedNumber(value: number | null | undefined, locale?: string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '\u2014';
  const options = { useGrouping: true, maximumSignificantDigits: 21 };
  try {
    const displayLocale = locale ?? getAppLocale();
    return new Intl.NumberFormat(displayLocale, { ...localeNumbering(displayLocale), ...options }).format(value === 0 ? 0 : value);
  } catch {
    return new Intl.NumberFormat(getAppLocale(), { ...localeNumbering(getAppLocale()), ...options }).format(value === 0 ? 0 : value);
  }
}

// Gregorian civil dates compare calendar days without assuming that every day lasts 24 hours.
export function calendarDay(date: Date, timeZone?: string): number | null {
  if (!Number.isFinite(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-u-ca-gregory-nu-latn', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(date);
    const read = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((part) => part.type === type)?.value);
    const year = read('year');
    const month = read('month');
    const day = read('day');
    if (![year, month, day].every(Number.isFinite)) return null;
    const civil = new Date(0);
    civil.setUTCFullYear(year, month - 1, day);
    civil.setUTCHours(0, 0, 0, 0);
    return civil.getTime() / 86_400_000;
  } catch {
    return null;
  }
}

function dateText(date: Date, context: DateFormatting, options: Intl.DateTimeFormatOptions): string | null {
  if (!Number.isFinite(date.getTime())) return null;
  const settings = { ...options, calendar: 'gregory', timeZone: context.timeZone };
  try {
    const displayLocale = context.locale ?? getAppLocale();
    return new Intl.DateTimeFormat(displayLocale, { ...localeNumbering(displayLocale), ...settings }).format(date);
  } catch {
    // A malformed locale may fall back to the device; an invalid explicit zone still fails closed.
    try { return new Intl.DateTimeFormat(getAppLocale(), { ...localeNumbering(getAppLocale()), ...settings }).format(date); }
    catch { return null; }
  }
}

export function localizedClock(date: Date, context: DateFormatting = {}): string | null {
  return dateText(date, context, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

export function localizedCalendarDate(date: Date, context: DateFormatting = {}, includeYear = false): string | null {
  return dateText(date, context, { day: 'numeric', month: 'short', ...(includeYear ? { year: 'numeric' } : {}) });
}

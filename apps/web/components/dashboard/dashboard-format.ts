// Shared by hub-dashboard.tsx and the lazily loaded chart module. Kept in its own file so the
// chart chunk does not have to import the dashboard back and drag it into the split bundle.

export function resolveDashboardLocale(locale: string) {
  return locale === 'ar' ? 'ar-EG' : 'en-GB';
}

export function formatDashboardNumber(value: number, locale: string) {
  return value.toLocaleString(resolveDashboardLocale(locale));
}

export function formatDashboardTime(
  value: string | number | Date,
  locale: string,
  options?: Intl.DateTimeFormatOptions,
) {
  return new Date(value).toLocaleTimeString(resolveDashboardLocale(locale), options);
}

export function formatDashboardDateTime(value: string | number | Date, locale: string) {
  return new Date(value).toLocaleString(resolveDashboardLocale(locale));
}

export function isAvailableInventoryAnalyticsValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

const DIRECT_READING_MAX_AGE_MS = 5 * 60 * 1000;

export function isCurrentInventoryDirectReading(
  value: unknown,
  observedAt: unknown,
  now = Date.now(),
): value is number {
  return (
    isAvailableInventoryAnalyticsValue(value) &&
    typeof observedAt === 'number' &&
    Number.isFinite(observedAt) &&
    observedAt > 0 &&
    now - observedAt <= DIRECT_READING_MAX_AGE_MS
  );
}

export function formatInventoryAnalyticsValue(
  value: unknown,
  locale: string,
  unavailable: string,
): string {
  if (!isAvailableInventoryAnalyticsValue(value)) {
    return unavailable;
  }

  const numberLocale = locale.toLowerCase().startsWith('ar') ? 'ar-u-nu-arab' : 'en';
  return new Intl.NumberFormat(numberLocale).format(value);
}

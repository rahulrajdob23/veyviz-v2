export const SUPPORTED_LOCALES = ['en', 'ar'] as const;

export type AppLocale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: AppLocale = 'en';

export const RTL_LOCALES = new Set<AppLocale>(['ar']);

export function isSupportedLocale(value: unknown): value is AppLocale {
  return (
    typeof value === 'string' &&
    (SUPPORTED_LOCALES as readonly string[]).includes(value)
  );
}

export function normalizeLocale(value: unknown): AppLocale | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const normalized = value.trim().replace('_', '-').toLowerCase();
  if (!normalized) {
    return undefined;
  }

  if (isSupportedLocale(normalized)) {
    return normalized;
  }

  const baseLocale = normalized.split('-')[0];
  return isSupportedLocale(baseLocale) ? baseLocale : undefined;
}

export function resolveLocale(
  ...candidates: Array<unknown>
): AppLocale {
  for (const candidate of candidates) {
    const normalized = normalizeLocale(candidate);
    if (normalized) {
      return normalized;
    }
  }

  return DEFAULT_LOCALE;
}

export function getLocaleDirection(locale: unknown): 'ltr' | 'rtl' {
  const normalized = resolveLocale(locale);
  return RTL_LOCALES.has(normalized) ? 'rtl' : 'ltr';
}

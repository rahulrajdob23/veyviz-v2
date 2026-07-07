export const LOCALES = ['en', 'ar'] as const;

export type AppLocale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: AppLocale = 'en';
export const LOCALE_COOKIE = 'NEXT_LOCALE';
export const LOCALE_HEADER = 'x-app-locale';
export const NEXT_INTL_LOCALE_HEADER = 'x-next-intl-locale';
export const RTL_LOCALES = new Set<AppLocale>(['ar']);

const LOCALE_CLAIM_KEYS = [
  'locale',
  'preferredLocale',
  'preferredLanguage',
  'language',
  'lang',
  'ui_locales',
  'defaultLocale',
  'defaultLanguage',
] as const;

function normalizePathname(pathname: string | null | undefined): string {
  if (!pathname) return '/';

  const trimmed = pathname.trim();
  if (!trimmed) return '/';

  const prefixed = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const withoutTrailing = prefixed.replace(/\/+$/u, '');
  return withoutTrailing || '/';
}

export function normalizeLocale(value: unknown): AppLocale | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.trim().replace(/_/g, '-').toLowerCase();
  if (!normalized) {
    return null;
  }

  const baseLocale = normalized.split('-')[0];
  return (LOCALES as readonly string[]).includes(baseLocale) ? (baseLocale as AppLocale) : null;
}

export function isLocale(value: string | null | undefined): value is AppLocale {
  return normalizeLocale(value) !== null;
}

export function isRtlLocale(locale: string | null | undefined): boolean {
  const normalized = normalizeLocale(locale);
  return normalized ? RTL_LOCALES.has(normalized) : false;
}

export function extractLocaleFromPathname(pathname: string | null | undefined): AppLocale | null {
  const normalized = normalizePathname(pathname);
  const locale = normalized.split('/')[1];
  return normalizeLocale(locale);
}

export function stripLocaleFromPathname(pathname: string | null | undefined): string {
  const normalized = normalizePathname(pathname);
  const locale = extractLocaleFromPathname(normalized);
  if (!locale) return normalized;

  const stripped = normalized.slice(locale.length + 1);
  return stripped || '/';
}

export function localizePathname(pathname: string | null | undefined, locale: AppLocale): string {
  const normalized = stripLocaleFromPathname(pathname);
  return normalized === '/' ? `/${locale}` : `/${locale}${normalized}`;
}

function readCookieValue(name: string): string | null {
  if (typeof document === 'undefined') return null;

  const candidate = document.cookie
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${name}=`));

  return candidate ? candidate.slice(name.length + 1) : null;
}

export function parseAcceptLanguage(acceptLanguage: string | null | undefined): AppLocale | null {
  if (!acceptLanguage) return null;

  return (
    acceptLanguage
      .split(',')
      .map((entry) => {
        const [rawTag, ...params] = entry.trim().split(';');
        const qualityParam = params.find((param) => param.trim().startsWith('q='));
        const quality = qualityParam ? Number.parseFloat(qualityParam.slice(2)) : 1;
        return {
          locale: normalizeLocale(rawTag),
          quality: Number.isFinite(quality) ? quality : 0,
        };
      })
      .filter((entry): entry is { locale: AppLocale; quality: number } => Boolean(entry.locale))
      .sort((left, right) => right.quality - left.quality)[0]?.locale ?? null
  );
}

function extractLocaleCandidates(value: unknown, depth = 0): string[] {
  if (!value || depth > 2) {
    return [];
  }

  if (typeof value === 'string') {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap((entry) => extractLocaleCandidates(entry, depth + 1));
  }

  if (typeof value !== 'object') {
    return [];
  }

  const record = value as Record<string, unknown>;
  const directHints = LOCALE_CLAIM_KEYS.map((key) => record[key]).filter(
    (candidate): candidate is string =>
      typeof candidate === 'string' && candidate.trim().length > 0,
  );

  return [
    ...directHints,
    ...extractLocaleCandidates(record.user, depth + 1),
    ...extractLocaleCandidates(record.profile, depth + 1),
    ...extractLocaleCandidates(record.preferences, depth + 1),
    ...extractLocaleCandidates(record.tenant, depth + 1),
  ];
}

export function resolveLocaleFromClaims(value: unknown): AppLocale | null {
  for (const candidate of extractLocaleCandidates(value)) {
    const locale = normalizeLocale(candidate);
    if (locale) {
      return locale;
    }
  }

  return null;
}

function parseTenantLocaleMap(raw: string | undefined): Map<string, AppLocale> {
  if (!raw) {
    return new Map();
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return new Map();
  }

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    return new Map(
      Object.entries(parsed)
        .map(([tenant, locale]) => [tenant.trim().toLowerCase(), normalizeLocale(locale)] as const)
        .filter(
          (entry): entry is readonly [string, AppLocale] => Boolean(entry[0]) && Boolean(entry[1]),
        ),
    );
  } catch {
    return new Map(
      trimmed
        .split(/[,\n;]/u)
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => {
          const [tenant, locale] = entry
            .split('=')
            .flatMap((part) => part.split(':'))
            .map((part) => part.trim());
          return [tenant?.toLowerCase() ?? '', normalizeLocale(locale)] as const;
        })
        .filter(
          (entry): entry is readonly [string, AppLocale] => Boolean(entry[0]) && Boolean(entry[1]),
        ),
    );
  }
}

export function resolveTenantDefaultLocale(
  tenant: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): AppLocale | null {
  const tenantKey = tenant?.trim().toLowerCase();
  if (tenantKey) {
    const mappedLocale = parseTenantLocaleMap(
      env.NEXT_PUBLIC_TENANT_DEFAULT_LOCALES ?? env.TENANT_DEFAULT_LOCALES,
    ).get(tenantKey);
    if (mappedLocale) {
      return mappedLocale;
    }
  }

  return normalizeLocale(env.NEXT_PUBLIC_TENANT_DEFAULT_LOCALE ?? env.TENANT_DEFAULT_LOCALE);
}

export function getBrowserLocale(): AppLocale {
  if (typeof document !== 'undefined') {
    const htmlLocale = normalizeLocale(document.documentElement.lang);
    if (htmlLocale) {
      return htmlLocale;
    }

    const cookieLocale = normalizeLocale(readCookieValue(LOCALE_COOKIE));
    if (cookieLocale) {
      return cookieLocale;
    }
  }

  return DEFAULT_LOCALE;
}

export function resolveLocalePreference({
  pathname,
  userPreference,
  tenantDefault,
  cookieLocale,
}: {
  pathname?: string | null;
  userPreference?: unknown;
  tenantDefault?: unknown;
  cookieLocale?: string | null;
}): AppLocale {
  const pathLocale = extractLocaleFromPathname(pathname);
  if (pathLocale) return pathLocale;

  const preferredLocale =
    normalizeLocale(userPreference) ?? resolveLocaleFromClaims(userPreference);
  if (preferredLocale) return preferredLocale;

  const tenantLocale = normalizeLocale(tenantDefault) ?? resolveLocaleFromClaims(tenantDefault);
  if (tenantLocale) return tenantLocale;

  const cookieResolved = normalizeLocale(cookieLocale);
  if (cookieResolved) return cookieResolved;

  return DEFAULT_LOCALE;
}

import { existsSync } from 'node:fs';
import { reportAr } from './ar/report';
import { reportEn } from './en/report';

export type ReportLocale = 'en' | 'ar';

export type ReportLocaleContext = {
  locale?: string;
  preferredLanguage?: string;
  language?: string;
  user?: {
    locale?: string;
    preferredLanguage?: string;
    language?: string;
  };
  tenant?: {
    locale?: string;
    preferredLanguage?: string;
    language?: string;
    defaultLocale?: string;
    defaultLanguage?: string;
  };
};

const RTL_LOCALES = new Set<ReportLocale>(['ar']);

function readLocaleHint(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized || undefined;
  }
  return undefined;
}

function resolveLocaleFromValue(value: unknown): ReportLocale | undefined {
  const hint = readLocaleHint(value);
  if (!hint) return undefined;
  if (hint.startsWith('ar')) return 'ar';
  if (hint.startsWith('en')) return 'en';
  return undefined;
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
  const hints = [
    record.locale,
    record.preferredLanguage,
    record.language,
    record.defaultLocale,
    record.defaultLanguage,
    record.lang,
    record.localeCode,
    record.languageCode,
  ]
    .filter((entry): entry is string => typeof entry === 'string')
    .filter(Boolean);

  return [
    ...hints,
    ...extractLocaleCandidates(record.user, depth + 1),
    ...extractLocaleCandidates(record.tenant, depth + 1),
    ...extractLocaleCandidates(record.profile, depth + 1),
    ...extractLocaleCandidates(record.preferences, depth + 1),
  ];
}

export function resolveReportLocale(input?: ReportLocaleContext | string | unknown): ReportLocale {
  for (const candidate of extractLocaleCandidates(input)) {
    const resolved = resolveLocaleFromValue(candidate);
    if (resolved) {
      return resolved;
    }
  }
  return 'en';
}

export function createReportI18n(input?: ReportLocaleContext | string | unknown) {
  const locale = resolveReportLocale(input);
  const localeTag = locale === 'ar' ? 'ar-EG' : 'en-US';
  const strings = locale === 'ar' ? mergeReportStrings(reportEn, reportAr) : reportEn;
  const direction: 'rtl' | 'ltr' = RTL_LOCALES.has(locale) ? 'rtl' : 'ltr';

  return {
    locale,
    strings,
    localeTag,
    direction,
    isRtl: direction === 'rtl',
    formatNumber(value: number, options?: Intl.NumberFormatOptions) {
      return new Intl.NumberFormat(localeTag, options).format(value);
    },
    formatCount(value?: number | null, fallback = '—') {
      if (value === undefined || value === null || Number.isNaN(value)) {
        return fallback;
      }
      return new Intl.NumberFormat(localeTag).format(value);
    },
    formatPercent(value?: number) {
      if (value === undefined || value === null || Number.isNaN(value)) {
        return '—';
      }
      return new Intl.NumberFormat(localeTag, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }).format(value);
    },
    formatDate(iso?: string, timeZone = 'UTC') {
      if (!iso) return '—';
      try {
        return new Date(iso).toLocaleDateString(localeTag, {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          timeZone,
        });
      } catch {
        return iso;
      }
    },
    formatDateTime(iso?: string, timeZone = 'UTC') {
      if (!iso) return '—';
      try {
        return new Intl.DateTimeFormat(localeTag, {
          dateStyle: 'full',
          timeStyle: 'short',
          timeZone,
        }).format(new Date(iso));
      } catch {
        return iso;
      }
    },
    formatTimeRange(fromIso?: string, toIso?: string, timeZone = 'UTC') {
      if (!fromIso || !toIso) {
        return '—';
      }
      try {
        const from = new Date(fromIso);
        const to = new Date(toIso);
        const timeFormat = new Intl.DateTimeFormat(localeTag, {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone,
        });
        return `${timeFormat.format(from)} - ${timeFormat.format(to)}`;
      } catch {
        return '—';
      }
    },
    formatMessage(template: string, values: Record<string, string | number>) {
      return template.replace(/\{(\w+)\}/g, (_, key: string) => {
        const value = values[key];
        return value === undefined || value === null ? '' : String(value);
      });
    },
    formatLabel(value: string) {
      return direction === 'rtl' ? value : value.toUpperCase();
    },
    resolveFontPath() {
      const candidates =
        locale === 'ar'
          ? [
              process.env.REPORT_ARABIC_FONT_PATH,
              process.env.REPORT_FONT_PATH,
              'C:\\Windows\\Fonts\\arial.ttf',
              'C:\\Windows\\Fonts\\arialuni.ttf',
              '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
              '/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf',
            ]
          : [process.env.REPORT_FONT_PATH];
      for (const candidate of candidates) {
        if (candidate && existsSync(candidate)) {
          return candidate;
        }
      }
      return undefined;
    },
  };
}

// Same keys as the English catalogue, any string values: en/ar key drift is a
// compile error while translated text stays free.
type DeepStrings<T> = {
  [K in keyof T]: T[K] extends string ? string : DeepStrings<T[K]>;
};
type ReportStrings = DeepStrings<typeof reportEn>;

function mergeReportStrings(fallback: ReportStrings, localized: ReportStrings): ReportStrings {
  return {
    ...fallback,
    ...localized,
    summary: {
      ...fallback.summary,
      ...localized.summary,
    },
    incidentHistory: {
      ...fallback.incidentHistory,
      ...localized.incidentHistory,
    },
    section: {
      ...fallback.section,
      ...localized.section,
    },
    kpi: {
      ...fallback.kpi,
      ...localized.kpi,
    },
    table: {
      ...fallback.table,
      ...localized.table,
    },
    labels: {
      ...fallback.labels,
      ...localized.labels,
    },
    charts: {
      ...fallback.charts,
      ...localized.charts,
    },
    timeSegments: {
      ...fallback.timeSegments,
      ...localized.timeSegments,
    },
    email: {
      ...fallback.email,
      ...localized.email,
    },
  };
}

import { alertAr } from './ar/alert';
import { alertEn } from './en/alert';

export type AlertLocale = 'en' | 'ar';

export type AlertLocaleContext = {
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
  payload?: {
    locale?: string;
    preferredLanguage?: string;
    language?: string;
  };
};

function readLocaleHint(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized || undefined;
  }
  return undefined;
}

function resolveLocaleFromValue(value: unknown): AlertLocale | undefined {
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
    ...extractLocaleCandidates(record.payload, depth + 1),
    ...extractLocaleCandidates(record.preferredLocale, depth + 1),
  ];
}

export function resolveAlertLocale(
  input?: AlertLocaleContext | string | unknown,
): AlertLocale {
  for (const candidate of extractLocaleCandidates(input)) {
    const resolved = resolveLocaleFromValue(candidate);
    if (resolved) {
      return resolved;
    }
  }
  return 'en';
}

export function createAlertI18n(input?: AlertLocaleContext | string | unknown) {
  const locale = resolveAlertLocale(input);
  const strings = locale === 'ar' ? alertAr : alertEn;
  const localeTag = locale === 'ar' ? 'ar-EG' : 'en-GB';
  const direction = locale === 'ar' ? 'rtl' : 'ltr';

  return {
    locale,
    strings,
    localeTag,
    direction,
    isRtl: direction === 'rtl',
    severityLabel(value?: string) {
      const key = (
        value ?? 'low'
      ).toLowerCase() as keyof typeof strings.severityLabels;
      return strings.severityLabels[key] ?? strings.severityLabels.low;
    },
    formatDateTime(iso?: string, timeZone = 'Asia/Kolkata') {
      if (!iso) return '';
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
    formatMessage(template: string, values: Record<string, string>) {
      return template.replace(
        /\{(\w+)\}/g,
        (_, key: string) => values[key] ?? '',
      );
    },
    formatBodyLine(label: string, value: string) {
      return `${label}: ${value}`;
    },
  };
}

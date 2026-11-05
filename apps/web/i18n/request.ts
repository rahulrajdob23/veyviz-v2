import { cookies, headers } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { DEFAULT_LOCALE, isLocale, LOCALE_COOKIE } from '@/lib/i18n';
import { DASHBOARD_MESSAGES } from '@/i18n/messages/dashboard';
import { DRAWING_MESSAGES } from '@/i18n/messages/drawing';
import { IAM_MESSAGES } from '@/i18n/messages/iam';
import { INVENTORY_MESSAGES } from '@/i18n/messages/inventory';
import { LEGAL_MESSAGES } from '@/i18n/messages/legal';
import { LNPR_MESSAGES } from '@/i18n/messages/lnpr';
import { LIVE_MESSAGES } from '@/i18n/messages/live';
import { PLATFORM_MESSAGES } from '@/i18n/messages/platform';
import { PWA_MESSAGES } from '@/i18n/messages/pwa';
import { REPORTS_MESSAGES } from '@/i18n/messages/reports';
import { ANALYTICS_MESSAGES } from '@/i18n/messages/analytics';
import { SETTINGS_MESSAGES } from '@/i18n/messages/settings';
import { SERVICE_CLIENT_SCOPE_MESSAGES } from '@/i18n/messages/service-client-scope';
import { SERVICE_CLIENT_CSR_MESSAGES } from '@/i18n/messages/service-client-csr';
import { ALERTS_WORKSPACE_MESSAGES } from '@/i18n/messages/alerts-workspace';

const LOCALE_HEADER_NAMES = ['x-app-locale', 'x-locale', 'x-next-intl-locale'] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function deepMergeMessages(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...target };

  for (const [key, value] of Object.entries(source)) {
    const current = result[key];
    if (isPlainObject(current) && isPlainObject(value)) {
      result[key] = deepMergeMessages(current, value);
      continue;
    }
    result[key] = value;
  }

  return result;
}

export default getRequestConfig(async ({ requestLocale }) => {
  const [headerStore, cookieStore] = await Promise.all([headers(), cookies()]);
  const headerLocale = LOCALE_HEADER_NAMES.map((name) => headerStore.get(name)).find(isLocale);
  const cookieLocale = cookieStore.get(LOCALE_COOKIE)?.value;
  const requestedLocale = await requestLocale;
  const locale =
    (isLocale(requestedLocale) ? requestedLocale : undefined) ??
    headerLocale ??
    (isLocale(cookieLocale) ? cookieLocale : undefined) ??
    DEFAULT_LOCALE;

  const baseMessages = (await import(`./messages/${locale}.json`)).default as Record<
    string,
    unknown
  >;
  const messages = [
    SETTINGS_MESSAGES[locale],
    SERVICE_CLIENT_SCOPE_MESSAGES[locale],
    SERVICE_CLIENT_CSR_MESSAGES[locale],
    ALERTS_WORKSPACE_MESSAGES[locale],
    IAM_MESSAGES[locale],
    INVENTORY_MESSAGES[locale],
    LNPR_MESSAGES[locale],
    LIVE_MESSAGES[locale],
    DRAWING_MESSAGES[locale],
    DASHBOARD_MESSAGES[locale],
    PLATFORM_MESSAGES[locale],
    PWA_MESSAGES[locale],
    REPORTS_MESSAGES[locale],
    { analytics: { page: { incidentPeriod: ANALYTICS_MESSAGES[locale].page.incidentPeriod } } },
    LEGAL_MESSAGES[locale],
  ].reduce<Record<string, unknown>>(
    (accumulator, segment) => deepMergeMessages(accumulator, segment as Record<string, unknown>),
    baseMessages,
  );

  return {
    locale,
    messages,
    timeZone: 'Asia/Kolkata',
  };
});

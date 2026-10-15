import './pluralRules';
import { createInstance, type TOptions } from 'i18next';
import { resources, type TranslationNamespace } from './resources';
import type { AppLanguage } from './language';
import { localeNumbering, numberFormatLocale } from './numberFormatting';

export const i18n = createInstance();
void i18n.init({
  resources, lng: 'en', fallbackLng: 'en', supportedLngs: ['en', 'ar'],
  defaultNS: 'common', ns: Object.keys(resources.en), initAsync: false,
  interpolation: { escapeValue: false }, returnNull: false,
});
let activeLocale = 'en-US';
i18n.services.formatter?.add('number', (value, language, options) => {
  const locale = numberFormatLocale(language, activeLocale);
  return new Intl.NumberFormat(locale, { ...localeNumbering(locale), ...options }).format(value);
});
export function getAppLocale(): string { return activeLocale; }
export function getAppLanguage(): AppLanguage { return i18n.language === 'ar' ? 'ar' : 'en'; }
export async function changeAppLanguage(language: AppLanguage, locale: string) {
  activeLocale = locale;
  await i18n.changeLanguage(language);
}

// Projections call this at execution time; never freeze a translated value at module load.
export function t(key: string, options: TOptions = {}, namespace?: TranslationNamespace): string {
  return String(i18n.t(key, { ...options, ...(namespace ? { ns: namespace } : {}) }));
}

export function isolateData(value: string): string { return `\u2068${value}\u2069`; }

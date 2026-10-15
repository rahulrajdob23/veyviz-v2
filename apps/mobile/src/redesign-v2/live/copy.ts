import { getAppLanguage, isolateData, t } from '../i18n/translate';

/** Translation is resolved when called, never when a module is loaded. */
export const liveText = (key: string, options?: Record<string, unknown>): string =>
  t(key, options, 'live');

export const liveData = (value: string): string =>
  getAppLanguage() === 'ar' ? isolateData(value) : value;

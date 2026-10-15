export type AppLanguage = 'en' | 'ar';
export type LanguageSelection = 'system' | AppLanguage;

export const LANGUAGE_SELECTION_KEY = 'veyviz.mobile.language.v1';
export const DIRECTION_RESTART_KEY = 'veyviz.mobile.language.restart.v1';

export function readSelection(value: string | null): LanguageSelection {
  return value === 'en' || value === 'ar' ? value : 'system';
}

export function selectionForNativeSync(stored: LanguageSelection, native: LanguageSelection, synced: boolean): LanguageSelection {
  // Migrate legacy explicit choices once; afterwards an OS-cleared override means System.
  return !synced && native === 'system' && stored !== 'system' ? stored : native;
}

export function nativeLocaleAgrees(snapshot: { selection: LanguageSelection; languageTag: string; isRTL: boolean }, resolved: ReturnType<typeof resolveLanguage>): boolean {
  const effective = snapshot.languageTag.toLowerCase().split(/[-_]/)[0];
  if (effective === 'en' || effective === 'ar') return effective === resolved.language && snapshot.isRTL === resolved.isRTL;
  // Android System retains the real device locale; supported resources fall back to English.
  return snapshot.selection === 'system' && resolved.language === 'en';
}

export function resolveLanguage(selection: LanguageSelection, deviceLocale?: string | null) {
  let deviceTag: string | undefined;
  try { if (deviceLocale) deviceTag = Intl.getCanonicalLocales(deviceLocale.replace(/_/g, '-'))[0]; } catch { /* An unreadable device locale uses the supported fallback. */ }
  const deviceLanguage = deviceTag?.split('-')[0];
  const language: AppLanguage = selection === 'system' ? (deviceLanguage === 'ar' ? 'ar' : 'en') : selection;
  const locale = deviceLanguage === language && deviceTag
    ? deviceTag : language === 'ar' ? 'ar' : 'en-US';
  return { language, locale, isRTL: language === 'ar' };
}

type PreferenceStore = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

export async function withDeadline<T>(operation: Promise<T>, milliseconds = 2_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Language preference timed out')), milliseconds); }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function readStoredSelection(store: Pick<PreferenceStore, 'getItem'>) {
  try {
    const stored = await withDeadline(store.getItem(LANGUAGE_SELECTION_KEY));
    const failed = stored !== null && !['system', 'en', 'ar'].includes(stored);
    return { selection: readSelection(stored), failed };
  } catch { return { selection: 'system' as LanguageSelection, failed: true }; }
}

// The marker survives JS reloads: a platform that cannot change direction gets one attempt.
export async function applyNativeDirection({
  isRTL, nativeRTL, store, configure, reload, activityRecreationExpected = false, nativeLocaleMatches = true, requiresReload = false,
}: {
  isRTL: boolean;
  nativeRTL: boolean;
  store: PreferenceStore;
  configure: (rtl: boolean) => void;
  reload: () => Promise<void>;
  activityRecreationExpected?: boolean;
  nativeLocaleMatches?: boolean;
  requiresReload?: boolean;
}): Promise<boolean> {
  configure(isRTL);
  if (activityRecreationExpected) {
    await withDeadline(store.setItem(DIRECTION_RESTART_KEY, isRTL ? 'rtl' : 'ltr'));
    return true;
  }
  if (nativeRTL === isRTL && nativeLocaleMatches && !requiresReload) {
    // A stale marker cannot cause a reload while the native direction already matches.
    await withDeadline(store.removeItem(DIRECTION_RESTART_KEY)).catch(() => undefined);
    return false;
  }
  const target = isRTL ? 'rtl' : 'ltr';
  if (await withDeadline(store.getItem(DIRECTION_RESTART_KEY)) === target) return true;
  await withDeadline(store.setItem(DIRECTION_RESTART_KEY, target));
  try { await withDeadline(reload()); } catch { return true; }
  // A successful native reload replaces this process. If it returns, keep the reopen hint.
  return true;
}

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, AppState, I18nManager, Platform, Pressable, Text, View } from 'react-native';
import { getLocales } from 'expo-localization';
import { reloadAppAsync } from 'expo';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { applyNativeDirection, DIRECTION_RESTART_KEY, LANGUAGE_SELECTION_KEY, nativeLocaleAgrees, readStoredSelection, resolveLanguage, selectionForNativeSync, withDeadline, type LanguageSelection } from './language';
import { getNativeApplicationLocale, setNativeApplicationLocale, restartNativeApplicationLocale, NATIVE_LOCALE_SYNC_KEY } from './nativeLocale';
import { captureLocaleSession } from './localeSession';
import { changeAppLanguage, getAppLocale, i18n, t } from './instance';
import * as common from './catalogs/common';
import { SplashScreen } from '../auth/SplashScreen';

const deviceLocale = () => {
  try { return getLocales()[0]?.languageTag; } catch { return undefined; }
};
type LanguageContextValue = ReturnType<typeof resolveLanguage> & {
  selection: LanguageSelection;
  setSelection: (next: LanguageSelection) => Promise<void>;
  ready: boolean;
  pendingRestart: boolean;
};
const initial = resolveLanguage('system', deviceLocale());
const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [value, setValue] = useState({ ...initial, selection: 'system' as LanguageSelection, ready: false, pendingRestart: false, contentMounted: false, recovery: null as 'native' | 'restart' | null });
  const [storageWarning, setStorageWarning] = useState<'device' | 'native' | null>(null);
  const busy = useRef(false);
  const restartHandoff = useRef(false);
  const initialized = useRef(false);
  const bootReconciled = useRef(false);
  const foregroundQueued = useRef(false);
  const selectionRequest = useRef(0);
  const selected = useRef<LanguageSelection>('system');
  const pendingSelection = useRef<LanguageSelection | null>(null);
  const lastResolved = useRef(initial);
  const queue = useRef(Promise.resolve());
  const enqueue = useCallback((work: () => Promise<void>) => {
    const operation = queue.current.then(async () => {
      if (restartHandoff.current) return;
      busy.current = true;
      try { await work(); } finally { busy.current = false; }
    });
    queue.current = operation.catch(() => undefined);
    return operation;
  }, []);
  const apply = useCallback(async (requested?: LanguageSelection, bootstrap = false) => {
    if (restartHandoff.current) return;
    let selection = requested ?? selected.current;
    let resolved = lastResolved.current;
    // Hide mounted content before changing its translator; native layout must agree before interaction resumes.
    setValue((previous) => ({ ...previous, ready: false, pendingRestart: false, recovery: null }));
    let pendingRestart = false;
    let recovery: 'native' | 'restart' | null = null;
    try {
      const stored = bootstrap ? await readStoredSelection(AsyncStorage) : null;
      let native = await getNativeApplicationLocale();
      let activityRecreationExpected = false;
      let requiresReload = false;
      if (Platform.OS === 'android' && !native) throw new Error('Native app language unavailable');
      if (native) {
        let synced = true;
        if (bootstrap) {
          try { synced = await withDeadline(AsyncStorage.getItem(NATIVE_LOCALE_SYNC_KEY)) === '1'; }
          catch { setStorageWarning('native'); }
        }
        selection = requested ?? (bootstrap && stored
          ? selectionForNativeSync(stored.selection, native.selection, synced || stored.failed || native.localeOverride !== '')
          : native.selection);
        if (stored?.failed) setStorageWarning('native');
        const changing = native.selection !== selection || (requested === 'system' && native.localeOverride !== '');
        // System's pre-recreation direction must come from the device, not the old app override.
        const systemTag = native.systemLanguageTag;
        resolved = resolveLanguage(selection, selection === 'system' ? systemTag ?? native.languageTag : native.languageTag);
        if (changing) {
          pendingSelection.current = selection;
          await withDeadline(AsyncStorage.setItem(LANGUAGE_SELECTION_KEY, selection));
          await withDeadline(AsyncStorage.setItem(NATIVE_LOCALE_SYNC_KEY, '1'));
          I18nManager.allowRTL(resolved.isRTL);
          I18nManager.forceRTL(resolved.isRTL);
          const session = requested ? await captureLocaleSession() : null;
          const changed = session ? await setNativeApplicationLocale(selection, session) : await setNativeApplicationLocale(selection);
          if (!changed || changed.selection !== selection) throw new Error('Native app language did not accept the selection');
          activityRecreationExpected = changed.activityRecreationExpected;
          requiresReload = changed.requiresReload;
          native = changed;
          if (activityRecreationExpected) {
            restartHandoff.current = true;
            await withDeadline(AsyncStorage.setItem(DIRECTION_RESTART_KEY, resolved.isRTL ? 'rtl' : 'ltr'));
            return;
          }
          // A setter can report the old Activity resources; read the effective locale again after clearing System.
          if (!activityRecreationExpected) native = await getNativeApplicationLocale() ?? changed;
          pendingSelection.current = null;
        }
        // Full regional overrides are never replaced just because the picker stores their base language.
        resolved = resolveLanguage(selection, activityRecreationExpected && selection === 'system' ? native.systemLanguageTag : native.languageTag);
        try {
          await withDeadline(AsyncStorage.setItem(LANGUAGE_SELECTION_KEY, selection));
          await withDeadline(AsyncStorage.setItem(NATIVE_LOCALE_SYNC_KEY, '1'));
        } catch { setStorageWarning('native'); }
        setValue((previous) => ({ ...previous, ...resolved, selection, ready: false }));
        await withDeadline(changeAppLanguage(resolved.language, resolved.locale));
        const direction = await applyNativeDirection({
          isRTL: resolved.isRTL, nativeRTL: I18nManager.isRTL, store: AsyncStorage,
          configure: (rtl) => { I18nManager.allowRTL(rtl); I18nManager.forceRTL(rtl); },
          reload: async () => {
            const session = requested ? await captureLocaleSession() : null;
            return session ? restartNativeApplicationLocale(selection, session) : restartNativeApplicationLocale();
          }, activityRecreationExpected, requiresReload,
          onReloadRequested: () => { restartHandoff.current = true; },
          nativeLocaleMatches: nativeLocaleAgrees(native, resolved),
        });
        if (direction === 'admitted' || direction === 'uncertain') return;
        restartHandoff.current = false; // Only a definite rejection can resume this old runtime.
        pendingRestart = direction !== 'ready';
        if (direction === 'rejected') recovery = 'native';
      } else {
        selection = requested ?? stored?.selection ?? selected.current;
        resolved = resolveLanguage(selection, deviceLocale());
        if (stored?.failed) setStorageWarning('device');
        setValue((previous) => ({ ...previous, ...resolved, selection, ready: false }));
        await withDeadline(changeAppLanguage(resolved.language, resolved.locale));
        if (Platform.OS !== 'web') {
          const direction = await applyNativeDirection({
            isRTL: resolved.isRTL, nativeRTL: I18nManager.isRTL, store: AsyncStorage,
            configure: (rtl) => { I18nManager.allowRTL(rtl); I18nManager.forceRTL(rtl); }, reload: () => reloadAppAsync(),
            onReloadRequested: () => { restartHandoff.current = true; },
          });
          if (direction === 'admitted' || direction === 'uncertain') return;
          restartHandoff.current = false;
          pendingRestart = direction !== 'ready';
          if (direction === 'rejected') recovery = 'native';
        }
      }
      recovery = pendingRestart ? recovery ?? 'restart' : null;
      pendingSelection.current = null;
      bootReconciled.current = true;
    } catch {
      if (restartHandoff.current) return;
      pendingRestart = true; recovery = 'native';
    }
    selected.current = selection;
    lastResolved.current = resolved;
    setValue((previous) => ({ ...resolved, selection, ready: true, pendingRestart, recovery, contentMounted: previous.contentMounted || !pendingRestart }));
  }, []);

  useEffect(() => {
    let mounted = true;
    void enqueue(async () => {
      if (!mounted) return;
      await apply(undefined, true);
      initialized.current = true;
    });
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !restartHandoff.current && initialized.current && !busy.current && !foregroundQueued.current) {
        foregroundQueued.current = true;
        void enqueue(async () => {
          try {
            // Android Settings can change an explicit override while the app is backgrounded.
            if (Platform.OS === 'android' || selected.current === 'system') await apply();
          } finally { foregroundQueued.current = false; }
        });
      }
    });
    return () => { mounted = false; subscription.remove(); };
  }, [apply, enqueue]);

  const setSelection = useCallback(async (next: LanguageSelection) => {
    if (restartHandoff.current) return;
    const request = ++selectionRequest.current;
    await enqueue(async () => {
      if (request !== selectionRequest.current) return;
      try {
        // This key contains a UI preference only. Sign-out/session storage never touches it.
        await withDeadline(AsyncStorage.setItem(LANGUAGE_SELECTION_KEY, next));
      } catch {
        Alert.alert(t('languageSaveFailed'));
        return;
      }
      if (request !== selectionRequest.current) return;
      pendingSelection.current = next;
      setStorageWarning(null);
      await apply(next);
    });
  }, [apply, enqueue]);
  const context = useMemo(() => ({ ...value, setSelection }), [value, setSelection]);
  const blocked = !value.ready || value.pendingRestart;
  const copy = common[value.language];
  const textStyle = { color: '#111827', fontSize: 17, textAlign: value.isRTL ? 'right' as const : 'left' as const, writingDirection: value.isRTL ? 'rtl' as const : 'ltr' as const };
  return React.createElement(I18nextProvider, { i18n }, React.createElement(LanguageContext.Provider, { value: context },
    React.createElement(View, { style: { flex: 1 } },
      storageWarning ? React.createElement(Text, { accessibilityRole: 'alert', style: { ...textStyle, fontSize: 14, padding: 12, backgroundColor: '#FEF3C7' } }, storageWarning === 'native' ? copy.nativePreferenceWarning : copy.languageReadFailed) : null,
      React.createElement(View, {
        style: blocked ? { display: 'none' } : { flex: 1 }, pointerEvents: blocked ? 'none' : 'auto',
        accessibilityElementsHidden: blocked, importantForAccessibility: blocked ? 'no-hide-descendants' : 'auto',
      }, value.contentMounted ? children : null),
      value.pendingRestart ? React.createElement(View, { accessibilityLiveRegion: 'polite', style: { flex: 1, justifyContent: 'center', padding: 24, gap: 16, backgroundColor: '#FFFFFF' } },
        React.createElement(Text, { accessibilityRole: 'header', style: { ...textStyle, fontWeight: '700' } }, value.recovery === 'native' ? copy.nativeLanguageTitle : copy.restartTitle),
        React.createElement(Text, { style: textStyle }, value.recovery === 'native' ? copy.nativeLanguageBody : copy.restartBody),
        value.recovery === 'native' ? React.createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: copy.tryAgain, onPress: () => { void enqueue(() => apply(pendingSelection.current ?? undefined, !bootReconciled.current && pendingSelection.current === null)); }, style: { minHeight: 48, padding: 12, borderWidth: 1, borderColor: '#111827', borderRadius: 8 } }, React.createElement(Text, { style: textStyle }, copy.tryAgain)) : null,
      ) : blocked ? React.createElement(SplashScreen, { language: value.language }) : null,
    )));
}

export function useAppLanguage(): LanguageContextValue {
  const context = useContext(LanguageContext);
  const { i18n: current } = useTranslation();
  // Standalone previews/tests still reflect the active translator without starting persistence/reload effects.
  return context ?? {
    ...resolveLanguage(current.language === 'ar' ? 'ar' : 'en', getAppLocale()),
    selection: 'system', setSelection: async () => undefined, ready: true, pendingRestart: false,
  };
}

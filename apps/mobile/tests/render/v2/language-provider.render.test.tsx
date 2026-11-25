import React, { useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, I18nManager, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { getLocales } from 'expo-localization';
import { reloadAppAsync } from 'expo';
import { LanguageProvider, useAppLanguage } from '../../../src/redesign-v2/i18n/LanguageProvider';
import { DIRECTION_RESTART_KEY, LANGUAGE_SELECTION_KEY } from '../../../src/redesign-v2/i18n/language';
import { registerLocaleSessionSource } from '../../../src/redesign-v2/i18n/localeSession';
import { getNativeApplicationLocale, setNativeApplicationLocale, restartNativeApplicationLocale, NATIVE_LOCALE_SYNC_KEY, type NativeApplicationLocale } from '../../../src/redesign-v2/i18n/nativeLocale';

import { ar as arabicCopy } from '../../../src/redesign-v2/i18n/catalogs/common';
import { ar as arabicAuth } from '../../../src/redesign-v2/i18n/catalogs/auth';

const mockPreferences = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockPreferences.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => { mockPreferences.set(key, value); }),
    removeItem: jest.fn(async (key: string) => { mockPreferences.delete(key); }),
  },
}));
jest.mock('expo-localization', () => ({ getLocales: jest.fn(() => [{ languageTag: 'en-US' }]) }));
jest.mock('../../../src/redesign-v2/i18n/nativeLocale', () => ({
  NATIVE_LOCALE_SYNC_KEY: 'veyviz.mobile.language.nativeSynced.v1',
  getNativeApplicationLocale: jest.fn(), setNativeApplicationLocale: jest.fn(), restartNativeApplicationLocale: jest.fn(),
}));

let nativeLocale: NativeApplicationLocale;
const originalPlatform = Platform.OS;

let mounts = 0;
let requestSelection: ReturnType<typeof useAppLanguage>['setSelection'] = async () => undefined;
function SessionContent() {
  const { language, locale, selection, setSelection } = useAppLanguage();
  requestSelection = setSelection;
  useEffect(() => { mounts++; }, []);
  return <View testID="session-content">
    <Text>encrypted-session-retained</Text>
    <Text>{`${language}/${selection}`}</Text>
    <Text>{locale}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="Choose Arabic" onPress={() => { void setSelection('ar'); }}><Text>Arabic</Text></Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="Choose English" onPress={() => { void setSelection('en'); }}><Text>English</Text></Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="Choose system" onPress={() => { void setSelection('system'); }}><Text>System</Text></Pressable>
  </View>;
}
const mount = () => render(<LanguageProvider><SessionContent /></LanguageProvider>);

it.each([true, false])('offers the signed-in Settings → Arabic handoff before native recreation or reload (%s)', async (recreate) => {
  const unregister = registerLocaleSessionSource(async () => 'in-memory-test-session');
  const view = mount();
  try {
    await view.findByText('en/system');
    (setNativeApplicationLocale as jest.Mock).mockResolvedValueOnce({
      ...nativeLocale, selection: 'ar', localeOverride: 'ar', languageTag: 'ar', isRTL: true,
      changed: true, activityRecreationExpected: recreate, requiresReload: !recreate,
    });
    (restartNativeApplicationLocale as jest.Mock).mockResolvedValue('admitted');
    await act(async () => { await requestSelection('ar'); });
    expect(setNativeApplicationLocale).toHaveBeenCalledWith('ar', 'in-memory-test-session');
    if (recreate) expect(restartNativeApplicationLocale).not.toHaveBeenCalled();
    else expect(restartNativeApplicationLocale).toHaveBeenCalledWith('ar', 'in-memory-test-session');
    expect([...mockPreferences.values()]).not.toContain('in-memory-test-session');
  } finally { unregister(); view.unmount(); }
});

it('uses the centered Veyviz loader while waiting for the initial locale', async () => {
  let finishRead!: (value: string | null) => void;
  (AsyncStorage.getItem as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
  const view = mount();
  await act(async () => { await Promise.resolve(); });
  const loader = view.getByTestId('startup-progress');
  expect(StyleSheet.flatten(loader.props.style)).toMatchObject({ alignItems: 'center', justifyContent: 'center' });
  expect(within(loader).getByLabelText('Veyviz')).toBeTruthy();
  expect(within(loader).getByText('Starting Veyviz')).toBeTruthy();
  expect(view.queryByText('Loading')).toBeNull();
  expect(view.queryByTestId('session-content')).toBeNull();

  await act(async () => { finishRead(null); });

  expect(await view.findByText('en/system')).toBeTruthy();
  expect(view.queryByTestId('startup-progress')).toBeNull();
});

beforeEach(() => {
  mockPreferences.clear();
  nativeLocale = { selection: 'system', localeOverride: '', languageTag: 'en-US', systemLanguageTag: 'en-US', isRTL: false };
  mounts = 0;
  jest.clearAllMocks();
  (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) => mockPreferences.get(key) ?? null);
  (AsyncStorage.setItem as jest.Mock).mockImplementation(async (key: string, value: string) => { mockPreferences.set(key, value); });
  (AsyncStorage.removeItem as jest.Mock).mockImplementation(async (key: string) => { mockPreferences.delete(key); });
  (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: 'en-US' }]);
  (restartNativeApplicationLocale as jest.Mock).mockResolvedValue('rejected');
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  (getNativeApplicationLocale as jest.Mock).mockImplementation(async () => ({ ...nativeLocale }));
  (setNativeApplicationLocale as jest.Mock).mockImplementation(async (selection) => {
    nativeLocale = { ...nativeLocale, selection, localeOverride: selection === 'system' ? '' : selection, languageTag: selection === 'system' ? nativeLocale.systemLanguageTag : selection, isRTL: selection === 'ar' || (selection === 'system' && nativeLocale.systemLanguageTag.startsWith('ar')) };
    return { ...nativeLocale, changed: true, requiresReload: true, activityRecreationExpected: false };
  });
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, writable: true, value: false });
  jest.spyOn(I18nManager, 'allowRTL').mockImplementation(() => {});
  jest.spyOn(I18nManager, 'forceRTL').mockImplementation(() => {});
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatform }); });

it('keeps explicit English LTR on an Arabic device without touching encrypted-session storage', async () => {
  (getLocales as jest.Mock).mockReturnValue([{ languageTag: 'ar-EG' }]);
  nativeLocale = { selection: 'en', localeOverride: 'en-GB', languageTag: 'en-GB', systemLanguageTag: 'ar-EG', isRTL: false };
  mockPreferences.set(LANGUAGE_SELECTION_KEY, 'en');
  mockPreferences.set('encrypted-session', 'opaque-session-reference');
  const view = mount();
  await view.findByText('en/en');
  expect(I18nManager.allowRTL).toHaveBeenCalledWith(false);
  expect(I18nManager.forceRTL).toHaveBeenCalledWith(false);
  expect(restartNativeApplicationLocale).not.toHaveBeenCalled();
  expect(setNativeApplicationLocale).not.toHaveBeenCalled();
  expect(view.getByText('en-GB')).toBeTruthy();
  expect(mockPreferences.get('encrypted-session')).toBe('opaque-session-reference');
});

it('a definite pre-admission rejection offers an explicit retry while retaining the mounted session tree', async () => {
  const view = mount();
  await view.findByText('en/system');
  fireEvent.press(view.getByRole('button', { name: 'Choose Arabic' }));
  await view.findByText(arabicCopy.nativeLanguageTitle);
  expect(view.queryByRole('button', { name: 'Choose Arabic' })).toBeNull();
  expect(view.queryByText('encrypted-session-retained')).toBeNull();
  expect(view.getByTestId('session-content', { includeHiddenElements: true })).toBeTruthy();
  expect(mounts).toBe(1);
  expect(mockPreferences.get(LANGUAGE_SELECTION_KEY)).toBe('ar');
  expect(mockPreferences.has(DIRECTION_RESTART_KEY)).toBe(false);
  expect(restartNativeApplicationLocale).toHaveBeenCalledTimes(1);
  (restartNativeApplicationLocale as jest.Mock).mockResolvedValueOnce('admitted');
  fireEvent.press(view.getByRole('button', { name: arabicCopy.tryAgain }));
  await waitFor(() => expect(restartNativeApplicationLocale).toHaveBeenCalledTimes(2));
  expect(mockPreferences.get(DIRECTION_RESTART_KEY)).toBe('rtl');
  expect(view.queryByText(arabicCopy.nativeLanguageTitle)).toBeNull();
  expect(view.queryByText(arabicCopy.restartTitle)).toBeNull();
  expect(view.getByLabelText(arabicAuth.starting)).toBeTruthy();
});

it('a hanging saved preference read reaches an explicit device-language fallback with no late override', async () => {
  jest.useFakeTimers();
  let finish!: (value: string) => void;
  (AsyncStorage.getItem as jest.Mock).mockImplementationOnce(() => new Promise<string>((resolve) => { finish = resolve; }));
  const view = mount();
  await act(async () => { await Promise.resolve(); });
  expect(view.queryByText('encrypted-session-retained')).toBeNull();
  await act(async () => { jest.advanceTimersByTime(2_001); });
  expect(view.getByText('en/system')).toBeTruthy();
  expect(view.getByText('Your saved language preference could not be synchronized. Android’s app language is in use.')).toBeTruthy();
  await act(async () => { finish('ar'); });
  expect(view.getByText('en/system')).toBeTruthy();
  expect(restartNativeApplicationLocale).not.toHaveBeenCalled();
});

it('device locale errors fall back to English and a native direction failure shows blocking recovery', async () => {
  (getLocales as jest.Mock).mockImplementation(() => { throw new Error('Device locales unavailable'); });
  (I18nManager.allowRTL as jest.Mock).mockImplementation(() => { throw new Error('Native configuration unavailable'); });
  const view = mount();
  await view.findByText('Could not apply the app language');
  expect(view.queryByText('encrypted-session-retained')).toBeNull();
  expect(restartNativeApplicationLocale).not.toHaveBeenCalled();
});

it('foreground events cannot overlap initial preference resolution or overwrite a queued explicit pick', async () => {
  let onState!: (state: string) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    onState = listener;
    return { remove: jest.fn() };
  });
  let finishRead!: (value: string | null) => void;
  (AsyncStorage.getItem as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
  const view = mount();
  await act(async () => { await Promise.resolve(); });
  act(() => { onState('active'); onState('active'); });
  expect((AsyncStorage.getItem as jest.Mock).mock.calls.filter(([key]) => key === LANGUAGE_SELECTION_KEY)).toHaveLength(1);
  await act(async () => { finishRead(null); });
  await view.findByText('en/system');
  let finishWrite!: () => void;
  (AsyncStorage.setItem as jest.Mock).mockImplementationOnce((key: string, value: string) => new Promise<void>((resolve) => {
    finishWrite = () => { mockPreferences.set(key, value); resolve(); };
  }));
  fireEvent.press(view.getByRole('button', { name: 'Choose Arabic' }));
  await act(async () => { await Promise.resolve(); });
  act(() => { onState('active'); onState('active'); });
  expect((AsyncStorage.getItem as jest.Mock).mock.calls.filter(([key]) => key === LANGUAGE_SELECTION_KEY)).toHaveLength(1);
  await act(async () => { finishWrite(); });
  await waitFor(() => expect(mockPreferences.get(LANGUAGE_SELECTION_KEY)).toBe('ar'));
  await view.findByText(arabicCopy.nativeLanguageTitle);
  expect(restartNativeApplicationLocale).toHaveBeenCalledTimes(1);
});

it('migrates a legacy explicit choice once, while an OS-cleared override after sync wins over old AsyncStorage', async () => {
  mockPreferences.set(LANGUAGE_SELECTION_KEY, 'ar');
  const legacy = mount();
  await legacy.findByText(arabicCopy.nativeLanguageTitle);
  expect(setNativeApplicationLocale).toHaveBeenCalledWith('ar');
  expect(mockPreferences.get(NATIVE_LOCALE_SYNC_KEY)).toBe('1');
  legacy.unmount();
  nativeLocale = { selection: 'system', localeOverride: '', languageTag: 'en-US', systemLanguageTag: 'en-US', isRTL: false };
  (setNativeApplicationLocale as jest.Mock).mockClear();
  const clearedByOS = mount();
  await clearedByOS.findByText('en/system');
  expect(mockPreferences.get(LANGUAGE_SELECTION_KEY)).toBe('system');
  expect(setNativeApplicationLocale).not.toHaveBeenCalled();
});

it('persistently blocks before an Activity recreation and never starts a concurrent Expo reload', async () => {
  const view = mount();
  await view.findByText('en/system');
  (setNativeApplicationLocale as jest.Mock).mockImplementationOnce(async (selection) => {
    expect(mockPreferences.get(LANGUAGE_SELECTION_KEY)).toBe('ar');
    expect(mockPreferences.get(NATIVE_LOCALE_SYNC_KEY)).toBe('1');
    expect(I18nManager.allowRTL).toHaveBeenLastCalledWith(true);
    expect(I18nManager.forceRTL).toHaveBeenLastCalledWith(true);
    nativeLocale = { ...nativeLocale, selection, localeOverride: 'ar' };
    return { ...nativeLocale, changed: true, requiresReload: false, activityRecreationExpected: true };
  });
  fireEvent.press(view.getByRole('button', { name: 'Choose Arabic' }));
  await waitFor(() => expect(mockPreferences.get(DIRECTION_RESTART_KEY)).toBe('rtl'));
  expect(view.queryByText(arabicCopy.restartTitle)).toBeNull();
  expect(restartNativeApplicationLocale).not.toHaveBeenCalled();
  expect(mockPreferences.get(DIRECTION_RESTART_KEY)).toBe('rtl');
  expect(view.queryByText('encrypted-session-retained')).toBeNull();
  expect(mounts).toBe(1);
});

it('clearing System configures the real device direction before native recreation and never reuses the old Arabic tag', async () => {
  nativeLocale = { selection: 'ar', localeOverride: 'ar-EG', languageTag: 'ar-EG', systemLanguageTag: 'en-GB', isRTL: true };
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, writable: true, value: true });
  mockPreferences.set(LANGUAGE_SELECTION_KEY, 'ar');
  mockPreferences.set(NATIVE_LOCALE_SYNC_KEY, '1');
  const view = mount();
  await view.findByText('ar/ar');
  (setNativeApplicationLocale as jest.Mock).mockImplementationOnce(async (selection) => {
    expect(selection).toBe('system');
    expect(I18nManager.forceRTL).toHaveBeenLastCalledWith(false);
    expect(I18nManager.allowRTL).toHaveBeenLastCalledWith(false);
    nativeLocale = { ...nativeLocale, selection, localeOverride: '' };
    return { ...nativeLocale, changed: true, requiresReload: false, activityRecreationExpected: true };
  });
  fireEvent.press(view.getByRole('button', { name: 'Choose system' }));
  await waitFor(() => expect(mockPreferences.get(DIRECTION_RESTART_KEY)).toBe('ltr'));
  expect(view.queryByText('Reopen Veyviz')).toBeNull();
  expect(I18nManager.forceRTL).toHaveBeenLastCalledWith(false);
  expect(mockPreferences.get(LANGUAGE_SELECTION_KEY)).toBe('system');
  expect(restartNativeApplicationLocale).not.toHaveBeenCalled();
});

it('a fresh effective native locale after System clear controls translated copy and locale', async () => {
  nativeLocale = { selection: 'ar', localeOverride: 'ar', languageTag: 'ar-EG', systemLanguageTag: 'en-GB', isRTL: true };
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, writable: true, value: true });
  mockPreferences.set(NATIVE_LOCALE_SYNC_KEY, '1');
  const view = mount();
  await view.findByText('ar/ar');
  (setNativeApplicationLocale as jest.Mock).mockImplementationOnce(async (selection) => {
    nativeLocale = { ...nativeLocale, selection, localeOverride: '', languageTag: 'en-GB', isRTL: false };
    Object.defineProperty(I18nManager, 'isRTL', { configurable: true, writable: true, value: false });
    return { ...nativeLocale, changed: true, requiresReload: false, activityRecreationExpected: false };
  });
  fireEvent.press(view.getByRole('button', { name: 'Choose system' }));
  await view.findByText('en/system');
  expect(view.getByText('en-GB')).toBeTruthy();
  expect(restartNativeApplicationLocale).not.toHaveBeenCalled();
  expect(mounts).toBe(1);
});

it('OS per-app Settings changes are reconciled on resume even when an explicit language was selected', async () => {
  let onState!: (state: string) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => { onState = listener; return { remove: jest.fn() }; });
  nativeLocale = { selection: 'en', localeOverride: 'en-GB', languageTag: 'en-GB', systemLanguageTag: 'en-US', isRTL: false };
  const view = mount();
  await view.findByText('en/en');
  nativeLocale = { selection: 'system', localeOverride: '', languageTag: 'ar-EG', systemLanguageTag: 'ar-EG', isRTL: true };
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, writable: true, value: true });
  await act(async () => { onState('active'); onState('active'); });
  await view.findByText('ar/system');
  expect(mockPreferences.get(LANGUAGE_SELECTION_KEY)).toBe('system');
  expect(setNativeApplicationLocale).not.toHaveBeenCalled();
  expect(mounts).toBe(1);
});

it('a missing Android native snapshot blocks auth and offers a retry rather than accepting a source-only locale', async () => {
  (getNativeApplicationLocale as jest.Mock).mockResolvedValueOnce(null);
  const view = mount();
  await view.findByText('Could not apply the app language');
  expect(view.queryByText('encrypted-session-retained')).toBeNull();
  expect(mounts).toBe(0);
  expect(restartNativeApplicationLocale).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('button', { name: 'Try again' }));
  await view.findByText('en/system');
});

it('an explicit native Arabic selection with stale English Activity resources never mounts authenticated content', async () => {
  nativeLocale = { selection: 'ar', localeOverride: 'ar', languageTag: 'en-US', systemLanguageTag: 'en-US', isRTL: false };
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, writable: true, value: true });
  const view = mount();
  await view.findByText(arabicCopy.nativeLanguageTitle);
  expect(mounts).toBe(0);
  expect(view.queryByText('encrypted-session-retained')).toBeNull();
  expect(setNativeApplicationLocale).not.toHaveBeenCalled();
  expect(restartNativeApplicationLocale).toHaveBeenCalledTimes(1);
});

it('a successful same-language pick leaves no stale request that can overwrite a later OS choice during recovery', async () => {
  let onState!: (state: string) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => { onState = listener; return { remove: jest.fn() }; });
  nativeLocale = { selection: 'en', localeOverride: 'en-GB', languageTag: 'en-GB', systemLanguageTag: 'en-US', isRTL: false };
  const view = mount();
  await view.findByText('en/en');
  fireEvent.press(view.getByRole('button', { name: 'Choose English' }));
  await waitFor(() => expect(getNativeApplicationLocale).toHaveBeenCalledTimes(2));
  await view.findByRole('button', { name: 'Choose English' });
  nativeLocale = { selection: 'ar', localeOverride: 'ar-EG', languageTag: 'ar-EG', systemLanguageTag: 'en-US', isRTL: true };
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, writable: true, value: true });
  (getNativeApplicationLocale as jest.Mock).mockRejectedValueOnce(new Error('Temporary native read failure'));
  await act(async () => { onState('active'); });
  await view.findByText('Could not apply the app language');
  fireEvent.press(view.getByRole('button', { name: 'Try again' }));
  await view.findByText('ar/ar');
  expect(setNativeApplicationLocale).not.toHaveBeenCalled();
  expect(mockPreferences.get(LANGUAGE_SELECTION_KEY)).toBe('ar');
});

it('an admitted SDK reload leaves the old provider unchanged and suppresses stale picks and foreground applies until fresh bootstrap', async () => {
  let onState!: (state: string) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => { onState = listener; return { remove: jest.fn() }; });
  mockPreferences.set('encrypted-session', 'opaque-session-reference');
  const view = mount();
  await view.findByText('en/system');
  const staleEnglishPick = () => requestSelection('en');
  let completeRestart!: (result: 'admitted') => void;
  (restartNativeApplicationLocale as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { completeRestart = resolve; }));
  fireEvent.press(view.getByRole('button', { name: 'Choose Arabic' }));
  await waitFor(() => expect(restartNativeApplicationLocale).toHaveBeenCalledTimes(1));
  expect(reloadAppAsync).not.toHaveBeenCalled();
  expect(view.getByLabelText(arabicAuth.starting)).toBeTruthy();
  expect(view.queryByRole('button', { name: 'Choose Arabic' })).toBeNull();
  expect(mockPreferences.get(DIRECTION_RESTART_KEY)).toBe('rtl');
  const oldFrame = view.toJSON();
  const readCalls = (getNativeApplicationLocale as jest.Mock).mock.calls.length;
  const writes = (AsyncStorage.setItem as jest.Mock).mock.calls.length;
  await act(async () => { completeRestart('admitted'); });
  await act(async () => { staleEnglishPick(); onState('active'); onState('active'); });
  expect(view.toJSON()).toEqual(oldFrame);
  expect(getNativeApplicationLocale).toHaveBeenCalledTimes(readCalls);
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(writes);
  expect(view.queryByText(arabicCopy.restartTitle)).toBeNull();
  expect(view.queryByText(arabicCopy.nativeLanguageTitle)).toBeNull();
  view.unmount();
  Object.defineProperty(I18nManager, 'isRTL', { configurable: true, writable: true, value: true });
  (AsyncStorage.removeItem as jest.Mock).mockClear();
  const recreated = mount();
  await recreated.findByText('ar/ar');
  expect(recreated.queryByLabelText(arabicAuth.starting)).toBeNull();
  expect(recreated.queryByLabelText('Loading')).toBeNull();
  expect(recreated.getByText('encrypted-session-retained')).toBeTruthy();
  expect(mockPreferences.get('encrypted-session')).toBe('opaque-session-reference');
  expect(restartNativeApplicationLocale).toHaveBeenCalledTimes(1);
  expect(reloadAppAsync).not.toHaveBeenCalled();
  expect(AsyncStorage.removeItem).toHaveBeenCalledTimes(1);
  expect(AsyncStorage.removeItem).toHaveBeenCalledWith(DIRECTION_RESTART_KEY);
  expect(mockPreferences.has(DIRECTION_RESTART_KEY)).toBe(false);
});

it('an uncertain restart timeout latches the old provider even if the native promise later settles', async () => {
  let onState!: (state: string) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => { onState = listener; return { remove: jest.fn() }; });
  const view = mount();
  await view.findByText('en/system');
  const staleEnglishPick = () => requestSelection('en');
  jest.useFakeTimers();
  let finish!: (result: 'admitted') => void;
  (restartNativeApplicationLocale as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await act(async () => { fireEvent.press(view.getByRole('button', { name: 'Choose Arabic' })); });
  expect(restartNativeApplicationLocale).toHaveBeenCalledTimes(1);
  const oldFrame = view.toJSON();
  const reads = (getNativeApplicationLocale as jest.Mock).mock.calls.length;
  await act(async () => { jest.advanceTimersByTime(2_001); });
  await act(async () => { finish('admitted'); staleEnglishPick(); onState('active'); });
  expect(view.toJSON()).toEqual(oldFrame);
  expect(view.queryByText(arabicCopy.restartTitle)).toBeNull();
  expect(view.queryByText(arabicCopy.nativeLanguageTitle)).toBeNull();
  expect(getNativeApplicationLocale).toHaveBeenCalledTimes(reads);
  expect(restartNativeApplicationLocale).toHaveBeenCalledTimes(1);
  expect(mockPreferences.get(DIRECTION_RESTART_KEY)).toBe('rtl');
});

it('a fresh mismatching bootstrap keeps the restart marker and never automatically restarts again', async () => {
  mockPreferences.set(DIRECTION_RESTART_KEY, 'rtl');
  nativeLocale = { selection: 'ar', localeOverride: 'ar', languageTag: 'ar', systemLanguageTag: 'en-US', isRTL: true };
  const view = mount();
  await view.findByText(arabicCopy.restartTitle);
  expect(mockPreferences.get(DIRECTION_RESTART_KEY)).toBe('rtl');
  expect(restartNativeApplicationLocale).not.toHaveBeenCalled();
  expect(view.queryByText('encrypted-session-retained')).toBeNull();
});

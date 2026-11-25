import { NativeModules, Platform } from 'react-native';
import { withDeadline, type LanguageSelection, type RestartAdmission } from './language';

export const NATIVE_LOCALE_SYNC_KEY = 'veyviz.mobile.language.nativeSynced.v1';

export type NativeApplicationLocale = {
  selection: LanguageSelection;
  // Full native override is retained so bootstrap does not replace regional OS choices.
  localeOverride: string;
  languageTag: string;
  systemLanguageTag: string;
  isRTL: boolean;
};

export type NativeApplicationLocaleChange = NativeApplicationLocale & {
  changed: boolean;
  requiresReload: boolean;
  activityRecreationExpected: boolean;
};

type NativeLocaleBridge = {
  getApplicationLocale: () => Promise<NativeApplicationLocale>;
  setApplicationLocale: (selection: LanguageSelection) => Promise<NativeApplicationLocaleChange>;
  setApplicationLocaleWithSession?: (selection: LanguageSelection, session: string) => Promise<NativeApplicationLocaleChange>;
  restartApplicationLocaleActivity: () => Promise<void>;
  restartApplicationLocaleActivityWithSession?: (selection: LanguageSelection, session: string) => Promise<void>;
};

function bridge(): NativeLocaleBridge {
  const native = NativeModules.VeyvizLocale as NativeLocaleBridge | undefined;
  if (!native?.getApplicationLocale || !native?.setApplicationLocale) {
    throw new Error('Native application locale bridge is unavailable');
  }
  return native;
}

export async function getNativeApplicationLocale(): Promise<NativeApplicationLocale | null> {
  return Platform.OS === 'android' ? withDeadline(bridge().getApplicationLocale()) : null;
}

export async function setNativeApplicationLocale(selection: LanguageSelection, session?: string): Promise<NativeApplicationLocaleChange | null> {
  if (!['system', 'en', 'ar'].includes(selection)) throw new Error('Unsupported application language');
  if (Platform.OS !== 'android') return null;
  const native = bridge();
  if (session && native.setApplicationLocaleWithSession) {
    return withDeadline(native.setApplicationLocaleWithSession(selection, session));
  }
  return withDeadline(native.setApplicationLocale(selection));
}

export async function restartNativeApplicationLocale(selection?: LanguageSelection, session?: string): Promise<RestartAdmission> {
  if (Platform.OS !== 'android') return 'rejected';
  let native: NativeLocaleBridge;
  try {
    native = bridge();
    if (typeof native.restartApplicationLocaleActivity !== 'function') return 'rejected';
  } catch { return 'rejected'; }
  try {
    if (selection && session && native.restartApplicationLocaleActivityWithSession) {
      await withDeadline(native.restartApplicationLocaleActivityWithSession(selection, session));
    } else {
      await withDeadline(native.restartApplicationLocaleActivity());
    }
    return 'admitted';
  } catch (error) {
    return (error as { code?: string } | null)?.code === 'E_LOCALE_RESTART_REJECTED' ? 'rejected' : 'uncertain';
  }
}

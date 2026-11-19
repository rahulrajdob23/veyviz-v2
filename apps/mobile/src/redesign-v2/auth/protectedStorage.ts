import { getAppLanguage, t } from '../i18n/instance';

export const PROTECTED_OPTIONS = {
  requireAuthentication: true as const,
  keychainService: 'veyviz.mobile.v2.biometric',
  // Without this the system fingerprint sheet opens with a blank title, so the
  // owner is asked for their fingerprint by something that never says who it is
  // or what it wants. expo-secure-store gives one line only (SecureStoreOptions
  // has `authenticationPrompt`, no separate subtitle), so it has to name the app
  // and the reason together, in the owner's language.
  authenticationPrompt: 'Unlock Veyviz with your fingerprint',
};

const FLAG_OPTIONS = {
  requireAuthentication: false as const,
  keychainService: 'veyviz.mobile.v2.biometric-state',
};

export type SecureStoreModule = {
  getItemAsync(key: string, options?: unknown): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: unknown): Promise<void>;
  deleteItemAsync(key: string, options?: unknown): Promise<void>;
  canUseBiometricAuthentication?: () => boolean | Promise<boolean>;
  WHEN_UNLOCKED_THIS_DEVICE_ONLY?: unknown;
};

export type ProtectedStorage = {
  getItemAsync(key: string): Promise<string | null>;
  /** Public-key encrypted commit; this does not authenticate a private read. */
  setItemAsync(key: string, value: string, method?: UnlockMethod): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
  canUseBiometrics(): Promise<boolean>;
  canUseScreenLock(): Promise<boolean>;
  usesScreenLock(key: string): Promise<boolean>;
  cancel(): Promise<void>;
  hasSession(key: string): Promise<boolean>;
};

export type UnlockMethod = 'fingerprint' | 'screen-lock';

type NativeResult = { status: string; reason?: string; value?: string; hardwareVerified?: boolean };
export type HardwareSessionModule = {
  configureLanguage?(language: 'en' | 'ar'): Promise<void>;
  read(id: string, key: string): Promise<NativeResult>;
  write(id: string, key: string, value: string): Promise<NativeResult>;
  enroll?(id: string, key: string, value: string, screenLock: boolean): Promise<NativeResult>;
  delete(key: string): Promise<void>;
  cancel(id: string): Promise<void>;
  canUseBiometrics(): Promise<boolean>;
  canUseScreenLock?(): Promise<boolean>;
  usesScreenLock?(key: string): Promise<boolean>;
  hasSession?(key: string): Promise<boolean>;
};

export type BiometricFlagStorage = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

declare const require: (specifier: string) => unknown;

function isSecureStoreModule(value: unknown): value is SecureStoreModule {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<SecureStoreModule>;
  return (
    typeof candidate.getItemAsync === 'function' &&
    typeof candidate.setItemAsync === 'function' &&
    typeof candidate.deleteItemAsync === 'function'
  );
}

function resolveSecureStore(injected?: unknown): SecureStoreModule | null {
  try {
    const candidate = injected ?? require('expo-secure-store');
    return isSecureStoreModule(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function unavailable(): Promise<never> {
  return Promise.reject(new Error('Secure storage is unavailable.'));
}

export function protectedOptions(
  secureStore: SecureStoreModule,
): typeof PROTECTED_OPTIONS & { keychainAccessible?: unknown } {
  const keychainAccessible = secureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY;
  const options = { ...PROTECTED_OPTIONS, authenticationPrompt: t('nativePrompt', {}, 'auth') };
  return keychainAccessible === undefined
    ? options
    : { ...options, keychainAccessible };
}

export function createProtectedStorage(injected?: unknown): ProtectedStorage {
  let native: HardwareSessionModule | undefined;
  let platform: string | undefined;
  try {
    const bridge = require('react-native') as { NativeModules: { VeyvizSecureSession?: HardwareSessionModule }; Platform: { OS: string } };
    platform = bridge.Platform.OS;
    native = injected as HardwareSessionModule | undefined;
    if (!native && bridge.Platform.OS === 'android') native = bridge.NativeModules.VeyvizSecureSession;
  } catch { native = injected as HardwareSessionModule | undefined; }
  if (!native || typeof native.read !== 'function' || typeof native.write !== 'function' || typeof native.cancel !== 'function') {
    return {
      getItemAsync: unavailable,
      setItemAsync: unavailable,
      deleteItemAsync: platform === 'ios' ? async () => undefined : unavailable,
      canUseBiometrics: async () => false,
      canUseScreenLock: async () => false,
      usesScreenLock: async () => false,
      cancel: async () => undefined,
      hasSession: platform === 'ios' ? async () => false : unavailable,
    };
  }
  const module = native;
  let serial = 0;
  let active: string | null = null;
  const transact = async (key: string, value?: string, method?: UnlockMethod): Promise<string | null> => {
    if (active) throw { code: 'busy', message: 'A secure session operation is already in progress.' };
    const id = `session-${Date.now()}-${++serial}`;
    active = id;
    try {
      if (value === undefined && module.configureLanguage) {
        await module.configureLanguage(getAppLanguage());
        // A cancelled setup must never reopen the biometric prompt after its await.
        if (active !== id) throw { code: 'cancelled', message: 'Biometric authentication cancelled.' };
      }
      if (method === 'screen-lock' && !module.enroll) throw new Error('Screen lock is unavailable.');
      const result = value === undefined ? await module.read(id, key)
        : method && module.enroll ? await module.enroll(id, key, value, method === 'screen-lock')
        : await module.write(id, key, value);
      if (active !== id) throw { code: 'cancelled', message: 'Biometric authentication cancelled.' };
      if (result.status === 'absent' && value === undefined) return null;
      if (result.status !== 'ok' || result.hardwareVerified !== true) {
        throw { code: result.reason ?? result.status, message: 'Protected session operation did not complete.' };
      }
      return result.value ?? null;
    } finally { if (active === id) active = null; }
  };
  return {
    getItemAsync: (key) => transact(key),
    setItemAsync: async (key, value, method) => { await transact(key, value, method); },
    deleteItemAsync: async (key) => {
      const id = active;
      active = null;
      if (id) await module.cancel(id);
      await module.delete(key);
    },
    hasSession: (key) => module.hasSession ? module.hasSession(key) : unavailable(),
    canUseBiometrics: async () => { try { return await module.canUseBiometrics(); } catch { return false; } },
    canUseScreenLock: async () => { try { return await module.canUseScreenLock?.() === true; } catch { return false; } },
    usesScreenLock: async (key) => { try { return await module.usesScreenLock?.(key) === true; } catch { return false; } },
    cancel: async () => {
      const id = active;
      active = null;
      if (id) await module.cancel(id);
    },
  };
}

export function createBiometricFlagStorage(injected?: unknown): BiometricFlagStorage {
  const secureStore = resolveSecureStore(injected);
  if (!secureStore) {
    return {
      getItemAsync: unavailable,
      setItemAsync: unavailable,
      deleteItemAsync: unavailable,
    };
  }

  const keychainAccessible = secureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY;
  const options =
    keychainAccessible === undefined ? FLAG_OPTIONS : { ...FLAG_OPTIONS, keychainAccessible };
  return {
    getItemAsync: (key) => secureStore.getItemAsync(key, options),
    setItemAsync: (key, value) => secureStore.setItemAsync(key, value, options),
    deleteItemAsync: (key) => secureStore.deleteItemAsync(key, options),
  };
}

export async function clearLegacyProtectedSession(injected?: unknown): Promise<void> {
  const store = resolveSecureStore(injected);
  if (!store) return unavailable();
  await store.deleteItemAsync('veyviz.mobile.v2.biometric-session', protectedOptions(store));
}

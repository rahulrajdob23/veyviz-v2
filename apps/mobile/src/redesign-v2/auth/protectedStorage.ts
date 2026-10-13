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
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
  canUseBiometrics(): Promise<boolean>;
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
  return keychainAccessible === undefined
    ? PROTECTED_OPTIONS
    : { ...PROTECTED_OPTIONS, keychainAccessible };
}

export function createProtectedStorage(injected?: unknown): ProtectedStorage {
  const secureStore = resolveSecureStore(injected);
  if (!secureStore) {
    return {
      getItemAsync: unavailable,
      setItemAsync: unavailable,
      deleteItemAsync: unavailable,
      canUseBiometrics: async () => false,
    };
  }

  const options = protectedOptions(secureStore);
  return {
    getItemAsync: (key) => secureStore.getItemAsync(key, options),
    setItemAsync: (key, value) => secureStore.setItemAsync(key, value, options),
    deleteItemAsync: (key) => secureStore.deleteItemAsync(key, options),
    canUseBiometrics: async () => {
      try {
        return typeof secureStore.canUseBiometricAuthentication === 'function'
          ? Boolean(await secureStore.canUseBiometricAuthentication())
          : false;
      } catch {
        return false;
      }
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

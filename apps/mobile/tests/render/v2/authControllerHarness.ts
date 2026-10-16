import type { AppStateStatus } from 'react-native';

import type { AuthControllerDependencies } from '../../../src/redesign-v2/auth/useAuthController';
import {
  createSelectedAccount,
  saveSelectedAccount,
} from '../../../src/redesign-v2/auth/authAccount';
import { BiometricSessionStore } from '../../../src/redesign-v2/auth/biometricStore';
import { NativeMobileSessionRuntime } from '../../../src/services/mobileSessionRuntime';
import type { VeyvizApiPorts } from '../../../src/services/veyvizPorts';

export const NOW = Date.parse('2030-01-01T12:00:00.000Z');
export const GRACE_PERIOD_MS = 300_000;

export const SESSION = {
  accessToken: 'access-secret',
  refreshToken: 'refresh-secret',
  expiresAt: '2030-01-01T13:00:00.000Z',
  sessionId: 'session-a',
  deviceId: 'mob_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  tenantId: 'tenant-a',
  principalId: 'user-a',
  authMode: 'native-credential' as const,
};

// The same session, already dead. This is what the protected key really holds after a phone
// has been put down for an hour: the fingerprint still opens it and what comes out is
// expired. The session id has to match SESSION, because a renewal that came back under a
// different session id would be rejected as belonging to somebody else.
export const EXPIRED_SESSION = {
  ...SESSION,
  accessToken: 'stale-access-secret',
  expiresAt: '2030-01-01T11:00:00.000Z',
};

// What a renewal actually hands back: the same session, carrying a new token and a later
// expiry. The stub here used to hand back SESSION itself - the very token that had just been
// refused - so every renewal in a test renewed nothing, and the app, rightly, went on to ask
// for a password. No refresh endpoint behaves that way; this is the shape one does.
export const RENEWED_SESSION = {
  ...SESSION,
  accessToken: 'renewed-access-secret',
  expiresAt: '2030-01-01T14:00:00.000Z',
};

export const ACCESS = {
  principalType: 'user' as const,
  principalIds: ['user-a'],
  roles: ['admin'],
  permissions: ['*'],
  scopedPermissions: [],
  displayName: 'Rajan Mehta',
};

// HomeNavigator greets with a time-of-day phrase computed from the real
// wall clock (`new Date().getHours()`, not the mocked `now`), so the greeting
// text itself is not deterministic across test runs - only the name is. This
// matches whichever of the three phrases is live when the suite runs while
// still proving the authenticated Home screen, with this account's name, was
// reached.
export const HOME_HEADER_NAME = /^(Good morning|Good afternoon|Good evening), Rajan$/;

export function createSecureStore() {
  const values = new Map<string, string>();
  // Set to an expo-secure-store error message to make the next read of the protected
  // session reject, the way the real module does when the owner dismisses the sensor
  // dialog or the keystore key has been invalidated. That read is where the fingerprint
  // gesture happens, so it is the only place a sensor outcome can enter the controller -
  // there is no separate authenticate call left to mock.
  const failNextProtectedRead = { message: null as string | null };
  const failNextProtectedWrite = { message: null as string | null };
  return {
    values,
    failNextProtectedRead,
    failNextProtectedWrite,
    module: {
      AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 6,
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 7,
      canUseBiometricAuthentication: jest.fn(() => true),
      getItemAsync: jest.fn(async (key: string, options?: { requireAuthentication?: boolean }) => {
        if (failNextProtectedRead.message && options?.requireAuthentication) {
          const message = failNextProtectedRead.message;
          failNextProtectedRead.message = null;
          throw new Error(message);
        }
        return values.get(key) ?? null;
      }),
      setItemAsync: jest.fn(
        async (key: string, value: string, options?: { requireAuthentication?: boolean }) => {
          if (failNextProtectedWrite.message && options?.requireAuthentication) {
            const message = failNextProtectedWrite.message;
            failNextProtectedWrite.message = null;
            throw new Error(message);
          }
          values.set(key, value);
        },
      ),
      deleteItemAsync: jest.fn(async (key: string, options?: { requireAuthentication?: boolean }) => {
        if (!(key === 'veyviz.mobile.v2.biometric-session' && options?.requireAuthentication)) values.delete(key);
      }),
    },
  };
}

export function createApi() {
  const api = {
    discoverTenants: jest.fn(async () => ({
      ok: true as const,
      data: { tenants: [{ tenantId: 'tenant-a', displayLabel: 'KGF Studio' }] },
      meta: {},
    })),
    signIn: jest.fn(async () => ({ ok: true as const, data: SESSION, meta: {} })),
    refreshSession: jest.fn(async () => ({ ok: true as const, data: RENEWED_SESSION, meta: {} })),
    logout: jest.fn(async () => ({ ok: true as const, data: {}, meta: {} })),
    me: jest.fn(async () => ({ ok: true as const, data: ACCESS, meta: {} })),
    listSites: jest.fn(async () => ({
      ok: true as const,
      data: [{ id: 'site-a', name: 'Head office' }],
      meta: {},
    })),
    getCameras: jest.fn(async () => ({
      ok: true as const,
      data: [{ id: 'camera-a', name: 'Front door', siteId: 'site-a' }],
      meta: {},
    })),
    listZones: jest.fn(async () => ({
      ok: true as const,
      data: [{ id: 'zone-a', name: 'Reception', siteId: 'site-a' }],
      meta: {},
    })),
    // HomeNavigator fetches these for the notification bell and the
    // attention summary; every suite mounting it needs a real shape here.
    listNotifications: jest.fn(async () => ({
      ok: true as const,
      data: [],
      meta: {},
    })),
    listIncidents: jest.fn(async () => ({ ok: true as const, data: [], meta: { page: 1, limit: 50, total: 0, completeness: 'complete' as const } })),
    getAlerts: jest.fn(async () => ({ ok: true as const, data: [], meta: {} })),
    getAlertAggregate: jest.fn(async () => ({
      ok: true as const,
      data: {
        total: 0,
        byStatus: [{ status: 'open', count: 0 }],
        bySeverity: [],
        byCategory: [],
        from: 0,
        to: 0,
        generatedAt: '',
        completeness: 'complete' as const,
      },
      meta: {},
    })),
  };
  return api as unknown as VeyvizApiPorts & typeof api;
}

// Lets a test put the app down and pick it up again. The controller subscribes to this the
// way it subscribes to the real AppState, so a resume runs exactly the code a resume runs.
export function createAppState() {
  const listeners = new Set<(status: AppStateStatus) => void>();
  return {
    subscribe: (listener: (status: AppStateStatus) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit: (status: AppStateStatus) => {
      for (const listener of [...listeners]) listener(status);
    },
  };
}

export async function createEnvironment({
  storedSession = false,
  biometricEnabled = false,
  biometricSession = SESSION,
  backgroundedAt = null,
  selectedAccount = true,
  appState = createAppState(),
}: {
  storedSession?: boolean;
  biometricEnabled?: boolean;
  // What the fingerprint actually opens. Defaults to the live session; pass EXPIRED_SESSION
  // for the case that matters - a phone unlocked hours after it was last used.
  biometricSession?: typeof SESSION;
  backgroundedAt?: number | null;
  selectedAccount?: boolean;
  appState?: ReturnType<typeof createAppState>;
} = {}) {
  const secureStore = createSecureStore();
  const api = createApi();
  const sessions = new NativeMobileSessionRuntime({
    api,
    secureStorage: secureStore.module,
    clock: () => new Date(NOW),
  });
  const biometric = new BiometricSessionStore({
    secureStore: secureStore.module,
    hardwareModule: {
      read: async (_id: string, key: string) => {
        const value = await secureStore.module.getItemAsync(key, { requireAuthentication: true });
        return value === null ? { status: 'absent' } : { status: 'ok', value, hardwareVerified: true };
      },
      write: async (_id: string, key: string, value: string) => {
        await secureStore.module.setItemAsync(key, value, { requireAuthentication: true });
        return { status: 'ok', hardwareVerified: true };
      },
      delete: async (key: string) => { secureStore.values.delete(key); },
      cancel: async () => undefined,
      canUseBiometrics: async () => secureStore.module.canUseBiometricAuthentication(),
      hasSession: async (key: string) => secureStore.values.has(key),
    },
    sessions,
  });
  const account = createSelectedAccount({
    tenantId: 'tenant-a',
    tenantLabel: 'KGF Studio',
    email: 'owner@example.com',
  });

  if (account && selectedAccount) await saveSelectedAccount(secureStore.module, account);
  if (biometricEnabled) await biometric.enable(biometricSession);
  if (storedSession) await sessions.saveSession(SESSION);

  const dependencies: AuthControllerDependencies = {
    api,
    secureStorage: secureStore.module,
    sessions,
    biometric,
    now: () => NOW,
    gracePeriodMs: GRACE_PERIOD_MS,
    initialBackgroundedAt: backgroundedAt,
    subscribeToAppState: appState.subscribe,
    deviceInfo: async () => ({
      deviceId: SESSION.deviceId,
      platform: 'android',
      appVersion: 'test',
      osVersion: 'test',
    }),
  };
  return { account, api, appState, biometric, dependencies, secureStore, sessions };
}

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
  return {
    values,
    failNextProtectedRead,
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
      setItemAsync: jest.fn(async (key: string, value: string) => {
        values.set(key, value);
      }),
      deleteItemAsync: jest.fn(async (key: string) => {
        values.delete(key);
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
    refreshSession: jest.fn(async () => ({ ok: true as const, data: SESSION, meta: {} })),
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

export async function createEnvironment({
  storedSession = false,
  biometricEnabled = false,
  backgroundedAt = null,
  selectedAccount = true,
}: {
  storedSession?: boolean;
  biometricEnabled?: boolean;
  backgroundedAt?: number | null;
  selectedAccount?: boolean;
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
    sessions,
  });
  const account = createSelectedAccount({
    tenantId: 'tenant-a',
    tenantLabel: 'KGF Studio',
    email: 'owner@example.com',
  });

  if (account && selectedAccount) await saveSelectedAccount(secureStore.module, account);
  if (biometricEnabled) await biometric.enable(SESSION);
  if (storedSession) await sessions.saveSession(SESSION);

  const dependencies: AuthControllerDependencies = {
    api,
    secureStorage: secureStore.module,
    sessions,
    biometric,
    now: () => NOW,
    gracePeriodMs: GRACE_PERIOD_MS,
    initialBackgroundedAt: backgroundedAt,
    subscribeToAppState: () => () => undefined,
    deviceInfo: async () => ({
      deviceId: SESSION.deviceId,
      platform: 'android',
      appVersion: 'test',
      osVersion: 'test',
    }),
  };
  return { account, api, biometric, dependencies, secureStore, sessions };
}

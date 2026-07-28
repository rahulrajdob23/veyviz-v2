import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';

import { mobileLocalFailure, type MobileApiResult } from '../../services/mobileApiClient';
import { getOrCreateMobileDeviceInfo } from '../../services/mobileDeviceIdentity';
import {
  NativeMobileSessionRuntime,
  createExpoSecureSessionStorage,
  type NativeSecureStorage,
} from '../../services/mobileSessionRuntime';
import {
  createVeyvizApiFromEnv,
  type AuthSession,
  type MobileDeviceInfo,
  type MobileTenantDiscovery,
  type VeyvizApiPorts,
} from '../../services/veyvizPorts';
import {
  clearSelectedAccount,
  createSelectedAccount,
  loadSelectedAccount,
  saveSelectedAccount,
  type SelectedAccount,
} from './authAccount';
import { resolveLaunchDestination, type LaunchDestination } from './authFlow';
import {
  GRACE_PERIODS,
  nextUnlockState,
  resolveAvailability,
  shouldRequireUnlock,
  type BiometricAvailability,
  type UnlockOutcome,
  type UnlockState,
} from './biometricState';
import { BiometricSessionStore } from './biometricStore';

const APP_VERSION = process.env.EXPO_PUBLIC_MOBILE_APP_VERSION ?? '0.0.0';
const WRONG_PASSWORD = 'That password did not match.';
const NOT_ALLOWED = 'Your account is not allowed to sign in here.';
const SIGN_IN_FAILURE = 'We could not sign you in. Please try again.';
const INVALID_SIGN_IN_REQUEST =
  'The app sent a sign-in request the server could not read. Please update the app and try again.';
const SELECT_WORKSPACE = 'Select a workspace before signing in.';

export type AuthControllerDependencies = {
  api?: VeyvizApiPorts;
  secureStorage?: NativeSecureStorage;
  sessions?: NativeMobileSessionRuntime;
  biometric?: BiometricSessionStore;
  deviceInfo?: () => Promise<MobileDeviceInfo>;
  now?: () => number;
  gracePeriodMs?: number;
  initialBackgroundedAt?: number | null;
  subscribeToAppState?: (listener: (status: AppStateStatus) => void) => () => void;
};

export type AuthController = ReturnType<typeof useAuthController>;

function subscribeToNativeAppState(listener: (status: AppStateStatus) => void): () => void {
  const subscription = AppState.addEventListener('change', listener);
  return () => subscription.remove();
}

// There was a toOutcome() here mapping LocalAuthentication's error codes onto UnlockOutcome.
// It went with the authenticateAsync call it existed to interpret; the outcome now comes from
// classifySecureStoreFailure, which reads the error thrown by the read that actually holds
// the gesture. LocalAuthentication is still used below - hasHardwareAsync and isEnrolledAsync
// are how the app knows whether to offer enrolment at all - but it no longer authenticates.

function signInMessage(status?: number): string {
  // 401 is a credential mismatch, never a permission refusal - keep it distinct
  // from 403 (account not allowed here) and from 400 (the app itself sent a
  // request the server could not read), so the user is told which of the
  // three actually happened instead of one collapsed generic string.
  if (status === 401) return WRONG_PASSWORD;
  if (status === 403) return NOT_ALLOWED;
  if (status === 400) return INVALID_SIGN_IN_REQUEST;
  return SIGN_IN_FAILURE;
}

function sessionMatchesAccount(session: AuthSession, account: SelectedAccount): boolean {
  return session.tenantId?.trim() === account.tenantId;
}

export function useAuthController(dependencies: AuthControllerDependencies = {}) {
  const runtime = useMemo(() => {
    const api = dependencies.api ?? createVeyvizApiFromEnv();
    const secureStorage = dependencies.secureStorage ?? createExpoSecureSessionStorage();
    const sessions =
      dependencies.sessions ?? new NativeMobileSessionRuntime({ api, secureStorage });
    const biometric =
      dependencies.biometric ?? new BiometricSessionStore({ secureStore: undefined, sessions });
    return { api, secureStorage, sessions, biometric };
  }, [dependencies.api, dependencies.biometric, dependencies.secureStorage, dependencies.sessions]);
  const now = dependencies.now ?? Date.now;
  const gracePeriodMs = dependencies.gracePeriodMs ?? GRACE_PERIODS.fiveMinutes;
  const subscribeToAppState = dependencies.subscribeToAppState ?? subscribeToNativeAppState;
  const backgroundedAt = useRef<number | null>(dependencies.initialBackgroundedAt ?? null);
  const accountRef = useRef<SelectedAccount | null>(null);
  const sessionRef = useRef<AuthSession | null>(null);
  const biometricEnabledRef = useRef(false);
  const [destination, setDestination] = useState<LaunchDestination | null>(null);
  const [account, setAccount] = useState<SelectedAccount | null>(null);
  const [session, setSessionState] = useState<AuthSession | null>(null);
  const [workspaces, setWorkspaces] = useState<MobileTenantDiscovery['tenants']>([]);
  const [availability, setAvailability] = useState<BiometricAvailability>('no-hardware');
  const [unlockState, setUnlockState] = useState<UnlockState>({ phase: 'prompting' });

  const setSession = useCallback((next: AuthSession | null) => {
    sessionRef.current = next;
    setSessionState(next);
  }, []);

  const deviceInfo = useCallback(() => {
    if (dependencies.deviceInfo) return dependencies.deviceInfo();
    return getOrCreateMobileDeviceInfo({
      secureStorage: runtime.secureStorage,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      appVersion: APP_VERSION,
      osVersion: String(Platform.Version),
    });
  }, [dependencies.deviceInfo, runtime.secureStorage]);

  const clearAuthority = useCallback(
    async (nextUnlockState?: UnlockState) => {
      await Promise.allSettled([runtime.biometric.disable(), runtime.sessions.clearLocalState()]);
      biometricEnabledRef.current = false;
      setSession(null);
      if (nextUnlockState) setUnlockState(nextUnlockState);
    },
    [runtime.biometric, runtime.sessions, setSession],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const capability = Promise.all([
        LocalAuthentication.hasHardwareAsync(),
        LocalAuthentication.isEnrolledAsync(),
      ])
        .then(([hasHardware, isEnrolled]) => ({ hasHardware, isEnrolled }))
        .catch(() => ({ hasHardware: false, isEnrolled: false }));
      const [bootstrap, enabled, biometricUsable, biometricCapability, storedAccount] =
        await Promise.all([
          runtime.sessions.bootstrapForLaunch(),
          runtime.biometric.isEnabled(),
          runtime.biometric.canUseBiometrics(),
          capability,
          loadSelectedAccount(runtime.secureStorage),
        ]);
      if (cancelled) return;

      const nextAvailability = resolveAvailability(biometricCapability);
      const usable = biometricUsable && nextAvailability === 'available';
      accountRef.current = storedAccount;
      setAccount(storedAccount);
      setWorkspaces(
        storedAccount
          ? [{ tenantId: storedAccount.tenantId, displayLabel: storedAccount.tenantLabel }]
          : [],
      );
      setAvailability(nextAvailability);
      biometricEnabledRef.current = enabled;
      const requiresUnlock = shouldRequireUnlock({
        enabled,
        backgroundedAt: backgroundedAt.current,
        now: now(),
        gracePeriodMs,
      });
      const nextDestination = resolveLaunchDestination({
        bootstrapStatus: bootstrap.status,
        biometricEnabled: enabled,
        biometricUsable: usable,
        requiresUnlock,
        hasAccount: storedAccount !== null,
      });

      if (enabled && (!usable || !storedAccount)) {
        await clearAuthority();
      } else if (nextDestination.route === 'Unlock') {
        if (bootstrap.session) await runtime.sessions.clearLocalState();
        setSession(null);
        setUnlockState({ phase: 'prompting' });
      } else if (nextDestination.route === 'Discovery') {
        if (bootstrap.session) await runtime.sessions.clearLocalState();
        setSession(null);
      } else {
        setSession(bootstrap.session);
      }
      if (!cancelled) setDestination(nextDestination);
    })();
    return () => {
      cancelled = true;
    };
  }, [clearAuthority, gracePeriodMs, now, runtime, setSession]);

  useEffect(
    () =>
      subscribeToAppState((status) => {
        if (status === 'inactive' || status === 'background') {
          backgroundedAt.current = now();
          if (biometricEnabledRef.current) void runtime.sessions.clearLocalState();
          return;
        }
        if (status !== 'active' || !biometricEnabledRef.current) return;
        const requiresUnlock = shouldRequireUnlock({
          enabled: true,
          backgroundedAt: backgroundedAt.current,
          now: now(),
          gracePeriodMs,
        });
        if (!requiresUnlock && sessionRef.current) {
          setDestination({ route: 'Tabs' });
          return;
        }
        setSession(null);
        setUnlockState({ phase: 'prompting' });
        setDestination({ route: 'Unlock' });
      }),
    [gracePeriodMs, now, runtime.sessions, setSession, subscribeToAppState],
  );

  const discover = useCallback(
    async (email: string): Promise<MobileApiResult<MobileTenantDiscovery>> => {
      try {
        const result = await runtime.api.discoverTenants({ email });
        if (!result.ok) return result;
        const tenants = result.data.tenants.filter(
          (tenant) => tenant.tenantId.trim() && tenant.displayLabel.trim(),
        );
        setWorkspaces(tenants);
        return { ...result, data: { tenants } };
      } catch {
        return mobileLocalFailure('Account discovery is unavailable.');
      }
    },
    [runtime.api],
  );

  const selectAccount = useCallback(
    async (input: {
      tenantId: string;
      tenantLabel: string;
      email: string;
    }): Promise<SelectedAccount | null> => {
      const selected = createSelectedAccount(input);
      if (!selected) return null;
      try {
        await saveSelectedAccount(runtime.secureStorage, selected);
      } catch {
        return null;
      }
      accountRef.current = selected;
      setAccount(selected);
      return selected;
    },
    [runtime.secureStorage],
  );

  const signIn = useCallback(
    async (password: string): Promise<{ ok: boolean; message?: string }> => {
      const selected = accountRef.current;
      if (!selected) return { ok: false, message: SELECT_WORKSPACE };
      try {
        const result = await runtime.api.signIn({
          tenantId: selected.tenantId,
          email: selected.email,
          password,
          device: await deviceInfo(),
        });
        if (!result.ok) return { ok: false, message: signInMessage(result.error.status) };
        if (!sessionMatchesAccount(result.data, selected)) {
          await runtime.sessions.clearLocalState();
          return { ok: false, message: SIGN_IN_FAILURE };
        }
        await runtime.sessions.saveSession(result.data);
        setSession(result.data);
        return { ok: true };
      } catch {
        await runtime.sessions.clearLocalState().catch(() => undefined);
        setSession(null);
        return { ok: false, message: SIGN_IN_FAILURE };
      }
    },
    [deviceInfo, runtime.api, runtime.sessions, setSession],
  );

  const enableBiometric = useCallback(async (): Promise<boolean> => {
    const current = sessionRef.current;
    if (!current) return false;
    try {
      await runtime.biometric.enable(current);
      biometricEnabledRef.current = true;
      setDestination({ route: 'Tabs' });
      return true;
    } catch {
      return false;
    }
  }, [runtime.biometric]);

  const continueWithoutBiometric = useCallback(() => {
    if (sessionRef.current) setDestination({ route: 'Tabs' });
  }, []);

  const completePasswordFallback = useCallback(async (): Promise<boolean> => {
    const current = sessionRef.current;
    if (!current) return false;
    if (await runtime.biometric.isEnabled()) {
      try {
        await runtime.biometric.enable(current);
        biometricEnabledRef.current = true;
        setDestination({ route: 'Tabs' });
        return true;
      } catch {
        await runtime.biometric.disable();
        biometricEnabledRef.current = false;
      }
    }
    return false;
  }, [runtime.biometric]);

  // ONE unlock, ONE fingerprint.
  //
  // This used to call LocalAuthentication.authenticateAsync first and then read the
  // protected session, which raised its own prompt - two sensor dialogs for one unlock,
  // confirmed on the device by two BiometricPrompt windows and two separate
  // FingerprintAuthenticationClient requests from this app.
  //
  // The first prompt proved nothing the second did not. The protected key is created with
  // setUserAuthenticationRequired(true) and no validity window, so only a gesture bound to
  // that key's own CryptoObject can decrypt it; authenticateAsync returns a boolean this
  // code could simply have ignored. Removing it takes nothing away from the guarantee - the
  // keystore is still the thing standing between an attacker and the session, and
  // requireAuthentication stays on. It removes a prompt, not a lock.
  const unlock = useCallback(async () => {
    setUnlockState({ phase: 'prompting' });

    const stored = await runtime.biometric.read();
    const selected = accountRef.current;

    // Could not read it this time, but the enrolment survives: say what happened and leave
    // the owner able to try the sensor again. This is the branch that used to un-enrol them.
    if (stored.status === 'retry') {
      setUnlockState(nextUnlockState(stored.reason));
      return;
    }

    if (stored.status !== 'ok' || !selected || !sessionMatchesAccount(stored.session, selected)) {
      const reauthenticate: UnlockState = {
        phase: 'reauthenticate-required',
        reason: 'enrollment-changed',
      };
      await clearAuthority(reauthenticate);
      return;
    }

    setUnlockState({ phase: 'unlocked' });
    await runtime.sessions.saveSession(stored.session);
    setSession(stored.session);
    setDestination({ route: 'Tabs' });
  }, [clearAuthority, runtime.biometric, runtime.sessions, setSession]);

  const usePassword = useCallback(() => {
    setUnlockState({ phase: 'password-fallback', reason: 'cancelled' });
  }, []);

  const requestReauth = useCallback(async (): Promise<boolean> => {
    await clearAuthority();
    setUnlockState({ phase: 'prompting' });
    setDestination({ route: 'Discovery' });
    return true;
  }, [clearAuthority]);

  const signOut = useCallback(async () => {
    await Promise.allSettled([
      runtime.sessions.logoutCurrentSession(),
      runtime.biometric.disable(),
      clearSelectedAccount(runtime.secureStorage),
    ]);
    biometricEnabledRef.current = false;
    accountRef.current = null;
    setAccount(null);
    setWorkspaces([]);
    setSession(null);
    setUnlockState({ phase: 'prompting' });
    setDestination({ route: 'Discovery' });
  }, [runtime.biometric, runtime.secureStorage, runtime.sessions, setSession]);

  const switchAccount = useCallback(() => signOut(), [signOut]);

  return {
    destination,
    account,
    session,
    workspaces,
    availability,
    unlockState,
    api: runtime.api,
    secureStorage: runtime.secureStorage,
    sessions: runtime.sessions,
    biometric: runtime.biometric,
    discover,
    selectAccount,
    signIn,
    enableBiometric,
    continueWithoutBiometric,
    completePasswordFallback,
    unlock,
    usePassword,
    requestReauth,
    signOut,
    switchAccount,
  };
}

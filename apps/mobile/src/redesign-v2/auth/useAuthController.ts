import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, NativeModules, Platform, type AppStateStatus } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';

import { mobileLocalFailure, type MobileApiResult } from '../../services/mobileApiClient';
import { getOrCreateMobileDeviceInfo } from '../../services/mobileDeviceIdentity';
import { hasPendingMobileAuthorityCleanup, registerMobileServerSessionClear, resolveMobileApiBaseUrl } from '../../services/mobileServerEndpoints';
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
import { registerDeviceForPush, unregisterDeviceForPush } from '../push/registerDeviceForPush';
import { consumeLocaleSession, discardLocaleSession, registerLocaleSessionSource } from '../i18n/localeSession';
import {
  clearSelectedAccount,
  createSelectedAccount,
  loadSelectedAccount,
  loadSignInHint,
  saveSelectedAccount,
  SIGN_IN_HINT_KEY,
  type SelectedAccount,
} from './authAccount';
import { resolveLaunchDestination, type LaunchDestination } from './authFlow';
import {
  GRACE_PERIODS,
  resolveAvailability,
  shouldRequireUnlock,
  type BiometricAvailability,
  type PasswordFallbackReason,
  type UnlockState,
} from './biometricState';
import { BiometricSessionStore, type BiometricStoredSession } from './biometricStore';
import type { UnlockMethod } from './protectedStorage';

const APP_VERSION = process.env.EXPO_PUBLIC_MOBILE_APP_VERSION ?? '0.0.0';
const WRONG_PASSWORD = 'That password did not match.';
const NOT_ALLOWED = 'Your account is not allowed to sign in here.';
const SIGN_IN_FAILURE = 'We could not sign you in. Please try again.';
const INVALID_SIGN_IN_REQUEST =
  'The app sent a sign-in request the server could not read. Please update the app and try again.';
const SELECT_WORKSPACE = 'Select a workspace before signing in.';
// Renew a minute before the token dies rather than a moment after. The alternative is the
// owner finding out from every screen failing at once.
const REFRESH_LEAD_MS = 60_000;
// Floor under the renewal timer. Without it a server that kept handing back an already-stale
// expiry would have the phone renewing in a tight loop.
const MIN_REFRESH_DELAY_MS = 5_000;
// Ceiling on the wait between two attempts at a renewal that keeps failing. A phone in a lift
// or on a train is offline for minutes at a time, so the app keeps asking - a minute apart is
// often enough to catch the connection coming back and rare enough to cost nothing.
const MAX_REFRESH_RETRY_DELAY_MS = 60_000;
// Recovery needs a new secure setup; storage failure alone does not establish its cause.
const BIOMETRIC_PROTECTION_LOST_MESSAGE =
  'Fingerprint unlock could not be set up on this phone, so it stays off for now. Try turning it on again below.';
const BIOMETRIC_STORAGE_RECOVERY_MESSAGE =
  'Fingerprint unlock needs to be set up again on this phone. Turn it on below to restore secure unlock.';

// Only a genuinely absent stored name needs a fallback. The server's display label can
// legitimately be the realm name; hiding it makes different accounts indistinguishable.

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

function passwordCredentialId(account: SelectedAccount): string {
  return JSON.stringify([account.tenantId, account.email.toLowerCase()]);
}

function subscribeToNativeAppState(listener: (status: AppStateStatus) => void): () => void {
  const subscription = AppState.addEventListener('change', listener);
  return () => subscription.remove();
}

// There was a toOutcome() here mapping LocalAuthentication's error codes onto UnlockOutcome.
// It went with the authenticateAsync call it existed to interpret; the outcome now comes from
// classifySecureStoreFailure, which reads the error thrown by the read that actually holds
// the gesture. LocalAuthentication is still used below - hasHardwareAsync and isEnrolledAsync
// are how the app knows whether to offer enrolment at all - but it no longer authenticates.

function signInMessageKey(status?: number): string {
  return status === 401 ? 'wrongPassword' : status === 403 ? 'notAllowed' : status === 400 ? 'invalidRequest' : 'signInFailure';
}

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

function sessionMatchesAccount(
  session: Pick<AuthSession, 'tenantId'>,
  account: SelectedAccount,
): boolean {
  return session.tenantId?.trim() === account.tenantId;
}

// Two sessions are the same session when they carry the same token, for the same login, until
// the same moment. Every check of a stored session parses a brand new object out of storage,
// so the app was handed a different object holding identical contents each time it came back
// to the foreground - and a different object is a change as far as the screens are concerned.
// Switching to another app for a second and back therefore emptied Home, Live and Alerts to a
// loading skeleton and asked the server for everything again. Comparing the contents instead
// of the object is what stops that.
function sameSession(left: AuthSession | null, right: AuthSession | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.sessionId === right.sessionId &&
    left.accessToken === right.accessToken &&
    left.refreshToken === right.refreshToken &&
    left.expiresAt === right.expiresAt &&
    left.tenantId === right.tenantId
  );
}

export function useAuthController(dependencies: AuthControllerDependencies = {}) {
  const { t: authT } = useTranslation('auth');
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
  const subscribeToAppState = dependencies.subscribeToAppState ?? subscribeToNativeAppState;
  const backgroundedAt = useRef<number | null>(dependencies.initialBackgroundedAt ?? null);
  const accountRef = useRef<SelectedAccount | null>(null);
  const discoveryRequest = useRef(0);
  const signInRequest = useRef(0);
  const signInFlight = useRef<number | null>(null);
  const unlockGeneration = useRef(0);
  const passwordDialog = useRef<{ backgroundTransitions: number } | null>(null);
  const unlockInFlight = useRef<number | null>(null);
  const authPhase = useRef<UnlockState['phase']>('prompting');
  const localeSessionAllowed = useRef(false);
  const invalidateUnlock = useCallback((reason?: 'background') => {
    unlockGeneration.current += 1;
    localeSessionAllowed.current = false;
    if (reason !== 'background') discardLocaleSession();
    unlockedRefreshContext.current = null;
    runtime.sessions.cancelPendingAuthority();
    void runtime.biometric.cancel().catch(() => undefined);
  }, [runtime]);
  const sessionRef = useRef<AuthSession | null>(null);
  const biometricEnabledRef = useRef(false);
  // A successful gesture can wait for the network without asking for another gesture or
  // a password. This refresh-only context never admits Tabs and is dropped at the next lock.
  const unlockedRefreshContext = useRef<BiometricStoredSession | null>(null);
  // "Require unlock after" is a stored choice that arrives a beat after launch. Held in a ref
  // and read at the moment a decision is made, because as an effect dependency it would
  // re-run the whole launch bootstrap the instant the stored value landed.
  const gracePeriodRef = useRef(dependencies.gracePeriodMs ?? GRACE_PERIODS.fiveMinutes);
  gracePeriodRef.current = dependencies.gracePeriodMs ?? GRACE_PERIODS.fiveMinutes;
  // Set the moment the server refuses the refresh token itself, rather than merely failing to
  // answer. Everything sealed behind the fingerprint is built on that one token, so once it
  // has been refused a gesture hands over the same dead credential and lands the owner back
  // on the screen they started from. Offering the sensor there is a door onto the same room.
  // Cleared by a password sign-in, which is what replaces the token.
  const sealedTokenRefused = useRef(false);
  // Resolver for whoever is waiting on "prove it is you" - today, the Settings screen, which
  // will not turn fingerprint unlock off without it.
  const pendingReauth = useRef<((confirmed: boolean) => void) | null>(null);
  // The last session this handset was registered for push against. Renewing a token keeps the
  // same session id, so this is what stops a registration call every time the token rolls.
  const registeredSessionId = useRef<string | null>(null);
  const pushRegistrationFlight = useRef<ReturnType<typeof registerDeviceForPush> | null>(null);
  const pushPermissionRequested = useRef(false);
  const [destination, setDestination] = useState<LaunchDestination | null>(null);
  const [account, setAccount] = useState<SelectedAccount | null>(null);
  // Keep a missing name absent in stored authority; only the display projection gets localized.
  const displayAccount = useMemo(() => account && !account.tenantLabel
    ? { ...account, tenantLabel: authT('business') }
    : account, [account, authT]);
  const [session, setSessionState] = useState<AuthSession | null>(null);
  const [foregroundAccessCheck, setForegroundAccessCheck] = useState(0);
  const [foregroundValidationSession, setForegroundValidationSession] = useState<AuthSession | null>(null);
  const foregroundFlight = useRef<number | null>(null);
  const [workspaces, setWorkspaces] = useState<MobileTenantDiscovery['tenants']>([]);
  const [availability, setAvailability] = useState<BiometricAvailability>('no-hardware');
  const [screenLockAvailable, setScreenLockAvailable] = useState(false);
  const [screenLockEnabled, setScreenLockEnabled] = useState(false);
  const [unlockState, setUnlockStateRaw] = useState<UnlockState>({ phase: 'prompting' });
  const setUnlockState = useCallback((next: UnlockState) => {
    authPhase.current = next.phase;
    setUnlockStateRaw(next);
  }, []);
  const [logoutNotice, setLogoutNotice] = useState<string | null>(null);
  const [rememberedEmail, setRememberedEmail] = useState<string | null>(null);
  const [biometricRecoveryKey, setBiometricRecoveryKey] = useState<string | undefined>();
  const [biometricRecoveryMessage, setBiometricRecoveryMessage] = useState<string | null>(null);
  // Whether the sensor is still a way in from the password screen. See askForPassword.
  const [canRetryFingerprint, setCanRetryFingerprint] = useState(false);

  const setSession = useCallback((next: AuthSession | null) => {
    localeSessionAllowed.current = next !== null;
    // Nothing has changed for anybody if the session that came back says exactly what the one
    // in hand already said, so it is not published as a change. Every caller routes through
    // here - coming back to the app, a renewal, an unlock - which is why the guard lives here
    // rather than at the one call site that happened to be noticed.
    if (sameSession(sessionRef.current, next)) return;
    sessionRef.current = next;
    setSessionState(next);
  }, []);

  useEffect(() => registerMobileServerSessionClear(() => {
    localeSessionAllowed.current = false;
    discardLocaleSession();
  }), []);

  useEffect(() => {
    if (Platform.OS !== 'android' || destination?.route !== 'Tabs') return;
    return registerLocaleSessionSource(async () => {
      const selected = accountRef.current;
      const session = sessionRef.current;
      const generation = unlockGeneration.current;
      const server = resolveMobileApiBaseUrl();
      const current = () => localeSessionAllowed.current && generation === unlockGeneration.current &&
        selected === accountRef.current && session === sessionRef.current && server === resolveMobileApiBaseUrl() &&
        !pendingReauth.current && !passwordDialog.current && AppState.currentState === 'active';
      if (!selected || !session || session.authMode === 'pkce' || !sessionMatchesAccount(session, selected) || !current() ||
          await runtime.biometric.isEnabledOrAssumed() || await hasPendingMobileAuthorityCleanup(runtime.secureStorage) ||
          !sameSession(await runtime.sessions.loadSession(), session) ||
          !current() || !(Date.parse(session.expiresAt ?? '') > now())) return null;
      return JSON.stringify({ server, email: selected.email, session });
    });
  }, [destination?.route, now, runtime]);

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
      invalidateUnlock();
      const generation = unlockGeneration.current;
      await Promise.allSettled([runtime.biometric.disable(), runtime.sessions.clearLocalState()]);
      if (generation !== unlockGeneration.current) return;
      biometricEnabledRef.current = false;
      unlockedRefreshContext.current = null;
      sealedTokenRefused.current = false;
      setBiometricRecoveryMessage(null);
      setCanRetryFingerprint(false);
      setSession(null);
      if (nextUnlockState) setUnlockState(nextUnlockState);
    },
    [invalidateUnlock, runtime.biometric, runtime.sessions, setSession, setUnlockState],
  );

  const settleReauth = useCallback((confirmed: boolean) => {
    const resolve = pendingReauth.current;
    pendingReauth.current = null;
    resolve?.(confirmed);
  }, []);

  // "Ask for the password" and "the fingerprint is finished" are two different answers, and
  // every route to the password screen used to give the second one. Dismissing the sensor, or
  // one bad read, leaves the enrolment exactly where it was - the owner can simply touch it
  // again - but the screen took the sensor away until the app was closed and reopened, so the
  // fingerprint read as a thing that resumes a session rather than a way to sign in.
  //
  // The second argument is the honest half: it is true only where the sealed entry can still
  // open this login. Moving to another business, or a protected token the server refused,
  // leaves an enrolment that cannot, and offering the sensor there would be a door onto the
  // same room.
  // The second half of that answer is one the caller cannot see: once the server has refused
  // the refresh token itself, every sealed copy on this phone is built on it, so a gesture
  // hands over the same dead credential wherever the ask came from. Enforced here rather than
  // at each caller, because a caller that forgets it offers the owner a button that returns
  // them to the screen they pressed it on.
  const askForPassword = useCallback(
    (reason: PasswordFallbackReason, sensorStillOpensThis: boolean) => {
      invalidateUnlock();
      setCanRetryFingerprint(reason !== 'lockout' && sensorStillOpensThis && !sealedTokenRefused.current);
      setUnlockState({ phase: 'password-fallback', reason });
    },
    [invalidateUnlock, setUnlockState],
  );

  const markBiometricProtectionLost = useCallback(async () => {
    const generation = unlockGeneration.current;
    // A failed protected write leaves no honest enrolment to promise. Remove both persistent
    // copies, keep the live session only in memory, and require re-enrolment before Tabs.
    await Promise.allSettled([runtime.biometric.disable(), runtime.sessions.clearLocalState()]);
    if (generation !== unlockGeneration.current) return;
    biometricEnabledRef.current = false;
    setBiometricRecoveryKey('protectionLost');
      setBiometricRecoveryMessage(BIOMETRIC_PROTECTION_LOST_MESSAGE);
  }, [runtime.biometric, runtime.sessions]);

  const persistBiometricSession = useCallback(async (candidate: AuthSession, isCurrent: () => boolean) => {
    if (!biometricEnabledRef.current) return;
    try {
      await runtime.biometric.update(candidate, isCurrent);
      if (!isCurrent()) throw { code: 'cancelled' };
    } catch (error) {
      if (!isCurrent()) throw error;
      await markBiometricProtectionLost();
      if (!isCurrent()) throw error;
      // Backend authority survives only in memory when encrypted persistence fails.
      setSession(candidate);
      setUnlockState({ phase: 'reauthenticate-required', reason: 'protection-lost' });
      setDestination({ route: 'Unlock' });
      throw { code: 'BIOMETRIC_UPDATE_FAILED' };
    }
  }, [markBiometricProtectionLost, runtime.biometric, setSession, setUnlockState]);

  // Renew the token now, whatever the clock says. This is what the timer further down fires
  // just before expiry, and what the app shell falls back on when a request comes back refused.
  //
  // A renewal that never got an answer and a renewal the server refused outright are not the
  // same event, and collapsing both onto `false` is what let the app retry a login that was
  // never coming back - quietly, once a minute, while the owner carried on using an app that
  // had stopped being signed in. NativeMobileSessionRuntime already draws this line for
  // itself (refreshFailureRequiresSignOut, which begins with the very same !retryable test),
  // and it acts on it by wiping the stored session. Both layers now read the answer the same
  // way, so they cannot disagree about whether the owner is still signed in.
  const attemptRefresh = useCallback(async (): Promise<
    'renewed' | 'retry' | 'terminal' | 'stale'
  > => {
    const current = sessionRef.current;
    if (!current) return 'stale';
    const generation = unlockGeneration.current;
    const selected = accountRef.current;
    const isCurrent = () => sessionRef.current === current && generation === unlockGeneration.current && accountRef.current === selected;
    try {
      const biometricEnabled = biometricEnabledRef.current;
      const result = biometricEnabled
        ? await runtime.sessions.refreshProtectedSession(current)
        : await (async () => {
            await runtime.sessions.saveSession(current);
            return runtime.sessions.refreshStoredSession();
          })();
      // Token rotation and password replacement can keep the same session id.
      if (!isCurrent()) return 'stale';
      if (!result.ok) {
        if (!result.retainedSession) {
          if (result.error.retryable) return 'retry';
          sealedTokenRefused.current = true;
          return 'terminal';
        }
      }
      const next = result.ok ? result.data : result.retainedSession!;
      // A renewal that hands back the very token that was already being refused has renewed
      // nothing. Saying so lets the caller ask for a password instead of waiting on a screen
      // whose reload is never coming, now that an unchanged session is not published.
      const changed = !sameSession(current, next);
      await persistBiometricSession(next, isCurrent);
      if (!isCurrent()) return 'stale';
      setSession(next);
      return changed ? 'renewed' : 'retry';
    } catch {
      return 'retry';
    }
  }, [persistBiometricSession, runtime.sessions, setSession]);

  // Renew the token now, whatever the clock says. This is the answer to a rejected request.
  // Kept as a plain yes/no for the app shell, which only wants to know whether to reload.
  const refreshSession = useCallback(
    async (): Promise<boolean> => (await attemptRefresh()) === 'renewed',
    [attemptRefresh],
  );

  // The one place that asks "is this session still good?". Both callers - coming back to the
  // app, and a fingerprint unlock - used to simply trust what they were holding, which is why
  // screens started failing about a quarter of an hour after signing in and why an unlock
  // faithfully restored a session that had already died.
  //
  // 'offline' and 'rejected' are kept apart deliberately. Only a server that actually refused
  // the session justifies asking for a password; a flat network does not.
  const revalidateSession = useCallback(
    async (
      candidate: AuthSession,
      stillCurrent: () => boolean = () => true,
    ): Promise<
      { status: 'ok'; session: AuthSession } | { status: 'offline' } | { status: 'rejected' } | { status: 'protection-lost' } | { status: 'stale' }
    > => {
      const generation = unlockGeneration.current;
      const selected = accountRef.current;
      const isCurrent = () => stillCurrent() && generation === unlockGeneration.current && accountRef.current === selected && sessionRef.current === candidate;
      try {
        if (biometricEnabledRef.current) {
          const result = await runtime.sessions.revalidateProtectedSession(candidate);
          if (!isCurrent()) return { status: 'stale' };
          if (!result.ok) {
            if (result.retainedSession) {
              await persistBiometricSession(result.retainedSession, isCurrent);
              return { status: 'ok', session: result.retainedSession };
            }
            if (result.error.retryable) return { status: 'offline' };
            // This call presented the refresh token. Refused, it is dead - and the copy
            // sealed behind the fingerprint is the same token or an older one.
            sealedTokenRefused.current = true;
            return { status: 'rejected' };
          }
          await persistBiometricSession(result.data, isCurrent);
          return { status: 'ok', session: result.data };
        }
        await runtime.sessions.saveSession(candidate);
        if (!isCurrent()) return { status: 'stale' };
        const result = await runtime.sessions.bootstrapForForeground();
        if (!isCurrent()) return { status: 'stale' };
        if (result.session) return { status: 'ok', session: result.session };
        return result.status === 'error' && result.error.retryable
          ? { status: 'offline' }
          : { status: 'rejected' };
      } catch (error) {
        if (!isCurrent()) return { status: 'stale' };
        return { status: (error as { code?: unknown })?.code === 'BIOMETRIC_UPDATE_FAILED' ? 'protection-lost' : 'offline' };
      }
    },
    [persistBiometricSession, runtime.sessions],
  );

  // A protected biometric entry deliberately has no access token. A successful gesture
  // therefore resumes authority by rotating the protected refresh token through the same
  // runtime checks as every other renewal, including tenant/device/principal and /me proof.
  const resumeProtectedSession = useCallback(
    async (
      candidate: BiometricStoredSession,
      stillCurrent: () => boolean = () => true,
    ): Promise<
      { status: 'ok'; session: AuthSession } | { status: 'offline' } | { status: 'rejected' } | { status: 'protection-lost' } | { status: 'stale' }
    > => {
      const generation = unlockGeneration.current;
      const selected = accountRef.current;
      const isCurrent = () => stillCurrent() && generation === unlockGeneration.current && accountRef.current === selected;
      try {
        const result = await runtime.sessions.refreshProtectedSession(candidate);
        if (!isCurrent()) return { status: 'stale' };
        if (result.ok) {
          await persistBiometricSession(result.data, isCurrent);
          return { status: 'ok', session: result.data };
        }
        if (result.retainedSession) {
          await persistBiometricSession(result.retainedSession, isCurrent);
          return { status: 'ok', session: result.retainedSession };
        }
        if (result.error.retryable) return { status: 'offline' };
        sealedTokenRefused.current = true;
        return { status: 'rejected' };
      } catch (error) {
        if (!isCurrent()) return { status: 'stale' };
        return { status: (error as { code?: unknown })?.code === 'BIOMETRIC_UPDATE_FAILED' ? 'protection-lost' : 'offline' };
      }
    },
    [persistBiometricSession, runtime.sessions],
  );

  const pushPorts = useMemo(
    () => ({
      api: runtime.api,
      secureStorage: runtime.secureStorage,
      platform: (Platform.OS === 'ios' ? 'ios' : 'android') as MobileDeviceInfo['platform'],
      appVersion: APP_VERSION,
    }),
    [runtime.api, runtime.secureStorage],
  );

  const discover = useCallback(
    async (email: string): Promise<MobileApiResult<MobileTenantDiscovery>> => {
      const request = ++discoveryRequest.current;
      const superseded = (): MobileApiResult<MobileTenantDiscovery> => ({
        ok: false,
        error: { code: 'MOBILE_CONTEXT_CHANGED', message: 'Account discovery was superseded.', retryable: false },
        meta: {},
      });
      try {
        const result = await runtime.api.discoverTenants({ email });
        if (request !== discoveryRequest.current) return superseded();
        if (!result.ok) return result;
        const tenants = result.data.tenants
          .filter((tenant) => tenant.tenantId.trim() && tenant.displayLabel.trim())
          .map((tenant) => ({ ...tenant, displayLabel: tenant.displayLabel.trim() }));
        setWorkspaces(tenants);
        return { ...result, data: { tenants } };
      } catch {
        if (request !== discoveryRequest.current) return superseded();
        return mobileLocalFailure('Account discovery is unavailable.');
      }
    },
    [runtime.api],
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
      const [ordinaryBootstrap, enabled, biometricCapability, storedAccount, signInHint, deviceLockAvailable, usesScreenLock] = await Promise.all([
        runtime.sessions.bootstrapForLaunch(),
        runtime.biometric.isEnabled(),
        capability,
        loadSelectedAccount(runtime.secureStorage),
        loadSignInHint(runtime.secureStorage),
        runtime.biometric.canUseScreenLock(),
        runtime.biometric.usesScreenLock(),
      ]);
      if (cancelled) return;
      let bootstrap = ordinaryBootstrap;
      if (!bootstrap.session) {
        const generation = unlockGeneration.current;
        const server = resolveMobileApiBaseUrl();
        const handoff = await consumeLocaleSession(storedAccount, server, now,
          async () => enabled || await runtime.biometric.isEnabledOrAssumed() ||
            await hasPendingMobileAuthorityCleanup(runtime.secureStorage));
        if (cancelled) return;
        if (handoff && generation === unlockGeneration.current && server === resolveMobileApiBaseUrl()) {
          try {
            await runtime.sessions.saveSession(handoff);
            const restored = await runtime.sessions.bootstrapForLaunch();
            if (restored.status === 'authenticated' && generation === unlockGeneration.current &&
                server === resolveMobileApiBaseUrl() && !cancelled) bootstrap = restored;
            else await runtime.sessions.clearLocalState();
          } catch { await runtime.sessions.clearLocalState().catch(() => undefined); }
          if (cancelled) return;
        }
      }

      const nextAvailability = resolveAvailability(biometricCapability);
      const storedLabel = storedAccount?.tenantLabel.trim() || null;
      const remembered = storedAccount
        ? { ...storedAccount, tenantLabel: storedLabel ?? '' }
        : null;
      accountRef.current = remembered;
      setAccount(remembered);
      setRememberedEmail(storedAccount?.email ?? signInHint);
      if (storedAccount && storedAccount.email !== signInHint) {
        void runtime.secureStorage.setItemAsync(SIGN_IN_HINT_KEY, storedAccount.email).catch(() => undefined);
      }
      setWorkspaces(
        storedAccount && storedLabel
          ? [{ tenantId: storedAccount.tenantId, displayLabel: storedLabel }]
          : [],
      );
      // The single stored business above is only what is known before anyone is asked. The
      // full list came from discovery, discovery only ran while the owner was typing their
      // email, and nothing re-ran it afterwards - so closing the app and opening it again,
      // which is how people actually use a phone, left "Switch business" permanently hidden
      // for anyone who has more than one. Asking again for the same email is what puts their
      // other businesses back. Not awaited: it must not hold up the first screen, and if it
      // cannot be asked at all the stored entry above simply stands.
      if (storedAccount) void discover(storedAccount.email);
      setAvailability(nextAvailability);
      setScreenLockAvailable(deviceLockAvailable);
      setScreenLockEnabled(enabled && usesScreenLock);
      biometricEnabledRef.current = enabled;
      const requiresUnlock = shouldRequireUnlock({
        enabled,
        backgroundedAt: backgroundedAt.current,
        now: now(),
        gracePeriodMs: gracePeriodRef.current,
      });
      const nextDestination = resolveLaunchDestination({
        // A valid held session can render the account-unavailable/permission-denied shell.
        // AuthenticatedApp still obtains every capability from a successful /me response.
        bootstrapStatus: bootstrap.session ? 'authenticated' : bootstrap.status,
        biometricEnabled: enabled,
        requiresUnlock,
        hasAccount: storedAccount !== null,
      });

      // Only a phone with no account left to address justifies destroying the enrolment here.
      // It used to be destroyed whenever the capability probe came back unusable as well - and
      // that probe answers "no fingerprint on this phone" for a question it could not ask
      // (LocalAuthentication throwing, or expo-secure-store's own check throwing, both land on
      // false). One thrown call at launch therefore un-enrolled the owner for good, which is
      // the same mistake the read path was already corrected for. Real evidence that the key
      // is gone still destroys it, at the moment it arrives: biometricStore.read -> unreadable.
      if (enabled && !storedAccount) {
        await clearAuthority();
      } else if (nextDestination.route === 'Unlock') {
        if (bootstrap.session) await runtime.sessions.clearLocalState();
        setSession(null);
        setUnlockState({ phase: 'prompting' });
      } else if (nextDestination.route === 'Discovery') {
        if (bootstrap.session) await runtime.sessions.clearLocalState();
        // Accepted password fallback replaces any previous encrypted context before returning to Tabs.
        setSession(null);
      } else {
        setSession(bootstrap.session);
      }
      if (!cancelled) setDestination(nextDestination);
    })();
    return () => {
      cancelled = true;
      discoveryRequest.current += 1;
    };
  }, [clearAuthority, discover, now, runtime, setSession]);

  // Asks for the password again, and for nothing else.
  //
  // This used to clear the fingerprint enrolment and drop the owner back at "enter your
  // email" - a sign-in from scratch for something the app already knew the answer to. It is
  // reached three ways (a rejected request, turning fingerprint unlock off in Settings, and
  // any screen's "Sign in again"), and all three know exactly whose phone this is.
  //
  // The promise stays open until a password is actually accepted, because Settings decides
  // whether to remove a security control from what it resolves to. It used to be handed a
  // literal true without anything having been checked at all.
  const requestReauth = useCallback(async (): Promise<boolean> => {
    invalidateUnlock();
    settleReauth(false);
    const selected = accountRef.current;
    // Nothing is known about who this is, so there is nothing to ask for short of everything.
    if (!selected) {
      await clearAuthority();
      setUnlockState({ phase: 'prompting' });
      setDestination({ route: 'Discovery' });
      return false;
    }
    // Only the token that stopped working is thrown away. The account, the business and the
    // fingerprint enrolment all survive.
    await runtime.sessions.clearLocalState();
    setSession(null);
    // Usually only the access token was refused: the refresh token sealed behind the
    // fingerprint was never presented, so the sensor is still the quickest way back in and
    // stays on offer. Not always, though - the check that got us here may itself have
    // presented that refresh token and had it refused, and a gesture would then hand over
    // the same dead credential and return the owner to this very screen. Asked, not assumed.
    askForPassword('cancelled', biometricEnabledRef.current);
    setDestination({ route: 'Unlock' });
    return new Promise<boolean>((resolve) => {
      pendingReauth.current = resolve;
    });
  }, [askForPassword, clearAuthority, runtime.sessions, setSession, settleReauth]);

  useEffect(
    () =>
      subscribeToAppState((status) => {
        if (status === 'inactive' || status === 'background') {
          if (passwordDialog.current) passwordDialog.current.backgroundTransitions += 1;
          invalidateUnlock('background');
          foregroundFlight.current = null;
          if (sessionRef.current) setForegroundValidationSession(sessionRef.current);
          backgroundedAt.current = now();
          if (biometricEnabledRef.current) void runtime.sessions.clearLocalState();
          return;
        }
        if (status !== 'active') return;
        const current = sessionRef.current;
        const selected = accountRef.current;
        const generation = unlockGeneration.current;
        if (foregroundFlight.current === generation) return;
        foregroundFlight.current = generation;
        if (current) setForegroundValidationSession(current);
        const isCurrent = () => generation === unlockGeneration.current &&
          sessionRef.current === current && accountRef.current === selected;
        void (async () => {
          // Android can pause the app while its password selector is in front. With no
          // session open, the password screen can finish without a second unlock prompt.
          if (passwordDialog.current && !current) return;
          // Settings turns fingerprint unlock on and off against the same store without going
          // anywhere near this code, so the enrolment is re-read here rather than trusted from
          // memory. Held stale, turning it off in Settings left the gate still armed against a
          // key that was no longer there, and turning it on left no gate at all until relaunch.
          let biometricEnabled: boolean;
          try {
            biometricEnabled = await runtime.biometric.isEnabled();
          } catch {
            if (isCurrent() && current) void requestReauth();
            return;
          }
          if (!isCurrent() || (passwordDialog.current && !current)) return;
          biometricEnabledRef.current = biometricEnabled;
          if (
            biometricEnabledRef.current &&
            shouldRequireUnlock({
              enabled: true,
              backgroundedAt: backgroundedAt.current,
              now: now(),
              gracePeriodMs: gracePeriodRef.current,
            })
          ) {
            unlockedRefreshContext.current = null;
            setSession(null);
            setUnlockState({ phase: 'prompting' });
            setDestination({ route: 'Unlock' });
            return;
          }
          if (!current) return;
          // Inside the grace period no gesture is owed - but the token may well have died
          // while the app was away. This is the check that was missing: the app walked
          // straight back in on a session it had not looked at since it was put down.
          const checked = await revalidateSession(current, isCurrent);
          if (!isCurrent()) return;
          if (checked.status === 'ok') {
            setSession(checked.session);
            setForegroundAccessCheck((value) => value + 1);
            setForegroundValidationSession(null);
            return;
          }
          // A flat network is not a reason to sign anyone out; the screens say so for
          // themselves. Only an outright refusal costs a password.
          if (checked.status === 'rejected') void requestReauth();
          if (checked.status === 'offline') {
            // Refresh the access screen as well: it must not retain private data offline.
            setForegroundAccessCheck((value) => value + 1);
            setForegroundValidationSession(null);
          }
        })().finally(() => {
          if (foregroundFlight.current === generation) foregroundFlight.current = null;
        });
      }),
    [
      now,
      requestReauth,
      revalidateSession,
      runtime.biometric,
      runtime.sessions,
      setSession,
      subscribeToAppState,
    ],
  );

  // Renew before the token dies rather than after it has. Without this the first thing the
  // owner learns about an expired session is every screen failing at the same moment.
  //
  // And one attempt is not a renewal. There was a single timer here: it fired once, and a
  // renewal lost to a lift, a tunnel or one dropped packet was the last one the app ever
  // made, because the only thing that armed another timer was a session that had changed -
  // which is exactly what a failed renewal does not produce. The owner carried on using the
  // app until the token died underneath them, and then every screen failed at once and they
  // were asked for their password. That is the failure this whole timer exists to prevent.
  // So a renewal that does not land is tried again, backing off to a minute apart, for as
  // long as the owner is still in the app.
  useEffect(() => {
    const expiresAt = session?.expiresAt ? Date.parse(session.expiresAt) : Number.NaN;
    if (!Number.isFinite(expiresAt)) return;
    let cancelled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    const arm = (delayMs: number) => {
      timer = setTimeout(() => {
        void attemptRefresh().then((outcome) => {
          // A renewal that landed replaces the session, which re-runs this effect and arms a
          // fresh timer against the new expiry. Nothing to schedule here.
          if (cancelled || outcome === 'renewed' || outcome === 'stale') return;
          if (outcome === 'terminal') {
            // The server refused the login itself, not the request. Asking again in five
            // seconds, and every minute after that, would leave the owner working inside an
            // app that had quietly stopped being signed in - which is the same silence this
            // timer exists to prevent, just further along. Say so once instead.
            void requestReauth();
            return;
          }
          const nextDelayMs = Math.min(
            MAX_REFRESH_RETRY_DELAY_MS,
            MIN_REFRESH_DELAY_MS * 2 ** attempt,
          );
          attempt += 1;
          arm(nextDelayMs);
        });
      }, delayMs);
    };
    arm(Math.max(MIN_REFRESH_DELAY_MS, expiresAt - REFRESH_LEAD_MS - now()));
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [attemptRefresh, now, requestReauth, session]);

  // Register the handset the moment there is a session to register it against. Fire and
  // forget on purpose: a phone with notifications refused, or a build with no push
  // credentials, must still sign in and work normally.
  useEffect(() => {
    if (!session?.sessionId?.trim()) return;
    const identity = JSON.stringify([session.tenantId, session.principalId, session.sessionId, session.expiresAt]);
    let cancelled = false;
    let inFlight = false;
    let stopped = false;
    const isCurrent = () => !cancelled && Boolean(sessionRef.current) &&
      JSON.stringify([sessionRef.current?.tenantId, sessionRef.current?.principalId, sessionRef.current?.sessionId, sessionRef.current?.expiresAt]) === identity &&
      accountRef.current?.tenantId === sessionRef.current?.tenantId;
    const register = async () => {
      if (inFlight || stopped || registeredSessionId.current === identity || !isCurrent()) return;
      inFlight = true;
      try {
        // Serialize across identity changes; an already-sent request cannot be cancelled.
        await pushRegistrationFlight.current;
        if (!isCurrent()) return;
        const requestPermission = !pushPermissionRequested.current;
        pushPermissionRequested.current = true;
        const registration = registerDeviceForPush(pushPorts, sessionRef.current!, isCurrent, requestPermission);
        pushRegistrationFlight.current = registration;
        const result = await registration;
        if (pushRegistrationFlight.current === registration) pushRegistrationFlight.current = null;
        if (!isCurrent()) return;
        if (result === 'registered') registeredSessionId.current = identity;
        if (result === 'stopped') stopped = true;
      } finally {
        inFlight = false;
      }
    };
    void register();
    const unsubscribe = subscribeToAppState((status) => {
      if (status === 'active') void register();
    });
    return () => { cancelled = true; unsubscribe(); };
  }, [pushPorts, session?.tenantId, session?.principalId, session?.sessionId, session?.expiresAt, subscribeToAppState]);

  const selectAccount = useCallback(
    async (input: {
      tenantId: string;
      tenantLabel: string;
      email: string;
    }): Promise<SelectedAccount | null> => {
      const selected = createSelectedAccount(input);
      if (!selected) return null;
      invalidateUnlock();
      const generation = unlockGeneration.current;
      const request = ++signInRequest.current;
      try {
        await saveSelectedAccount(runtime.secureStorage, selected);
        if (generation !== unlockGeneration.current || request !== signInRequest.current) return null;
      } catch {
        return null;
      }
      accountRef.current = selected;
      setAccount(selected);
      setRememberedEmail(selected.email);
      return selected;
    },
    [invalidateUnlock, runtime.secureStorage],
  );

  const runPasswordDialog = useCallback(async <T,>(open: () => Promise<T>) => {
    const dialog = { backgroundTransitions: 0 };
    const generation = unlockGeneration.current;
    passwordDialog.current = dialog;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await Promise.race([
        open(),
        // The native picker cancels itself first. Also recover if the bridge fails to respond.
        new Promise<undefined>((resolve) => { deadline = setTimeout(resolve, 32_000); }),
      ]);
      if (AppState.currentState === 'background' || AppState.currentState === 'inactive') {
        await new Promise<void>((resolve) => {
          let timeout: ReturnType<typeof setTimeout> | undefined;
          const unsub = subscribeToAppState((state) => {
            if (state !== 'active') return;
            clearTimeout(timeout);
            unsub();
            resolve();
          });
          timeout = setTimeout(() => { unsub(); resolve(); }, 2000);
        });
      }
      const stillCurrent = unlockGeneration.current === generation + dialog.backgroundTransitions
        && AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
      return { value, stillCurrent };
    } finally {
      clearTimeout(deadline);
      if (passwordDialog.current === dialog) passwordDialog.current = null;
    }
  }, [subscribeToAppState]);

  const getSavedPassword = useCallback(async (username: string, tenantId?: string): Promise<string | null> => {
    const account = accountRef.current;
    if (passwordDialog.current || !account || (tenantId && tenantId !== account.tenantId) || username.trim().toLowerCase() !== account.email.toLowerCase()) return null;
    const phase = authPhase.current;
    try {
      const outcome = await runPasswordDialog(() => NativeModules.VeyvizSecureSession.selectSavedPassword(passwordCredentialId(account)));
      return outcome.stillCurrent && accountRef.current === account && authPhase.current === phase && typeof outcome.value === 'string' ? outcome.value : null;
    } catch { return null; }
  }, [runPasswordDialog]);

  const signIn = useCallback(
    async (password: string, username?: string, fromPasswordManager = false, tenantId?: string): Promise<{ ok: boolean; message?: string; messageKey?: string; discoveryEmail?: string }> => {
      if (passwordDialog.current || signInFlight.current === unlockGeneration.current) return { ok: false, messageKey: 'signInBusy', message: 'Sign-in is already in progress.' };
      invalidateUnlock();
      let generation = unlockGeneration.current;
      signInFlight.current = generation;
      try {
      const phase = authPhase.current;
      const request = ++signInRequest.current;
      const selected = accountRef.current;
      if (!selected || (tenantId && tenantId !== selected.tenantId)) return { ok: false, messageKey: 'selectWorkspace', message: SELECT_WORKSPACE };
      if (username !== undefined && username.trim().toLowerCase() !== selected.email.toLowerCase()) {
        const changed = createSelectedAccount({ ...selected, email: username.trim() });
        if (!changed) return { ok: false, messageKey: 'validUsername', message: 'Enter a valid username.' };
        await runtime.biometric.disable();
        if (request !== signInRequest.current || generation !== unlockGeneration.current || authPhase.current !== phase || accountRef.current !== selected) return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE };
        biometricEnabledRef.current = false;
        setCanRetryFingerprint(false);
        // A different username needs its own explicit workspace choice before any password request.
        return { ok: false, discoveryEmail: changed.email };
      }
      setLogoutNotice(null);
      const isCurrent = () => request === signInRequest.current && generation === unlockGeneration.current && authPhase.current === phase && accountRef.current === selected;
      try {
        const device = await deviceInfo();
        if (!isCurrent()) return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE };
        const result = await runtime.api.signIn({
          tenantId: selected.tenantId,
          email: selected.email,
          password,
          device,
        });
        // A response for the previous login cannot persist or publish its authority.
        if (!isCurrent()) return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE };
        if (!result.ok) return { ok: false, messageKey: signInMessageKey(result.error.status), message: signInMessage(result.error.status) };
        if (!sessionMatchesAccount(result.data, selected)) {
          await runtime.sessions.clearLocalState();
          return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE };
        }
        unlockedRefreshContext.current = null;
        // A password sign-in is what replaces a refresh token the server had refused, so the
        // sensor becomes a real way in again from here.
        sealedTokenRefused.current = false;
        if (Platform.OS === 'android' && !fromPasswordManager) {
          try {
            const native = NativeModules.VeyvizSecureSession;
            if (native?.offerPasswordSave) {
              const dialog = await runPasswordDialog(() => native.offerPasswordSave(passwordCredentialId(selected), password));
              if (!dialog.stillCurrent || request !== signInRequest.current || accountRef.current !== selected || authPhase.current !== phase) {
                return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE };
              }
              generation = unlockGeneration.current;
              signInFlight.current = generation;
            } else await native?.commitPasswordAutofill?.();
          } catch {
            // Devices without an available credential provider can still sign in.
          }
        }
        if (!isCurrent()) return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE };
        await runtime.sessions.saveSession(result.data);
        if (!isCurrent()) return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE };
        await saveSelectedAccount(runtime.secureStorage, selected);
        if (!isCurrent()) return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE };
        setSession(result.data);
        return { ok: true };
      } catch {
        if (!isCurrent()) return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE };
        await runtime.sessions.clearLocalState().catch(() => undefined);
        if (!isCurrent()) return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE };
        setSession(null);
        return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE };
      }
      } catch { return { ok: false, messageKey: 'signInFailure', message: SIGN_IN_FAILURE }; }
      finally { if (signInFlight.current === generation) signInFlight.current = null; }
    },
    [deviceInfo, invalidateUnlock, runPasswordDialog, runtime.api, runtime.biometric, runtime.secureStorage, runtime.sessions, setSession],
  );

  const enableBiometric = useCallback(async (method: UnlockMethod = 'fingerprint'): Promise<boolean> => {
    const current = sessionRef.current;
    if (!current) return false;
    const generation = unlockGeneration.current;
    const selected = accountRef.current;
    try {
      if (method === 'screen-lock') await runtime.biometric.enable(current, method);
      else await runtime.biometric.enable(current);
      if (generation !== unlockGeneration.current || sessionRef.current !== current || accountRef.current !== selected) return false;
      biometricEnabledRef.current = true;
      setScreenLockEnabled(method === 'screen-lock');
      setBiometricRecoveryMessage(null);
      setDestination({ route: 'Tabs' });
      return true;
    } catch {
      if (generation !== unlockGeneration.current) return false;
      setBiometricRecoveryKey('memorySession');
      setBiometricRecoveryMessage('Biometric protection could not be saved on this device. Your sign-in stays in memory only.');
      return false;
    }
  }, [runtime.biometric]);

  const continueWithoutBiometric = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    invalidateUnlock();
    void runtime.biometric.disable().then(() => {
      if (sessionRef.current !== current) return;
      biometricEnabledRef.current = false;
      localeSessionAllowed.current = true;
      setDestination({ route: 'Tabs' });
    });
  }, [invalidateUnlock, runtime.biometric]);

  const completePasswordFallback = useCallback(async (): Promise<'completed' | 'enrollment-required' | 'cancelled'> => {
    const current = sessionRef.current;
    if (!current) return 'cancelled';
    const generation = unlockGeneration.current;
    const selected = accountRef.current;
    const isCurrent = () => generation === unlockGeneration.current && sessionRef.current === current && accountRef.current === selected;
    // The password has just been accepted, so whatever was waiting on proof of identity has
    // it - including Settings, which will not turn fingerprint unlock off without one.
    settleReauth(true);
    if (await runtime.biometric.isEnabled()) {
      if (!isCurrent()) return 'cancelled';
      try {
        await runtime.biometric.update(current, isCurrent);
        if (!isCurrent()) return 'cancelled';
        biometricEnabledRef.current = true;
        setBiometricRecoveryMessage(null);
        setDestination({ route: 'Tabs' });
        return 'completed';
      } catch {
        if (!isCurrent()) return 'cancelled';
        await markBiometricProtectionLost();
      }
    }
    return isCurrent() ? 'enrollment-required' : 'cancelled';
  }, [markBiometricProtectionLost, runtime.biometric, settleReauth]);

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
    if (unlockInFlight.current !== null) return;
    const generation = ++unlockGeneration.current;
    unlockInFlight.current = generation;
    const selectedAtStart = accountRef.current;
    const current = () => unlockGeneration.current === generation && accountRef.current === selectedAtStart && authPhase.current === 'prompting';
    const checkpoint = () => { if (!current()) throw new Error('STALE_UNLOCK'); };
    try {
    setUnlockState({ phase: 'prompting' });

    const selected = accountRef.current;
    const usesScreenLock = await runtime.biometric.usesScreenLock();
    checkpoint();
    setScreenLockEnabled(usesScreenLock);
    const stored = unlockedRefreshContext.current
      ? { status: 'ok' as const, session: unlockedRefreshContext.current }
      : await runtime.biometric.read();
    checkpoint();

    // Could not read it this time, but the enrolment survives: say what happened and leave
    // the owner able to try the sensor again. This is the branch that used to un-enrol them.
    if (stored.status === 'retry') {
      // Nothing is wrong with the enrolment, so the sensor stays on offer beside the password -
      // except after a lockout, where the phone itself will refuse the next few gestures.
      askForPassword(stored.reason, stored.reason !== 'lockout');
      return;
    }

    if (stored.status === 'storage-failure') {
      await clearAuthority({
        phase: 'reauthenticate-required',
        reason: 'storage-failure',
      });
      setBiometricRecoveryKey('storageRecovery');
      setBiometricRecoveryMessage(BIOMETRIC_STORAGE_RECOVERY_MESSAGE);
      return;
    }

    // What came out belongs to the other business - the owner changed which business they
    // are in and has not put its password in yet. Nothing at all is wrong with their
    // fingerprint, so nothing is destroyed and they are not told their fingerprints changed;
    // the password for the business they picked is what re-seals the entry onto it.
    if (stored.status === 'ok' && selected && !sessionMatchesAccount(stored.session, selected)) {
      await runtime.sessions.clearLocalState();
      checkpoint();
      setSession(null);
      // The sensor works; what it opens belongs to the other business. Offering it again here
      // would return the owner to this same screen, so the password is the only way onward.
      askForPassword('cancelled', false);
      return;
    }

    if (stored.status !== 'ok' || !selected) {
      const reauthenticate: UnlockState = {
        phase: 'reauthenticate-required',
        reason: 'enrollment-changed',
      };
      await clearAuthority(reauthenticate);
      return;
    }

    // The fingerprint proved who they are; it cannot prove the session behind it is still
    // alive. A session sealed away yesterday is expired today, and restoring it unchecked is
    // how an unlock landed the owner inside an app where nothing loaded.
    unlockedRefreshContext.current = stored.session;
    const checked = await resumeProtectedSession(stored.session, current);
    checkpoint();
    if (checked.status !== 'ok') {
      if (checked.status === 'protection-lost') {
        unlockedRefreshContext.current = null;
        setUnlockState({ phase: 'reauthenticate-required', reason: 'protection-lost' });
        return;
      }
      if (checked.status === 'offline') {
        setSession(null);
        setUnlockState({ phase: 'session-unavailable' });
        return;
      }
      // The enrolment survives: the sensor did its job. A rejected refresh is stale; an
      // offline refresh cannot produce the access token required to enter the app. In both
      // cases password sign-in may replace the session and must re-seal the protected copy.
      await runtime.sessions.clearLocalState();
      checkpoint();
      setSession(null);
      // The gesture succeeded, so neither of these may be worded as a fingerprint problem.
      // A refused token means a second gesture hands over the same dead credential, and only
      // the password replaces it. A flat network means the sealed token is very likely still
      // good, so the sensor stays on offer and one more touch works once the phone is back on.
      unlockedRefreshContext.current = null;
      askForPassword('session-expired', false);
      return;
    }

    unlockedRefreshContext.current = null;
    setUnlockState({ phase: 'unlocked' });
    setSession(checked.session);
    setDestination({ route: 'Tabs' });
    } catch {
      if (current()) askForPassword('failed', false);
    } finally {
      if (unlockInFlight.current === generation) unlockInFlight.current = null;
    }
  }, [
    askForPassword,
    clearAuthority,
    markBiometricProtectionLost,
    resumeProtectedSession,
    revalidateSession,
    runtime.biometric,
    runtime.sessions,
    setSession,
  ]);

  // The owner chose to type instead. Nothing has gone wrong with the fingerprint, so it stays
  // offered - this used to be a one-way door out of the sensor until the app was restarted.
  const usePassword = useCallback(() => {
    askForPassword('cancelled', biometricEnabledRef.current);
  }, [askForPassword]);

  const signOut = useCallback(async () => {
    invalidateUnlock();
    // Invalidate discovery before awaiting logout so old account metadata cannot return.
    discoveryRequest.current += 1;
    signInRequest.current += 1;
    const current = sessionRef.current;
    settleReauth(false);
    const generation = unlockGeneration.current;
    biometricEnabledRef.current = false;
    unlockedRefreshContext.current = null;
    accountRef.current = null;
    setAccount(null);
    setWorkspaces([]);
    setSession(null);
    setUnlockState({ phase: 'prompting' });
    setDestination({ route: 'Discovery' });
    // Take the handset off the notification list before the session goes, or the account
    // keeps a phone registered that nobody is signed in on any more.
    if (current) void unregisterDeviceForPush(pushPorts, current);
    registeredSessionId.current = null;
    const outcomes = await Promise.allSettled([
      runtime.sessions.logoutCurrentSession(current),
      runtime.biometric.disable(),
      clearSelectedAccount(runtime.secureStorage),
    ]);
    if (generation !== unlockGeneration.current) return;
    const revocation = outcomes[0];
    setLogoutNotice(revocation.status === 'rejected' || !revocation.value.ok
      ? 'Signed out on this phone. We could not confirm sign-out with the server.' : null);
    biometricEnabledRef.current = false;
    unlockedRefreshContext.current = null;
    setBiometricRecoveryMessage(null);
    accountRef.current = null;
    setAccount(null);
    setWorkspaces([]);
    setSession(null);
    // Signing out takes the enrolment with it, by design - leaving a refresh token sealed on a
    // phone nobody is signed in on is a way back into the account. So the sensor is not offered.
    setCanRetryFingerprint(false);
    setUnlockState({ phase: 'prompting' });
    setDestination({ route: 'Discovery' });
  }, [
    pushPorts,
    runtime.biometric,
    runtime.secureStorage,
    runtime.sessions,
    setSession,
    settleReauth,
  ]);

  const switchAccount = useCallback(() => signOut(), [signOut]);

  // Moving to another business is not a sign-out, and it no longer costs the owner their
  // fingerprint. The phone has room for exactly one protected entry and the one it is holding
  // belongs to the business being left, so it cannot be carried across as it stands - but
  // answering that by turning fingerprint unlock off, and sending the owner to a "set it up
  // again" screen, was the biggest hammer in the box for it. The entry is left where it is and
  // marked stale instead, and the password for the business being opened re-seals it onto that
  // business. One sensor prompt, inside a sign-in they were making anyway, and fingerprint
  // unlock never reads as switched off.
  const switchWorkspace = useCallback(
    async (workspace: { tenantId: string; displayLabel: string }) => {
      const current = accountRef.current;
      if (!current || workspace.tenantId.trim() === current.tenantId) return;
      settleReauth(false);
      const selected = await selectAccount({
        tenantId: workspace.tenantId,
        tenantLabel: workspace.displayLabel,
        email: current.email,
      });
      if (!selected) return;
      // The session for the business being left goes. The enrolment stays.
      await runtime.sessions.clearLocalState();
      setBiometricRecoveryMessage(null);
      setSession(null);
      // What is sealed behind the fingerprint belongs to the business being left.
      askForPassword('cancelled', false);
      setDestination({ route: 'Unlock' });
    },
    [askForPassword, runtime.sessions, selectAccount, setSession, settleReauth],
  );

  return {
    destination,
    account: displayAccount,
    session,
    foregroundAccessCheck,
    foregroundValidationPending: session !== null && foregroundValidationSession === session,
    workspaces,
    availability,
    screenLockAvailable,
    screenLockEnabled,
    unlockState,
    canRetryFingerprint,
    biometricRecoveryMessage,
    biometricRecoveryKey,
    api: runtime.api,
    secureStorage: runtime.secureStorage,
    sessions: runtime.sessions,
    biometric: runtime.biometric,
    discover,
    selectAccount,
    signIn,
    getSavedPassword: Platform.OS === 'android' && NativeModules.VeyvizSecureSession?.selectSavedPassword ? getSavedPassword : undefined,
    enableBiometric,
    continueWithoutBiometric,
    completePasswordFallback,
    unlock,
    usePassword,
    requestReauth,
    refreshSession,
    signOut,
    logoutNotice,
    rememberedEmail,
    switchAccount,
    switchWorkspace,
  };
}

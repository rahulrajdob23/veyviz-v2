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
import { registerDeviceForPush, unregisterDeviceForPush } from '../push/registerDeviceForPush';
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
  resolveAvailability,
  shouldRequireUnlock,
  type BiometricAvailability,
  type PasswordFallbackReason,
  type UnlockState,
} from './biometricState';
import { BiometricSessionStore, type BiometricStoredSession } from './biometricStore';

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
// Both of these used to describe the app's own storage at the owner - "your protected
// session" is not a thing anybody outside this file has heard of. They now say what the
// owner can act on, and the second names the cause that is behind it nearly every time:
// Android throws this key away by design the moment the fingerprints on the phone change.
const BIOMETRIC_PROTECTION_LOST_MESSAGE =
  'Fingerprint unlock could not be set up on this phone, so it stays off for now. Try turning it on again below.';
const BIOMETRIC_STORAGE_RECOVERY_MESSAGE =
  'Fingerprint unlock is no longer saved on this phone, so it has been turned off. This usually happens after the fingerprints on the phone change. Turn it on again below.';

// The discovery response is meant to carry a business name. When it carries the tenant's own
// identifier instead - "kgf-studio" - that is not a name, and printing it puts an internal
// key on Home and on the More hub. Returning null lets those screens do what they already do
// when no name arrived: name the person, or say nothing. Compared as written, so a real name
// whose slug happens to be the identifier ("KGF Studio") is kept.
function humanWorkspaceLabel(tenantId: string, displayLabel: string): string | null {
  const label = displayLabel.trim();
  if (!label || label.toLowerCase() === tenantId.trim().toLowerCase()) return null;
  return label;
}

// The sign-in screens have no choice but to print something where the business name goes -
// the picker row, and the heading above the password box - so they get an honest stand-in
// instead of the identifier. This is deliberately not what humanWorkspaceLabel returns:
// null there is what tells the workspace switcher to list nothing at all, and a switcher
// offering two rows both reading "Your business" would be worse than one offering none.
const UNNAMED_WORKSPACE = 'Your business';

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
  const unlockInFlight = useRef<number | null>(null);
  const authPhase = useRef<UnlockState['phase']>('prompting');
  const invalidateUnlock = useCallback(() => {
    unlockGeneration.current += 1;
    unlockedRefreshContext.current = null;
    runtime.sessions.cancelPendingAuthority();
    void runtime.biometric.cancel().catch(() => undefined);
  }, [runtime]);
  const sessionRef = useRef<AuthSession | null>(null);
  const biometricEnabledRef = useRef(false);
  // Refresh-token rotation is kept only in live memory until the next unlock gesture. Writing
  // authentication-required storage here would open a fingerprint sheet during background work.
  const pendingBiometricSession = useRef<AuthSession | null>(null);
  // A successful gesture can wait for the network without asking for another gesture or
  // a password. This refresh-only context never admits Tabs and is dropped at the next lock.
  const unlockedRefreshContext = useRef<BiometricStoredSession | null>(null);
  // "Require unlock after" is a stored choice that arrives a beat after launch. Held in a ref
  // and read at the moment a decision is made, because as an effect dependency it would
  // re-run the whole launch bootstrap the instant the stored value landed.
  const gracePeriodRef = useRef(dependencies.gracePeriodMs ?? GRACE_PERIODS.fiveMinutes);
  gracePeriodRef.current = dependencies.gracePeriodMs ?? GRACE_PERIODS.fiveMinutes;
  // Set when the session sealed behind the fingerprint is known to be dead. Re-sealing the
  // protected key costs its own sensor prompt, so it is only worth doing when the copy in
  // there is actually stale - see completePasswordFallback.
  const protectedSessionStale = useRef(false);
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
  const [destination, setDestination] = useState<LaunchDestination | null>(null);
  const [account, setAccount] = useState<SelectedAccount | null>(null);
  const [session, setSessionState] = useState<AuthSession | null>(null);
  const [workspaces, setWorkspaces] = useState<MobileTenantDiscovery['tenants']>([]);
  const [availability, setAvailability] = useState<BiometricAvailability>('no-hardware');
  const [unlockState, setUnlockStateRaw] = useState<UnlockState>({ phase: 'prompting' });
  const setUnlockState = useCallback((next: UnlockState) => {
    authPhase.current = next.phase;
    setUnlockStateRaw(next);
  }, []);
  const [logoutNotice, setLogoutNotice] = useState<string | null>(null);
  const [biometricRecoveryMessage, setBiometricRecoveryMessage] = useState<string | null>(null);
  // Whether the sensor is still a way in from the password screen. See askForPassword.
  const [canRetryFingerprint, setCanRetryFingerprint] = useState(false);

  const setSession = useCallback((next: AuthSession | null) => {
    // Nothing has changed for anybody if the session that came back says exactly what the one
    // in hand already said, so it is not published as a change. Every caller routes through
    // here - coming back to the app, a renewal, an unlock - which is why the guard lives here
    // rather than at the one call site that happened to be noticed.
    if (sameSession(sessionRef.current, next)) return;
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
      invalidateUnlock();
      const generation = unlockGeneration.current;
      await Promise.allSettled([runtime.biometric.disable(), runtime.sessions.clearLocalState()]);
      if (generation !== unlockGeneration.current) return;
      biometricEnabledRef.current = false;
      pendingBiometricSession.current = null;
      unlockedRefreshContext.current = null;
      protectedSessionStale.current = false;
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

  const rememberRotatedBiometricSession = useCallback(
    (previous: Pick<AuthSession, 'refreshToken'>, next: AuthSession) => {
      if (!biometricEnabledRef.current || previous.refreshToken === next.refreshToken) return;
      // Production Keycloak revokes the previous refresh token. Keep its replacement in memory,
      // but never write the authenticated store from renewal or foreground revalidation. The
      // next owner-initiated unlock uses one protected write as both authentication and reseal.
      pendingBiometricSession.current = next;
      protectedSessionStale.current = true;
    },
    [],
  );

  const markBiometricProtectionLost = useCallback(async () => {
    const generation = unlockGeneration.current;
    // A failed protected write leaves no honest enrolment to promise. Remove both persistent
    // copies, keep the live session only in memory, and require re-enrolment before Tabs.
    await Promise.allSettled([runtime.biometric.disable(), runtime.sessions.clearLocalState()]);
    if (generation !== unlockGeneration.current) return;
    biometricEnabledRef.current = false;
    pendingBiometricSession.current = null;
    protectedSessionStale.current = false;
    setBiometricRecoveryMessage(BIOMETRIC_PROTECTION_LOST_MESSAGE);
  }, [runtime.biometric, runtime.sessions]);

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
    try {
      const biometricEnabled = biometricEnabledRef.current;
      const result = biometricEnabled
        ? await runtime.sessions.refreshProtectedSession(current)
        : await (async () => {
            await runtime.sessions.saveSession(current);
            return runtime.sessions.refreshStoredSession();
          })();
      // Token rotation and password replacement can keep the same session id.
      if (sessionRef.current !== current) return 'stale';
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
      rememberRotatedBiometricSession(current, next);
      setSession(next);
      return changed ? 'renewed' : 'retry';
    } catch {
      return 'retry';
    }
  }, [rememberRotatedBiometricSession, runtime.sessions, setSession]);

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
      isCurrent: () => boolean = () => true,
    ): Promise<
      { status: 'ok'; session: AuthSession } | { status: 'offline' } | { status: 'rejected' }
    > => {
      try {
        if (biometricEnabledRef.current) {
          const result = await runtime.sessions.revalidateProtectedSession(candidate);
          if (!isCurrent()) return { status: 'rejected' };
          if (!result.ok) {
            if (result.retainedSession) {
              rememberRotatedBiometricSession(candidate, result.retainedSession);
              return { status: 'ok', session: result.retainedSession };
            }
            if (result.error.retryable) return { status: 'offline' };
            // This call presented the refresh token. Refused, it is dead - and the copy
            // sealed behind the fingerprint is the same token or an older one.
            sealedTokenRefused.current = true;
            return { status: 'rejected' };
          }
          rememberRotatedBiometricSession(candidate, result.data);
          return { status: 'ok', session: result.data };
        }
        await runtime.sessions.saveSession(candidate);
        if (!isCurrent()) return { status: 'rejected' };
        const result = await runtime.sessions.bootstrapForForeground();
        if (!isCurrent()) return { status: 'rejected' };
        if (result.session) return { status: 'ok', session: result.session };
        return result.status === 'error' && result.error.retryable
          ? { status: 'offline' }
          : { status: 'rejected' };
      } catch {
        return { status: 'offline' };
      }
    },
    [rememberRotatedBiometricSession, runtime.sessions],
  );

  // A protected biometric entry deliberately has no access token. A successful gesture
  // therefore resumes authority by rotating the protected refresh token through the same
  // runtime checks as every other renewal, including tenant/device/principal and /me proof.
  const resumeProtectedSession = useCallback(
    async (
      candidate: BiometricStoredSession,
      isCurrent: () => boolean = () => true,
    ): Promise<
      { status: 'ok'; session: AuthSession } | { status: 'offline' } | { status: 'rejected' }
    > => {
      try {
        const result = await runtime.sessions.refreshProtectedSession(candidate);
        if (!isCurrent()) return { status: 'rejected' };
        if (result.ok) {
          rememberRotatedBiometricSession(candidate, result.data);
          return { status: 'ok', session: result.data };
        }
        if (result.retainedSession) {
          rememberRotatedBiometricSession(candidate, result.retainedSession);
          return { status: 'ok', session: result.retainedSession };
        }
        if (result.error.retryable) return { status: 'offline' };
        sealedTokenRefused.current = true;
        return { status: 'rejected' };
      } catch {
        return { status: 'offline' };
      }
    },
    [rememberRotatedBiometricSession, runtime.sessions],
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
        const tenants = result.data.tenants.filter(
          (tenant) => tenant.tenantId.trim() && tenant.displayLabel.trim(),
        );
        // What the sign-in screen lists and what the rest of the app calls "your business"
        // are not the same thing. The picker needs every workspace this login can reach;
        // Home and the More hub need a name, and a workspace whose only label is its own
        // identifier has not got one.
        setWorkspaces(
          tenants.filter((tenant) => humanWorkspaceLabel(tenant.tenantId, tenant.displayLabel)),
        );
        // These labels are the very first list anyone sees in this app, and whichever row is
        // tapped becomes the heading above the password box. A workspace whose only label is
        // its own identifier would put that identifier in both places, so it is replaced here,
        // once, rather than at each screen that happens to render it.
        const labelled = tenants.map((tenant) => ({
          ...tenant,
          displayLabel:
            humanWorkspaceLabel(tenant.tenantId, tenant.displayLabel) ?? UNNAMED_WORKSPACE,
        }));
        // Two businesses that both arrived without a name were both listed as "Your business",
        // one above the other, and there is no picking between two rows that read identically -
        // nor, after guessing wrong, any way to tell which one has already been tried. A number
        // claims nothing about either business, which is the honest position: the app has not
        // been told their names. Only applied when there is genuinely more than one, so a
        // single unnamed business still reads as a sentence rather than as a list entry.
        const unnamed = labelled.filter((tenant) => tenant.displayLabel === UNNAMED_WORKSPACE);
        if (unnamed.length > 1) {
          unnamed.forEach((tenant, index) => {
            tenant.displayLabel = `${UNNAMED_WORKSPACE} ${index + 1}`;
          });
        }
        return { ...result, data: { tenants: labelled } };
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
      const [bootstrap, enabled, biometricCapability, storedAccount] = await Promise.all([
        runtime.sessions.bootstrapForLaunch(),
        runtime.biometric.isEnabled(),
        capability,
        loadSelectedAccount(runtime.secureStorage),
      ]);
      if (cancelled) return;

      const nextAvailability = resolveAvailability(biometricCapability);
      const storedLabel = storedAccount
        ? humanWorkspaceLabel(storedAccount.tenantId, storedAccount.tenantLabel)
        : null;
      // A phone that signed in before any of this existed has the identifier written into the
      // account it remembers, and that account is what the lock screen greets the owner with
      // every time they come back. Cleaned once on the way out of storage.
      const remembered = storedAccount
        ? { ...storedAccount, tenantLabel: storedLabel ?? UNNAMED_WORKSPACE }
        : null;
      accountRef.current = remembered;
      setAccount(remembered);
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
        // The enrolment survives, but the app is going all the way back to sign-in, so what is
        // sealed inside it is not the session the owner will end up holding. Marking it stale
        // is what makes the next accepted password re-seal it, inside a gesture they are
        // making anyway, rather than leaving a fingerprint that opens a login already dead.
        protectedSessionStale.current = enabled;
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
    if (biometricEnabledRef.current) protectedSessionStale.current = true;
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
          invalidateUnlock();
          backgroundedAt.current = now();
          if (biometricEnabledRef.current) void runtime.sessions.clearLocalState();
          return;
        }
        if (status !== 'active') return;
        void (async () => {
          const current = sessionRef.current;
          // Settings turns fingerprint unlock on and off against the same store without going
          // anywhere near this code, so the enrolment is re-read here rather than trusted from
          // memory. Held stale, turning it off in Settings left the gate still armed against a
          // key that was no longer there, and turning it on left no gate at all until relaunch.
          biometricEnabledRef.current = await runtime.biometric.isEnabled();
          if (sessionRef.current !== current) return;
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
          const checked = await revalidateSession(current);
          if (sessionRef.current !== current || accountRef.current?.tenantId !== current.tenantId) return;
          if (checked.status === 'ok') {
            setSession(checked.session);
            return;
          }
          // A flat network is not a reason to sign anyone out; the screens say so for
          // themselves. Only an outright refusal costs a password.
          if (checked.status === 'rejected') void requestReauth();
        })();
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
    const sessionId = session?.sessionId?.trim();
    if (!session || !sessionId || registeredSessionId.current === sessionId) return;
    registeredSessionId.current = sessionId;
    void registerDeviceForPush(pushPorts, session);
  }, [pushPorts, session]);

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
      return selected;
    },
    [invalidateUnlock, runtime.secureStorage],
  );

  const signIn = useCallback(
    async (password: string, username?: string): Promise<{ ok: boolean; message?: string }> => {
      if (signInFlight.current === unlockGeneration.current) return { ok: false, message: 'Sign-in is already in progress.' };
      invalidateUnlock();
      const generation = unlockGeneration.current;
      signInFlight.current = generation;
      try {
      const phase = authPhase.current;
      const request = ++signInRequest.current;
      let selected = accountRef.current;
      if (!selected) return { ok: false, message: SELECT_WORKSPACE };
      if (username !== undefined && username.trim().toLowerCase() !== selected.email.toLowerCase()) {
        const changed = createSelectedAccount({ ...selected, email: username.trim() });
        if (!changed) return { ok: false, message: 'Enter a valid username.' };
        await runtime.biometric.disable();
        if (request !== signInRequest.current || generation !== unlockGeneration.current || accountRef.current !== selected) return { ok: false, message: SIGN_IN_FAILURE };
        biometricEnabledRef.current = false;
        selected = changed;
        accountRef.current = changed;
        setAccount(changed);
      }
      setLogoutNotice(null);
      const isCurrent = () => request === signInRequest.current && generation === unlockGeneration.current && authPhase.current === phase && accountRef.current === selected;
      try {
        const device = await deviceInfo();
        if (!isCurrent()) return { ok: false, message: SIGN_IN_FAILURE };
        const result = await runtime.api.signIn({
          tenantId: selected.tenantId,
          email: selected.email,
          password,
          device,
        });
        // A response for the previous login cannot persist or publish its authority.
        if (!isCurrent()) return { ok: false, message: SIGN_IN_FAILURE };
        if (!result.ok) return { ok: false, message: signInMessage(result.error.status) };
        if (!sessionMatchesAccount(result.data, selected)) {
          await runtime.sessions.clearLocalState();
          return { ok: false, message: SIGN_IN_FAILURE };
        }
        pendingBiometricSession.current = null;
        unlockedRefreshContext.current = null;
        // A password sign-in is what replaces a refresh token the server had refused, so the
        // sensor becomes a real way in again from here.
        sealedTokenRefused.current = false;
        await runtime.sessions.saveSession(result.data);
        if (!isCurrent()) return { ok: false, message: SIGN_IN_FAILURE };
        await saveSelectedAccount(runtime.secureStorage, selected);
        if (!isCurrent()) return { ok: false, message: SIGN_IN_FAILURE };
        setSession(result.data);
        return { ok: true };
      } catch {
        if (!isCurrent()) return { ok: false, message: SIGN_IN_FAILURE };
        await runtime.sessions.clearLocalState().catch(() => undefined);
        if (!isCurrent()) return { ok: false, message: SIGN_IN_FAILURE };
        setSession(null);
        return { ok: false, message: SIGN_IN_FAILURE };
      }
      } catch { return { ok: false, message: SIGN_IN_FAILURE }; }
      finally { if (signInFlight.current === generation) signInFlight.current = null; }
    },
    [deviceInfo, invalidateUnlock, runtime.api, runtime.biometric, runtime.secureStorage, runtime.sessions, setSession],
  );

  const enableBiometric = useCallback(async (): Promise<boolean> => {
    const current = sessionRef.current;
    if (!current) return false;
    const generation = unlockGeneration.current;
    const selected = accountRef.current;
    try {
      await runtime.biometric.enable(current);
      if (generation !== unlockGeneration.current || sessionRef.current !== current || accountRef.current !== selected) return false;
      biometricEnabledRef.current = true;
      pendingBiometricSession.current = null;
      protectedSessionStale.current = false;
      setBiometricRecoveryMessage(null);
      setDestination({ route: 'Tabs' });
      return true;
    } catch {
      if (generation !== unlockGeneration.current) return false;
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
      pendingBiometricSession.current = null;
      setDestination({ route: 'Tabs' });
    });
  }, [invalidateUnlock, runtime.biometric]);

  const completePasswordFallback = useCallback(async (): Promise<boolean> => {
    const current = sessionRef.current;
    if (!current) return false;
    const generation = unlockGeneration.current;
    const selected = accountRef.current;
    const isCurrent = () => generation === unlockGeneration.current && sessionRef.current === current && accountRef.current === selected;
    // The password has just been accepted, so whatever was waiting on proof of identity has
    // it - including Settings, which will not turn fingerprint unlock off without one.
    settleReauth(true);
    if (await runtime.biometric.isEnabled()) {
      if (!isCurrent()) return false;
      // Re-sealing the protected key raises a fingerprint dialog of its own, because that key
      // can only be written behind a gesture. That is worth one prompt when the session
      // sealed inside it is known to be dead, and it is a third prompt for nothing when the
      // owner simply dismissed the first one - which is what they were being given.
      if (!protectedSessionStale.current && !pendingBiometricSession.current) {
        // Password fallback stays memory-only; reseal on the next intentional unlock.
        pendingBiometricSession.current = current;
        setDestination({ route: 'Tabs' });
        return true;
      }
      try {
        await runtime.biometric.enable(current);
        if (!isCurrent()) return false;
        protectedSessionStale.current = false;
        pendingBiometricSession.current = null;
        biometricEnabledRef.current = true;
        setBiometricRecoveryMessage(null);
        setDestination({ route: 'Tabs' });
        return true;
      } catch {
        if (!isCurrent()) return false;
        await markBiometricProtectionLost();
      }
    }
    return false;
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
    const pending = pendingBiometricSession.current;

    // A renewal already authenticated this session with the server while the app was open.
    // The protected write is now the unlock gesture: one owner-initiated fingerprint prompt
    // both proves presence and replaces the revoked protected refresh token.
    if (pending) {
      if (!selected || !sessionMatchesAccount(pending, selected)) {
        await clearAuthority({
          phase: 'reauthenticate-required',
          reason: 'enrollment-changed',
        });
        return;
      }
      const checked = await revalidateSession(pending, current);
      checkpoint();
      if (checked.status !== 'ok') {
        protectedSessionStale.current = true;
        await runtime.sessions.clearLocalState();
        checkpoint();
        setSession(null);
        // Nothing went wrong with the sensor here, so the owner must not be told it did. A
        // refused token means the sign-in has ended and only a password replaces it; a flat
        // network means the token is probably fine and one more touch will work once the
        // connection is back, so the sensor stays on offer for that one.
        askForPassword(
          checked.status === 'offline' ? 'offline' : 'session-expired',
          checked.status === 'offline',
        );
        return;
      }
      try {
        await runtime.biometric.enable(checked.session);
        checkpoint();
      } catch {
        if (!current()) return;
        await markBiometricProtectionLost();
        if (!current()) return;
        setSession(null);
        setUnlockState({
          phase: 'reauthenticate-required',
          reason: 'protection-lost',
        });
        return;
      }
      pendingBiometricSession.current = null;
      protectedSessionStale.current = false;
      biometricEnabledRef.current = true;
      setBiometricRecoveryMessage(null);
      setUnlockState({ phase: 'unlocked' });
      setSession(checked.session);
      setDestination({ route: 'Tabs' });
      return;
    }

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
      setBiometricRecoveryMessage(BIOMETRIC_STORAGE_RECOVERY_MESSAGE);
      return;
    }

    // What came out belongs to the other business - the owner changed which business they
    // are in and has not put its password in yet. Nothing at all is wrong with their
    // fingerprint, so nothing is destroyed and they are not told their fingerprints changed;
    // the password for the business they picked is what re-seals the entry onto it.
    if (stored.status === 'ok' && selected && !sessionMatchesAccount(stored.session, selected)) {
      protectedSessionStale.current = true;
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
      if (checked.status === 'offline') {
        setSession(null);
        setUnlockState({ phase: 'session-unavailable' });
        return;
      }
      // The enrolment survives: the sensor did its job. A rejected refresh is stale; an
      // offline refresh cannot produce the access token required to enter the app. In both
      // cases password sign-in may replace the session and must re-seal the protected copy.
      protectedSessionStale.current = true;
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
    pendingBiometricSession.current = null;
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
    pendingBiometricSession.current = null;
    unlockedRefreshContext.current = null;
    protectedSessionStale.current = false;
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
      pendingBiometricSession.current = null;
      setBiometricRecoveryMessage(null);
      setSession(null);
      protectedSessionStale.current = biometricEnabledRef.current;
      // What is sealed behind the fingerprint belongs to the business being left.
      askForPassword('cancelled', false);
      setDestination({ route: 'Unlock' });
    },
    [askForPassword, runtime.sessions, selectAccount, setSession, settleReauth],
  );

  return {
    destination,
    account,
    session,
    workspaces,
    availability,
    unlockState,
    canRetryFingerprint,
    biometricRecoveryMessage,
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
    refreshSession,
    signOut,
    logoutNotice,
    switchAccount,
    switchWorkspace,
  };
}

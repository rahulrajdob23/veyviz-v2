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
  nextUnlockState,
  resolveAvailability,
  shouldRequireUnlock,
  type BiometricAvailability,
  type UnlockOutcome,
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
const BIOMETRIC_PROTECTION_LOST_MESSAGE =
  'Fingerprint unlock was turned off because Veyviz could not save your protected session. Turn it on again below.';
const BIOMETRIC_STORAGE_RECOVERY_MESSAGE =
  'Fingerprint unlock was turned off because its protected session could not be read. Turn it on again below.';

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
  const sessionRef = useRef<AuthSession | null>(null);
  const biometricEnabledRef = useRef(false);
  // Refresh-token rotation is kept only in live memory until the next unlock gesture. Writing
  // authentication-required storage here would open a fingerprint sheet during background work.
  const pendingBiometricSession = useRef<AuthSession | null>(null);
  // "Require unlock after" is a stored choice that arrives a beat after launch. Held in a ref
  // and read at the moment a decision is made, because as an effect dependency it would
  // re-run the whole launch bootstrap the instant the stored value landed.
  const gracePeriodRef = useRef(dependencies.gracePeriodMs ?? GRACE_PERIODS.fiveMinutes);
  gracePeriodRef.current = dependencies.gracePeriodMs ?? GRACE_PERIODS.fiveMinutes;
  // Set when the session sealed behind the fingerprint is known to be dead. Re-sealing the
  // protected key costs its own sensor prompt, so it is only worth doing when the copy in
  // there is actually stale - see completePasswordFallback.
  const protectedSessionStale = useRef(false);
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
  const [unlockState, setUnlockState] = useState<UnlockState>({ phase: 'prompting' });
  const [biometricRecoveryMessage, setBiometricRecoveryMessage] = useState<string | null>(null);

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
      await Promise.allSettled([runtime.biometric.disable(), runtime.sessions.clearLocalState()]);
      biometricEnabledRef.current = false;
      pendingBiometricSession.current = null;
      protectedSessionStale.current = false;
      setBiometricRecoveryMessage(null);
      setSession(null);
      if (nextUnlockState) setUnlockState(nextUnlockState);
    },
    [runtime.biometric, runtime.sessions, setSession],
  );

  const settleReauth = useCallback((confirmed: boolean) => {
    const resolve = pendingReauth.current;
    pendingReauth.current = null;
    resolve?.(confirmed);
  }, []);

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
    // A failed protected write leaves no honest enrolment to promise. Remove both persistent
    // copies, keep the live session only in memory, and require re-enrolment before Tabs.
    await Promise.allSettled([runtime.biometric.disable(), runtime.sessions.clearLocalState()]);
    biometricEnabledRef.current = false;
    pendingBiometricSession.current = null;
    protectedSessionStale.current = false;
    setBiometricRecoveryMessage(BIOMETRIC_PROTECTION_LOST_MESSAGE);
  }, [runtime.biometric, runtime.sessions]);

  // Renew the token now, whatever the clock says. This is the answer to a rejected request,
  // and it is what the timer further down fires just before expiry. It was already possible -
  // the session carries a refresh token and the port has posted to the refresh endpoint since
  // it was written - and nothing in v2 had ever called it.
  const refreshSession = useCallback(async (): Promise<boolean> => {
    const current = sessionRef.current;
    if (!current) return false;
    try {
      const biometricEnabled = biometricEnabledRef.current;
      const result = biometricEnabled
        ? await runtime.sessions.refreshProtectedSession(current)
        : await (async () => {
            await runtime.sessions.saveSession(current);
            return runtime.sessions.refreshStoredSession();
          })();
      if (!result.ok) return false;
      // A renewal that lands after a sign-out, or after a switch to another business, must
      // not put the session it started from back on screen.
      if (sessionRef.current?.sessionId !== current.sessionId) return false;
      // A renewal that hands back the very token that was already being refused has renewed
      // nothing. Saying so lets the caller ask for a password instead of waiting on a screen
      // whose reload is never coming, now that an unchanged session is not published.
      const changed = !sameSession(current, result.data);
      rememberRotatedBiometricSession(current, result.data);
      setSession(result.data);
      return changed;
    } catch {
      return false;
    }
  }, [rememberRotatedBiometricSession, runtime.sessions, setSession]);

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
    ): Promise<
      { status: 'ok'; session: AuthSession } | { status: 'offline' } | { status: 'rejected' }
    > => {
      try {
        if (biometricEnabledRef.current) {
          const result = await runtime.sessions.revalidateProtectedSession(candidate);
          if (!result.ok) {
            return result.error.retryable ? { status: 'offline' } : { status: 'rejected' };
          }
          rememberRotatedBiometricSession(candidate, result.data);
          return { status: 'ok', session: result.data };
        }
        await runtime.sessions.saveSession(candidate);
        const result = await runtime.sessions.bootstrapForForeground();
        if (result.status === 'authenticated') return { status: 'ok', session: result.session };
        // The runtime hands back the session it started with when the failure was retryable,
        // and null when the server refused it outright.
        return result.session ? { status: 'offline' } : { status: 'rejected' };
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
    ): Promise<
      { status: 'ok'; session: AuthSession } | { status: 'offline' } | { status: 'rejected' }
    > => {
      try {
        const result = await runtime.sessions.refreshProtectedSession(candidate);
        if (result.ok) {
          rememberRotatedBiometricSession(candidate, result.data);
          return { status: 'ok', session: result.data };
        }
        return result.error.retryable ? { status: 'offline' } : { status: 'rejected' };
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
      try {
        const result = await runtime.api.discoverTenants({ email });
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
        return {
          ...result,
          data: {
            tenants: tenants.map((tenant) => ({
              ...tenant,
              displayLabel:
                humanWorkspaceLabel(tenant.tenantId, tenant.displayLabel) ?? UNNAMED_WORKSPACE,
            })),
          },
        };
      } catch {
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
    setUnlockState({ phase: 'password-fallback', reason: 'cancelled' });
    setDestination({ route: 'Unlock' });
    return new Promise<boolean>((resolve) => {
      pendingReauth.current = resolve;
    });
  }, [clearAuthority, runtime.sessions, setSession, settleReauth]);

  useEffect(
    () =>
      subscribeToAppState((status) => {
        if (status === 'inactive' || status === 'background') {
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
          if (
            biometricEnabledRef.current &&
            shouldRequireUnlock({
              enabled: true,
              backgroundedAt: backgroundedAt.current,
              now: now(),
              gracePeriodMs: gracePeriodRef.current,
            })
          ) {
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
  useEffect(() => {
    const expiresAt = session?.expiresAt ? Date.parse(session.expiresAt) : Number.NaN;
    if (!Number.isFinite(expiresAt)) return;
    const timer = setTimeout(
      () => void refreshSession(),
      Math.max(MIN_REFRESH_DELAY_MS, expiresAt - REFRESH_LEAD_MS - now()),
    );
    return () => clearTimeout(timer);
  }, [now, refreshSession, session]);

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
        pendingBiometricSession.current = null;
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
      pendingBiometricSession.current = null;
      protectedSessionStale.current = false;
      setBiometricRecoveryMessage(null);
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
    // The password has just been accepted, so whatever was waiting on proof of identity has
    // it - including Settings, which will not turn fingerprint unlock off without one.
    settleReauth(true);
    if (await runtime.biometric.isEnabled()) {
      // Re-sealing the protected key raises a fingerprint dialog of its own, because that key
      // can only be written behind a gesture. That is worth one prompt when the session
      // sealed inside it is known to be dead, and it is a third prompt for nothing when the
      // owner simply dismissed the first one - which is what they were being given.
      if (!protectedSessionStale.current && !pendingBiometricSession.current) {
        setDestination({ route: 'Tabs' });
        return true;
      }
      try {
        await runtime.biometric.enable(current);
        protectedSessionStale.current = false;
        pendingBiometricSession.current = null;
        biometricEnabledRef.current = true;
        setBiometricRecoveryMessage(null);
        setDestination({ route: 'Tabs' });
        return true;
      } catch {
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
      const checked = await revalidateSession(pending);
      if (checked.status !== 'ok') {
        protectedSessionStale.current = true;
        await runtime.sessions.clearLocalState();
        setSession(null);
        setUnlockState({
          phase: 'password-fallback',
          reason: checked.status === 'offline' ? 'failed' : 'cancelled',
        });
        return;
      }
      try {
        await runtime.biometric.enable(checked.session);
      } catch {
        await markBiometricProtectionLost();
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

    const stored = await runtime.biometric.read();

    // Could not read it this time, but the enrolment survives: say what happened and leave
    // the owner able to try the sensor again. This is the branch that used to un-enrol them.
    if (stored.status === 'retry') {
      setUnlockState(nextUnlockState(stored.reason));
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
      setSession(null);
      setUnlockState({ phase: 'password-fallback', reason: 'cancelled' });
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
    const checked = await resumeProtectedSession(stored.session);
    if (checked.status !== 'ok') {
      // The enrolment survives: the sensor did its job. A rejected refresh is stale; an
      // offline refresh cannot produce the access token required to enter the app. In both
      // cases password sign-in may replace the session and must re-seal the protected copy.
      protectedSessionStale.current = true;
      await runtime.sessions.clearLocalState();
      setSession(null);
      setUnlockState({
        phase: 'password-fallback',
        reason: checked.status === 'offline' ? 'failed' : 'cancelled',
      });
      return;
    }

    setUnlockState({ phase: 'unlocked' });
    setSession(checked.session);
    setDestination({ route: 'Tabs' });
  }, [
    clearAuthority,
    markBiometricProtectionLost,
    resumeProtectedSession,
    revalidateSession,
    runtime.biometric,
    runtime.sessions,
    setSession,
  ]);

  const usePassword = useCallback(() => {
    setUnlockState({ phase: 'password-fallback', reason: 'cancelled' });
  }, []);

  const signOut = useCallback(async () => {
    const current = sessionRef.current;
    settleReauth(false);
    // Take the handset off the notification list before the session goes, or the account
    // keeps a phone registered that nobody is signed in on any more.
    if (current) void unregisterDeviceForPush(pushPorts, current);
    registeredSessionId.current = null;
    await Promise.allSettled([
      runtime.sessions.logoutCurrentSession(),
      runtime.biometric.disable(),
      clearSelectedAccount(runtime.secureStorage),
    ]);
    biometricEnabledRef.current = false;
    pendingBiometricSession.current = null;
    protectedSessionStale.current = false;
    setBiometricRecoveryMessage(null);
    accountRef.current = null;
    setAccount(null);
    setWorkspaces([]);
    setSession(null);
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
      setUnlockState({ phase: 'password-fallback', reason: 'cancelled' });
      setDestination({ route: 'Unlock' });
    },
    [runtime.sessions, selectAccount, setSession, settleReauth],
  );

  return {
    destination,
    account,
    session,
    workspaces,
    availability,
    unlockState,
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
    switchAccount,
    switchWorkspace,
  };
}

import React from 'react';
import { AppState } from 'react-native';
import type { AuthSession } from '@veyviz/mobile-runtime';
import { sessionRuntime } from '../../app/runtime';
import { purgeMobilePrivateState } from '../features/session/sessionPurge';

export type MobileSessionFailure = 'offline' | 'expired' | 'restore-failed' | 'denied';

export type TerminalSessionCleanupDependencies = Readonly<{
  clearLocalAuthority(): Promise<unknown>;
  purgeProtectedState(): Promise<unknown>;
}>;

export type MobileSessionState =
  | { status: 'loading'; session: null; error: null; failure: null }
  | { status: 'signed-out'; session: null; error: null; failure: null }
  | { status: 'authenticated'; session: AuthSession; error: null; failure: null }
  | { status: 'error'; session: AuthSession | null; error: string; failure: MobileSessionFailure };

export type MobileSessionContextValue = MobileSessionState & {
  reload(): Promise<void>;
  signOut(): Promise<void>;
};

const SessionContext = React.createContext<MobileSessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<MobileSessionState>({
    status: 'loading',
    session: null,
    error: null,
    failure: null,
  });

  const restore = React.useCallback(async (source: 'launch' | 'foreground') => {
    setState({
      status: 'loading',
      session: null,
      error: null,
      failure: null,
    });

    const result =
      source === 'foreground'
        ? await sessionRuntime.bootstrapForForeground()
        : await sessionRuntime.bootstrapForLaunch();

    if (result.status === 'authenticated') {
      setState({ status: 'authenticated', session: result.session, error: null, failure: null });
      return;
    }
    if (result.status === 'signed-out') {
      setState({ status: 'signed-out', session: null, error: null, failure: null });
      return;
    }

    const failure = sessionFailure(result.error.code);
    setState({
      status: 'error',
      session: isTerminalSessionFailure(failure) ? null : result.session,
      error: userSafeSessionMessage(result.error.code),
      failure,
    });
    await purgeTerminalSessionAuthority(failure);
  }, []);

  const reload = React.useCallback(() => restore('launch'), [restore]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  React.useEffect(() => {
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener('change', (next) => {
      const returningToForeground = previous !== 'active' && next === 'active';
      previous = next;
      if (returningToForeground) void restore('foreground');
    });
    return () => subscription.remove();
  }, [restore]);

  const signOut = React.useCallback(async () => {
    await sessionRuntime.logoutCurrentSession();
    setState({ status: 'signed-out', session: null, error: null, failure: null });
  }, []);

  return (
    <SessionContext.Provider value={{ ...state, reload, signOut }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useMobileSession() {
  const value = React.useContext(SessionContext);
  if (!value) throw new Error('useMobileSession must be used within SessionProvider.');
  return value;
}

export function sessionFailure(code: string): MobileSessionFailure {
  if (code === 'MOBILE_UPSTREAM_UNAVAILABLE' || code === 'NETWORK_ERROR' || code === 'HTTP_503') {
    return 'offline';
  }
  // A bare HTTP_403 is the server saying this session is authenticated but not
  // permitted -- not that it is gone. Purging it would sign out a working
  // operator over a permission the app itself may be wrong about.
  if (code === 'HTTP_403') return 'denied';
  if (
    code === 'MOBILE_SESSION_EXPIRED' ||
    code === 'MOBILE_INVALID_AUTH_SESSION' ||
    code === 'MOBILE_AUTHORITY_MISMATCH'
  ) {
    return 'expired';
  }
  // A bare HTTP_401 (including this fallthrough) still re-authenticates --
  // that is the one action that might help -- but only a server-stated
  // reason may claim to know the session expired.
  return 'restore-failed';
}

export function isTerminalSessionFailure(failure: MobileSessionFailure) {
  return failure === 'expired' || failure === 'restore-failed';
}

export async function purgeTerminalSessionAuthority(
  failure: MobileSessionFailure,
  dependencies: TerminalSessionCleanupDependencies = productionTerminalCleanupDependencies(),
) {
  if (!isTerminalSessionFailure(failure)) return { complete: true, skipped: true } as const;
  const results = await Promise.allSettled([
    dependencies.clearLocalAuthority(),
    dependencies.purgeProtectedState(),
  ]);
  return {
    complete: results.every((result) => result.status === 'fulfilled'),
    skipped: false,
  } as const;
}

function productionTerminalCleanupDependencies(): TerminalSessionCleanupDependencies {
  return {
    clearLocalAuthority: () => sessionRuntime.clearLocalState(),
    purgeProtectedState: () => purgeMobilePrivateState(),
  };
}

export function userSafeSessionMessage(code: string) {
  const failure = sessionFailure(code);
  if (failure === 'offline') {
    return 'Veyviz could not verify your session. Check your connection and retry.';
  }
  if (failure === 'expired') {
    return 'Your session has expired. Sign in again to continue.';
  }
  if (failure === 'denied') {
    return 'This account is not permitted to use the app on this session.';
  }
  return 'Your session could not be restored. Please sign in again.';
}

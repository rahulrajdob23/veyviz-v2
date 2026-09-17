'use client';

import * as React from 'react';
import { useSession } from 'next-auth/react';
import {
  fetchLegalAcceptanceStatus,
  isLegalStatusUnauthorized,
  type LegalAcceptanceStatus,
} from '@/lib/legal';
import { recoverExpiredLegalSession } from '@/lib/legal-session-recovery';

type LegalAcceptanceState = {
  status: LegalAcceptanceStatus | null;
  loading: boolean;
  error: string | null;
};

type LegalAcceptanceContextValue = LegalAcceptanceState & {
  refresh: () => Promise<void>;
};

const LegalAcceptanceContext = React.createContext<LegalAcceptanceContextValue | null>(null);

/**
 * True for a session signed in against the platform operator realm.
 *
 * LEGAL-001: staff are not customers. The three active legal documents are CUSTOMER end-user terms
 * and must not be seeded onto the operator realm, so an operator has no acceptance rows and never
 * will — and `PlatformRealmGuard` refuses `/api/legal/me` for that realm anyway, because a platform
 * operator has no business calling a customer API. The console therefore does not ask.
 *
 * The ONE definition, imported by `AppShell` rather than restated there: two notions of who an
 * operator is, able to disagree, is the defect class this repository keeps finding. The flag itself
 * is stamped server-side in the NextAuth session callback, where `PLATFORM_OPERATOR_REALM` is
 * readable; `=== true` because it arrives as JSON and nothing else may read as an operator.
 */
export function isOperatorSession(
  session: { isPlatformOperator?: boolean } | null | undefined,
): boolean {
  return session?.isPlatformOperator === true;
}

function formatLegalError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return 'Failed to load legal acceptance status.';
}

export function LegalAcceptanceProvider({ children }: { children: React.ReactNode }) {
  const { data: session, status: sessionStatus } = useSession();
  const operatorSession = isOperatorSession(session);
  const requestIdRef = React.useRef(0);
  const logoutInProgressRef = React.useRef(false);
  const recoverySession = React.useMemo(
    () => ({
      tenant: session?.tenant ?? undefined,
      idToken: session?.idToken ?? undefined,
      authMode: session?.authMode ?? undefined,
    }),
    [session?.authMode, session?.idToken, session?.tenant],
  );
  const [state, setState] = React.useState<LegalAcceptanceState>({
    status: null,
    loading: sessionStatus === 'loading' || sessionStatus === 'authenticated',
    error: null,
  });

  const syncStatus = React.useCallback(async () => {
    if (sessionStatus === 'loading') {
      requestIdRef.current += 1;
      setState((current) => ({ ...current, loading: true }));
      return;
    }

    if (sessionStatus !== 'authenticated') {
      requestIdRef.current += 1;
      logoutInProgressRef.current = false;
      setState({ status: null, loading: false, error: null });
      return;
    }

    // Above the read, not around its result: an operator is never asked. The state left behind is
    // also what `AppShell`'s existing expression already reads as "nothing to gate on", so its
    // exemption and this one fail closed together instead of one silently carrying the other.
    if (operatorSession) {
      requestIdRef.current += 1;
      logoutInProgressRef.current = false;
      setState({ status: null, loading: false, error: null });
      return;
    }

    const requestId = ++requestIdRef.current;
    setState((current) => ({ ...current, loading: true, error: null }));
    try {
      const status = await fetchLegalAcceptanceStatus();
      if (requestId !== requestIdRef.current) {
        return;
      }
      setState({ status, loading: false, error: null });
    } catch (error) {
      if (requestId !== requestIdRef.current) {
        return;
      }
      if (isLegalStatusUnauthorized(error)) {
        setState({ status: null, loading: true, error: null });
        if (!logoutInProgressRef.current) {
          logoutInProgressRef.current = true;
          void recoverExpiredLegalSession(recoverySession);
        }
        return;
      }
      setState({ status: null, loading: false, error: formatLegalError(error) });
    }
  }, [operatorSession, recoverySession, sessionStatus]);

  React.useEffect(() => {
    void syncStatus();
  }, [syncStatus]);

  const contextValue = React.useMemo<LegalAcceptanceContextValue>(
    () => ({
      ...state,
      refresh: syncStatus,
    }),
    [state, syncStatus],
  );

  return (
    <LegalAcceptanceContext.Provider value={contextValue}>
      {children}
    </LegalAcceptanceContext.Provider>
  );
}

export function useLegalAcceptance(): LegalAcceptanceContextValue {
  const context = React.useContext(LegalAcceptanceContext);
  if (!context) {
    throw new Error('useLegalAcceptance must be used within LegalAcceptanceProvider.');
  }
  return context;
}

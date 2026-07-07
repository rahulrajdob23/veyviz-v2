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

function formatLegalError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return 'Failed to load legal acceptance status.';
}

export function LegalAcceptanceProvider({ children }: { children: React.ReactNode }) {
  const { data: session, status: sessionStatus } = useSession();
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
  }, [recoverySession, sessionStatus]);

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

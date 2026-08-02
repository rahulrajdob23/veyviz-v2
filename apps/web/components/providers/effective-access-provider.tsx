'use client';

import * as React from 'react';
import { useSession } from 'next-auth/react';
import type { EffectiveAccessSummary } from '@/lib/access-control';
import {
  buildEffectiveAccessScope,
  EFFECTIVE_ACCESS_IAM_MUTATION_EVENT,
  invalidateEffectiveAccessCache,
  peekEffectiveAccessCache,
  resolveEffectiveAccessSummary,
} from '@/components/providers/effective-access-cache';

export type EffectiveAccessState = {
  access: EffectiveAccessSummary | null;
  loading: boolean;
  error: string | null;
};

type EffectiveAccessContextValue = EffectiveAccessState & {
  refresh: () => Promise<void>;
  scope: string | null;
};

const EffectiveAccessContext = React.createContext<EffectiveAccessContextValue | null>(null);

async function fetchEffectiveAccessSummary(): Promise<EffectiveAccessSummary> {
  const response = await fetch('/web-api/iam/me', {
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Request failed with status ${response.status}`);
  }

  return (await response.json()) as EffectiveAccessSummary;
}

function formatAccessError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return 'Failed to load access summary.';
}

export function EffectiveAccessProvider({ children }: { children: React.ReactNode }) {
  const { status, data: session } = useSession();
  const scope = React.useMemo(() => {
    if (status !== 'authenticated' || !session) {
      return null;
    }
    return buildEffectiveAccessScope(session);
  }, [session, status]);

  const requestIdRef = React.useRef(0);
  const [state, setState] = React.useState<EffectiveAccessState>({
    access: null,
    loading: status === 'loading' || status === 'authenticated',
    error: null,
  });

  const syncAccess = React.useCallback(
    async (force = false) => {
      const currentScope = scope;
      const currentStatus = status;

      if (currentStatus === 'loading') {
        requestIdRef.current += 1;
        setState((prev) => ({ ...prev, loading: true }));
        return;
      }

      if (currentStatus !== 'authenticated' || !currentScope) {
        requestIdRef.current += 1;
        invalidateEffectiveAccessCache();
        setState({ access: null, loading: false, error: null });
        return;
      }

      const requestId = ++requestIdRef.current;
      const cached = peekEffectiveAccessCache(currentScope);
      setState({
        access: cached?.access ?? null,
        loading: cached?.promise != null || !cached?.access,
        error: null,
      });

      try {
        const access = await resolveEffectiveAccessSummary(
          currentScope,
          fetchEffectiveAccessSummary,
          { force },
        );

        if (requestId !== requestIdRef.current) {
          return;
        }

        setState({ access, loading: false, error: null });
      } catch (error) {
        if (requestId !== requestIdRef.current) {
          return;
        }

        const cachedAfterFailure = peekEffectiveAccessCache(currentScope);
        setState({
          access: cachedAfterFailure?.access ?? null,
          loading: false,
          error: formatAccessError(error),
        });
      }
    },
    [scope, status],
  );

  React.useEffect(() => {
    void syncAccess();
  }, [syncAccess]);

  React.useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const handleIamMutation = (event: Event) => {
      const detailScope = (event as CustomEvent<{ scope?: string }>).detail?.scope?.trim();
      if (detailScope) {
        invalidateEffectiveAccessCache(detailScope);
      } else if (scope) {
        invalidateEffectiveAccessCache(scope);
      } else {
        invalidateEffectiveAccessCache();
      }

      if (status === 'authenticated' && scope) {
        void syncAccess(true);
      }
    };

    window.addEventListener(EFFECTIVE_ACCESS_IAM_MUTATION_EVENT, handleIamMutation);
    return () => {
      window.removeEventListener(EFFECTIVE_ACCESS_IAM_MUTATION_EVENT, handleIamMutation);
    };
  }, [scope, status, syncAccess]);

  const refresh = React.useCallback(async () => {
    if (!scope || status !== 'authenticated') {
      return;
    }
    await syncAccess(true);
  }, [scope, status, syncAccess]);

  const contextValue = React.useMemo<EffectiveAccessContextValue>(
    () => ({
      ...state,
      refresh,
      scope,
    }),
    [refresh, scope, state],
  );

  return (
    <EffectiveAccessContext.Provider value={contextValue}>
      {children}
    </EffectiveAccessContext.Provider>
  );
}

export function useEffectiveAccessContext(): EffectiveAccessContextValue {
  const context = React.useContext(EffectiveAccessContext);
  if (!context) {
    throw new Error('useEffectiveAccess must be used within an EffectiveAccessProvider.');
  }
  return context;
}

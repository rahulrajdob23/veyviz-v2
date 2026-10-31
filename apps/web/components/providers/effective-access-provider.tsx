'use client';

import * as React from 'react';
import { useSession } from 'next-auth/react';
import type { EffectiveAccessSummary } from '@/lib/access-control';
import { activateOperatorReadingScope, clearOperatorReadingSnapshots, operatorReadingPolicy } from '@/lib/operator-reading-cache';
import { authenticatedScope } from '@/lib/authenticated-scope';
import {
  buildEffectiveAccessScope,
  EFFECTIVE_ACCESS_CACHE_TTL_MS,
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
  activateOperatorReadingScope(authenticatedScope(session, status), operatorReadingPolicy(state.access));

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

  // EFFECTIVE_ACCESS_CACHE_TTL_MS is a promise that a summary is never served more than one TTL
  // stale. Nothing was keeping it: expiry alone scheduled no refetch, so a session that loaded IAM
  // while paying kept rendering IAM and Settings after the role behind it was downgraded. Tick at
  // the TTL and let the cache decide — this is a plain (non-forced) sync, so a tick that lands
  // inside the window returns the cached summary and issues no request. One request per TTL per
  // mounted app is exactly the freshness the TTL already claims, so no new number is introduced.
  React.useEffect(() => {
    if (status !== 'authenticated' || !scope) {
      return undefined;
    }

    const timer = setInterval(() => {
      void syncAccess();
    }, EFFECTIVE_ACCESS_CACHE_TTL_MS);

    return () => {
      clearInterval(timer);
    };
  }, [scope, status, syncAccess]);

  React.useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const handleIamMutation = (event: Event) => {
      clearOperatorReadingSnapshots();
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

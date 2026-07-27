import { useCallback, useEffect, useMemo, useState } from 'react';

import type { MobileApiError } from '../../services/mobileApiClient';
import { resolveResourceState, type ResourceState } from './resourceState';
import { useConnectivity } from './useConnectivity';

export const PAGE_LIMIT = 50; // matches DEFAULT_PAGE_LIMIT in veyvizPorts.ts
export const NOTIFICATION_LIMIT = 25; // matches boundedInteger(limit, 25, 1, 50)

export type LoaderResult<T> =
  | { ok: true; data: T; truncation?: { shown: number; capped: boolean }; stale?: boolean }
  | { ok: false; error: MobileApiError };

function requestFailed(cause: unknown): { ok: false; error: MobileApiError } {
  return {
    ok: false,
    error: {
      code: 'request_failed',
      message: cause instanceof Error ? cause.message : 'Request failed',
      retryable: true,
    },
  };
}

export function useResource<T>(
  loader: (signal: AbortSignal) => Promise<LoaderResult<T>>,
  options: { isEmpty?: (data: T) => boolean } = {},
): ResourceState<T> & { reload: () => void; refreshing: boolean } {
  const [result, setResult] = useState<LoaderResult<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const isOffline = useConnectivity();

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    // The previous result - and whatever data it carried - is left in place.
    // Clearing it here would replace an on-screen list with a loading
    // skeleton on every keystroke or filter change; `refreshing` is the
    // signal a caller uses to show that a refetch is underway instead.
    setRefreshing(true);

    loader(controller.signal)
      .then((next) => {
        if (!cancelled) setResult(next);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setResult(requestFailed(cause));
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
    // `loader` is the dependency; every call site already wraps it in
    // useCallback with the correct inputs, so there is no separate `deps`
    // option - one that a caller supplied gave the effect variable arity,
    // which React rejects.
  }, [loader, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  const state = useMemo(
    () =>
      resolveResourceState<T>({
        result: result === null ? null : result.ok ? { ok: true, data: result.data } : result,
        isEmpty: options.isEmpty,
        isOffline,
        isStale: result?.ok ? result.stale : undefined,
        truncation: result?.ok ? result.truncation : undefined,
      }),
    [result, options.isEmpty, isOffline],
  );

  return { ...state, reload, refreshing };
}

import { useCallback, useEffect, useMemo, useState } from 'react';

import type { MobileApiError } from '../../services/mobileApiClient';
import { resolveResourceState, statusForError, type ResourceState } from './resourceState';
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

// One failed poll used to replace the whole list the owner was reading with an
// error page. The last good payload is kept instead and flagged stale, which is
// what finally makes the "showing saved information" banner reachable - until
// now no loader ever set that flag, so nothing in the app could say a number was
// old. Session, permission and not-available failures still take the screen:
// quietly showing yesterday's rows after a session expired would hide the only
// prompt that offers a way back to sign-in.
function keepLastGood<T>(previous: LoaderResult<T> | null, next: LoaderResult<T>): LoaderResult<T> {
  if (next.ok || !previous?.ok) return next;
  return statusForError(next.error) === 'error' ? { ...previous, stale: true } : next;
}

// The loader that produced the held payload is remembered with it. Keeping the
// old rows is only honest for a retry of the same request; after a new search
// term or a different site those rows answer a different question, so a failure
// there has to show the failure rather than stale answers to the old question.
type HeldResult<T> = { loader: unknown; value: LoaderResult<T> };

export function useResource<T>(
  loader: (signal: AbortSignal) => Promise<LoaderResult<T>>,
  options: { isEmpty?: (data: T) => boolean } = {},
): ResourceState<T> & { reload: () => void; refreshing: boolean } {
  const [held, setHeld] = useState<HeldResult<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const isOffline = useConnectivity();
  const result = held?.value ?? null;

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    // The previous result - and whatever data it carried - is left in place.
    // Clearing it here would replace an on-screen list with a loading
    // skeleton on every keystroke or filter change; `refreshing` is the
    // signal a caller uses to show that a refetch is underway instead.
    setRefreshing(true);

    const settle = (next: LoaderResult<T>) => {
      if (cancelled) return;
      setHeld((previous) => ({
        loader,
        value: keepLastGood(previous?.loader === loader ? previous.value : null, next),
      }));
    };

    loader(controller.signal)
      .then(settle)
      .catch((cause: unknown) => settle(requestFailed(cause)))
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

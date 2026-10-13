import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { MobileApiError } from '../../services/mobileApiClient';
import { resolveResourceState, statusForError, type ResourceState } from './resourceState';
import { useConnectivity } from './useConnectivity';
import { useOptionalServices } from './ServicesContext';

export const PAGE_LIMIT = 50; // matches DEFAULT_PAGE_LIMIT in veyvizPorts.ts
export const NOTIFICATION_LIMIT = 25; // matches boundedInteger(limit, 25, 1, 50)

// How long the app is willing to wait for an answer before it admits it is not
// coming. Generous enough that a slow train connection still gets to finish -
// well past the ten seconds a good mobile round trip takes - and short enough
// that nobody is left staring at a placeholder wondering whether to force-quit.
export const RESOURCE_TIMEOUT_MS = 30_000;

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
function keepLastGood<T>(
  previous: LoaderResult<T> | null,
  next: LoaderResult<T>,
  // Whether the request that just failed was going to REPLACE what is on
  // screen (a retry, a pull-to-refresh) or ADD to it ("Show older").
  replacing: boolean,
  // Whether the phone has a connection at all right now.
  offline: boolean,
): LoaderResult<T> {
  if (next.ok || !previous?.ok) return next;
  // With no connection there is nothing to be confident about, and the app's
  // own offline screen promises "showing nothing rather than something out of
  // date". Softening a lost connection into a caption over the last numbers
  // received breaks that promise at the exact moment it matters most: the owner
  // in a lift or a basement reads a security tab that has not spoken to the
  // server in an hour as if it were live. Let it reach the offline screen.
  if (offline) return next;
  if (statusForError(next.error) !== 'error') return next;
  // "Showing saved information - may be out of date" is only true of a request
  // that was refreshing these rows. A failed "Show older" leaves every row on
  // screen exactly as fresh as it was; what went wrong is that fifty more are
  // missing, and the screen says that instead (see `moreFailed`).
  return replacing ? { ...previous, stale: true } : previous;
}

// The question the held payload answers, and the loader that fetched it.
// Keeping the old rows is only honest while the question is the same; after a
// new search term or a different site those rows answer a different question,
// so a failure there has to show the failure rather than stale answers to the
// question before it.
type HeldResult<T> = { key: unknown; loader: unknown; value: LoaderResult<T>; moreFailed: boolean };

export function useResource<T>(
  loader: (signal: AbortSignal) => Promise<LoaderResult<T>>,
  options: {
    isEmpty?: (data: T) => boolean;
    // What question these rows answer, in the caller's own words - the site,
    // the camera, the search term. Sameness used to be judged by the identity
    // of the `loader` callback, and every paged screen rebuilds that callback
    // when it asks for page two: pressing "Show older" therefore looked like a
    // brand new question, so one failed older page threw away the fifty rows
    // the owner had already pulled in. A caller that pages says which question
    // it is asking here; a caller that does not still gets the old rule.
    key?: string;
    // True while this request adds to what is already held rather than
    // replacing it. It is what tells "the numbers are old" apart from "the
    // older ones never arrived" - two different things to tell the owner. A
    // caller sets it from whether it already holds the page it is asking for,
    // never from the page number alone: the same page two gets asked for both
    // as "Show older" and as a plain refresh.
    extending?: boolean;
  } = {},
): ResourceState<T> & { reload: () => void; refreshing: boolean; moreFailed: boolean } {
  const [held, setHeld] = useState<HeldResult<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const isOffline = useConnectivity();
  // The business these rows belong to is part of the question they answer.
  // Switching workspace leaves this whole screen tree mounted - RedesignV2App
  // rebuilds the services and keeps the navigator up - so a key built only from
  // the site and the filters reads as the same string before and after. Without
  // the business in it, a failed first fetch for the one just switched to would
  // leave the previous business's rows on screen under its name. Read
  // optionally: shared pieces rendered outside the signed-in tree have no
  // provider, and no provider means there is no business to confuse.
  const tenantId = useOptionalServices()?.activeWorkspaceId ?? '';
  const key = options.key === undefined ? undefined : `${tenantId}|${options.key}`;
  const previousConnection = useRef({ isOffline, key, loader });
  useEffect(() => {
    const previous = previousConnection.current;
    previousConnection.current = { isOffline, key, loader };
    // A restored connection should answer the same question again. If the
    // question or loader changed at the same time, its normal effect already
    // starts that request; a second attempt would duplicate it.
    if (previous.isOffline && !isOffline && previous.key === key && previous.loader === loader) {
      setAttempt((value) => value + 1);
    }
  }, [isOffline, key, loader]);
  // Hide a different question's rows before its pending request settles.
  const currentHeld =
    held !== null && (key === undefined ? held.loader === loader : held.key === key) ? held : null;
  const result = currentHeld?.value ?? null;
  // Read where the result settles rather than listed as a dependency below. The
  // same page is asked for with two different intents - pressed for as "Show
  // older", then refetched in place when the owner comes back from an alert -
  // and as a dependency that change on its own would fire a second request for
  // a page already on screen.
  const extending = useRef(false);
  extending.current = options.extending === true;
  // Read where the answer settles, not where the request started: a connection
  // dropped mid-flight is why this one failed, and it is the honest thing to
  // say about it.
  const offline = useRef(false);
  offline.current = isOffline;

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    // The same question keeps its previous rows during a refresh or older-page request.
    setRefreshing(true);

    const settle = (next: LoaderResult<T>) => {
      if (cancelled) return;
      setHeld((previous) => {
        const sameQuestion =
          previous !== null &&
          (key === undefined ? previous.loader === loader : previous.key === key);
        const kept = sameQuestion ? previous : null;
        const value = keepLastGood(kept?.value ?? null, next, !extending.current, offline.current);
        return {
          key,
          loader,
          value,
          // Set only where rows survived a failure that was going to add to
          // them: the owner asked for older ones and did not get them, and
          // nothing else on screen would otherwise say so.
          moreFailed: !next.ok && value.ok && extending.current,
        };
      });
    };

    // A request that never answers used to leave a shimmering grey placeholder
    // with nothing at all to press. On a captive portal the phone still reports
    // itself as connected, so the offline screen never appeared either, and the
    // only way out was to force-quit - which on this build costs a full sign-in.
    // After the deadline the app stops waiting and says so, which puts the
    // ordinary "Try again" back in front of the owner. The controller is
    // deliberately NOT aborted here, even though the paged loaders now hand the
    // signal to the network: a request that is merely slow may still answer, and
    // rows that arrive at forty seconds are better than no rows. Pressing "Try
    // again" replaces this effect, and that cleanup does abort - so a retry
    // cannot leave the first request downloading behind it.
    const deadline = setTimeout(() => {
      if (cancelled) return;
      settle(requestFailed(new Error('The request took too long to answer')));
      setRefreshing(false);
    }, RESOURCE_TIMEOUT_MS);

    loader(controller.signal)
      .then(settle)
      .catch((cause: unknown) => settle(requestFailed(cause)))
      .finally(() => {
        clearTimeout(deadline);
        if (!cancelled) setRefreshing(false);
      });

    return () => {
      cancelled = true;
      clearTimeout(deadline);
      controller.abort();
    };
    // `loader` is the dependency; every call site already wraps it in
    // useCallback with the correct inputs, so there is no separate `deps`
    // option - one that a caller supplied gave the effect variable arity,
    // which React rejects. `key` is derived from those same inputs at every
    // call site, so listing it costs no extra fetch. `extending` is
    // deliberately not here - see the ref above.
  }, [loader, attempt, key]);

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

  return { ...state, reload, refreshing, moreFailed: currentHeld?.moreFailed ?? false };
}

import { useCallback, useRef, useState } from 'react';

import { PAGE_LIMIT, useResource } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
// One rule for reading the server's own count, shared with the alerts queue rather than
// written twice: anything that is not a real finite number stays unknown.
import { readTotal } from '../alerts/useAlerts';
import { projectRecordings, type RecordingListItem } from './recordingProjection';
import { setLastRequestId } from './supportReference';

// Pages are read back in the order they were fetched, oldest page number first,
// so the list stays in the order the owner pulled it in.
function flattenPages(pages: Map<number, RecordingListItem[]>): RecordingListItem[] {
  return Array.from(pages.entries())
    .sort(([a], [b]) => a - b)
    .flatMap(([, rows]) => rows);
}

export function useRecordings(siteId: string | undefined, cameraId?: string) {
  const services = useServices();
  // Pages are kept keyed by the page number that fetched them, in the order
  // the owner pulled them in. Keying by page number - instead of appending -
  // means a page that gets refetched (an aborted load that still resolved,
  // say) replaces itself instead of appearing in the list twice.
  const pagesRef = useRef(new Map<number, RecordingListItem[]>());
  const [page, setPage] = useState(1);
  // Mirrors `siteId` so a scope switch (a different site, or "all businesses")
  // can be told apart from a re-render of the same scope during render itself
  // - the React-documented way to reset state when a prop changes without an
  // extra effect firing a second, wasted fetch for the old page number against
  // the new site.
  // One key for both, so arriving from a camera - or leaving it - restarts the list
  // exactly the way a site switch already did.
  const scope = `${siteId ?? ''}|${cameraId ?? ''}`;
  const [loadedScope, setLoadedScope] = useState(scope);
  if (loadedScope !== scope) {
    setLoadedScope(scope);
    pagesRef.current.clear();
    setPage(1);
  }

  const loader = useCallback(
    async (signal: AbortSignal) => {
      // The signal goes to the network as well as being checked below: a camera
      // switched away from used to keep downloading its page in full before the
      // rows were discarded.
      const result = await services.api.getRecordings(
        services.session,
        siteId,
        page,
        cameraId,
        signal,
      );
      if (!result.ok) {
        // A request nobody is waiting for any more must not become the support
        // reference Help shows: the owner would quote a cancelled request's id to
        // support for a failure they never saw.
        if (!signal.aborted) setLastRequestId(result.error.requestId);
        return result;
      }
      // Already given up on - a different site or camera was picked while this
      // was in the air. These rows are discarded either way, but writing them
      // into the shared page cache would leave one site's recordings sitting
      // under another's name the next time the list is flattened.
      if (signal.aborted) return { ok: true as const, data: flattenPages(pagesRef.current) };
      const fetched = projectRecordings(result.data);
      pagesRef.current.set(page, fetched);
      const items = flattenPages(pagesRef.current);
      // The server does send its own count of everything that matched, and the port keeps it.
      // Reading it means "Show older" appears when there really is an older recording, and
      // goes away when there is not: guessing from a full page alone kept the control on
      // screen after a business whose recordings happen to be an exact multiple of the page
      // had already reached its last one. The count is still never displayed - it decides
      // whether the control exists, nothing more - and a response without one falls back to
      // the full-page signal rather than to a fabricated total.
      const total = readTotal(result.meta);
      const capped = total === null ? fetched.length >= PAGE_LIMIT : items.length < total;
      return {
        ok: true as const,
        data: items,
        truncation: { shown: items.length, capped },
      };
    },
    [services, siteId, cameraId, page],
  );

  // The site and camera are the question; the page is not. Without saying so, a
  // failed "Show older" read as a brand new question and wiped the recordings
  // already on screen (see useResource's `key`).
  //
  // "Extending" is asking for a page this list does not hold yet - what "Show
  // older" does - and never the page number alone: a retry of a page already on
  // screen is a refresh, and its failure means these rows may be out of date,
  // not that older ones are missing.
  const state = useResource<RecordingListItem[]>(loader, {
    isEmpty: (data) => data.length === 0,
    key: scope,
    extending: page > 1 && !pagesRef.current.has(page),
  });

  // Reaching the end of a page the owner already asked for is what "Show
  // older" (the same control every paged sibling screen already has) presses.
  const loadMore = useCallback(() => {
    // `state.truncated` resets to null on ANY failed fetch, not only a page
    // that turned out to be the last one - so checking it before we know
    // whether `page` is even cached made a failed page-two fetch block every
    // future retry forever. Cache membership tells the two apart: a page that
    // is cached but not capped is genuinely the end (truncated stays null on
    // purpose); a page that isn't cached is one whose fetch failed.
    if (state.refreshing || state.status === 'loading') return;
    if (pagesRef.current.has(page)) {
      if (state.truncated === null) return;
      setPage((current) => current + 1);
      return;
    }
    // `page` already advanced past the last page pagesRef actually holds,
    // which only happens when the fetch for it failed. Advancing again here
    // would skip that page for good and leave a permanent gap in the list;
    // retrying the same page is what closes it. (state.refreshing is already
    // known false here - checked above - so this always re-fires the fetch.)
    state.reload();
  }, [page, state.refreshing, state.status, state.truncated, state.reload]);

  // Pull-to-refresh starts back at the top: refetching whichever page happens
  // to be last would leave every page above it as stale as before the pull.
  const reload = useCallback(() => {
    pagesRef.current.clear();
    if (page !== 1) setPage(1);
    else state.reload();
  }, [page, state.reload]);

  return {
    ...state,
    reload,
    // A failed page keeps its place: retry re-asks for the page that failed
    // rather than resetting to page one, which would throw away every older
    // page the owner had already pulled in to get here.
    retry: state.reload,
    loadMore,
    hasMore: state.truncated !== null,
  };
}

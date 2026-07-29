import { useCallback, useRef, useState } from 'react';

import { PAGE_LIMIT, useResource } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import { projectRecordings, type RecordingListItem } from './recordingProjection';
import { setLastRequestId } from './supportReference';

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

  const loader = useCallback(async () => {
    const result = await services.api.getRecordings(services.session, siteId, page, cameraId);
    if (!result.ok) {
      setLastRequestId(result.error.requestId);
      return result;
    }
    const fetched = projectRecordings(result.data);
    pagesRef.current.set(page, fetched);
    const items = Array.from(pagesRef.current.entries())
      .sort(([a], [b]) => a - b)
      .flatMap(([, rows]) => rows);
    return {
      ok: true as const,
      data: items,
      // The port hands back a page-sized array with no total and no
      // next-page flag of its own - a page that came back full is the only
      // signal there may be more, never a fabricated total.
      truncation: { shown: items.length, capped: fetched.length >= PAGE_LIMIT },
    };
  }, [services, siteId, cameraId, page]);

  const state = useResource<RecordingListItem[]>(loader, { isEmpty: (data) => data.length === 0 });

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

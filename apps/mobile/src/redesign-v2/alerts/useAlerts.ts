import { useCallback, useRef, useState } from 'react';

import { PAGE_LIMIT, useResource } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import { projectAlerts, type ProjectedAlert } from './alertProjection';
import { NO_ALERT_FACETS, type AlertFacetBuckets } from './alertFilters';
import type { MobileAlertFilters } from '../../services/veyvizPorts';

// The pages gathered so far, and the question they answer. The scope is stored
// beside them because a page that lands after the owner has changed the filter
// answers a question nobody is asking any more, and stacking it under the new
// list would show alerts the filter is meant to exclude.
type AlertPages = { scope: string; pages: Map<number, ProjectedAlert[]> };

// The server's own count of everything the filter matches. `meta` is an untyped
// bag, so anything that is not a real finite number stays unknown rather than
// becoming a fabricated total. Exported so the "Showing 50 of 78" banner text
// (built elsewhere, once the shared truncation shape has a slot for it) reads
// this exact rule rather than a second copy of it.
export function readTotal(meta: Record<string, unknown> | undefined): number | null {
  const total = meta?.total;
  return typeof total === 'number' && Number.isFinite(total) ? total : null;
}

// Pages are flattened in page order and de-duplicated by id. A new alert landing
// between two fetches shifts every row down one, which would otherwise repeat
// the row straddling the page boundary and silently hide the one it pushed off.
function flattenPages(pages: Map<number, ProjectedAlert[]>): ProjectedAlert[] {
  const seen = new Set<string>();
  const items: ProjectedAlert[] = [];
  for (const number of Array.from(pages.keys()).sort((left, right) => left - right)) {
    for (const alert of pages.get(number) ?? []) {
      if (seen.has(alert.id)) continue;
      seen.add(alert.id);
      items.push(alert);
    }
  }
  return items;
}

export function useAlerts(filters: MobileAlertFilters, siteId?: string) {
  const services = useServices();

  // The query object is rebuilt on every render by the caller, so it is spread
  // into primitives here. Depending on the object itself would refetch the list
  // on every keystroke of the parent's state, and useResource keys its effect on
  // the loader identity.
  const { severity, category, zoneId, cameraId, status, from, to, search } = filters;
  const searchAliasesKey = filters.searchTypeAliases?.join(',');
  const scope = [siteId, severity, category, zoneId, cameraId, status, from, to, search, searchAliasesKey]
    .map((part) => part ?? '')
    .join('|');

  const pagesRef = useRef<AlertPages>({ scope, pages: new Map() });
  // The server's own denominator, held outside the shared truncation shape
  // (useResource/resourceState.ts do not carry a `total` field yet - see
  // crossFileRequests). Without this, the loader below computes the real
  // count and then throws it away, and the banner above the queue can only
  // ever say "more not loaded" instead of "50 of 78".
  const totalRef = useRef<number | null>(null);
  // A page refreshed in the background that would not come back. Those fetches
  // are made by `refresh` below, outside the shared resource hook, so a failure
  // there used to be swallowed whole: an alert acknowledged on a page the owner
  // is not looking at stayed reading "New" with nothing on screen admitting the
  // list had stopped matching the server. Carried into the next loader result
  // instead, where the "may be out of date" banner can say it.
  const backgroundStaleRef = useRef(false);
  const [cursor, setCursor] = useState({ scope, page: 1 });
  // Derived rather than stored: a new filter has to be back on page 1 on the
  // very render that changes it. Resetting it from an effect instead would fire
  // one request for page 3 of the new filter first, and those rows would reach
  // the screen before the reset landed.
  const page = cursor.scope === scope ? cursor.page : 1;

  const loader = useCallback(
    async (signal: AbortSignal) => {
      const result = await services.api.getAlerts(
        services.session,
        siteId,
        page,
        { severity, category, zoneId, cameraId, status, from, to, search, ...(searchAliasesKey ? { searchTypeAliases: searchAliasesKey.split(',') } : {}) },
        // Handed to the network, not only checked when the answer lands. A filter
        // changed twice in a second used to leave both abandoned pages downloading
        // in full over the owner's mobile data before being thrown away.
        signal,
      );
      if (!result.ok) return result;

      const cache = pagesRef.current;
      // This answer has already been given up on - the owner tapped a different
      // severity chip, or pulled to refresh while "Show older" was still in the
      // air. Its rows are discarded either way, but the page-one branch below
      // would first clear the cache and stamp it with the filter the owner has
      // already left, so an alert just acknowledged could reappear under the
      // filter they moved to. Leave the cache to the request that replaced this
      // one.
      if (signal.aborted) return { ok: true as const, data: flattenPages(cache.pages) };
      if (page === 1) {
        // Page 1 always restarts the list: a pull-to-refresh, a new filter or a
        // new site must not stack a fresh first page on top of the pages that
        // were fetched before it.
        cache.scope = scope;
        cache.pages.clear();
        // Every page on screen was just replaced by this one, so whatever went
        // out of date behind the owner's back is gone with them.
        backgroundStaleRef.current = false;
      } else if (cache.scope !== scope) {
        // A later page belonging to a filter the owner has already moved on from.
        return { ok: true as const, data: flattenPages(cache.pages) };
      }
      cache.pages.set(page, projectAlerts(result.data, services.names));

      const items = flattenPages(cache.pages);
      const total = readTotal(result.meta);
      // Kept alongside the pages, not inside them: a later page for the same
      // scope should not blank out a total the first page already reported.
      if (total !== null) totalRef.current = total;
      else if (page === 1) totalRef.current = null;
      // Whether anything is left is the server's own count when it sends one, and
      // a full page when it does not - never a guess that keeps offering "Show
      // older" after the last alert has already been reached. This tenant has 78
      // alerts against a 50-row page, so the twenty-eight beyond page one were
      // unreachable by any gesture until the list started accumulating pages.
      const hasMore = total === null ? result.data.length >= PAGE_LIMIT : page * PAGE_LIMIT < total;
      return {
        ok: true as const,
        data: items,
        // "capped" means there is more than has been loaded - it is not a total,
        // and the screen says so rather than presenting what it holds as the
        // number of alerts that exist.
        truncation: { shown: items.length, capped: hasMore },
        // A page that could not be refreshed behind the owner's back leaves the
        // whole list possibly behind the server, however fresh this page is.
        stale: backgroundStaleRef.current,
      };
    },
    [services, siteId, scope, page, severity, category, zoneId, cameraId, status, from, to, search, searchAliasesKey],
  );

  // "Extending" is asking for a page the queue does not hold yet, which is what
  // "Show older" does. A refetch of a page already on screen is not - and
  // coming back from an alert detail refetches whichever page the owner is on,
  // page two included. Judged by the page number alone, that refresh failing
  // announced "could not load older alerts" to an owner who had asked for no
  // such thing, while staying silent about what was actually true: the rows in
  // front of them may now be out of date.
  const held = pagesRef.current;
  const extending = page > 1 && !(held.scope === scope && held.pages.has(page));

  // The scope is the question; the page is not. Without saying so, a failed
  // "Show older" read as a brand new question and wiped the fifty alerts
  // already on screen (see useResource's `key`).
  const state = useResource<ProjectedAlert[]>(loader, {
    isEmpty: (data) => data.length === 0,
    key: scope,
    extending,
  });

  const loadMore = useCallback(() => {
    // A second press while the page is still in flight would jump straight to
    // page 3: useResource cancels the request it replaced, so nothing would ever
    // fetch page 2 and the list would hide fifty alerts without saying so.
    if (state.refreshing || state.status === 'loading') return;
    const cache = pagesRef.current;
    if (cache.scope === scope && cache.pages.has(page)) {
      // Genuinely the end, not a fetch that failed - only advance once the
      // loader has already said there is nothing more.
      if (state.truncated === null) return;
      setCursor({ scope, page: page + 1 });
      return;
    }
    // The current page's fetch failed, so pagesRef never got it cached.
    // Advancing again here would skip the missing fifty alerts for good, with
    // nothing on screen saying why - retrying the same page is what closes the
    // gap. Same reasoning as useRecordings.ts's loadMore.
    state.reload();
  }, [state.refreshing, state.status, state.truncated, state.reload, scope, page]);

  const reload = useCallback(() => {
    // Back to the top. Refetching only whichever page happens to be last would
    // leave everything above it exactly as stale as it was before the pull.
    if (page !== 1) setCursor({ scope, page: 1 });
    else state.reload();
  }, [page, scope, state.reload]);

  // Coming back from a detail screen must show what changed there - an alert
  // acknowledged behind this screen must not still read "New" - without
  // undoing every "Show older" press that built up the pages already on
  // screen. Unlike `reload`, this never touches `cursor`: it re-fetches every
  // page already in the cache, in place, and leaves the owner exactly where
  // they were looking.
  const refresh = useCallback(() => {
    const cache = pagesRef.current;
    // A cache still answering a filter the owner has already left is about to
    // be replaced by the page-one fetch that filter change already queued -
    // refreshing it here would only be thrown away the moment that fetch lands.
    if (cache.scope !== scope) return;
    const otherPages = Array.from(cache.pages.keys()).filter((number) => number !== page);
    Promise.all(
      otherPages.map(async (number) => {
        const result = await services.api.getAlerts(services.session, siteId, number, {
          severity,
          category,
          zoneId,
          cameraId,
          status,
          from,
          to,
          search,
          ...(searchAliasesKey ? { searchTypeAliases: searchAliasesKey.split(',') } : {}),
        });
        // A page that fails to refresh keeps the rows already on screen rather
        // than losing them - this is a quiet background update, not the first
        // load of that page.
        if (result.ok && cache.scope === scope) {
          cache.pages.set(number, projectAlerts(result.data, services.names));
        }
        return result.ok;
      }),
      // The current page is refreshed by `state.reload()` below - it already
      // re-fetches whatever `page` the loader is bound to and flattens the
      // full cache (including the pages just updated above) into what the
      // screen reads.
    ).then((refreshed) => {
      // Keeping the rows is right; keeping quiet about them is not. A page that
      // would not come back leaves the queue possibly behind the server, and
      // the banner above it is how the owner gets told.
      backgroundStaleRef.current = refreshed.includes(false);
      state.reload();
    });
  }, [services, siteId, scope, page, severity, category, zoneId, cameraId, status, from, to, search, searchAliasesKey, state.reload]);

  // `truncated` is set only while the loader reported more to come, so it is the
  // same fact the "more not loaded" banner reads - the button and the banner can
  // never disagree about whether there is anything left.
  //
  // `total` is the server's own count, surfaced for a caller that wants to
  // render "Showing 50 of 78" instead of the vaguer "more not loaded". It is
  // null whenever the server did not send one - never a guess built from the
  // rows already on screen.
  return {
    ...state,
    reload,
    refresh,
    loadMore,
    hasMore: state.truncated !== null,
    total: totalRef.current,
  };
}

// The chip rails' counts and the chips themselves both come from the server's
// rollup, never from the page above. Counting the loaded list would cap every
// count at one page and present it as a total.
//
// A rollup that could not be read stays `null` - "we do not know" - and never
// collapses to `[]`, which means "we asked and there are none". The two render
// as a dash and as a zero, and only one of them is a claim.
export function useAlertFacets(
  filters: MobileAlertFilters,
  siteId?: string,
  // The severity rail is counted inside the chosen category, the category rail
  // over the place alone. With no category chosen those are the same question,
  // and asking the server twice for one answer is a wasted round trip on the
  // view that is open by default. `enabled: false` skips the request and the
  // caller reuses the other rollup.
  enabled = true,
): AlertFacetBuckets {
  const services = useServices();
  const { severity, category, zoneId, cameraId, status, from, to, search } = filters;
  const searchAliasesKey = filters.searchTypeAliases?.join(',');

  const loader = useCallback(async () => {
    if (!enabled) return { ok: true as const, data: NO_ALERT_FACETS };
    // The camera travels with the rollup as well as with the list. Counted over
    // everything instead, the rails would announce the whole business's totals over a
    // queue holding one camera's - chips describing a list the owner is not looking at.
    const result = await services.api.getAlertAggregate(services.session, siteId, {
      severity,
      category,
      zoneId,
      cameraId,
      status,
      from,
      to,
      search,
      ...(searchAliasesKey ? { searchTypeAliases: searchAliasesKey.split(',') } : {}),
    });
    if (!result.ok) return result;
    return {
      ok: true as const,
      data: {
        bySeverity: result.data?.bySeverity ?? null,
        byCategory: result.data?.byCategory ?? null,
      } satisfies AlertFacetBuckets,
    };
  }, [services, siteId, severity, category, zoneId, cameraId, status, from, to, search, searchAliasesKey, enabled]);

  const state = useResource<AlertFacetBuckets>(loader);
  // data can be null even at ready; an unreadable rollup stays unknown.
  return state.status === 'ready' && state.data ? state.data : NO_ALERT_FACETS;
}

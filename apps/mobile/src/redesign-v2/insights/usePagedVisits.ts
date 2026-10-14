import { useCallback, useRef, useState } from 'react';
import type { MobileApiResult } from '../../services/mobileApiClient';
import { useResource } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import { mergeVisitPages, visitPageHasMore } from './visitPaging';

export function usePagedVisits<T extends { id: string }>(key: string, fetchPage: (page: number) => Promise<MobileApiResult<T[]>>) {
  const services = useServices();
  const identity = JSON.stringify([services.activeWorkspaceId, services.session.tenantId, services.session.principalId, key]);
  const cache = useRef({ identity, pages: new Map<number, T[]>() });
  const more = useRef(false);
  const total = useRef<{ identity: string; value: number | null }>({ identity, value: null });
  const [cursor, setCursor] = useState({ identity, page: 1 });
  const page = cursor.identity === identity ? cursor.page : 1;
  const loader = useCallback(async (signal: AbortSignal) => {
    const result = await fetchPage(page);
    if (!result.ok) return result;
    if (signal.aborted) return { ok: true as const, data: [] as T[] };
    if (page === 1) cache.current = { identity, pages: new Map() };
    if (cache.current.identity !== identity) return { ok: true as const, data: [] as T[] };
    cache.current.pages.set(page, result.data);
    const reportedTotal = result.meta?.total;
    if (typeof reportedTotal === 'number' && Number.isFinite(reportedTotal) && reportedTotal >= 0) total.current = { identity, value: reportedTotal };
    else if (page === 1) total.current = { identity, value: null };
    const data = mergeVisitPages(cache.current.pages);
    more.current = visitPageHasMore(result.meta, page, result.data.length);
    return { ok: true as const, data, truncation: { shown: data.length, capped: more.current } };
  }, [fetchPage, page, identity]);
  const state = useResource(loader, { key: identity, isEmpty: rows => rows.length === 0 && !more.current, extending: page > 1 && !cache.current.pages.has(page) });
  const loadMore = useCallback(() => {
    if (state.refreshing || state.status === 'loading') return;
    if (!cache.current.pages.has(page)) state.reload();
    else if (state.truncated) setCursor({ identity, page: page + 1 });
  }, [identity, page, state.refreshing, state.status, state.truncated, state.reload]);
  const reload = useCallback(() => {
    if (page !== 1) setCursor({ identity, page: 1 });
    else state.reload();
  }, [page, identity, state.reload]);
  return { ...state, reload, loadMore, hasMore: state.truncated !== null, total: state.data !== null && total.current.identity === identity ? total.current.value : null };
}

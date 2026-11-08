'use client';

import { useEffect, useState } from 'react';
import { RecordingCatalogPageSchema } from '@veyviz/contracts/dist/recording-catalog';
import { catalogSegment, type CatalogSegment } from './catalog';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { buildCatalogQueryString, type RecordingsQueryInput } from '@/lib/recordings-query';

export type RecordingWorkspaceSegment = CatalogSegment;
type Page = { segments: RecordingWorkspaceSegment[]; total: number | null; hasNextPage: boolean };
const PAGE_SIZE = 50;
type CatalogPage = Page & { ownerTotals: { recordings: number; alerts: number } | null; occurrenceCount: number | null; nextCursor: string | null };
const emptyCatalogPage: CatalogPage = { segments: [], total: null, hasNextPage: false, ownerTotals: null, occurrenceCount: null, nextCursor: null };
export function readCatalogPage(payload: unknown): CatalogPage {
  const page = RecordingCatalogPageSchema.parse(payload);
  if (page.meta.hasNextPage && !page.meta.nextCursor) throw new Error('Catalog continuation is missing.');
  return { segments: page.data.map(catalogSegment), total: null, hasNextPage: page.meta.hasNextPage, nextCursor: page.meta.nextCursor,
    ownerTotals: page.meta.ownerTotals, occurrenceCount: page.meta.occurrenceCount };
}

export function readRecordingPage(payload: unknown): Page {
  if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { data?: unknown }).data)) {
    throw new Error('Recording metadata is unavailable.');
  }
  const { data, meta } = payload as { data: Array<Record<string, unknown>>; meta?: { total?: unknown; page?: unknown; limit?: unknown; hasNext?: unknown; hasNextPage?: unknown } };
  const segments = data.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Recording metadata is incomplete.');
    const id = typeof item.id === 'string' ? item.id : item.recordingId;
    const start = typeof item.tStart === 'number' ? item.tStart : NaN;
    const end = typeof item.tEnd === 'number' ? item.tEnd : NaN;
    if (typeof id !== 'string' || !id || typeof item.cameraId !== 'string' || !item.cameraId || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start || Math.abs(start) > 8.64e15 || Math.abs(end) > 8.64e15) {
      throw new Error('Recording metadata is incomplete.');
    }
    return {
      id, cameraId: item.cameraId, start: new Date(start).toISOString(), end: new Date(end).toISOString(),
      siteId: typeof item.siteId === 'string' ? item.siteId : undefined,
      cameraName: typeof item.cameraName === 'string' ? item.cameraName : undefined,
      floorId: typeof item.floorId === 'string' ? item.floorId : undefined,
      floorName: typeof item.floorName === 'string' ? item.floorName : undefined,
      zoneId: typeof item.zoneId === 'string' ? item.zoneId : undefined,
      zoneName: typeof item.zoneName === 'string' ? item.zoneName : undefined,
      label: typeof item.label === 'string' ? item.label : undefined,
      hasMedia: typeof item.hasMedia === 'boolean' ? item.hasMedia : Boolean(item.vaultKey),
      meta: item.meta && typeof item.meta === 'object' && !Array.isArray(item.meta) ? item.meta as Record<string, unknown> : {},
    };
  });
  const total = typeof meta?.total === 'number' && Number.isSafeInteger(meta.total) && meta.total >= 0 ? meta.total : null;
  const page = typeof meta?.page === 'number' && Number.isSafeInteger(meta.page) && meta.page > 0 ? meta.page : null;
  const limit = typeof meta?.limit === 'number' && Number.isSafeInteger(meta.limit) && meta.limit > 0 ? meta.limit : null;
  const hasNextPage = typeof meta?.hasNextPage === 'boolean' ? meta.hasNextPage : typeof meta?.hasNext === 'boolean' ? meta.hasNext :
    total !== null && page !== null && limit !== null ? page * limit < total : data.length >= PAGE_SIZE;
  return { segments, total, hasNextPage };
}

export function useRecordingWorkspaceData(filters: Omit<RecordingsQueryInput, 'page' | 'limit'>) {
  const scope = useAuthenticatedScope();
  const filterKey = JSON.stringify([scope, buildCatalogQueryString(filters)]);
  const [pagination, setPagination] = useState<{ key: string; page: number; cursors: Array<string | undefined> }>({ key: filterKey, page: 1, cursors: [undefined] });
  useEffect(() => setPagination({ key: filterKey, page: 1, cursors: [undefined] }), [filterKey]);
  const page = pagination.key === filterKey ? pagination.page : 1;
  const query = buildCatalogQueryString({ ...filters, cursor: pagination.key === filterKey ? pagination.cursors[page - 1] : undefined, limit: PAGE_SIZE });
  const key = JSON.stringify([scope, query]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; loading: boolean; error: string | null; data: CatalogPage }>({ key: '', loading: true, error: null, data: emptyCatalogPage });

  useEffect(() => {
    const controller = new AbortController();
    setState({ key, loading: Boolean(scope), error: null, data: emptyCatalogPage });
    if (scope) void authenticatedFetch(scope, `/web-api/recording-catalog${query}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(`Recording request failed with status ${response.status}`);
        return readCatalogPage(await response.json());
      })
      .then(data => { if (!controller.signal.aborted) setState({ key, loading: false, error: null, data }); })
      .catch((error: Error) => { if (!controller.signal.aborted) setState({ key, loading: false, error: error.message, data: emptyCatalogPage }); });
    return () => controller.abort();
  }, [scope, query, key, attempt]);

  const current = state.key === key ? state : { loading: Boolean(scope), error: null, data: emptyCatalogPage };
  return {
    ...current.data, loading: current.loading, error: current.error, page,
    refetch: () => { setPagination({ key: filterKey, page: 1, cursors: [undefined] }); setAttempt(value => value + 1); },
    setPage: (next: number) => {
      if (!Number.isSafeInteger(next) || next < 1 || next > page + 1 || (next > page && (!current.data.hasNextPage || !current.data.nextCursor))) return;
      setPagination({ key: filterKey, page: next, cursors: [...(pagination.key === filterKey ? pagination.cursors : [undefined]).slice(0, page), current.data.nextCursor ?? undefined] });
    },
  };
}

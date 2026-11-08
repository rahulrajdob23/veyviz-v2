'use client';

import { useEffect, useState } from 'react';
import type { RecordingSegment } from '@veyviz/shared';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { buildRecordingsQueryString, type RecordingsQueryInput } from '@/lib/recordings-query';

export type RecordingWorkspaceSegment = RecordingSegment & { siteId?: string };
type Page = { segments: RecordingWorkspaceSegment[]; total: number | null; hasNextPage: boolean };
const PAGE_SIZE = 50;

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
  const filterKey = JSON.stringify([scope, buildRecordingsQueryString(filters)]);
  const [pagination, setPagination] = useState({ key: filterKey, page: 1 });
  const page = pagination.key === filterKey ? pagination.page : 1;
  const query = buildRecordingsQueryString({ ...filters, page, limit: PAGE_SIZE });
  const key = JSON.stringify([scope, query]);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; loading: boolean; error: string | null; data: Page }>({ key: '', loading: true, error: null, data: { segments: [], total: null, hasNextPage: false } });

  useEffect(() => {
    const controller = new AbortController();
    setState({ key, loading: Boolean(scope), error: null, data: { segments: [], total: null, hasNextPage: false } });
    if (scope) void authenticatedFetch(scope, `/web-api/recordings${query}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(`Recording request failed with status ${response.status}`);
        return readRecordingPage(await response.json());
      })
      .then(data => { if (!controller.signal.aborted) setState({ key, loading: false, error: null, data }); })
      .catch((error: Error) => { if (!controller.signal.aborted) setState({ key, loading: false, error: error.message, data: { segments: [], total: null, hasNextPage: false } }); });
    return () => controller.abort();
  }, [scope, query, key, attempt]);

  const current = state.key === key ? state : { loading: Boolean(scope), error: null, data: { segments: [], total: null, hasNextPage: false } };
  return {
    ...current.data, loading: current.loading, error: current.error, page,
    refetch: () => setAttempt(value => value + 1),
    setPage: (next: number) => { if (Number.isSafeInteger(next) && next > 0) setPagination({ key: filterKey, page: next }); },
  };
}

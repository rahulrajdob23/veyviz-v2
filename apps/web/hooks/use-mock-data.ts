'use client';

import * as React from 'react';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { deleteKv, getKv, setKv } from '@/lib/pwa/indexed-db';
import type {
  AlertListItem,
  AlertTaxonomyEntry,
  CameraRegistryItem,
  InventoryAgent,
  InventoryCamera,
  MallOccupancySnapshot,
  DashboardHistory,
  RecordingSegment,
  SiteNode,
  WatchlistMatch,
  WatchlistPerson,
  WatchlistSummary,
  WhatsappSubscriber,
  ZoneRegistryItem,
} from '@veyviz/shared';
import { dashboardConfig } from '@/lib/config/dashboard-config';
import { resolveReadableAlertSummary } from '@/lib/ai-rule-alert-summary';
import { normalizeId } from '@/lib/normalize-id';
import { fetchLiveCameraPage, fetchLiveCameraPages, type LiveCamera } from '@/lib/live-camera';
import { useLocale } from 'next-intl';
import { isTestReplay, unavailableLabel } from '@veyviz/shared/dist/domain/operator-presentation';
import { humanizeCameraLabel, humanizeLocationLabel } from '@/lib/location-label';
import { buildRecordingsQueryString } from '@/lib/recordings-query';
import {
  buildAlertTaxonomyMap,
  normalizeAlertCategoryKey,
  normalizeAlertTypeKey,
  type AlertCategory,
} from '@/lib/alert-taxonomy';
import { resolveWebSocketUrl } from '@/lib/ws-url';
import { fetchWsTicket } from '@/lib/ws-ticket';
import { hasAccess, hasDirectAccess } from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { useAlertsStream } from '@/store/alertsStream';

type FetchState<T> = {
  data: T;
  loading: boolean;
  error: string | null;
  refetch: () => void;
  updatedAt: number | null;
  stale: boolean;
};

const OCCUPANCY_WS_URL = resolveWebSocketUrl(
  process.env.NEXT_PUBLIC_OCCUPANCY_WS ?? process.env.NEXT_PUBLIC_ALERTS_WS ?? '/ws/alerts',
  '/ws/alerts',
);
const CAMERA_REGISTRY_ENABLED = process.env.NEXT_PUBLIC_USE_CAMERA_REGISTRY !== 'off';
const EMPTY_HISTORY: DashboardHistory = { mall: [], floors: {}, zones: {}, cameras: {} };
const MEMORY_READ_CACHE = new Map<string, unknown>();
const REQUEST_SCOPES = new WeakMap<AbortSignal, string>();

type FetchError = Error & { status?: number };
type DataLoaderOptions<T> = {
  allowCachedFallback?: (error: unknown) => boolean;
  cacheKey?: string;
  refreshKey?: number;
  offlineError?: string;
  staleError?: string;
  transformForCache?: (payload: T) => T;
};

/**
 * `fetchJson` throws a `FetchError`, but a `catch` binding is `unknown` and anything at all can
 * be thrown. Reading the status through the declared type keeps the four call sites agreeing on
 * one shape instead of each re-inventing an anonymous `{ status?: unknown }`.
 */
function fetchErrorStatus(error: unknown): number | undefined {
  const status = (error as FetchError | null | undefined)?.status;
  return typeof status === 'number' ? status : undefined;
}

const normalizeArray = <T>(value: unknown): T[] => {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === 'object') {
    const obj = value as { items?: unknown; data?: unknown };
    if (Array.isArray(obj.items)) return obj.items as T[];
    if (Array.isArray(obj.data)) return obj.data as T[];
  }
  return [];
};

function normalizeCameraDisplayName<T extends { name?: string; cameraId?: string; id?: string }>(
  camera: T,
  context?: { siteName?: string | null; floorName?: string | null; zoneName?: string | null },
) {
  return humanizeCameraLabel(camera.name, context, '');
}

function normalizeLiveCamera(camera: LiveCamera): LiveCamera {
  return {
    ...camera,
    name: normalizeCameraDisplayName(camera),
  };
}

function normalizeOccupancySnapshot(snapshot: MallOccupancySnapshot, locale: string): MallOccupancySnapshot {
  return {
    ...snapshot,
    workspaceName: humanizeLocationLabel(snapshot.workspaceName, unavailableLabel('site', locale)),
    mallName: humanizeLocationLabel(snapshot.mallName, unavailableLabel('site', locale)),
    floors: snapshot.floors.map((floor) => ({
      ...floor,
      name: humanizeLocationLabel(floor.name, unavailableLabel('floor', locale)),
      zones: floor.zones.map((zone) => {
        const zoneName = humanizeLocationLabel(zone.name, unavailableLabel('zone', locale));
        return {
          ...zone,
          name: zoneName,
          cameras: zone.cameras?.map((camera) => ({
            ...camera,
            name: humanizeCameraLabel(camera.name, undefined, unavailableLabel('camera', locale)),
          })),
        };
      }),
    })),
  };
}

function buildSnapshotFallback(): MallOccupancySnapshot {
  return {
    ts: Date.now(),
    workspaceName: '',
    mallName: '',
    mallCapacity: dashboardConfig.mallCapacity,
    peopleCount: 0,
    camerasOnline: 0,
    camerasTotal: 0,
    floors: dashboardConfig.floors.map((floor) => ({
      floorId: floor.id,
      name: floor.name,
      capacity: floor.capacity,
      peopleCount: 0,
      camerasLive: 0,
      camerasTotal: 0,
      zones: [],
    })),
  };
}

function resolveApiUrl(path: string) {
  if (path.startsWith('http://') || path.startsWith('https://')) {
    return path;
  }

  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (normalized.startsWith('/web-api/')) {
    return normalized;
  }
  if (normalized.startsWith('/api/')) {
    return `/web-api/${normalized.slice('/api/'.length)}`;
  }
  return normalized;
}

function buildReadCacheKey(scope: string, key: string) {
  return `read-cache:${scope}:${key}`;
}

function readMemoryCache<T>(cacheKey: string | null): T | null {
  if (!cacheKey || !MEMORY_READ_CACHE.has(cacheKey)) {
    return null;
  }
  return MEMORY_READ_CACHE.get(cacheKey) as T;
}

function isRecoverableDataError(error: unknown) {
  if (!error || typeof error !== 'object') return true;
  const status = fetchErrorStatus(error);
  if (typeof status === 'number') {
    return status >= 500;
  }
  const message = (error as Error).message?.toLowerCase() ?? '';
  return (
    message.includes('network') ||
    message.includes('fetch') ||
    message.includes('offline') ||
    message.includes('timeout')
  );
}

function shouldFallbackToLegacyCameraInventory(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const status = fetchErrorStatus(error);
  return status === 404 || status === 405 || status === 501;
}

async function fetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const scope = init?.signal ? REQUEST_SCOPES.get(init.signal) ?? null : null;
  const response = await authenticatedFetch(scope, input, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    const error = new Error(`Request failed with status ${response.status}`) as FetchError;
    error.status = response.status;
    throw error;
  }

  return (await response.json()) as T;
}

function useDataLoader<T>(
  request: (signal: AbortSignal) => Promise<T>,
  fallback: T,
  options?: DataLoaderOptions<T>,
): FetchState<T> & { updateData: (update: (previous: T) => T) => void } {
  const scope = useAuthenticatedScope();
  const allowCachedFallbackRef = React.useRef(options?.allowCachedFallback);
  const offlineErrorRef = React.useRef(options?.offlineError);
  const staleErrorRef = React.useRef(options?.staleError);
  const transformForCacheRef = React.useRef(options?.transformForCache);

  allowCachedFallbackRef.current = options?.allowCachedFallback;
  offlineErrorRef.current = options?.offlineError;
  staleErrorRef.current = options?.staleError;
  transformForCacheRef.current = options?.transformForCache;

  const cacheKey = React.useMemo(
    () => (scope && options?.cacheKey ? buildReadCacheKey(scope, options.cacheKey) : null),
    [options?.cacheKey, scope],
  );
  const requestLifetime = React.useRef({ request, revision: 0 });
  if (requestLifetime.current.request !== request) {
    requestLifetime.current = { request, revision: requestLifetime.current.revision + 1 };
  }
  const dataKey = JSON.stringify([scope, cacheKey, requestLifetime.current.revision]);
  const currentDataKey = React.useRef(dataKey);
  currentDataKey.current = dataKey;
  const initialCachedData = React.useMemo(() => readMemoryCache<T>(cacheKey), [cacheKey]);
  const scopedFallbackRef = React.useRef({ key: dataKey, data: fallback });
  if (scopedFallbackRef.current.key !== dataKey) {
    scopedFallbackRef.current = { key: dataKey, data: fallback };
  }
  const refreshKey = options?.refreshKey;
  const [lastRead, setLastRead] = React.useState<{
    key: string | null;
    revision?: number;
    updatedAt: number;
  } | null>(null);
  const [refreshing, setRefreshing] = React.useState(true);
  const [state, setState] = React.useState<FetchState<T> & { dataKey: string | null }>({
    dataKey,
    data: initialCachedData ?? fallback,
    loading: initialCachedData === null,
    error: null,
    refetch: () => {},
    updatedAt: null,
    stale: true,
  });
  const requestIdRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);

  const fetchData = React.useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    if (!scope) {
      setState((prev) => ({ ...prev, dataKey, data: scopedFallbackRef.current.data,
        error: null, loading: true }));
      setLastRead(null);
      return;
    }
    const current = () => !controller.signal.aborted && requestId === requestIdRef.current &&
      currentDataKey.current === dataKey;
    REQUEST_SCOPES.set(controller.signal, scope);
    const prefix = buildReadCacheKey(scope, '');
    for (const key of MEMORY_READ_CACHE.keys()) {
      if (!key.startsWith(prefix)) MEMORY_READ_CACHE.delete(key);
    }
    setRefreshing(true);
    let cachedPayload: T | null = readMemoryCache<T>(cacheKey);

    if (cacheKey) {
      if (cachedPayload === null) {
        cachedPayload = await getKv<T>(cacheKey);
        if (cachedPayload !== null && current()) {
          MEMORY_READ_CACHE.set(cacheKey, cachedPayload);
        }
      }
      if (!current()) {
        return;
      }
      if (cachedPayload !== null) {
        setState((prev) => ({
          ...prev,
          data: cachedPayload as T,
          dataKey,
          error: null,
          loading: false,
        }));
      }
    }

    if (typeof window !== 'undefined' && !window.navigator.onLine) {
      if (cachedPayload !== null) {
        setState((prev) => ({
          ...prev,
          data: cachedPayload as T,
          dataKey,
          error: offlineErrorRef.current ?? 'Offline. Showing the last synchronized data.',
          loading: false,
        }));
      } else {
        setState((prev) => ({
          ...prev,
          dataKey,
          data: scopedFallbackRef.current.data,
          error: offlineErrorRef.current ?? 'Offline and no cached data is available yet.',
          loading: false,
        }));
      }
      setRefreshing(false);
      return;
    }

    try {
      setState((prev) => ({
        ...prev,
        loading: cachedPayload === null,
        error: null,
      }));
      const payload = await request(controller.signal);
      if (!current()) {
        return;
      }
      if (cacheKey) {
        MEMORY_READ_CACHE.set(cacheKey, payload);
        const cacheValue = transformForCacheRef.current
          ? transformForCacheRef.current(payload)
          : payload;
        await setKv(cacheKey, cacheValue);
        if (!current()) return;
        MEMORY_READ_CACHE.set(cacheKey, cacheValue);
      }
      setState((prev) => ({ ...prev, data: payload, dataKey, error: null, loading: false }));
      setLastRead({ key: dataKey, revision: refreshKey, updatedAt: Date.now() });
    } catch (error) {
      if (!current()) {
        return;
      }
      const message = error instanceof Error ? error.message : 'Unknown error';
      if (process.env.NODE_ENV === 'development') {
        console.error('[Data Fetch]', error);
      }
      const canUseCachedFallback =
        fetchErrorStatus(error) !== 401 && fetchErrorStatus(error) !== 403 &&
        cachedPayload !== null &&
        (allowCachedFallbackRef.current?.(error) ?? isRecoverableDataError(error));
      if (canUseCachedFallback) {
        setState((prev) => ({
          ...prev,
          data: cachedPayload as T,
          dataKey,
          error:
            staleErrorRef.current ??
            'Showing the last synchronized data while the live API is unavailable.',
          loading: false,
        }));
        return;
      }
      if (cacheKey) {
        MEMORY_READ_CACHE.delete(cacheKey);
        void deleteKv(cacheKey).catch(() => undefined);
      }
      setState((prev) => ({ ...prev, dataKey, data: scopedFallbackRef.current.data,
        error: message, loading: false }));
      setLastRead(null);
    } finally {
      if (current()) setRefreshing(false);
    }
  }, [cacheKey, dataKey, request, refreshKey, scope]);

  React.useEffect(() => {
    void fetchData();
    return () => {
      requestIdRef.current += 1;
      abortRef.current?.abort();
    };
  }, [fetchData]);

  const updateData = React.useCallback((update: (previous: T) => T) => {
    if (!scope || currentDataKey.current !== dataKey) return;
    setState((previous) => previous.dataKey === dataKey
      ? { ...previous, data: update(previous.data), error: null, loading: false }
      : previous);
    setLastRead({ key: dataKey, revision: refreshKey, updatedAt: Date.now() });
  }, [scope, dataKey, refreshKey]);

  return React.useMemo(
    () => ({
      data: scope && state.dataKey === dataKey ? state.data : scopedFallbackRef.current.data,
      loading: !scope || state.dataKey !== dataKey || state.loading,
      error: scope && state.dataKey === dataKey ? state.error : null,
      refetch: fetchData,
      updateData,
      updatedAt: scope && lastRead?.key === dataKey ? lastRead.updatedAt : null,
      stale:
        refreshing ||
        state.error !== null ||
        !lastRead ||
        lastRead.key !== dataKey ||
        lastRead.revision !== refreshKey,
    }),
    [state.data, state.dataKey, state.loading, state.error, fetchData, updateData, lastRead, dataKey, refreshKey, refreshing, scope],
  );
}

type LivePageState = {
  key: string; cursors: Array<string | undefined>; index: number;
  cameras: LiveCamera[]; nextCursor?: string; loading: boolean; error: string | null;
};

/** Live wall only: retain cursor metadata, never camera rows from a previous page. */
export function useLiveCameraPage(options: { linkedCameraId?: string; allowedCameraIds?: readonly string[]; requiredSiteId?: string } = {}) {
  const scope = useAuthenticatedScope();
  const { siteId } = useGlobalSiteScope();
  const allowedKey = options.allowedCameraIds === undefined ? '' : JSON.stringify([...options.allowedCameraIds].sort());
  const link = options.linkedCameraId?.trim() ?? '';
  const key = JSON.stringify([scope, siteId, link, allowedKey, options.requiredSiteId ?? '']);
  const currentKey = React.useRef(key); currentKey.current = key;
  const sequence = React.useRef(0);
  const inflight = React.useRef<AbortController | null>(null);
  const [state, setState] = React.useState<LivePageState>({
    key, cursors: [undefined], index: 0, cameras: [], loading: true, error: null,
  });
  const load = React.useCallback(async (cursors: Array<string | undefined>, index: number, search: string) => {
    inflight.current?.abort();
    const controller = new AbortController(); inflight.current = controller;
    const serial = ++sequence.current;
    const timer = setTimeout(() => controller.abort(), 30_000);
    const current = () => serial === sequence.current && currentKey.current === key && !controller.signal.aborted;
    setState({ key, cursors, index, cameras: [], loading: true, error: null });
    if (!scope) { clearTimeout(timer); return; }
    if (allowedKey === '[]') {
      clearTimeout(timer);
      setState({ key, cursors: [undefined], index: 0, cameras: [], loading: false, error: null });
      return;
    }
    if (options.requiredSiteId && siteId && siteId !== 'all' && siteId !== options.requiredSiteId) {
      clearTimeout(timer);
      setState({ key, cursors: [undefined], index: 0, cameras: [], loading: false, error: null });
      return;
    }
    REQUEST_SCOPES.set(controller.signal, scope);
    const params = new URLSearchParams();
    const requestSiteId = options.requiredSiteId || (siteId && siteId !== 'all' ? siteId : undefined);
    if (requestSiteId) params.set('siteId', requestSiteId);
    const query = params.toString();
    const base = resolveApiUrl(`/api/live/cameras${query ? `?${query}` : ''}`);
    const allowed = allowedKey ? new Set<string>(JSON.parse(allowedKey)) : null;
    const seen = new Set(cursors.filter((value): value is string => Boolean(value)));
    let path = [...cursors]; let pageIndex = index;
    try {
      for (;;) {
        const page = await fetchLiveCameraPage<LiveCamera>(base,
          (url) => fetchJson(url, { cache: 'no-store', signal: controller.signal }), path[pageIndex], false, controller.signal);
        if (!current()) return;
        if (page.nextCursor && seen.has(page.nextCursor)) throw new Error('Invalid camera page cursor');
        const cameras = page.data.map(normalizeLiveCamera);
        const found = !search || cameras.some(camera =>
          (normalizeId(camera.id) === normalizeId(search) || normalizeId(camera.cameraId) === normalizeId(search)) &&
          (allowed === null || allowed.has(camera.id)) &&
          (!options.requiredSiteId || ((camera as LiveCamera & { siteId?: string }).siteId ?? camera.site) === options.requiredSiteId));
        if (found) {
          setState({ key, cursors: path, index: pageIndex, cameras, nextCursor: page.nextCursor, loading: false, error: null });
          const cursor = path[pageIndex];
          const countTimer = setTimeout(() => controller.abort(), 10_000);
          const clearCountTimer = () => clearTimeout(countTimer);
          controller.signal.addEventListener('abort', clearCountTimer, { once: true });
          void fetchLiveCameraPage<LiveCamera>(base,
            (url) => fetchJson(url, { cache: 'no-store', signal: controller.signal }), cursor, true, controller.signal)
            .then((countsPage) => {
              if (!current()) return;
              const counts = new Map(countsPage.data.map(camera => [camera.id, camera.activeIncidentCountToday ?? null]));
              setState(previous => previous.key !== key || previous.index !== pageIndex ? previous : {
                ...previous, cameras: previous.cameras.filter(camera => counts.has(camera.id))
                  .map(camera => ({ ...camera, activeIncidentCountToday: counts.get(camera.id) ?? null })),
              });
            }).catch((error: unknown) => {
              if (!current()) return;
              if ([401, 403].includes(fetchErrorStatus(error) ?? 0))
                setState(previous => previous.key === key ? { ...previous, cameras: [], nextCursor: undefined,
                  error: error instanceof Error ? error.message : 'Camera access unavailable' } : previous);
            }).finally(() => {
              clearCountTimer();
              controller.signal.removeEventListener('abort', clearCountTimer);
            });
          return;
        }
        if (!page.nextCursor) throw new Error('Requested camera is unavailable');
        if (path.length >= 1000) throw new Error('Invalid camera page cursor');
        seen.add(page.nextCursor); path = [...path, page.nextCursor]; pageIndex += 1;
      }
    } catch (error) {
      if (serial !== sequence.current || currentKey.current !== key) return;
      setState({ key, cursors: path, index: pageIndex, cameras: [], loading: false,
        error: controller.signal.aborted ? 'Camera page timed out' : error instanceof Error ? error.message : 'Camera page unavailable' });
    } finally { clearTimeout(timer); }
  }, [scope, siteId, key, allowedKey, options.requiredSiteId]);
  React.useEffect(() => {
    void load([undefined], 0, link);
    return () => { sequence.current += 1; inflight.current?.abort(); };
  }, [key, load, link]);
  const visible = state.key === key ? state : { key, cursors: [undefined], index: 0, cameras: [], loading: true, error: null };
  const next = () => {
    if (visible.loading || !visible.nextCursor || visible.cursors.length >= 1000 || visible.cursors.includes(visible.nextCursor)) return;
    void load([...visible.cursors.slice(0, visible.index + 1), visible.nextCursor], visible.index + 1, '');
  };
  const previous = () => {
    if (visible.loading || visible.index === 0) return;
    void load(visible.cursors.slice(0, visible.index), visible.index - 1, '');
  };
  const pageLimitReached = Boolean(visible.nextCursor) && visible.cursors.length >= 1000;
  const retry = () => { if (!visible.loading) void load([undefined], 0, link); };
  return { ...visible, next, previous, retry, pageLimitReached,
    canNext: !visible.loading && Boolean(visible.nextCursor) && !pageLimitReached,
    canPrevious: !visible.loading && visible.index > 0 };
}

export function useCameras(options?: {
  enabled?: boolean;
  siteId?: string;
  useGlobalSiteFilter?: boolean;
  includeAlertSummary?: boolean;
}) {
  const enabled = options?.enabled ?? true;
  const includeAlertSummary = options?.includeAlertSummary ?? true;
  const scope = useAuthenticatedScope();
  const inventoryRevision = React.useRef(0);
  const { siteId: globalSiteId } = useGlobalSiteScope();
  const selectedSiteId =
    options?.useGlobalSiteFilter === false ? options.siteId ?? 'all' : globalSiteId;
  const queryString = React.useMemo(() => {
    if (!selectedSiteId || selectedSiteId === 'all') {
      return '';
    }
    const params = new URLSearchParams();
    params.set('siteId', selectedSiteId);
    return `?${params.toString()}`;
  }, [selectedSiteId]);
  const request = React.useCallback(async (signal: AbortSignal) => {
    const revision = ++inventoryRevision.current;
    if (!enabled) return { items: [] as LiveCamera[], revision };
    const items = await fetchLiveCameraPages<LiveCamera>(resolveApiUrl(`/api/live/cameras${queryString}`),
      (url) => fetchJson(url, { cache: 'no-store', signal }), false, signal);
    return { items: items.map(normalizeLiveCamera), revision };
  }, [enabled, queryString]);

  const fallback = { items: [] as LiveCamera[], revision: 0 };
  const { data, updateData, ...rest } = useDataLoader(request, fallback);
  React.useEffect(() => {
    if (!enabled || !includeAlertSummary || !scope || !data.revision || data.revision !== inventoryRevision.current) return;
    const controller = new AbortController();
    REQUEST_SCOPES.set(controller.signal, scope);
    const revision = data.revision;
    void fetchLiveCameraPages<LiveCamera>(resolveApiUrl(`/api/live/cameras${queryString}`),
      (url) => fetchJson(url, { cache: 'no-store', signal: controller.signal }), true, controller.signal)
      .then((cameras) => {
        if (controller.signal.aborted || inventoryRevision.current !== revision) return;
        const counts = new Map(cameras.map((camera) => [camera.id, camera.activeIncidentCountToday ?? null]));
        updateData((previous) => previous.revision !== revision ? previous : {
          ...previous, items: previous.items.map((camera) => ({ ...camera,
            activeIncidentCountToday: counts.get(camera.id) ?? null })),
        });
      }).catch((error: unknown) => {
        if (controller.signal.aborted || inventoryRevision.current !== revision) return;
        const status = fetchErrorStatus(error);
        if (status === 401 || status === 403) updateData((previous) => ({ ...previous, items: [] }));
      });
    return () => controller.abort();
  }, [enabled, includeAlertSummary, scope, queryString, data.revision, updateData]);

  return { cameras: data.items, updateData, ...rest };
}

export type AlertsFilter = {
  page?: number;
  limit?: number;
  alertId?: string;
  cameraId?: string;
  siteId?: string;
  type?: string;
  severity?: string;
  category?: string;
  floorId?: string;
  zoneId?: string;
  tag?: string;
  query?: string;
  from?: number;
  to?: number;
  view?: 'events' | 'incidents';
  projection?: 'summary';
  timeBasis?: 'last_seen' | 'detection_event_time';
};

type IncidentFields = {
  incidentId?: string;
  incidentStatus?: 'active' | 'closed';
  firstSeenAt?: number;
  lastSeenAt?: number;
  detectionCount?: number;
  incidentSummary?: string;
  ruleId?: string;
  ruleVersion?: string;
  ruleName?: string;
  subjectId?: string;
  sourceEventIds?: string[];
  latestImage?: { sourceEventId?: string; capturedAt?: number; url?: string } | null;
  notificationEventId?: string;
};

export type IncidentAwareAlertListItem = AlertListItem & IncidentFields;

export type AlertsStatsFilter = {
  view?: 'incidents' | 'detections';
  from?: number;
  to?: number;
  severity?: string[];
  siteId?: string;
  includeBuckets?: boolean;
};

export function useAlerts(filters?: AlertsFilter, options?: { enabled?: boolean }) {
  const scope = useAuthenticatedScope();
  const enabled = options?.enabled ?? true;
  const { requestSiteId } = useGlobalSiteScope();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canUseRealtimeAlerts = !accessLoading && hasDirectAccess(access, {
    any: ['ws.tickets.execute'],
  });
  const connectionRevision = useAlertsStream((state) => scope && state.scope === scope ? state.connectionRevision : 0);
  const connect = useAlertsStream((state) => state.connect);
  const disconnect = useAlertsStream((state) => state.disconnect);
  React.useEffect(() => {
    if (!scope || !canUseRealtimeAlerts) return;
    connect(scope);
    return () => disconnect(scope);
  }, [scope, canUseRealtimeAlerts, connect, disconnect]);
  const shouldIncludeAlertFilter = (value?: string) => {
    if (!value) return false;
    const normalized = value.trim().toLowerCase();
    return normalized.length > 0 && normalized !== 'all';
  };

  type ApiAlert = {
    presentation?: AlertListItem['presentation'];
    id: string;
    cameraId: string;
    cameraName?: string;
    siteId?: string;
    floorId?: string;
    floorName?: string;
    zoneId?: string;
    zoneName?: string;
    ts: number | string;
    type: string;
    severity: string;
    status?: string;
    payload?: Record<string, unknown>;
    payloadShort?: string;
    summary?: string;
    incidentSummary?: string;
    category?: AlertCategory | string;
    snapshotUrl?: string;
    watchlistPersonId?: string;
    alertRecordingUrl?: string;
    alertTags?: string[];
    incidentId?: string;
    incidentStatus?: 'active' | 'closed';
    firstSeenAt?: number;
    lastSeenAt?: number;
    detectionCount?: number;
    ruleId?: string;
    ruleVersion?: string;
    ruleName?: string;
    subjectId?: string;
    sourceEventIds?: string[];
    latestImage?: IncidentFields['latestImage'];
    notificationEventId?: string;
  };

  type ApiAlertResponse = {
    data: ApiAlert[];
    meta: {
      page: number;
      limit: number;
      total?: number;
    };
  };

  const exactAlertId = filters?.alertId?.trim();
  const limit = exactAlertId ? 1 : filters?.limit ?? 200;
  const filterPage = exactAlertId ? 1 : filters?.page ?? 1;

  const queryString = React.useMemo(() => {
    const params = new URLSearchParams();
    params.set('page', String(filterPage));
    params.set('limit', String(limit));
    // Notification targets are authorized by the API, independently of saved list filters.
    if (exactAlertId) {
      params.set('alertId', exactAlertId);
      params.set('view', 'events');
      return params.toString();
    }
    if (filters?.view) params.set('view', filters.view);
    if (filters?.view === 'incidents' && filters.projection === 'summary') {
      params.set('projection', filters.projection);
    }
    if (filters?.timeBasis) params.set('timeBasis', filters.timeBasis);
    if (shouldIncludeAlertFilter(filters?.cameraId)) params.set('cameraId', filters!.cameraId!);
    if (requestSiteId) params.set('siteId', requestSiteId);
    if (shouldIncludeAlertFilter(filters?.type)) params.set('type', filters!.type!);
    if (shouldIncludeAlertFilter(filters?.severity)) params.set('severity', filters!.severity!);
    if (shouldIncludeAlertFilter(filters?.category)) params.set('category', filters!.category!);
    if (shouldIncludeAlertFilter(filters?.floorId)) params.set('floorId', filters!.floorId!);
    if (shouldIncludeAlertFilter(filters?.zoneId)) params.set('zoneId', filters!.zoneId!);
    if (shouldIncludeAlertFilter(filters?.tag)) params.set('tag', filters!.tag!);
    if (filters?.query?.trim()) params.set('query', filters.query.trim());
    if (filters?.from) params.set('from', String(filters.from));
    if (filters?.to) params.set('to', String(filters.to));
    return params.toString();
  }, [filterPage, limit, exactAlertId, filters, requestSiteId]);

  type AlertsResult = {
    source: 'api';
    payload: ApiAlertResponse;
  };

  const fallback: AlertsResult = {
    source: 'api',
    payload: { data: [], meta: { page: 1, limit, total: 0 } },
  };

  const request = React.useCallback(async (signal: AbortSignal): Promise<AlertsResult> => {
    if (!enabled) return { source: 'api', payload: { data: [], meta: { page: filterPage, limit, total: 0 } } };
    const payload = await fetchJson<ApiAlertResponse>(resolveApiUrl(`/api/alerts?${queryString}`), {
      cache: 'no-store',
      signal,
    });

    return { source: 'api', payload };
  }, [queryString, enabled, filterPage, limit]);

  const { data, ...rest } = useDataLoader<AlertsResult>(request, fallback, {
    cacheKey: enabled ? `alerts:${queryString || 'default'}` : undefined,
    refreshKey: connectionRevision,
    offlineError: 'Offline. Showing the last synchronized alert list.',
    staleError: 'Showing the last synchronized alert list while the API is unavailable.',
    transformForCache: (payload) => ({
      ...payload,
      payload: {
        ...payload.payload,
        data: payload.payload.data.map((alert) => ({
          ...alert,
          alertRecordingUrl: undefined,
          snapshotUrl: undefined,
        })),
      },
    }),
  });

  const apiPayload = enabled && (!exactAlertId || (!rest.stale && !rest.error))
    ? data.payload : fallback.payload;
  const alerts: IncidentAwareAlertListItem[] = apiPayload.data.map((alert) => {
    const tsDate = typeof alert.ts === 'number' ? new Date(alert.ts) : new Date(alert.ts);
    const severity = (alert.severity?.toLowerCase() ?? 'low') as AlertListItem['severity'];
    const normalizedCameraId = normalizeId(alert.cameraId) || alert.cameraId;
    const normalizedFloorId = normalizeId(alert.floorId);
    const normalizedZoneId = normalizeId(alert.zoneId);
    const normalizedWatchlistId = alert.watchlistPersonId
      ? normalizeId(alert.watchlistPersonId) || alert.watchlistPersonId
      : undefined;

    const normalizedCategory = normalizeAlertCategoryKey(alert.category);
    const serverSummary = resolveReadableAlertSummary(
      alert.incidentSummary,
      alert.summary,
      alert.payload?.incidentSummary,
      alert.payload?.summary,
      alert.payloadShort,
    );
    return {
      id: alert.id,
      ts: tsDate.toISOString(),
      cameraId: normalizedCameraId,
      cameraName: humanizeCameraLabel(alert.cameraName, undefined, ''),
      siteId: normalizeId(alert.siteId) || alert.siteId,
      floorId: normalizedFloorId || alert.floorId,
      floorName: humanizeLocationLabel(alert.floorName, ''),
      zoneId: normalizedZoneId || alert.zoneId,
      zoneName: humanizeLocationLabel(alert.zoneName, ''),
      type: alert.type,
      severity,
      category:
        normalizedCategory === 'operational' || normalizedCategory === 'suspicious'
          ? normalizedCategory
          : undefined,
      payloadShort: serverSummary ?? '',
      snapshotUrl: alert.snapshotUrl,
      alertRecordingUrl: alert.alertRecordingUrl,
      watchlistPersonId: normalizedWatchlistId,
      alertTags: isTestReplay(alert) ? Array.from(new Set(['test-replay', ...(Array.isArray(alert.alertTags) ? alert.alertTags : [])])) : Array.isArray(alert.alertTags) ? alert.alertTags : undefined,
      payload: alert.payload ?? {},
      incidentId: alert.incidentId,
      incidentStatus: alert.incidentStatus,
      firstSeenAt: alert.firstSeenAt,
      lastSeenAt: alert.lastSeenAt,
      detectionCount: alert.detectionCount,
      incidentSummary: resolveReadableAlertSummary(
        alert.incidentSummary,
        alert.summary,
        alert.payload?.incidentSummary,
      ),
      ruleId: alert.ruleId,
      ruleVersion: alert.ruleVersion,
      ruleName: alert.ruleName,
      presentation: alert.presentation,
      subjectId: alert.subjectId,
      sourceEventIds: alert.sourceEventIds,
      latestImage: alert.latestImage,
      notificationEventId: alert.notificationEventId,
    };
  });

  return {
    alerts,
    page: apiPayload.meta.page ?? 1,
    pageSize: apiPayload.meta.limit ?? limit,
    total: apiPayload.meta.total ?? alerts.length,
    ...rest,
  };
}

export function useAlertTaxonomy() {
  const fallback = { items: [] as AlertTaxonomyEntry[] };

  const request = React.useCallback(async (signal: AbortSignal) => {
    const payload = await fetchJson<unknown>(resolveApiUrl('/api/alerts/taxonomy'), {
      cache: 'no-store',
      signal,
    });

    return {
      items: normalizeArray<AlertTaxonomyEntry>(payload).map((entry) => {
        const normalizedKey = normalizeAlertTypeKey(entry.key) || entry.key;
        return {
          ...entry,
          key: normalizedKey,
        };
      }),
    };
  }, []);

  const { data, loading, error, refetch } = useDataLoader<{ items: AlertTaxonomyEntry[] }>(
    request,
    fallback,
    {
      cacheKey: 'alerts-taxonomy',
      offlineError: 'Offline. Showing the last synchronized alert taxonomy.',
      staleError: 'Showing the last synchronized alert taxonomy while the API is unavailable.',
    },
  );

  return {
    taxonomy: data.items,
    taxonomyByKey: buildAlertTaxonomyMap(data.items),
    loading,
    error,
    refetch,
    isTaxonomyTrusted: !loading && error === null,
  };
}

export function useAlertsStats(filters?: AlertsStatsFilter) {
  const { requestSiteId } = useGlobalSiteScope();
  // total and byFloor are null only while no answer has arrived yet — before the first response,
  // or after a failure with no cached copy to fall back on. A real quiet site answers with the
  // number zero, so the dashboard can tell "nothing happened" from "nothing came back" and never
  // paints an all-clear from a count it never received.
  type AlertsStatsResponse = {
    total: number | null;
    byFloor: Array<{ floorId: string; floorName?: string; count: number }> | null;
    from: number;
    to: number;
    severity: string[];
  };

  const queryString = React.useMemo(() => {
    const params = new URLSearchParams();
    if (filters?.view) params.set('view', filters.view);
    if (filters?.from !== undefined) params.set('from', String(filters.from));
    if (filters?.to !== undefined) params.set('to', String(filters.to));
    if (requestSiteId) params.set('siteId', requestSiteId);
    if (filters?.includeBuckets) params.set('includeBuckets', 'true');
    if (filters?.severity?.length) params.set('severity', filters.severity.join(','));
    return params.toString();
  }, [
    filters?.from,
    filters?.to,
    filters?.severity,
    requestSiteId,
    filters?.view,
    filters?.includeBuckets,
  ]);

  const request = React.useCallback((signal: AbortSignal) => {
    const suffix = queryString ? `?${queryString}` : '';
    return fetchJson<AlertsStatsResponse>(resolveApiUrl(`/api/alerts/stats${suffix}`), {
      cache: 'no-store',
      signal,
    });
  }, [queryString]);

  const fallback: AlertsStatsResponse = {
    total: null,
    byFloor: null,
    from: filters?.from ?? Date.now() - 24 * 60 * 60 * 1000,
    to: filters?.to ?? Date.now(),
    severity: filters?.severity ?? (filters?.view === 'incidents' ? [] : ['critical', 'high']),
  };

  const { data, ...rest } = useDataLoader<AlertsStatsResponse>(request, fallback, {
    cacheKey: `alerts-stats:${queryString || 'default'}`,
    offlineError: 'Offline. Showing the last synchronized alert summary.',
    staleError: 'Showing the last synchronized alert summary while the API is unavailable.',
  });
  return { stats: data, ...rest };
}

export type RecordingsFilter = {
  siteId?: string;
  cameraId?: string;
  page?: number;
  limit?: number;
  from?: number;
  to?: number;
};

function recordingTimestamp(value?: number) {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000
    ? new Date(value).toISOString()
    : '';
}

export function useRecordings(filters?: RecordingsFilter | string) {
  const { requestSiteId } = useGlobalSiteScope();
  // Backwards-compatible: accept a plain cameraId string or a filter object
  const normalizedFilters: RecordingsFilter =
    typeof filters === 'string' ? { cameraId: filters } : (filters ?? {});

  const params = buildRecordingsQueryString({ ...normalizedFilters, siteId: requestSiteId });

  type RawRecording = {
    id?: string;
    recordingId?: string;
    cameraId?: string;
    cameraName?: string;
    floorId?: string;
    floorName?: string;
    zoneId?: string;
    zoneName?: string;
    tStart?: number;
    tEnd?: number;
    vaultKey?: string;
    meta?: Record<string, unknown>;
    hasMedia?: boolean;
  };
  const request = React.useCallback((signal: AbortSignal) => {
    return fetchJson<{ data?: RawRecording[] }>(resolveApiUrl(`/api/recordings${params}`), {
      cache: 'no-store',
      signal,
    }).then((payload) => ({
      items: (payload.data ?? []).map((item) => ({
        id: item.id ?? item.recordingId ?? '',
        cameraId: item.cameraId ?? '',
        cameraName: item.cameraName,
        floorId: item.floorId,
        floorName: item.floorName,
        zoneId: item.zoneId,
        zoneName: item.zoneName,
        start: recordingTimestamp(item.tStart),
        end: recordingTimestamp(item.tEnd),
        vaultKey: item.vaultKey,
        hasMedia: item.hasMedia ?? Boolean(item.vaultKey),
        meta: item.meta ?? {},
      })),
    }));
  }, [params]);

  const fallback = { items: [] as RecordingSegment[] };

  const { data, ...rest } = useDataLoader<{ items: RecordingSegment[] }>(request, fallback, {
    cacheKey: `recordings:${params}`,
    offlineError: 'Offline. Showing the last synchronized recording metadata.',
    staleError: 'Showing the last synchronized recording metadata while the API is unavailable.',
  });

  return { segments: data.items, ...rest };
}

export function useAgents(options?: { enabled?: boolean }) {
  const locale = useLocale();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const enabled = (options?.enabled ?? true) && !accessLoading && hasAccess(access, {
    any: ['topology.agents.read'],
  });
  type RawAgent = {
    id?: string;
    _id?: string | { toString(): string };
    name?: string;
    siteId?: string;
    lastSeen?: number | string;
    version?: string;
    capacity?: number;
  };
  const thresholdMs = Number(process.env.NEXT_PUBLIC_AGENT_ONLINE_THRESHOLD_MS || 60000);
  const request = React.useCallback(async (signal: AbortSignal) => {
    if (!enabled) {
      return { items: [] as InventoryAgent[] };
    }
    try {
      const payload = await fetchJson<{ data?: RawAgent[] }>(
        resolveApiUrl('/api/agents?limit=200'),
        {
          cache: 'no-store',
          signal,
        },
      );
      const now = Date.now();
      const rawAgents = normalizeArray<RawAgent>(payload);
      const items = rawAgents.map((agent) => {
        const id =
          agent.id ?? (typeof agent._id === 'string' ? agent._id : (agent._id?.toString?.() ?? ''));
        const lastSeenRaw =
          typeof agent.lastSeen === 'string' ? Number(agent.lastSeen) : Number(agent.lastSeen ?? 0);
        const lastSeen = Number.isFinite(lastSeenRaw) ? lastSeenRaw : 0;
        const siteId = agent.siteId ?? '';
        const status = now - lastSeen <= thresholdMs ? ('online' as const) : ('offline' as const);
        return {
          id,
          name: humanizeLocationLabel(agent.name, unavailableLabel('floor', locale)),
          siteId,
          lastSeen: new Date(lastSeen || 0).toISOString(),
          version: agent.version ?? 'unknown',
          capacity: typeof agent.capacity === 'number' && Number.isFinite(agent.capacity) && agent.capacity >= 0
            ? agent.capacity : undefined,
          status,
        } satisfies InventoryAgent;
      });
      return { items };
    } catch (error) {
      const status = fetchErrorStatus(error);
      if (status === 403) {
        return { items: [] as InventoryAgent[] };
      }
      throw error;
    }
  }, [enabled, thresholdMs, locale]);

  const fallback = { items: [] as InventoryAgent[] };

  const { data, ...rest } = useDataLoader<{ items: InventoryAgent[] }>(request, fallback, {
    cacheKey: enabled ? 'inventory-agents' : undefined,
    offlineError: 'Offline. Showing the last synchronized inventory agents.',
    staleError: 'Showing the last synchronized inventory agents while the API is unavailable.',
  });

  return { agents: enabled ? data.items : [], ...rest };
}

export function useInventoryCameras(options?: { enabled?: boolean; includeLiveStatus?: boolean }) {
  const enabled = options?.enabled ?? true;
  const includeLiveStatus = options?.includeLiveStatus ?? true;
  type RawCamera = {
    id?: string;
    _id?: string | { toString(): string };
    agentId?: string;
    cameraId?: string;
    zoneId?: string;
    siteId?: string;
    name?: string;
    health?: { status?: string };
    rtspUrl?: string;
    lnprEnabled?: boolean;
    gateControlEnabled?: boolean;
    lnprConfig?: InventoryCamera['lnprConfig'];
    gateControlConfig?: InventoryCamera['gateControlConfig'];
  };
  const fetchLegacy = React.useCallback(async (signal: AbortSignal) => {
    const payload = await fetchJson<{ data?: RawCamera[] }>(
      resolveApiUrl('/api/cameras?limit=200'),
      { cache: 'no-store', signal },
    );

    const rawCameras = normalizeArray<RawCamera>(payload);
    const items = rawCameras.map((camera) => {
      const id =
        camera.id ??
        (typeof camera._id === 'string' ? camera._id : (camera._id?.toString?.() ?? ''));
      const status = camera.health?.status === 'healthy' ? 'up' : ('down' as const);
      return {
        id,
        name: humanizeCameraLabel(camera.name, undefined, ''),
        agentId: camera.agentId ?? '',
        cameraId: camera.cameraId ?? id,
        zoneId: camera.zoneId ?? undefined,
        site: camera.siteId ?? '',
        streamStatus: status,
        permitted: true,
        rtspUrl: camera.rtspUrl ?? 'rtsp://',
        lnprEnabled: camera.lnprEnabled === true,
        gateControlEnabled: camera.gateControlEnabled === true,
        lnprConfig: camera.lnprConfig,
        gateControlConfig: camera.gateControlConfig,
      } satisfies InventoryCamera;
    });
    return { items };
  }, []);

  const fetchRegistry = React.useCallback(async (signal: AbortSignal) => {
    const payload = await fetchJson<unknown>(resolveApiUrl('/api/cameras/registry'), {
      cache: 'no-store',
      signal,
    });

    const items = normalizeArray<CameraRegistryItem>(payload).map((camera) => {
      return {
        ...camera,
        name: humanizeCameraLabel(camera.name, undefined, ''),
      };
    });
    return { items, registryComplete: true };
  }, []);

  const applyLiveStatus = React.useCallback(async (items: InventoryCamera[], signal: AbortSignal) => {
    const liveCameras = await fetchLiveCameraPages<LiveCamera>(resolveApiUrl('/api/live/cameras'),
      (url) => fetchJson(url, { cache: 'no-store', signal }), false, signal);
    const liveByCamera = new Map<string, LiveCamera>();
    for (const liveCamera of liveCameras) {
      if (liveCamera.readinessStatus === 'unavailable') continue;
      const agentId = liveCamera.agentId?.trim();
      const cameraId = liveCamera.cameraId?.trim();
      if (!agentId || !cameraId) continue;
      liveByCamera.set(`${agentId}:${cameraId}`, liveCamera);
    }
    return items.map((camera): InventoryCamera => {
      const liveCamera = liveByCamera.get(`${camera.agentId.trim()}:${camera.cameraId.trim()}`);
      if (!liveCamera) return camera;
      return {
        ...camera,
        streamStatus: liveCamera.status === 'online' ? 'up' : 'down',
        streamRuntime: liveCamera.streamRuntime,
      };
    });
  }, []);

  const request = React.useCallback(async (signal: AbortSignal) => {
    if (!enabled) {
      return { items: [] as InventoryCamera[] };
    }
    try {
      if (CAMERA_REGISTRY_ENABLED) {
        try {
          const registry = await fetchRegistry(signal);
          if (!includeLiveStatus) return registry;
          try {
            return { ...registry, items: await applyLiveStatus(registry.items, signal) };
          } catch (error) {
            if ([401, 403].includes(fetchErrorStatus(error) ?? 0)) throw error;
            // The registry remains useful if the caller cannot read live status.
            return registry;
          }
        } catch (error) {
          if (!shouldFallbackToLegacyCameraInventory(error)) {
            throw error;
          }
          if (process.env.NODE_ENV !== 'production') {
            console.warn(
              '[Inventory] registry fetch failed, falling back to legacy endpoint',
              error,
            );
          }
        }
      }
      return await fetchLegacy(signal);
    } catch (error) {
      const status = fetchErrorStatus(error);
      if (status === 401 || status === 403) return { items: [] as InventoryCamera[] };
      throw error;
    }
  }, [applyLiveStatus, enabled, fetchLegacy, fetchRegistry, includeLiveStatus]);

  const fallback = { items: [] as InventoryCamera[] };

  const { data, ...rest } = useDataLoader<{ items: InventoryCamera[]; registryComplete?: boolean }>(request, fallback, {
    cacheKey: enabled
      ? `inventory-cameras:${CAMERA_REGISTRY_ENABLED ? 'registry' : 'legacy'}${includeLiveStatus ? '' : ':metadata'}`
      : undefined,
    offlineError: 'Offline. Showing the last synchronized camera inventory.',
    staleError: 'Showing the last synchronized camera inventory while the API is unavailable.',
    transformForCache: (payload) => ({
      registryComplete: payload.registryComplete,
      items: payload.items.map((camera) => ({
        ...camera,
        rtspUrl: '',
        streamRuntime: undefined,
      })),
    }),
  });

  return { cameras: enabled ? data.items : [], registryComplete: enabled && data.registryComplete === true, ...rest };
}

export function useWatchlist(options?: { personId?: string | null }) {
  const { requestSiteId } = useGlobalSiteScope();
  type ApiWatchlistResponse = {
    data?: WatchlistPerson[];
    items?: WatchlistPerson[];
    matches?: WatchlistMatch[];
    whatsapp?: WhatsappSubscriber[];
    summary?: WatchlistSummary;
  };

  type WatchlistPayload = {
    items: WatchlistPerson[];
    matches: WatchlistMatch[];
    whatsapp: WhatsappSubscriber[];
    summary?: WatchlistSummary;
  };

  const request = React.useCallback(async (signal: AbortSignal): Promise<WatchlistPayload> => {
    const params = new URLSearchParams();
    if (options?.personId) params.set('personId', options.personId);
    if (requestSiteId) params.set('siteId', requestSiteId);
    const query = params.toString();
    const url = `/api/watchlist${query ? `?${query}` : ''}`;
    const payload = await fetchJson<ApiWatchlistResponse>(resolveApiUrl(url), {
      cache: 'no-store',
      signal,
    });

    return {
      items: normalizeArray<WatchlistPerson>(payload.data ?? payload.items),
      matches: normalizeArray<WatchlistMatch>(payload.matches),
      whatsapp: normalizeArray<WhatsappSubscriber>(payload.whatsapp),
      summary: payload.summary,
    };
  }, [options?.personId, requestSiteId]);

  const fallback: WatchlistPayload = { items: [], matches: [], whatsapp: [], summary: undefined };

  const { data, ...rest } = useDataLoader<WatchlistPayload>(request, fallback, {
    cacheKey: `watchlist:${JSON.stringify({ personId: options?.personId, siteId: requestSiteId })}`,
  });

  return {
    people: data.items,
    matches: data.matches,
    whatsapp: data.whatsapp,
    summary: data.summary,
    ...rest,
  };
}

export type SiteNodeWithReportingTime = SiteNode & {
  status?: 'active' | 'archived';
  archivedAt?: string;
  archivedBy?: string;
  archiveRuntime?: { state: 'pending' | 'applied'; generation?: number };
  timezone?: string;
  reportingTimePolicy?: {
    version?: number;
    ianaTimezone?: string;
    businessDayStartsAt?: string;
    boundaryDisambiguation?: 'reject' | 'earlier' | 'later';
    effectiveFrom?: string;
    confirmedBy?: string;
  };
};

export function useSites(options?: { enabled?: boolean }) {
  const locale = useLocale();
  const enabled = options?.enabled ?? true;
  type RawSite = {
    id?: string;
    name?: string;
    groupId?: string;
    status?: 'active' | 'archived';
    archivedAt?: string;
    archivedBy?: string;
    archiveRuntime?: { state: 'pending' | 'applied'; generation?: number };
    timezone?: string;
    reportingTimePolicy?: {
      version?: number;
      ianaTimezone?: string;
      businessDayStartsAt?: string;
      boundaryDisambiguation?: 'reject' | 'earlier' | 'later';
      effectiveFrom?: string;
      confirmedBy?: string;
    };
  };
  const request = React.useCallback(async (signal: AbortSignal) => {
    if (!enabled) {
      return { items: [] as SiteNodeWithReportingTime[] };
    }
    try {
      const payload = await fetchJson<{ data?: RawSite[] }>(resolveApiUrl('/api/sites'), {
        cache: 'no-store',
        signal,
      });
      return {
        items: normalizeArray<RawSite>(payload).map(
          (site): SiteNodeWithReportingTime => ({
            id: site.id ?? '',
            name: humanizeLocationLabel(site.name, unavailableLabel('site', locale)),
            status: site.status,
            archivedAt: site.archivedAt,
            archivedBy: site.archivedBy,
            archiveRuntime: site.archiveRuntime,
            timezone: site.timezone,
            reportingTimePolicy: site.reportingTimePolicy,
            children: [],
          }),
        ),
      };
    } catch (error) {
      throw error;
    }
  }, [enabled, locale]);

  const fallback = { items: [] as SiteNodeWithReportingTime[] };

  const { data, ...rest } = useDataLoader<{ items: SiteNodeWithReportingTime[] }>(
    request,
    fallback,
    {
      cacheKey: enabled ? 'sites' : undefined,
      offlineError: 'Offline. Showing the last synchronized site list.',
      staleError: 'Showing the last synchronized site list while the API is unavailable.',
    },
  );

  return { sites: data.items, ...rest };
}

export function useZonesRegistry() {
  const locale = useLocale();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const enabled = !accessLoading && hasAccess(access, { any: ['topology.zones.read'] });
  const request = React.useCallback(async (signal: AbortSignal) => {
    if (!enabled) return { items: [] as ZoneRegistryItem[] };
    try {
      const payload = await fetchJson<unknown>(resolveApiUrl('/api/zones'), { cache: 'no-store', signal });
      return {
        items: normalizeArray<ZoneRegistryItem>(payload).map((zone) => ({
          ...zone,
          name: humanizeLocationLabel(zone.name, unavailableLabel('zone', locale)),
        })),
      };
    } catch (error) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn('[Zones] registry fetch failed', error);
      }
      return { items: [] as ZoneRegistryItem[] };
    }
  }, [enabled, locale]);

  const fallback = { items: [] as ZoneRegistryItem[] };
  const { data, ...rest } = useDataLoader<{ items: ZoneRegistryItem[] }>(request, fallback, {
    cacheKey: enabled ? 'zones' : undefined,
    offlineError: 'Offline. Showing the last synchronized zone registry.',
    staleError: 'Showing the last synchronized zone registry while the API is unavailable.',
  });

  return { zones: enabled ? data.items : [], ...rest };
}

export function useDashboardSnapshot() {
  const locale = useLocale();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canUseRealtimeDashboard = hasDirectAccess(access, {
    any: ['dashboard.events.read'],
  });
  const scope = useAuthenticatedScope();
  const scopeRef = React.useRef(scope);
  scopeRef.current = scope;
  const request = React.useCallback(async (signal: AbortSignal): Promise<MallOccupancySnapshot> => {
    const payload = await fetchJson<{ data?: MallOccupancySnapshot }>(
      resolveApiUrl('/api/dashboard/snapshot'),
      { cache: 'no-store', signal },
    );

    return normalizeOccupancySnapshot(payload.data ?? buildSnapshotFallback(), locale);
  }, [locale]);

  const fallback = React.useMemo(() => normalizeOccupancySnapshot(buildSnapshotFallback(), locale), [locale]);
  const { data: snapshot, loading, error, refetch, updateData: setSnapshot } = useDataLoader(
    request, fallback, { cacheKey: 'dashboard-snapshot' },
  );
  const persistSnapshot = React.useCallback(
    async (nextSnapshot: MallOccupancySnapshot) => {
      if (scope && scopeRef.current === scope) {
        await setKv(buildReadCacheKey(scope, 'dashboard-snapshot'), nextSnapshot);
      }
    },
    [scope],
  );

  React.useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !OCCUPANCY_WS_URL ||
      !scope ||
      accessLoading ||
      !canUseRealtimeDashboard
    ) {
      return;
    }
    let disposed = false;
    let connectAttempt = 0;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const mergeOccupancySnapshot = (
      prev: MallOccupancySnapshot,
      next: MallOccupancySnapshot,
    ): MallOccupancySnapshot => {
      const prevFloors = new Map(prev.floors.map((floor) => [normalizeId(floor.floorId), floor]));
      const floors = next.floors.map((floor) => {
        const prevFloor = prevFloors.get(normalizeId(floor.floorId));
        if (!prevFloor) return floor;
        const camerasLive =
          typeof floor.camerasLive === 'number' ? floor.camerasLive : prevFloor.camerasLive;
        const camerasTotal =
          typeof floor.camerasTotal === 'number' ? floor.camerasTotal : prevFloor.camerasTotal;
        return {
          ...floor,
          camerasLive,
          camerasTotal,
        };
      });
      return {
        ...next,
        camerasOnline:
          typeof next.camerasOnline === 'number' ? next.camerasOnline : prev.camerasOnline,
        camerasTotal: typeof next.camerasTotal === 'number' ? next.camerasTotal : prev.camerasTotal,
        floors,
      };
    };

    const connect = async () => {
      const attempt = ++connectAttempt;
      if (disposed || scopeRef.current !== scope || attempt !== connectAttempt) return;

      const wsUrl = new URL(OCCUPANCY_WS_URL, window.location.href);
      if (wsUrl.protocol === 'http:') wsUrl.protocol = 'ws:';
      if (wsUrl.protocol === 'https:') wsUrl.protocol = 'wss:';

      const ticket = await fetchWsTicket('dashboard', undefined, scope);
      if (!ticket || disposed || scopeRef.current !== scope || attempt !== connectAttempt) {
        return;
      }

      socket = new WebSocket(wsUrl.toString(), [`ticket.${ticket}`]);
      socket.onmessage = (event) => {
        if (disposed || scopeRef.current !== scope || socket === null) {
          return;
        }
        try {
          const payload = JSON.parse(event.data) as {
            kind?: string;
            snapshot?: MallOccupancySnapshot;
          };
          if (payload && payload.kind === 'occupancy' && payload.snapshot) {
            const nextSnapshot = normalizeOccupancySnapshot(payload.snapshot, locale);
            setSnapshot((prev) => {
              const merged = mergeOccupancySnapshot(prev, nextSnapshot);
              void persistSnapshot(merged);
              return merged;
            });
          }
        } catch (err) {
          if (process.env.NODE_ENV !== 'production') {
            console.warn('[Dashboard WS] Failed to parse payload', err);
          }
        }
      };
      socket.onclose = () => {
        if (disposed || scopeRef.current !== scope) {
          return;
        }
        if (!retryTimer) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            connect();
          }, 5000);
        }
      };
      socket.onerror = () => {
        socket?.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      connectAttempt += 1;
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
      socket?.close();
      socket = null;
    };
  }, [scope, accessLoading, canUseRealtimeDashboard, persistSnapshot, locale, setSnapshot]);

  return {
    snapshot,
    loading,
    error,
    refetch,
  };
}

export function useDashboardHistory() {
  const request = React.useCallback(async (signal: AbortSignal): Promise<DashboardHistory> => {
    const payload = await fetchJson<{ data?: DashboardHistory }>(
      resolveApiUrl('/api/dashboard/history'),
      { cache: 'no-store', signal },
    );
    return payload.data ?? EMPTY_HISTORY;
  }, []);

  const { data, ...rest } = useDataLoader<DashboardHistory>(request, EMPTY_HISTORY, {
    cacheKey: 'dashboard-history',
    offlineError: 'Offline. Showing the last synchronized dashboard history.',
    staleError: 'Showing the last synchronized dashboard history while the API is unavailable.',
  });
  return { history: data, ...rest };
}

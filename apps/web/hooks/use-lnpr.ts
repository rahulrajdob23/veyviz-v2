'use client';

import * as React from 'react';
import { getSession } from 'next-auth/react';
import { performLogout } from '@/lib/logout';
import { fetchWsTicket } from '@/lib/ws-ticket';
import { resolveWebSocketUrl } from '@/lib/ws-url';
import {
  buildLnprApiUrl,
  buildLnprQueryString,
  normalizeLprVisitSummary,
  normalizeLnprInspectorResponse,
  normalizeLnprPolicyResponse,
  normalizeLnprPurposeCatalogResponse,
  normalizeLnprRealtimeUpdate,
  normalizeLnprStatsResponse,
  normalizeLnprVisitLedgerResponse,
  type LnprEvent,
  type LnprInspectorResponse,
  type LnprPolicyResponse,
  type LnprPolicyOption,
  type LnprQueryFilters,
  type LnprRealtimeUpdate,
  type LnprStats,
  type LnprVisitLedgerResponse,
  type LprVisitSummary,
} from '@/lib/lnpr';

type FetchState<T> = {
  data: T;
  loading: boolean;
  error: string | null;
  lastSuccessfulAt: number | null;
  refetch: () => void;
};

const LNPR_WS_URL = resolveWebSocketUrl(
  process.env.NEXT_PUBLIC_LNPR_WS ?? process.env.NEXT_PUBLIC_ALERTS_WS,
  '/ws/alerts',
);

let logoutInProgress = false;

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(buildLnprApiUrl(path), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    cache: 'no-store',
  });

  if (response.status === 401 && typeof window !== 'undefined' && !logoutInProgress) {
    const session = await getSession();
    if (session?.authMode !== 'local-e2e') {
      logoutInProgress = true;
      void performLogout({
        tenant: session?.tenant ?? undefined,
        idToken: session?.idToken ?? undefined,
        preserveTaxonomyDraft: true,
      });
    }
  }

  if (!response.ok) {
    throw new Error(`Request failed with status ${response.status}`);
  }

  return (await response.json()) as T;
}

function useLnprRequest<T>(
  enabled: boolean,
  request: () => Promise<T>,
  fallback: T,
): FetchState<T> {
  const [data, setData] = React.useState<T>(fallback);
  const [loading, setLoading] = React.useState(enabled);
  const [error, setError] = React.useState<string | null>(null);
  const [lastSuccessfulAt, setLastSuccessfulAt] = React.useState<number | null>(null);
  const requestVersionRef = React.useRef(0);
  const dataRequestRef = React.useRef(request);

  const refetch = React.useCallback(() => {
    requestVersionRef.current += 1;
    const version = requestVersionRef.current;

    if (!enabled) {
      dataRequestRef.current = request;
      setData(fallback);
      setLoading(false);
      setError(null);
      setLastSuccessfulAt(null);
      return;
    }

    if (dataRequestRef.current !== request) {
      dataRequestRef.current = request;
      setData(fallback);
      setError(null);
      setLastSuccessfulAt(null);
    }

    setLoading(true);
    setError(null);

    void request()
      .then((payload) => {
        if (version !== requestVersionRef.current) {
          return;
        }
        setData(payload);
        setLastSuccessfulAt(Date.now());
        setLoading(false);
      })
      .catch((requestError: unknown) => {
        if (version !== requestVersionRef.current) {
          return;
        }
        setError(requestError instanceof Error ? requestError.message : 'Request failed');
        setLoading(false);
      });
  }, [enabled, fallback, request]);

  React.useEffect(() => {
    refetch();
    return () => {
      requestVersionRef.current += 1;
    };
  }, [refetch]);

  const matchesCurrentRequest = dataRequestRef.current === request;

  return React.useMemo(
    () => ({
      data: matchesCurrentRequest ? data : fallback,
      loading: enabled && (!matchesCurrentRequest || loading),
      error: matchesCurrentRequest ? error : null,
      lastSuccessfulAt: matchesCurrentRequest ? lastSuccessfulAt : null,
      refetch,
    }),
    [data, enabled, error, fallback, lastSuccessfulAt, loading, matchesCurrentRequest, refetch],
  );
}

export type LnprHistoryFilters = LnprQueryFilters & { enabled?: boolean; siteId?: string };

function scopedLnprQuery(filters: LnprHistoryFilters, includePagination = true) {
  const query = new URLSearchParams(buildLnprQueryString({ ...filters, includePagination }));
  if (filters.siteId) query.set('siteId', filters.siteId);
  return query.toString();
}
export type LnprInspectorFilters = { enabled?: boolean; visitId?: string };
export type LnprPolicyFilters = { enabled?: boolean };

export function useLnprVisitLedger(filters: LnprHistoryFilters) {
  const enabled = filters.enabled ?? true;
  const queryString = React.useMemo(
    () =>
      scopedLnprQuery({
        siteId: filters.siteId,
        cameraId: filters.cameraId,
        agentId: filters.agentId,
        page: filters.page,
        limit: filters.limit,
        plateText: filters.plateText,
        from: filters.from,
        to: filters.to,
      }),
    [
      filters.agentId,
      filters.siteId,
      filters.cameraId,
      filters.from,
      filters.limit,
      filters.page,
      filters.plateText,
      filters.to,
    ],
  );

  const fallback = React.useMemo<LnprVisitLedgerResponse>(
    () => ({
      data: [],
      meta: {
        page: filters.page ?? 1,
        limit: filters.limit ?? 20,
        total: 0,
      },
    }),
    [filters.limit, filters.page],
  );

  const request = React.useCallback(async () => {
    const payload = await fetchJson<unknown>(`/api/analytics/lpr-visit-sessions?${queryString}`);
    return normalizeLnprVisitLedgerResponse(payload);
  }, [queryString]);

  const state = useLnprRequest(enabled, request, fallback);

  return {
    events: state.data.data,
    meta: state.data.meta,
    loading: state.loading,
    error: state.error,
    lastSuccessfulAt: state.lastSuccessfulAt,
    refetch: state.refetch,
  };
}

export function useLnprInspector(filters: LnprInspectorFilters) {
  const enabled = filters.enabled ?? true;
  const fallback = React.useMemo<LnprInspectorResponse>(() => null, []);

  const request = React.useCallback(async () => {
    if (!filters.visitId?.trim()) {
      return fallback;
    }
    const payload = await fetchJson<unknown>(`/api/lpr/visit-sessions/${filters.visitId.trim()}`);
    return normalizeLnprInspectorResponse(payload);
  }, [fallback, filters.visitId]);

  const state = useLnprRequest(enabled && Boolean(filters.visitId), request, fallback);

  return {
    inspector: state.data?.id === filters.visitId ? state.data : null,
    loading: state.loading,
    error: state.error,
    refetch: state.refetch,
  };
}

export function useLnprStats(filters: LnprHistoryFilters) {
  const enabled = filters.enabled ?? true;
  const queryString = React.useMemo(
    () =>
      scopedLnprQuery({
        siteId: filters.siteId,
        cameraId: filters.cameraId,
        agentId: filters.agentId,
        from: filters.from,
        to: filters.to,
      }, false),
    [filters.siteId, filters.agentId, filters.cameraId, filters.from, filters.to],
  );

  const fallback = React.useMemo<LnprStats>(
    () => ({
      totalDetections: 0,
      uniquePlates: 0,
      watchlistHits: 0,
      whitelisted: 0,
      unknown: 0,
      inbound: 0,
      outbound: 0,
      unknownDirection: 0,
      cameraCount: 0,
    }),
    [],
  );

  const request = React.useCallback(async () => {
    const payload = await fetchJson<unknown>(`/api/analytics/lnpr-stats?${queryString}`);
    return normalizeLnprStatsResponse(payload);
  }, [queryString]);

  const state = useLnprRequest(enabled, request, fallback);

  return {
    stats: state.data,
    loading: state.loading,
    error: state.error,
    refetch: state.refetch,
  };
}

export function useLprVisitSummary(filters: LnprHistoryFilters) {
  const enabled = filters.enabled ?? true;
  const queryString = React.useMemo(
    () =>
      scopedLnprQuery({
        siteId: filters.siteId,
        cameraId: filters.cameraId,
        agentId: filters.agentId,
        from: filters.from,
        to: filters.to,
      }, false),
    [filters.siteId, filters.agentId, filters.cameraId, filters.from, filters.to],
  );

  const fallback = React.useMemo<LprVisitSummary>(
    () => ({
      totalVisits: 0,
      uniqueVehicles: 0,
      monitoredHits: 0,
      restrictedHits: 0,
      averageDwellMinutes: 0,
    }),
    [],
  );

  const request = React.useCallback(async () => {
    const payload = await fetchJson<unknown>(`/api/analytics/lpr-visit-summary?${queryString}`);
    return normalizeLprVisitSummary(payload);
  }, [queryString]);

  const state = useLnprRequest(enabled, request, fallback);

  return {
    summary: state.data,
    loading: state.loading,
    error: state.error,
    lastSuccessfulAt: state.lastSuccessfulAt,
    refetch: state.refetch,
  };
}

export function useLnprPolicy(filters?: LnprPolicyFilters) {
  const enabled = filters?.enabled ?? true;
  const fallback = React.useMemo<LnprPolicyResponse>(
    () => ({
      policies: [],
      defaults: {
        purpose: 'visitor',
        taxonomyKey: 'visitor',
        retentionDays: 30,
      },
      purposes: [],
      taxonomy: [],
    }),
    [],
  );

  const request = React.useCallback(async () => {
    const [policiesPayload, purposesPayload] = await Promise.all([
      fetchJson<unknown>('/api/lpr/vehicle-policies'),
      fetchJson<unknown>('/api/lpr/purposes'),
    ]);
    return normalizeLnprPolicyResponse(policiesPayload, purposesPayload);
  }, []);

  const state = useLnprRequest(enabled, request, fallback);

  return {
    policy: state.data,
    loading: state.loading,
    error: state.error,
    lastSuccessfulAt: state.lastSuccessfulAt,
    refetch: state.refetch,
  };
}

export function useLnprPurposes(filters?: LnprPolicyFilters) {
  const enabled = filters?.enabled ?? true;
  const fallback = React.useMemo<LnprPolicyOption[]>(() => [], []);

  const request = React.useCallback(async () => {
    const payload = await fetchJson<unknown>('/api/lpr/purposes');
    return normalizeLnprPurposeCatalogResponse(payload);
  }, []);

  const state = useLnprRequest(enabled, request, fallback);

  return {
    purposes: state.data,
    loading: state.loading,
    error: state.error,
    refetch: state.refetch,
  };
}

export function useLnprRealtime(options?: { enabled?: boolean }) {
  const enabled = options?.enabled ?? true;
  const [connected, setConnected] = React.useState(false);
  const [events, setEvents] = React.useState<LnprEvent[]>([]);
  const [latestByCamera, setLatestByCamera] = React.useState<Record<string, LnprRealtimeUpdate>>(
    {},
  );
  const wsRef = React.useRef<WebSocket | null>(null);
  const retryTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const manualCloseRef = React.useRef(false);
  const connectGenerationRef = React.useRef(0);

  React.useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return undefined;
    }

    manualCloseRef.current = false;
    let stopped = false;

    const clearRetryTimer = () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };

    const connect = () => {
      const generation = ++connectGenerationRef.current;
      if (wsRef.current) {
        return;
      }

      void (async () => {
        const ticket = await fetchWsTicket('lnpr');
        if (stopped || manualCloseRef.current || generation !== connectGenerationRef.current) {
          return;
        }
        if (!ticket) {
          setConnected(false);
          return;
        }

        const socket = new WebSocket(LNPR_WS_URL, [`ticket.${ticket}`]);
        wsRef.current = socket;

        socket.onopen = () => {
          if (stopped || wsRef.current !== socket) {
            return;
          }
          setConnected(true);
        };

        socket.onmessage = (event) => {
          if (stopped || wsRef.current !== socket) {
            return;
          }
          try {
            const payload = JSON.parse(event.data as string) as unknown;
            const normalized = normalizeLnprRealtimeUpdate(payload);
            if (!normalized) {
              return;
            }
            const flattened = normalized.detections;
            setEvents((current) => [...flattened, ...current].slice(0, 250));
            setLatestByCamera((current) => ({
              ...current,
              [normalized.cameraId]: normalized,
            }));
          } catch {
            // Ignore malformed messages.
          }
        };

        socket.onclose = () => {
          if (stopped || connectGenerationRef.current !== generation) {
            return;
          }
          setConnected(false);
          wsRef.current = null;
          clearRetryTimer();
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            if (!manualCloseRef.current) {
              connect();
            }
          }, 5000);
        };

        socket.onerror = () => {
          socket.close();
        };
      })();
    };

    connect();

    return () => {
      stopped = true;
      manualCloseRef.current = true;
      connectGenerationRef.current += 1;
      clearRetryTimer();
      wsRef.current?.close();
      wsRef.current = null;
      setConnected(false);
    };
  }, [enabled]);

  return {
    connected,
    events,
    latestByCamera,
  };
}

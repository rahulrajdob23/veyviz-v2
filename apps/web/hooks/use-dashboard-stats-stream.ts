'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { resolveWebSocketUrl } from '@/lib/ws-url';
import { activateOperatorReadingScope, operatorReadingEpoch, readOperatorSnapshot, removeOperatorSnapshot, writeOperatorSnapshot } from '@/lib/operator-reading-cache';
import {
  parseDashboardStatsFrame,
  parseDashboardStatsPayload,
  type DashboardStatsData,
  type DashboardStatsFrame,
} from '@/lib/dashboard-stats-adapter';

type Status =
  | 'idle'
  | 'connecting'
  | 'syncing'
  | 'live'
  | 'reconnecting'
  | 'denied'
  | 'unavailable';
type State = {
  selectionKey: string | null;
  scope: string | null;
  siteId: string | null;
  status: Status;
  data: DashboardStatsData | null;
  historyIncomplete: boolean;
  hideFallback: boolean;
  estimateExpired: boolean;
  changeGeneration?: number;
  authorizationGeneration?: number;
};
type HistoryRange =
  | { mode: 'rolling'; durationMs: number }
  | { mode: 'fixed'; from: string; to: string };
type Snapshot = {
  id: string;
  parts: number;
  bytes: number;
  received: Map<number, DashboardStatsFrame>;
  versions: Map<string, unknown>;
};
const EMPTY: State = {
  selectionKey: null,
  scope: null,
  siteId: null,
  status: 'idle',
  data: null,
  historyIncomplete: false,
  hideFallback: false,
  estimateExpired: false,
};
const WS_URL = resolveWebSocketUrl(process.env.NEXT_PUBLIC_ALERTS_WS, '/ws/alerts');

export function useDashboardStatsStream(
  siteId: string | null,
  historyRange: HistoryRange = { mode: 'rolling', durationMs: 60 * 60 * 1000 },
  sections: 'areas' | 'areas-current' | 'site-estimate-history' = 'areas',
  accessPolicy: string | null = '',
  expectedTenantId?: string,
): State & { refetch: () => void } {
  const scope = useAuthenticatedScope();
  const tenantId = typeof expectedTenantId === 'string' && expectedTenantId.length > 0 && expectedTenantId.trim() === expectedTenantId ? expectedTenantId : null;
  const matchesTenant = (data: Partial<DashboardStatsData>) => Boolean(tenantId) &&
    ((!data.areas || data.areas.every((fact) => fact.tenantId === tenantId)) &&
      (!data.siteEstimateHistory || data.siteEstimateHistory.current.tenantId === tenantId));
  const cacheKey = JSON.stringify(['dashboard-stream', siteId, sections, historyRange, 500, accessPolicy, tenantId]);
  activateOperatorReadingScope(scope, accessPolicy);
  const cacheEpoch = operatorReadingEpoch();
  const selectionKey = JSON.stringify([cacheKey, cacheEpoch]);
  const stored = readOperatorSnapshot<State>(scope, accessPolicy, cacheKey);
  const retained = tenantId && stored?.data && matchesTenant(stored.data) ? stored : null;
  const scopeRef = useRef({ scope, selectionKey });
  scopeRef.current = { scope, selectionKey };
  const [state, setState] = useState<State>(retained ? { ...retained, status: 'reconnecting', estimateExpired: true, changeGeneration: 0, authorizationGeneration: 0 } : EMPTY);
  const generationRef = useRef(0);
  const refreshRef = useRef<(() => void) | null>(null);
  const refetch = useCallback(() => refreshRef.current?.(), []);
  const historyMode = historyRange.mode;
  const fixedFrom = historyRange.mode === 'fixed' ? historyRange.from : null;
  const fixedTo = historyRange.mode === 'fixed' ? historyRange.to : null;
  const durationMs = historyRange.mode === 'rolling' ? historyRange.durationMs : null;

  useEffect(() => {
    const generation = ++generationRef.current;
    const isCurrent = () => !disposed && operatorReadingEpoch() === cacheEpoch && scopeRef.current.scope === scope && scopeRef.current.selectionKey === selectionKey && generationRef.current === generation;
    const updateState = (next: State | ((current: State) => State)) => {
      setState((current) => {
        if (!isCurrent()) return current;
        const updated = { ...(typeof next === 'function' ? next(current) : next), authorizationGeneration };
        if (updated.hideFallback || (updated.status === 'unavailable' && !updated.data)) removeOperatorSnapshot(cacheKey);
        else if (scope && updated.data) writeOperatorSnapshot(scope, accessPolicy, cacheKey, updated, cacheEpoch);
        return updated;
      });
    };
    let disposed = false;
    let stopped = false;
    let socket: WebSocket | null = null;
    let ticketAbort: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = 3000;
    let snapshotTimer: ReturnType<typeof setTimeout> | null = null;
    let estimateExpiryTimer: ReturnType<typeof setTimeout> | null = null;
    let latestEstimateReadAt: string | null = null;
    let snapshot: Snapshot | null = null;
    let expectedSeq: number | null = null;
    let lastFrame = '';
    let epoch: string | null = null;
    let snapshotReady = false;
    let subscriptionId = '';
    let areaChanges = 0;
    let authorizationGeneration = 0;
    updateState({
      selectionKey,
      scope,
      siteId,
      status: scope && tenantId && siteId ? retained?.data ? 'reconnecting' : 'connecting' : 'idle',
      data: retained?.data ?? null,
      historyIncomplete: false,
      hideFallback: false,
      estimateExpired: Boolean(retained?.data),
      changeGeneration: 0,
    });
    if (!scope || !tenantId || !siteId || accessPolicy === null) return;

    const armEstimateExpiry = (observedAt: string | null, available: boolean) => {
      if (estimateExpiryTimer) clearTimeout(estimateExpiryTimer);
      estimateExpiryTimer = null;
      if (!available || !observedAt) return false;
      const remaining = Date.parse(observedAt) + 5 * 60 * 1000 - Date.now();
      if (remaining <= 0) return true;
      estimateExpiryTimer = setTimeout(() => {
        updateState((current) =>
          current.siteId === siteId &&
          current.data?.siteEstimateHistory?.current.observedAt === observedAt
            ? { ...current, estimateExpired: true }
            : current,
        );
      }, remaining);
      return false;
    };

    const retry = () => {
      if (!isCurrent() || stopped || retryTimer) return;
      updateState((current) => ({ ...current, status: 'reconnecting' }));
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void connect();
      }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30000);
    };
    const resetSnapshot = () => {
      snapshot = null;
      if (snapshotTimer) clearTimeout(snapshotTimer);
      snapshotTimer = null;
    };
    const resync = (hideFallback = false) => {
      resetSnapshot();
      if (estimateExpiryTimer) clearTimeout(estimateExpiryTimer);
      estimateExpiryTimer = null;
      updateState((current) => ({
        selectionKey,
        scope,
        siteId,
        status: 'reconnecting',
        data: hideFallback ? null : current.data,
        historyIncomplete: hideFallback ? false : current.historyIncomplete,
        hideFallback: current.hideFallback || hideFallback,
        estimateExpired: hideFallback ? false : current.estimateExpired,
        changeGeneration: areaChanges,
      }));
      socket?.close();
      socket = null;
      retry();
    };
    const accept = (frame: DashboardStatsFrame) => {
      if (frame.subscriptionId !== subscriptionId || frame.generation !== generation) return;
      const encoded = JSON.stringify(frame);
      if (expectedSeq !== null && frame.deliverySeq === expectedSeq - 1 && encoded === lastFrame)
        return;
      if (
        (epoch !== null && frame.streamEpoch !== epoch) ||
        (expectedSeq !== null && frame.deliverySeq !== expectedSeq)
      ) {
        resync();
        return;
      }
      epoch = frame.streamEpoch;
      expectedSeq = frame.deliverySeq + 1;
      lastFrame = encoded;
      if (frame.kind === 'snapshot.begin') {
        if (
          snapshot ||
          typeof frame.snapshotId !== 'string' ||
          !Number.isSafeInteger(frame.parts) ||
          (frame.parts as number) < 1 ||
          (frame.parts as number) > 64
        )
          return resync();
        snapshot = {
          id: frame.snapshotId,
          parts: frame.parts as number,
          bytes: 0,
          received: new Map(),
          versions: new Map(),
        };
        snapshotTimer = setTimeout(resync, 10000);
        updateState((current) => ({ ...current, status: 'syncing' }));
      } else if (frame.kind === 'snapshot.part') {
        if (
          !snapshot ||
          frame.snapshotId !== snapshot.id ||
          frame.parts !== snapshot.parts ||
          !Number.isSafeInteger(frame.index) ||
          (frame.index as number) < 0 ||
          (frame.index as number) >= snapshot.parts ||
          frame.siteId !== siteId ||
          typeof frame.section !== 'string' ||
          (sections === 'areas-current' && frame.section !== 'areas') ||
          frame.sectionVersion == null ||
          !parseDashboardStatsPayload(frame.section, frame.payload, siteId)
        )
          return resync();
        const existing = snapshot.received.get(frame.index as number);
        const version = snapshot.versions.get(frame.section as string);
        if (version !== undefined && version !== frame.sectionVersion) return resync();
        snapshot.versions.set(frame.section as string, frame.sectionVersion);
        if (
          existing &&
          (existing.section !== frame.section ||
            JSON.stringify(existing.payload) !== JSON.stringify(frame.payload))
        )
          return resync();
        if (!existing) snapshot.bytes += encoded.length;
        if (snapshot.bytes > 2_000_000) return resync();
        snapshot.received.set(frame.index as number, frame);
      } else if (frame.kind === 'snapshot.end') {
        if (
          !snapshot ||
          frame.snapshotId !== snapshot.id ||
          frame.parts !== snapshot.parts ||
          snapshot.received.size !== snapshot.parts
        )
          return resync();
        const next: DashboardStatsData = { areas: [], points: [] };
        for (let index = 0; index < snapshot.parts; index++) {
          const part = snapshot.received.get(index);
          const payload = part && parseDashboardStatsPayload(part.section, part.payload, siteId);
          if (!payload) return resync();
          if (!matchesTenant(payload)) return resync(true);
          if (payload.areas) next.areas.push(...payload.areas);
          if (payload.points) next.points.push(...payload.points);
          if (payload.siteEstimateHistory) {
            const part = payload.siteEstimateHistory;
            const previous = next.siteEstimateHistory;
            if (
              previous &&
              (previous.readAt !== part.readAt ||
                previous.truncated !== part.truncated ||
                JSON.stringify(previous.current) !== JSON.stringify(part.current) ||
                (previous.points.length > 0 &&
                  part.points.length > 0 &&
                  Date.parse(previous.points.at(-1)!.observedAt) >=
                    Date.parse(part.points[0].observedAt)))
            )
              return resync();
            next.siteEstimateHistory = {
              ...part,
              points: [...(previous?.points ?? []), ...part.points],
            };
          }
        }
        if (
          next.areas.length > 200 ||
          next.points.length > 500 ||
          (sections === 'site-estimate-history' && !next.siteEstimateHistory) ||
          (next.siteEstimateHistory?.points.length ?? 0) > 500
        )
          return resync();
        resetSnapshot();
        snapshotReady = true;
        if (sections === 'site-estimate-history') areaChanges++;
        latestEstimateReadAt = next.siteEstimateHistory?.readAt ?? null;
        const estimateExpired = armEstimateExpiry(
          next.siteEstimateHistory?.current.observedAt ?? null,
          next.siteEstimateHistory?.current.status === 'available',
        );
        updateState({
          selectionKey,
          scope,
          siteId,
          status: 'syncing',
          data: next,
          historyIncomplete: false,
          hideFallback: false,
          estimateExpired,
          changeGeneration: areaChanges,
        });
      } else if (frame.kind === 'section.replace') {
        if (snapshot || !snapshotReady || frame.siteId !== siteId ||
            (sections === 'areas-current' && frame.section !== 'areas')) return resync();
        const payload = parseDashboardStatsPayload(frame.section, frame.payload, siteId);
        if (!payload) return resync();
        if (!matchesTenant(payload)) return resync(true);
        if (
          payload.siteEstimateHistory &&
          latestEstimateReadAt &&
          Date.parse(payload.siteEstimateHistory.readAt) < Date.parse(latestEstimateReadAt)
        )
          return;
        if (payload.siteEstimateHistory) latestEstimateReadAt = payload.siteEstimateHistory.readAt;
        if (sections === 'areas-current' && frame.section === 'areas') areaChanges++;
        if (sections === 'site-estimate-history' && frame.section === 'site-estimate-history') areaChanges++;
        const estimateExpired = payload.siteEstimateHistory
          ? armEstimateExpiry(
              payload.siteEstimateHistory.current.observedAt,
              payload.siteEstimateHistory.current.status === 'available',
            )
          : null;
        updateState((current) => ({
          ...current,
          estimateExpired: estimateExpired ?? current.estimateExpired,
          changeGeneration: areaChanges,
          data: {
            ...(current.data ?? { areas: [], points: [] }),
            ...payload,
          },
        }));
      } else if (frame.kind === 'caught_up') {
        if (snapshot || !snapshotReady) return resync();
        retryDelay = 3000;
        updateState((current) => (current.data ? { ...current, status: 'live' } : current));
      } else if (frame.kind === 'status') {
        if (frame.siteId !== siteId) return resync();
        if (
          frame.section === 'area-history' &&
          (frame.freshness === 'incomplete' || frame.freshness === 'available')
        ) {
          updateState((current) => ({
            ...current,
            historyIncomplete: frame.freshness === 'incomplete',
          }));
        }
      } else if (frame.kind === 'resync_required') {
        if (frame.reason === 'authorization_changed') authorizationGeneration++;
        resync(frame.reason === 'authorization_changed');
      } else if (frame.kind === 'error') {
        if (frame.code === 'denied' || frame.retryAllowed === false) {
          stopped = true;
          resetSnapshot();
          if (estimateExpiryTimer) clearTimeout(estimateExpiryTimer);
          updateState({
            selectionKey,
            scope,
            siteId,
            status: frame.code === 'denied' ? 'denied' : 'unavailable',
            data: null,
            historyIncomplete: false,
            hideFallback: true,
            estimateExpired: false,
          });
          socket?.close();
        } else {
          const failedSocket = socket;
          socket = null;
          failedSocket?.close();
          retry();
        }
      }
    };
    const connect = async () => {
      if (!isCurrent() || stopped) return;
      ticketAbort?.abort();
      ticketAbort = new AbortController();
      const currentAbort = ticketAbort;
      let ticket: string | undefined;
      try {
        const response = await authenticatedFetch(scope, '/web-api/ws-ticket', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ scope: 'dashboard-stats' }),
          cache: 'no-store',
          signal: currentAbort.signal,
        });
        if (!isCurrent() || currentAbort.signal.aborted) return;
        if (response.status === 400 || response.status === 403 || response.status === 401) {
          stopped = true;
          updateState({
            selectionKey,
            scope,
            siteId,
            status: response.status === 403 ? 'denied' : 'unavailable',
            data: null,
            historyIncomplete: false,
            hideFallback: response.status === 403,
            estimateExpired: false,
          });
          return;
        }
        if (!response.ok) return retry();
        const body = (await response.json()) as { ticket?: unknown };
        ticket = typeof body.ticket === 'string' ? body.ticket : undefined;
      } catch {
        if (!currentAbort.signal.aborted) retry();
        return;
      }
      if (!isCurrent() || currentAbort.signal.aborted) return;
      if (!ticket) return retry();
      subscriptionId = crypto.randomUUID();
      expectedSeq = null;
      lastFrame = '';
      epoch = null;
      snapshotReady = false;
      resetSnapshot();
      try {
        socket = new WebSocket(WS_URL, [`ticket.${ticket}`]);
      } catch {
        retry();
        return;
      }
      const activeSocket = socket;
      activeSocket.onopen = () => {
        if (!isCurrent() || socket !== activeSocket) return;
        const to = new Date();
        const from = new Date(to.getTime() - (durationMs ?? 60 * 60 * 1000));
        activeSocket.send(
          JSON.stringify({
            kind: 'dashboard.subscribe.v1',
            subscriptionId,
            generation,
            siteId,
            sections: sections === 'areas' ? ['areas', 'area-history'] : sections === 'areas-current' ? ['areas'] : ['site-estimate-history'],
            history: {
              from: fixedFrom ?? from.toISOString(),
              to: fixedTo ?? to.toISOString(),
              mode: historyMode,
              maxBuckets: 500,
            },
          }),
        );
      };
      activeSocket.onmessage = (event) => {
        if (!isCurrent() || socket !== activeSocket) return;
        if (typeof event.data !== 'string' || event.data.length > 1_000_000) return resync();
        try {
          const frame = parseDashboardStatsFrame(JSON.parse(event.data));
          if (!frame) return resync();
          accept(frame);
        } catch {
          resync();
        }
      };
      activeSocket.onclose = () => {
        if (!isCurrent() || socket !== activeSocket) return;
        socket = null;
        resetSnapshot();
        retry();
      };
      activeSocket.onerror = () => activeSocket.close();
    };
    refreshRef.current = () => {
      if (!isCurrent() || stopped) return;
      ticketAbort?.abort();
      resync();
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      void connect();
    };
    const resume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible' &&
          (socket?.readyState !== WebSocket.OPEN || !snapshotReady)) refreshRef.current?.();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', resume);
    if (typeof window !== 'undefined') window.addEventListener('online', resume);
    void connect();
    return () => {
      disposed = true;
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', resume);
      if (typeof window !== 'undefined') window.removeEventListener('online', resume);
      ticketAbort?.abort();
      if (retryTimer) clearTimeout(retryTimer);
      resetSnapshot();
      if (estimateExpiryTimer) clearTimeout(estimateExpiryTimer);
      socket?.close();
    };
  }, [scope, siteId, historyMode, fixedFrom, fixedTo, durationMs, sections, accessPolicy, selectionKey]);

  const visibleState: State = scope && tenantId && state.scope === scope && state.siteId === siteId && state.selectionKey === selectionKey && (!state.data || matchesTenant(state.data))
    ? state
    : {
        selectionKey,
        scope,
        siteId,
        status: scope && tenantId && siteId ? 'connecting' : 'idle',
        data: null,
        historyIncomplete: false,
        hideFallback: false,
        estimateExpired: false,
      };
  return { ...visibleState, refetch };
}

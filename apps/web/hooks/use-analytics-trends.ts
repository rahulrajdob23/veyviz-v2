'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { performLogout } from '@/lib/logout';
import { buildEntryFlowTrendData, type EntryFlowApiRow, type EntryFlowRange } from '@/lib/analytics-entry-flow';
import { parseRecordedCrossingActivity, recordedEntryFlowPoints } from '@/lib/recorded-crossing-activity';
import { activateOperatorReadingScope, operatorReadingEpoch, readOperatorSnapshot, removeOperatorSnapshot, writeOperatorSnapshot } from '@/lib/operator-reading-cache';

type Payload = { data: EntryFlowApiRow[]; recordedActivity?: unknown; sampledThrough?: number };
type State = { key: string; payload: Payload | null; loading: boolean; error: boolean; denied: boolean };

export function useAnalyticsTrends({ siteId, agentId, range, locale, tenantId, accessPolicy, enabled }: {
  siteId: string | null; agentId?: string; range: EntryFlowRange; locale: string;
  tenantId?: string; accessPolicy: string | null; enabled: boolean;
}) {
  const scope = useAuthenticatedScope();
  activateOperatorReadingScope(scope, accessPolicy);
  const epoch = operatorReadingEpoch();
  const cacheKey = JSON.stringify(['analytics-trends', siteId, agentId ?? null, range]);
  const key = JSON.stringify([scope, accessPolicy, cacheKey, epoch, enabled]);
  const currentKey = useRef(key); currentKey.current = key;
  const retained = enabled ? readOperatorSnapshot<Payload>(scope, accessPolicy, cacheKey) : null;
  if (!enabled) removeOperatorSnapshot(cacheKey);
  const [state, setState] = useState<State>({ key, payload: retained, loading: enabled, error: false, denied: false });
  const request = useMemo(() => {
    let disposed = false, denied = false, pending = false;
    let active: Promise<void> | null = null;
    let controller: AbortController | null = null;
    const isCurrent = () => !disposed && currentKey.current === key && operatorReadingEpoch() === epoch;
    const refresh = (): Promise<void> => {
      if (!enabled || !scope || denied || !isCurrent()) return Promise.resolve();
      if (active) { pending = true; return active; }
      active = (async () => {
        do {
          pending = false;
          controller = new AbortController();
          setState((current) => ({ key, payload: current.key === key ? current.payload : retained,
            loading: true, error: false, denied: false }));
          try {
            const query = new URLSearchParams({ range: range.toLowerCase() });
            if (siteId) query.set('siteId', siteId);
            if (agentId) query.set('agentId', agentId);
            const requestedAt = Date.now();
            const response = await authenticatedFetch(scope, `/web-api/analytics/trends?${query}`, {
              cache: 'no-store', signal: controller.signal,
            });
            if (!isCurrent()) return;
            if (response.status === 401 || response.status === 403) {
              if (response.status === 401) void performLogout({ preserveTaxonomyDraft: true });
              denied = true; pending = false; removeOperatorSnapshot(cacheKey);
              setState({ key, payload: null, loading: false, error: true, denied: true });
              return;
            }
            if (!response.ok) throw new Error('Analytics history read failed.');
            const raw = await response.json() as Partial<Payload> | null;
            if (!isCurrent()) return;
            if (!raw || !Array.isArray(raw.data) || raw.data.length > 1000) throw new Error('Invalid analytics history.');
            const responseDate = Date.parse(response.headers?.get('date') ?? '');
            const utcDay = 86_400_000;
            // A legacy hourly bucket has no date of its own. Avoid plotting it across midnight.
            const clockTolerance = 30_000;
            const sampledThrough = range === 'Day' && Math.abs(responseDate - requestedAt) < clockTolerance &&
              Math.floor((responseDate - clockTolerance) / utcDay) === Math.floor((responseDate + clockTolerance) / utcDay)
              ? responseDate : undefined;
            const payload = { data: raw.data.filter((row) => row && typeof row === 'object' && !Array.isArray(row)), recordedActivity: raw.recordedActivity, sampledThrough };
            writeOperatorSnapshot(scope, accessPolicy, cacheKey, payload, epoch);
            setState({ key, payload, loading: false, error: false, denied: false });
          } catch {
            if (isCurrent()) setState((current) => ({ ...current, loading: false, error: true }));
          }
        } while (pending && !denied && isCurrent());
      })().finally(() => { active = null; });
      return active;
    };
    return { refresh, start: () => { disposed = false; }, dispose: () => { disposed = true; pending = false; controller?.abort(); } };
  }, [key]);
  useEffect(() => { request.start(); void request.refresh(); return request.dispose; }, [request]);
  const visible = state.key === key ? state : { key, payload: retained, loading: enabled, error: false, denied: false };
  const recordedActivity = useMemo(() => parseRecordedCrossingActivity(visible.payload?.recordedActivity, tenantId, siteId),
    [visible.payload, tenantId, siteId]);
  const trendData = useMemo(() => recordedActivity?.status === 'available'
    ? recordedEntryFlowPoints(recordedActivity, range, locale)
    : buildEntryFlowTrendData(visible.payload?.data ?? [], range, locale), [recordedActivity, visible.payload, range, locale]);
  const refetch = useCallback(() => request.refresh(), [request]);
  return { ...visible, recordedActivity, trendData, refetch };
}

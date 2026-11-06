'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { AlertFacetsResponse, AlertPreferencesPatch, AlertTriageReceipt,
  AlertWorkspacePreferences } from '@veyviz/contracts';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { hasDirectAccess } from '@/lib/access-control';
import { useAlertsStream } from '@/store/alertsStream';
import { alertKey, applyTriage, mergePage, workspaceSearch,
  type WorkspaceAlert, type WorkspaceFilters } from './workspace-state';

type QueueResult = { data: WorkspaceAlert[]; meta: { page: number; limit: number; total?: number;
  window: { from: number; to: number }; generatedAt: number; nextCursor: string | null;
  hasMore: boolean; detectionCount?: number } };
export type IncidentDetail = Partial<WorkspaceAlert> & {
  status?: 'active' | 'closed'; summary?: string;
  triageHistory?: Array<{ transitionId: string; targetStatus?: string; triageStatus?: string;
    updatedAt?: number; createdAt?: number; occurredAt?: number; updatedBy?: string; actorId?: string; note?: string }>;
  sourceEvents?: Array<{ id?: string; ts: number; summary: string; severity?: string; snapshotUrl?: string }>;
};
type ReadState = { owner: string; key: string; queue: QueueResult; facets?: AlertFacetsResponse };
const EMPTY_PREFERENCES: AlertWorkspacePreferences = {
  revision: 0, savedViews: [], typePins: [], topologyPins: [], removedDefaultViewIds: [],
};
class WorkspaceRequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function readJson<T>(scope: string, url: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedFetch(scope, url, { cache: 'no-store', ...init,
    headers: { Accept: 'application/json', ...init?.headers } });
  if (!response.ok) {
    const message = [401, 403, 410].includes(response.status)
      ? 'Access is no longer available. Refresh your session.'
      : response.status === 409 ? 'This changed elsewhere. Reload before applying your change again.'
        : `Request failed (${response.status}). Try again.`;
    throw new WorkspaceRequestError(response.status, message);
  }
  return await response.json() as T;
}

export function useAlertsWorkspace(filters: WorkspaceFilters, enabled: boolean, selectedId?: string) {
  const w = useTranslations('alertsWorkspace');
  const scope = useAuthenticatedScope();
  const { access, loading: accessLoading, error: accessError } = useEffectiveAccess();
  // Membership changes discard previous results before another request can render them.
  const baseOwner = scope && !accessLoading && !accessError ? JSON.stringify([scope, access, filters.siteId ?? 'all']) : '';
  const authorityLifetime = useRef({ owner: baseOwner, generation: 0 });
  if (authorityLifetime.current.owner !== baseOwner) authorityLifetime.current = { owner: baseOwner, generation: authorityLifetime.current.generation + 1 };
  // Returning to the same account is a new lifetime; an earlier write must never regain authority.
  const owner = baseOwner ? JSON.stringify([baseOwner, authorityLifetime.current.generation]) : '';
  const ownerRef = useRef(owner); ownerRef.current = owner;
  const revokedOwner = useRef('');
  const isCurrentOwner = useCallback((requestOwner: string) => ownerRef.current === requestOwner && revokedOwner.current !== requestOwner, []);
  const [state, setState] = useState<ReadState | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbiddenOwner, setForbiddenOwner] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const establishedWindow = useRef<{ owner: string; windowMs: number; refreshToken: number; window: { from: number; to: number } } | null>(null);
  const key = workspaceSearch(filters);
  const requestRevision = useRef(0);
  const moreRequest = useRef<AbortController | null>(null);
  const current = enabled && state?.owner === owner && forbiddenOwner !== owner ? state : null;
  const canRead = Boolean(scope && owner && enabled && forbiddenOwner !== owner);
  const [preferenceState, setPreferenceState] = useState<{ owner: string; value: AlertWorkspacePreferences } | null>(null);
  const [preferencesError, setPreferencesError] = useState<string | null>(null);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [preferencesRevision, setPreferencesRevision] = useState(0);
  const preferences = canRead && preferenceState?.owner === owner ? preferenceState.value : EMPTY_PREFERENCES;
  const [detailState, setDetailState] = useState<{ owner: string; id: string; value: IncidentDetail } | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailRevision, setDetailRevision] = useState(0);
  const detail = canRead && detailState?.owner === owner && detailState.id === selectedId ? detailState.value : null;
  const [mutation, setMutation] = useState<{ owner: string; id: string; target: 'acknowledged' | 'resolved' } | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const mutationKeys = useRef(new Map<string, { expectedVersion: number; idempotencyKey: string }>());
  const preferenceWriteOwner = useRef('');
  const preferenceWriteRevision = useRef(0);
  const preferenceAttempt = useRef<{ owner: string; serialized: string; request: AlertPreferencesPatch } | null>(null);
  const streams = useAlertsStream();
  const canRealtime = canRead && !accessLoading && hasDirectAccess(access, { any: ['ws.tickets.execute'] });
  useEffect(() => {
    if (!scope || !canRealtime) return;
    streams.connect(scope);
    return () => streams.disconnect(scope);
  }, [scope, canRealtime, streams.connect, streams.disconnect]);
  const liveRows = streams.scope === scope ? streams.rows : [];
  const [readLiveRevision, setReadLiveRevision] = useState(0);
  const latestLiveAt = liveRows.reduce((latest, row) => Math.max(latest, Number(row.ts) || 0), 0);
  const hasUpdates = latestLiveAt > readLiveRevision;

  useEffect(() => {
    setError(null); setMutationError(null); setPreferencesError(null);
    setMutation(null); setSavingPreferences(false);
    mutationKeys.current.clear(); preferenceAttempt.current = null; preferenceWriteOwner.current = '';
  }, [owner]);
  const deny = useCallback((failure: unknown, requestOwner: string) => {
    if (failure instanceof WorkspaceRequestError && [401, 403, 410].includes(failure.status)) {
      revokedOwner.current = requestOwner;
      setForbiddenOwner(requestOwner); setState(null); setDetailState(null); setPreferenceState(null);
      setMutation(null); setSavingPreferences(false); mutationKeys.current.clear(); preferenceAttempt.current = null; preferenceWriteOwner.current = '';
      establishedWindow.current = null; moreRequest.current?.abort();
    }
  }, []);
  const failureMessage = useCallback((failure: unknown, fallback: string) => failure instanceof WorkspaceRequestError
    ? w([401, 403, 410].includes(failure.status) ? 'accessChanged' : failure.status === 409 ? 'revisionChanged' : 'requestFailed', { status: failure.status })
    : failure instanceof Error ? failure.message : w(fallback), [w]);
  useEffect(() => {
    moreRequest.current?.abort(); setLoadingMore(false);
    if (!canRead || !scope) { setLoading(false); return; }
    const controller = new AbortController();
    const revision = ++requestRevision.current;
    const requestOwner = owner;
    setLoading(true); setError(null);
    const params = new URLSearchParams(filters.alertId ? { alertId: filters.alertId } : key);
    if (filters.alertId) { params.set('view', 'events'); params.set('limit', '1'); params.set('page', '1'); }
    else {
      params.set('pagination', 'cursor'); params.set('view', 'incidents'); params.set('projection', 'summary'); params.set('limit', '50');
      const previousWindow = establishedWindow.current;
      if (filters.from === undefined && filters.to === undefined && previousWindow?.owner === requestOwner
        && previousWindow.windowMs === filters.windowMs && previousWindow.refreshToken === refreshToken) {
        params.set('from', String(previousWindow.window.from)); params.set('to', String(previousWindow.window.to));
      }
    }
    const active = () => !controller.signal.aborted && isCurrentOwner(requestOwner) && revision === requestRevision.current;
    void readJson<QueueResult>(scope, `/web-api/alerts?${params}`, { signal: controller.signal })
      .then(async (queue) => {
        if (!active()) return;
        if (!Array.isArray(queue.data) || !queue.meta) throw new Error(w('invalidResponse'));
        // Counts belong to the previous queue read until the matching facets reply arrives.
        setState({ owner: requestOwner, key, queue, facets: undefined });
        setReadLiveRevision(Date.now());
        if (filters.alertId) return;
        if (!queue.meta.window) throw new Error(w('windowUnavailable'));
        if (filters.from === undefined && filters.to === undefined) establishedWindow.current = {
          owner: requestOwner, windowMs: filters.windowMs, refreshToken, window: queue.meta.window,
        };
        const facetParams = new URLSearchParams(key);
        facetParams.set('view', 'incidents');
        facetParams.set('from', String(queue.meta.window.from)); facetParams.set('to', String(queue.meta.window.to));
        const facets = await readJson<AlertFacetsResponse>(scope, `/web-api/alerts/facets?${facetParams}`, { signal: controller.signal });
        if (active()) setState({ owner: requestOwner, key, queue, facets });
      })
      .catch((failure: unknown) => { if (active()) { deny(failure, requestOwner); setError(failureMessage(failure, 'alertsUnavailable')); } })
      .finally(() => { if (active()) setLoading(false); });
    return () => { controller.abort(); moreRequest.current?.abort(); };
  }, [scope, owner, canRead, key, refreshToken, deny, filters.alertId, failureMessage, w, isCurrentOwner]);

  const refresh = useCallback(() => { setReadLiveRevision(Date.now()); setRefreshToken((value) => value + 1); setDetailRevision((value) => value + 1); }, []);
  const seenStream=useRef<{owner:string;response:number;connection:number}>({owner:'',response:0,connection:0});
  useEffect(()=>{
    if(!canRealtime||streams.scope!==scope||!owner)return;
    const response=streams.responseRevision??0,connection=streams.connectionRevision??0,previous=seenStream.current;
    if(previous.owner!==owner){seenStream.current={owner,response,connection};return;}
    if(response<=previous.response&&connection<=previous.connection)return;
    seenStream.current={owner,response,connection};
    // Fetch authoritative ordering, counts and selected detail together after commit
    // or reconnect; a notification is never treated as a replacement Alert row.
    const timer=window.setTimeout(()=>{if(isCurrentOwner(owner)){setDetailState(null);refresh();}},100);
    return()=>window.clearTimeout(timer);
  },[canRealtime,streams.scope,streams.responseRevision,streams.connectionRevision,scope,owner,isCurrentOwner,refresh]);
  useEffect(() => {
    const refreshVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', refreshVisible);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => { window.removeEventListener('focus', refreshVisible); document.removeEventListener('visibilitychange', refreshVisible); };
  }, [refresh]);
  const loadMore = useCallback(async () => {
    if (!scope || !canRead || !isCurrentOwner(owner) || !current || current.key !== key || loading || loadingMore || !current.queue.meta.nextCursor) return;
    const requestOwner = owner; const revision = requestRevision.current;
    const controller = new AbortController();
    moreRequest.current = controller;
    const params = new URLSearchParams(key);
    params.set('pagination', 'cursor'); params.set('view', 'incidents'); params.set('projection', 'summary'); params.set('limit', '50');
    params.set('from', String(current.queue.meta.window.from)); params.set('to', String(current.queue.meta.window.to));
    params.set('cursor', current.queue.meta.nextCursor);
    setLoadingMore(true); setError(null);
    try {
      const next = await readJson<QueueResult>(scope, `/web-api/alerts?${params}`, { signal: controller.signal });
      if (!isCurrentOwner(requestOwner) || revision !== requestRevision.current) return;
      setState((previous) => previous?.owner === requestOwner && previous.key === key
        ? { ...previous, queue: { ...next, data: mergePage(previous.queue.data, next.data) } } : previous);
    } catch (failure) {
      if (!controller.signal.aborted && isCurrentOwner(requestOwner) && revision === requestRevision.current) {
        if (failure instanceof WorkspaceRequestError && failure.status === 409) {
          establishedWindow.current = null; setState(null); refresh();
        } else { deny(failure, requestOwner); setError(failureMessage(failure, 'moreUnavailable')); }
      }
    } finally { if (!controller.signal.aborted && isCurrentOwner(requestOwner) && revision === requestRevision.current) setLoadingMore(false); }
  }, [scope, canRead, current, key, loading, loadingMore, owner, deny, failureMessage, isCurrentOwner, refresh]);

  useEffect(() => {
    if (!canRead || !scope) return;
    const controller = new AbortController(); const requestOwner = owner; const writeRevision = preferenceWriteRevision.current;
    void readJson<AlertWorkspacePreferences>(scope, '/web-api/alerts/preferences', { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted && isCurrentOwner(requestOwner)) { setPreferenceState((previous) => previous?.owner === requestOwner && previous.value.revision > value.revision ? previous : { owner: requestOwner, value }); if (writeRevision === preferenceWriteRevision.current) setPreferencesError(null); } })
      .catch((failure) => { if (!controller.signal.aborted && isCurrentOwner(requestOwner)) { deny(failure, requestOwner); if (writeRevision === preferenceWriteRevision.current) setPreferencesError(failureMessage(failure, 'viewsUnavailable')); } });
    return () => controller.abort();
  }, [canRead, owner, scope, preferencesRevision, deny, w, isCurrentOwner, failureMessage]);
  const savePreferences = useCallback(async (operations: AlertPreferencesPatch['operations']) => {
    if (!scope || !canRead || !isCurrentOwner(owner) || preferenceWriteOwner.current === owner || savingPreferences || !preferenceState || preferenceState.owner !== owner) return false;
    const requestOwner = owner; const serialized = JSON.stringify(operations);
    const previousAttempt = preferenceAttempt.current;
    const request = previousAttempt?.owner === owner && previousAttempt.serialized === serialized ? previousAttempt.request
      : { expectedRevision: preferences.revision, idempotencyKey: crypto.randomUUID(), operations };
    preferenceAttempt.current = { owner, serialized, request };
    preferenceWriteOwner.current = requestOwner; preferenceWriteRevision.current += 1; setSavingPreferences(true); setPreferencesError(null);
    try {
      const value = await readJson<AlertWorkspacePreferences>(scope, '/web-api/alerts/preferences', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
      });
      if (!isCurrentOwner(requestOwner)) return false;
      setPreferenceState((previous) => previous?.owner === requestOwner && previous.value.revision > value.revision ? previous : { owner: requestOwner, value }); preferenceAttempt.current = null; return true;
    } catch (failure) {
      if (isCurrentOwner(requestOwner)) {
        deny(failure, requestOwner);
        setPreferencesError(failureMessage(failure, 'viewSaveFailed'));
        if (failure instanceof WorkspaceRequestError && failure.status === 409) preferenceAttempt.current = null;
      }
      return false;
    } finally { if (preferenceWriteOwner.current === requestOwner) { preferenceWriteOwner.current = ''; preferenceWriteRevision.current += 1; } if (isCurrentOwner(requestOwner)) setSavingPreferences(false); }
  }, [scope, owner, canRead, isCurrentOwner, savingPreferences, preferenceState, preferences.revision, deny, failureMessage]);

  useEffect(() => {
    setDetailError(null); setMutationError(null);
    if (!canRead || !scope || !selectedId) { setDetailLoading(false); return; }
    const controller = new AbortController(); const requestOwner = owner;
    setDetailLoading(true);
    void readJson<IncidentDetail>(scope, `/web-api/alerts/incidents/${encodeURIComponent(selectedId)}`, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted && isCurrentOwner(requestOwner)) setDetailState({ owner: requestOwner, id: selectedId, value }); })
      .catch((failure) => { if (!controller.signal.aborted && isCurrentOwner(requestOwner)) { deny(failure, requestOwner); setDetailError(failureMessage(failure, 'detailUnavailable')); } })
      .finally(() => { if (!controller.signal.aborted && isCurrentOwner(requestOwner)) setDetailLoading(false); });
    return () => controller.abort();
  }, [canRead, scope, owner, selectedId, filters.alertId, filters.incidentId, detailRevision, deny, w, isCurrentOwner, failureMessage]);
  const triage = useCallback(async (row: WorkspaceAlert, targetStatus: 'acknowledged' | 'resolved') => {
    if (!scope || !canRead || !isCurrentOwner(owner) || mutation || !row.incidentId) return;
    const requestOwner = owner; const id = row.incidentId;
    const attempt = JSON.stringify([owner, id, targetStatus]);
    setMutation({ owner, id, target: targetStatus }); setMutationError(null);
    const previous = current; const previousDetail = detailState;
    try {
      let command = mutationKeys.current.get(attempt);
      if (!command) {
        const targetDetail = detailState?.owner === owner && detailState.id === id && !detailLoading ? detailState.value
          : await readJson<IncidentDetail>(scope, `/web-api/alerts/incidents/${encodeURIComponent(id)}`);
        if (!isCurrentOwner(requestOwner)) return;
        command = { expectedVersion: targetDetail.triageVersion ?? row.triageVersion ?? 0, idempotencyKey: crypto.randomUUID() };
        mutationKeys.current.set(attempt, command);
      }
      setState((value) => value?.owner === owner ? { ...value, queue: { ...value.queue,
        data: value.queue.data.map((item) => alertKey(item) === id ? { ...item, triageStatus: targetStatus } : item) } } : value);
      setDetailState((value) => value?.owner === owner && value.id === id ? { ...value, value: { ...value.value, triageStatus: targetStatus } } : value);
      const receipt = await readJson<AlertTriageReceipt>(scope, `/web-api/alerts/incidents/${encodeURIComponent(id)}/lifecycle`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetStatus, ...command }),
      });
      if (!isCurrentOwner(requestOwner)) return;
      setState((value) => value?.owner === owner ? { ...value, queue: { ...value.queue,
        data: value.queue.data.map((item) => alertKey(item) === id ? applyTriage(item, receipt) : item) } } : value);
      setDetailState((value) => value?.owner === owner && value.id === id ? { ...value, value: {
        ...value.value, triageStatus: receipt.triageStatus, triageVersion: receipt.triageVersion,
        triageUpdatedAt: receipt.updatedAt, triageUpdatedBy: receipt.updatedBy,
      } } : value);
      setDetailRevision((value) => value + 1); setRefreshToken((value) => value + 1);
      mutationKeys.current.delete(attempt);
      return receipt;
    } catch (failure) {
      if (isCurrentOwner(requestOwner)) {
        const oldRow = previous?.queue.data.find((item) => alertKey(item) === id);
        if (oldRow) setState((value) => value?.owner === owner ? { ...value, queue: { ...value.queue,
          data: value.queue.data.map((item) => alertKey(item) === id ? { ...item, triageStatus: oldRow.triageStatus, triageVersion: oldRow.triageVersion } : item) } } : value);
        setDetailState((value) => value?.owner === owner && value.id === id ? previousDetail : value); deny(failure, requestOwner);
        setMutationError(failureMessage(failure, 'updateUnconfirmed'));
        if (failure instanceof WorkspaceRequestError && failure.status === 409) { mutationKeys.current.delete(attempt); setDetailRevision((value) => value + 1); }
      }
    } finally { if (isCurrentOwner(requestOwner)) setMutation(null); }
  }, [scope, owner, canRead, isCurrentOwner, mutation, detail, detailLoading, detailState, current, deny, failureMessage]);
  return { owner: canRead ? owner : '', rows: current?.queue.data ?? [], facets: current?.facets,
    meta: current?.queue.meta, loading: loading || !owner, loadingMore, error,
    forbidden: Boolean(owner && forbiddenOwner === owner), refreshing: loading && Boolean(current),
    previousFilters: Boolean(current && current.key !== key), refresh, loadMore,
    connected: streams.scope === scope && streams.connected, hasUpdates,
    preferences, preferencesReady: canRead && preferenceState?.owner === owner, preferencesError, savingPreferences, savePreferences,
    reloadPreferences: () => { preferenceAttempt.current = null; setPreferencesRevision((value) => value + 1); },
    detail, detailLoading, detailError, detailRevision, retryDetail: () => setDetailRevision((value) => value + 1),
    triage, mutation: canRead && mutation?.owner === owner ? mutation : null, mutationError,
  };
}

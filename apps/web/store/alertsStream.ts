'use client';

import { create } from 'zustand';
import { normalizeId } from '@/lib/normalize-id';
import { resolveWebSocketUrl } from '@/lib/ws-url';
import { fetchWsTicket } from '@/lib/ws-ticket';
import type { AlertCategory } from '@/lib/alert-taxonomy';
import { selectAlertEvidenceMedia } from '@/lib/media-proxy-url';
import { isIncomingEvidenceNewer } from '@/lib/incident-evidence';

export type AlertRow = {
  presentation?: import('@veyviz/shared/dist/schemas/alert').AlertEvent['presentation'];
  id?: string;
  cameraId: string;
  ts: number;
  type: string;
  severity: string;
  category?: AlertCategory | string;
  alertTags?: string[];
  snapshotUrl?: string;
  snapshotBucket?: string;
  snapshotObjectKey?: string;
  alertRecordingUrl?: string;
  alertRecordingBucket?: string;
  alertRecordingObjectKey?: string;
  watchlistPersonId?: string;
  incidentId?: string;
  incidentStatus?: 'active' | 'closed';
  incidentSeverity?: string;
  incidentSummary?: string;
  incidentFirstSeenAt?: number;
  incidentLastSeenAt?: number;
  incidentDetectionCount?: number;
  incidentNotificationEventId?: string;
  snapshotAt?: number;
  recordingAt?: number;
  payload?: Record<string, unknown>;
};

type State = {
  scope: string | null;
  connected: boolean;
  connectionRevision: number;
  responseRevision:number;
  rows: AlertRow[];
  countsByCamera: Record<string, number>;
  connect: (scope: string) => void;
  disconnect: (scope: string) => void;
  clear: () => void;
};

const WS_URL = resolveWebSocketUrl(process.env.NEXT_PUBLIC_ALERTS_WS, '/ws/alerts');
export const EMPTY_ALERT_ROWS: AlertRow[] = [];

export const useAlertsStream = create<State>((set, get) => {
  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let connectInFlight = false;
  let connectGeneration = 0;
  let manuallyClosed = false;
  let subscriberCount = 0;
  const responseRevisions=new Map<string,number>();

  const reset = (scope: string | null) => {
    manuallyClosed = true;
    connectGeneration += 1;
    connectInFlight = false;
    subscriberCount = 0;
    responseRevisions.clear();
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    const oldSocket = ws;
    ws = null;
    oldSocket?.close();
    set({ scope, connected: false, connectionRevision: 0,responseRevision:0, rows: [], countsByCamera: {} });
  };

  const ensureConnected = () => {
    if (typeof window === 'undefined') {
      return;
    }
    if (ws || connectInFlight) return;
    connectInFlight = true;
    manuallyClosed = false;
    const generation = ++connectGeneration;
    const scope = get().scope;
    const isCurrent = () => generation === connectGeneration && scope === get().scope && !manuallyClosed;

    // Do not send bearer tokens in the WebSocket handshake.
    // Instead, request a short-lived ticket from the server and use that as the subprotocol.
    void (async () => {
      const ticket = await fetchWsTicket('alerts', undefined, scope);
      if (!isCurrent()) return;
      if (!ticket) {
        connectInFlight = false;
        set({ connected: false, rows: [], countsByCamera: {} });
        return;
      }

      try {
        ws = new WebSocket(WS_URL, [`ticket.${ticket}`]);
      } catch {
        connectInFlight = false;
        set({ connected: false });
        return;
      }
      const activeSocket = ws;
      connectInFlight = false;
      ws.onopen = () => {
        if (!isCurrent() || ws !== activeSocket) return;
        set((state) => ({ connected: true, connectionRevision: state.connectionRevision + 1 }));
      };
      ws.onclose = () => {
        if (!isCurrent() || ws !== activeSocket) {
          return;
        }
        set({ connected: false });
        ws = null;

        // Auto-reconnect after 5 seconds
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (!manuallyClosed && subscriberCount > 0) {
            ensureConnected();
          }
        }, 5000);
      };
      ws.onmessage = (ev) => {
        if (!isCurrent() || ws !== activeSocket) return;
        try {
          const msg = JSON.parse(ev.data);
          if(msg?.kind==='incident_response_changed'&&typeof msg.incidentId==='string'&&msg.incidentId.length>0&&msg.incidentId.length<=200&&
            Number.isSafeInteger(msg.revision)&&msg.revision>0&&Number.isSafeInteger(msg.ts)&&msg.ts>=0){
            if(msg.revision<=(responseRevisions.get(msg.incidentId)??0))return;
            responseRevisions.set(msg.incidentId,msg.revision);
            if(responseRevisions.size>1000)responseRevisions.delete(responseRevisions.keys().next().value!);
            set(state=>({responseRevision:state.responseRevision+1}));return;
          }
          if (msg?.kind === 'alert' && typeof msg.cameraId === 'string') {
            const cameraKey = normalizeId(msg.cameraId) || msg.cameraId;
            const incomingSnapshotUrl = msg.snapshotUrl;
            const incomingRecordingUrl = msg.alertRecordingUrl;
            const evidenceMedia = selectAlertEvidenceMedia({
              alertId: msg.id,
              snapshotUrl: incomingSnapshotUrl,
              snapshotBucket: msg.snapshotBucket,
              snapshotObjectKey: msg.snapshotObjectKey,
              alertRecordingUrl: incomingRecordingUrl,
              alertRecordingBucket: msg.alertRecordingBucket,
              alertRecordingObjectKey: msg.alertRecordingObjectKey,
            });
            set((state) => {
              const incidentId = typeof msg.incidentId === 'string' ? msg.incidentId : undefined;
              const existing = state.rows.find((candidate) =>
                incidentId ? candidate.incidentId === incidentId : candidate.id === msg.id,
              );
              const incomingLastSeenAt = Number(msg.incidentLastSeenAt ?? msg.ts);
              const existingLastSeenAt = Number(
                existing?.incidentLastSeenAt ?? existing?.ts ?? Number.NEGATIVE_INFINITY,
              );
              const incomingCount = Number(msg.incidentDetectionCount ?? 1);
              const existingCount = Number(existing?.incidentDetectionCount ?? 1);
              const incomingIsNewer =
                !existing ||
                incomingLastSeenAt > existingLastSeenAt ||
                (incomingLastSeenAt === existingLastSeenAt && incomingCount >= existingCount);
              const incomingEvidenceAt = Number(msg.ts);
              const incomingSnapshotIsNewer =
                Boolean(evidenceMedia.imageUrl) &&
                isIncomingEvidenceNewer(incomingEvidenceAt, existing?.snapshotAt);
              const incomingRecordingIsNewer =
                Boolean(evidenceMedia.videoUrl) &&
                isIncomingEvidenceNewer(incomingEvidenceAt, existing?.recordingAt);
              const oldSeverity = existing?.incidentSeverity ?? existing?.severity ?? 'low';
              const incomingSeverity = msg.incidentSeverity ?? msg.severity ?? 'low';
              const severityRank = (severity: string) =>
                ({ low: 0, medium: 1, attention: 1, high: 2, critical: 3 })[
                  severity.toLowerCase()
                ] ?? 0;
              const highestSeverity =
                severityRank(incomingSeverity) > severityRank(oldSeverity)
                  ? incomingSeverity
                  : oldSeverity;
              const row: AlertRow = {
                id: incomingIsNewer ? msg.id : (existing?.id ?? msg.id),
                cameraId: cameraKey,
                ts: Math.max(incomingLastSeenAt, existingLastSeenAt),
                type: incomingIsNewer ? msg.type : (existing?.type ?? msg.type),
                severity: highestSeverity,
                category: incomingIsNewer ? msg.category : (existing?.category ?? msg.category),
                presentation: incomingIsNewer ? msg.presentation : existing?.presentation,
                alertTags: [
                  ...new Set([
                    ...(existing?.alertTags ?? []),
                    ...(Array.isArray(msg.alertTags) ? msg.alertTags : []),
                  ]),
                ],
                snapshotUrl: incomingSnapshotIsNewer
                  ? (evidenceMedia.imageUrl ?? existing?.snapshotUrl)
                  : existing?.snapshotUrl,
                snapshotBucket: incomingSnapshotIsNewer
                  ? (msg.snapshotBucket ?? existing?.snapshotBucket)
                  : existing?.snapshotBucket,
                snapshotObjectKey: incomingSnapshotIsNewer
                  ? (msg.snapshotObjectKey ?? existing?.snapshotObjectKey)
                  : existing?.snapshotObjectKey,
                alertRecordingUrl: incomingRecordingIsNewer
                  ? (evidenceMedia.videoUrl ?? existing?.alertRecordingUrl)
                  : existing?.alertRecordingUrl,
                alertRecordingBucket: incomingRecordingIsNewer
                  ? (msg.alertRecordingBucket ?? existing?.alertRecordingBucket)
                  : existing?.alertRecordingBucket,
                alertRecordingObjectKey: incomingRecordingIsNewer
                  ? (msg.alertRecordingObjectKey ?? existing?.alertRecordingObjectKey)
                  : existing?.alertRecordingObjectKey,
                watchlistPersonId: incomingIsNewer
                  ? (msg.watchlistPersonId ?? existing?.watchlistPersonId)
                  : existing?.watchlistPersonId,
                incidentId,
                incidentStatus: incomingIsNewer
                  ? (msg.incidentStatus ?? existing?.incidentStatus)
                  : (existing?.incidentStatus ?? msg.incidentStatus),
                incidentSeverity: highestSeverity,
                incidentSummary: incomingIsNewer
                  ? (msg.incidentSummary ?? existing?.incidentSummary)
                  : (existing?.incidentSummary ?? msg.incidentSummary),
                incidentFirstSeenAt: Math.min(
                  Number(msg.incidentFirstSeenAt ?? incomingLastSeenAt),
                  Number(existing?.incidentFirstSeenAt ?? Number.POSITIVE_INFINITY),
                ),
                incidentLastSeenAt: Math.max(incomingLastSeenAt, existingLastSeenAt),
                incidentDetectionCount: Math.max(incomingCount, existingCount),
                incidentNotificationEventId:
                  (incomingIsNewer ? msg.incidentNotificationEventId : undefined) ??
                  existing?.incidentNotificationEventId,
                snapshotAt: incomingSnapshotIsNewer ? incomingEvidenceAt : existing?.snapshotAt,
                recordingAt: incomingRecordingIsNewer ? incomingEvidenceAt : existing?.recordingAt,
                payload:
                  incomingIsNewer && msg.incidentSummary
                    ? { ...(msg.payload ?? {}), summary: msg.incidentSummary }
                    : (msg.payload ?? existing?.payload ?? {}),
              };
              const duplicate = Boolean(existing);
              const nextRows = [
                row,
                ...state.rows.filter((existing) =>
                  incidentId ? existing.incidentId !== incidentId : existing.id !== row.id,
                ),
              ].slice(0, 1000);

              const nextCounts = { ...state.countsByCamera };
              if (!duplicate) {
                nextCounts[cameraKey] = (nextCounts[cameraKey] || 0) + 1;
              }

              return { rows: nextRows, countsByCamera: nextCounts };
            });
          }
        } catch {
          // ignore malformed messages
        }
      };
    })();
  };

  const connect = (scope: string) => {
    if (!scope) return;
    if (get().scope !== scope) reset(scope);
    subscriberCount += 1;
    ensureConnected();
  };

  const disconnect = (scope: string) => {
    if (get().scope !== scope) return;
    subscriberCount = Math.max(0, subscriberCount - 1);
    if (subscriberCount > 0) {
      return;
    }
    reset(null);
  };

  const clear = () => set({ rows: [], countsByCamera: {} });

  return {
    scope: null,
    connected: false,
    connectionRevision: 0,
    responseRevision:0,
    rows: [],
    countsByCamera: {},
    connect,
    disconnect,
    clear,
  };
});

'use client';

import { create } from 'zustand';
import { normalizeId } from '@/lib/normalize-id';
import { resolveWebSocketUrl } from '@/lib/ws-url';
import { fetchWsTicket } from '@/lib/ws-ticket';
import type { AlertCategory } from '@/lib/alert-taxonomy';
import { selectAlertEvidenceMedia } from '@/lib/media-proxy-url';

export type AlertRow = {
  id?: string;
  cameraId: string;
  ts: number;
  type: string;
  severity: string;
  category?: AlertCategory | string;
  alertTags?: string[];
  snapshotUrl?: string;
  alertRecordingUrl?: string;
  watchlistPersonId?: string;
  payload?: Record<string, unknown>;
};

type State = {
  connected: boolean;
  rows: AlertRow[];
  countsByCamera: Record<string, number>;
  connect: () => void;
  disconnect: () => void;
  clear: () => void;
};

const WS_URL = resolveWebSocketUrl(process.env.NEXT_PUBLIC_ALERTS_WS, '/ws/alerts');

export const useAlertsStream = create<State>((set) => {
  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let connectInFlight = false;
  let connectGeneration = 0;
  let manuallyClosed = false;
  let subscriberCount = 0;

  const ensureConnected = () => {
    if (typeof window === 'undefined') {
      return;
    }
    if (ws || connectInFlight) return;
    connectInFlight = true;
    manuallyClosed = false;
    const generation = ++connectGeneration;

    // Do not send bearer tokens in the WebSocket handshake.
    // Instead, request a short-lived ticket from the server and use that as the subprotocol.
    void (async () => {
      const ticket = await fetchWsTicket('alerts');
      if (generation !== connectGeneration || manuallyClosed) {
        connectInFlight = false;
        return;
      }
      if (!ticket) {
        connectInFlight = false;
        set({ connected: false });
        return;
      }

      ws = new WebSocket(WS_URL, [`ticket.${ticket}`]);
      connectInFlight = false;
      ws.onopen = () => set({ connected: true });
      ws.onclose = () => {
        if (generation !== connectGeneration) {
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
        try {
          const msg = JSON.parse(ev.data);
          if (msg?.kind === 'alert' && typeof msg.cameraId === 'string') {
            const cameraKey = normalizeId(msg.cameraId) || msg.cameraId;
            const alertId = typeof msg.id === 'string' ? msg.id : undefined;
            const incomingSnapshotUrl =
              typeof msg.snapshotUrl === 'string' ? msg.snapshotUrl : undefined;
            const incomingAlertRecordingUrl =
              typeof msg.alertRecordingUrl === 'string' ? msg.alertRecordingUrl : undefined;
            const media = selectAlertEvidenceMedia({
              alertId,
              snapshotUrl: incomingSnapshotUrl,
              alertRecordingUrl: incomingAlertRecordingUrl,
            });
            const payload =
              msg.payload && typeof msg.payload === 'object'
                ? (() => {
                    const payloadSnapshotUrl =
                      typeof msg.payload.snapshotUrl === 'string'
                        ? msg.payload.snapshotUrl
                        : undefined;
                    const payloadAlertRecordingUrl =
                      typeof msg.payload.alertRecordingUrl === 'string'
                        ? msg.payload.alertRecordingUrl
                        : undefined;
                    const payloadMedia = selectAlertEvidenceMedia({
                      alertId,
                      snapshotUrl: payloadSnapshotUrl,
                      alertRecordingUrl: payloadAlertRecordingUrl,
                    });
                    return {
                      ...msg.payload,
                      snapshotUrl: payloadMedia.imageUrl,
                      alertRecordingUrl: payloadMedia.videoUrl,
                    };
                  })()
                : {};
            set((state) => {
              const nextRows = [
                {
                  id: alertId,
                  cameraId: cameraKey,
                  ts: msg.ts,
                  type: msg.type,
                  severity: msg.severity,
                  category: msg.category,
                  alertTags: Array.isArray(msg.alertTags) ? msg.alertTags : undefined,
                  snapshotUrl: media.imageUrl,
                  alertRecordingUrl: media.videoUrl,
                  watchlistPersonId: msg.watchlistPersonId,
                  payload,
                },
                ...state.rows,
              ].slice(0, 1000);

              const nextCounts = { ...state.countsByCamera };
              nextCounts[cameraKey] = (nextCounts[cameraKey] || 0) + 1;

              return { rows: nextRows, countsByCamera: nextCounts };
            });
          }
        } catch {
          // ignore malformed messages
        }
      };
    })();
  };

  const connect = () => {
    subscriberCount += 1;
    ensureConnected();
  };

  const disconnect = () => {
    subscriberCount = Math.max(0, subscriberCount - 1);
    if (subscriberCount > 0) {
      return;
    }
    manuallyClosed = true;
    connectGeneration += 1;
    connectInFlight = false;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    ws?.close();
    ws = null;
  };

  const clear = () => set({ rows: [], countsByCamera: {} });

  return {
    connected: false,
    rows: [],
    countsByCamera: {},
    connect,
    disconnect,
    clear,
  };
});

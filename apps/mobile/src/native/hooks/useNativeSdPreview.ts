// Dead. Nothing in the app calls this any more - the v1 shell that did was
// retired on 2026-07-31, and the v2 Live tab plays WebRTC instead of polling
// still frames. It stays only because tests/render/v2/nav-cross-tab.render.test.tsx
// still jest.mock()s this path, and a non-virtual mock of a missing module
// throws before the suite runs. Delete this file and those three lines together.
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import type { MobileApiResult } from '../../services/mobileApiClient';
import type { MobileSdPreviewTicket } from '../../services/veyvizPorts';

export type NativeSdPreviewStatus = 'idle' | 'connecting' | 'live' | 'stale' | 'unavailable';

export interface NativeSdPreviewState {
  readonly imageUri?: string;
  readonly status: NativeSdPreviewStatus;
  readonly lastFrameAt?: number;
}

export interface UseNativeSdPreviewInput {
  readonly active: boolean;
  readonly agentId?: string;
  readonly apiBaseUrl?: string;
  readonly cameraId: string;
  readonly requestTicket?: () => Promise<MobileApiResult<MobileSdPreviewTicket>>;
}

const STALE_AFTER_MS = 6_000;
const FIRST_FRAME_ATTEMPT_TIMEOUT_MS = 5_000;
const FIRST_FRAME_STARTUP_DEADLINE_MS = 15_000;
const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const INITIAL_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

export function useNativeSdPreview(input: UseNativeSdPreviewInput): NativeSdPreviewState {
  const [state, setState] = useState<NativeSdPreviewState>({ status: 'idle' });

  useEffect(() => {
    const agentId = input.agentId?.trim();
    const cameraId = input.cameraId.trim();
    if (!input.active || !agentId || !cameraId || !input.requestTicket) {
      setState({ status: input.active ? 'unavailable' : 'idle' });
      return;
    }

    const endpoint = sdPreviewEndpoint(input.apiBaseUrl, agentId, cameraId);
    if (!endpoint) {
      setState({ status: 'unavailable' });
      return;
    }

    let disposed = false;
    let socket: WebSocket | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let staleTimer: ReturnType<typeof setInterval> | undefined;
    let firstFrameTimer: ReturnType<typeof setTimeout> | undefined;
    let retryMs = INITIAL_RETRY_MS;
    let lastFrameAt = 0;
    let startupExpired = false;
    const startupStartedAt = Date.now();

    const clearFirstFrameTimer = () => {
      if (firstFrameTimer) clearTimeout(firstFrameTimer);
      firstFrameTimer = undefined;
    };

    const closeSocket = () => {
      clearFirstFrameTimer();
      const active = socket;
      socket = undefined;
      if (active && active.readyState < WebSocket.CLOSING) active.close();
    };

    const scheduleRetry = () => {
      if (disposed || AppState.currentState !== 'active' || retryTimer) return;
      if (!lastFrameAt && Date.now() - startupStartedAt >= FIRST_FRAME_STARTUP_DEADLINE_MS) {
        startupExpired = true;
        closeSocket();
        setState({ status: 'unavailable' });
        return;
      }
      const delay = retryMs;
      retryMs = Math.min(MAX_RETRY_MS, Math.round(retryMs * 1.7));
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (disposed || startupExpired || AppState.currentState !== 'active') return;
      setState((current) => ({ ...current, status: current.imageUri ? 'stale' : 'connecting' }));
      const ticket = await input.requestTicket?.();
      if (disposed || startupExpired) return;
      if (!ticket?.ok || !validTicket(ticket.data)) {
        setState((current) => ({ ...current, status: current.imageUri ? 'stale' : 'unavailable' }));
        if (ticket && !ticket.ok && ticket.error.retryable) scheduleRetry();
        return;
      }

      closeSocket();
      const next = new WebSocket(endpoint, [`ticket.${ticket.data.ticket}`]);
      next.binaryType = 'blob';
      socket = next;
      next.onopen = () => {
        if (disposed || socket !== next) return;
        retryMs = INITIAL_RETRY_MS;
        setState((current) => ({ ...current, status: current.imageUri ? 'live' : 'connecting' }));
        clearFirstFrameTimer();
        firstFrameTimer = setTimeout(() => {
          if (disposed || socket !== next || lastFrameAt) return;
          closeSocket();
          setState({ status: 'unavailable' });
          scheduleRetry();
        }, FIRST_FRAME_ATTEMPT_TIMEOUT_MS);
      };
      next.onmessage = (event) => {
        if (disposed || socket !== next) return;
        void jpegDataUri(event.data).then((imageUri) => {
          if (disposed || socket !== next || !imageUri) return;
          clearFirstFrameTimer();
          lastFrameAt = Date.now();
          setState({ imageUri, status: 'live', lastFrameAt });
        });
      };
      next.onerror = () => {
        if (disposed || socket !== next) return;
        setState((current) => ({ ...current, status: current.imageUri ? 'stale' : 'unavailable' }));
      };
      next.onclose = () => {
        if (socket === next) socket = undefined;
        if (disposed) return;
        setState((current) => ({ ...current, status: current.imageUri ? 'stale' : 'connecting' }));
        scheduleRetry();
      };
    };

    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = undefined;
        closeSocket();
        setState((current) => ({ ...current, status: current.imageUri ? 'stale' : 'idle' }));
        return;
      }
      void connect();
    });

    staleTimer = setInterval(() => {
      if (!lastFrameAt && Date.now() - startupStartedAt >= FIRST_FRAME_STARTUP_DEADLINE_MS) {
        startupExpired = true;
        closeSocket();
        setState({ status: 'unavailable' });
        return;
      }
      if (!lastFrameAt || Date.now() - lastFrameAt <= STALE_AFTER_MS) return;
      setState((current) => ({ ...current, status: current.imageUri ? 'stale' : 'connecting' }));
    }, 1_000);
    void connect();

    return () => {
      disposed = true;
      appStateSubscription.remove();
      if (retryTimer) clearTimeout(retryTimer);
      if (staleTimer) clearInterval(staleTimer);
      clearFirstFrameTimer();
      closeSocket();
    };
  }, [input.active, input.agentId, input.apiBaseUrl, input.cameraId, input.requestTicket]);

  return state;
}

function sdPreviewEndpoint(baseUrl: string | undefined, agentId: string, cameraId: string) {
  try {
    const url = new URL('/ws/sd', baseUrl?.trim());
    if (url.protocol !== 'https:') return undefined;
    url.protocol = 'wss:';
    url.searchParams.set('agentId', agentId);
    url.searchParams.set('cameraId', cameraId);
    url.searchParams.set('surface', 'mobile_live_grid');
    url.searchParams.set('priority', 'visible');
    url.searchParams.set('targetFps', '1');
    return url.toString();
  } catch {
    return undefined;
  }
}

function validTicket(value: MobileSdPreviewTicket) {
  return (
    typeof value.ticket === 'string' &&
    value.ticket.length >= 16 &&
    Number.isFinite(value.expiresInMs) &&
    value.expiresInMs > 0
  );
}

async function jpegDataUri(value: unknown): Promise<string | undefined> {
  if (typeof value === 'string') {
    return /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value) ? value : undefined;
  }
  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    if (value.size <= 0 || value.size > MAX_FRAME_BYTES) return undefined;
    return readBlobAsDataUri(value);
  }
  if (value instanceof ArrayBuffer) return bytesToJpegDataUri(new Uint8Array(value));
  if (ArrayBuffer.isView(value)) {
    return bytesToJpegDataUri(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  }
  return undefined;
}

function readBlobAsDataUri(blob: Blob): Promise<string | undefined> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(undefined);
    reader.onload = () => {
      const value = typeof reader.result === 'string' ? reader.result : '';
      resolve(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value) ? value : undefined);
    };
    reader.readAsDataURL(blob);
  });
}

function bytesToJpegDataUri(bytes: Uint8Array) {
  if (
    bytes.byteLength < 4 ||
    bytes.byteLength > MAX_FRAME_BYTES ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[bytes.byteLength - 2] !== 0xff ||
    bytes[bytes.byteLength - 1] !== 0xd9
  ) {
    return undefined;
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let encoded = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const second = index + 1 < bytes.length ? bytes[index + 1] : 0;
    const third = index + 2 < bytes.length ? bytes[index + 2] : 0;
    const block = (first << 16) | (second << 8) | third;
    encoded += alphabet[(block >> 18) & 63];
    encoded += alphabet[(block >> 12) & 63];
    encoded += index + 1 < bytes.length ? alphabet[(block >> 6) & 63] : '=';
    encoded += index + 2 < bytes.length ? alphabet[block & 63] : '=';
  }
  return `data:image/jpeg;base64,${encoded}`;
}

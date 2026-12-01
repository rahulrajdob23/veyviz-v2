'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useTranslations } from 'next-intl';
import { connectionMode, type ConnectionMode } from '@veyviz/shared/dist/media/connection-mode';
import ConnectionModeBadge from './ConnectionModeBadge';
import { openConnectorPeer, presentConnectorFrame } from '@/lib/live/connector-peer';
import { playbackStartupTiming } from '@/lib/live/playback-startup-timing';
import { RecentMediaRoutes } from '@veyviz/shared/dist/media/recent-routes';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { fetchLiveCameraPages } from '@/lib/live-camera';
import { AUTHENTICATED_SCOPE_CHANGED_EVENT } from '@/lib/authenticated-scope';
import { fetchMediaSession } from '@/lib/live/media-session-fetch';
import {
  LIVE_MEDIA_RESET_EVENT,
  STREAM_POSTER_CACHE_PREFIX,
  WHEP_LOOKUP_CACHE,
  clearLiveMediaCaches,
  mediaCacheKey,
  setLiveMediaScope,
} from '@/lib/live/media-cache';

export type Stats = {
  bitrateKbps: number;
  fps: number;
  packetsLost: number;
  framesDecoded: number;
};
type VideoInboundStats = RTCInboundRtpStreamStats & { framesPerSecond?: number };
type PlaybackStreamPathSuffix = 'sd' | 'sd_h264' | 'hd_source' | 'hd_hevc';
export type StreamFailureClassification =
  | 'auth_failed'
  | 'ticket_failed'
  | 'publisher_absent'
  | 'publisher_disconnected'
  | 'stream_source_offline'
  | 'media_server_unavailable'
  | 'timeout';
export type WebRTCPlaybackState =
  | 'idle'
  | 'pending'
  | 'connecting'
  | 'connected'
  | 'failed'
  | 'fallback';
export type CapturedVideoFrame = {
  streamVariant: 'sd' | 'hd' | 'hd_ai' | 'viewer_hd';
  width: number;
  height: number;
  rotationDegrees: 0;
  mirrored: false;
  capturedAt: string;
  mimeType: 'image/png';
  imageBase64: string;
};
type Props = {
  onStartupTargetMiss?(): void;
  onCloudDemand?(active: boolean): Promise<'sd' | 'sd_h264' | void>;
  cameraId: string;
  agentId?: string;
  className?: string;
  whepUrl?: string;
  /** MediaMTX playback path suffix for frontend viewing. */
  streamPathSuffix?: PlaybackStreamPathSuffix;
  onConnected?(ok: boolean, info?: Record<string, unknown>): void;
  onFallback?(info?: Record<string, unknown>): void;
  autoPlay?: boolean;
  /** When true, skip HD control API calls (used for SD-only drawing) */
  skipHdControl?: boolean;
  /** Override the displayed status label (e.g. "SD") */
  labelOverride?: string;
  /** Fires when video metadata loads; reports native width and height */
  onVideoMeta?(width: number, height: number): void;
  onFrameCaptureReady?(capture: (() => Promise<CapturedVideoFrame | null>) | null): void;
  /** Override startup wait budget for specialized playback wrappers. */
  maxWaitMs?: number;
  /** Extra grace time before declaring startup fallback. */
  startupFailureGraceMs?: number;
  /** Emits decoded-frame and bitrate proof for fallback decisions. */
  onStats?(stats: Stats): void;
  /** Emits coarse playback state for wrapper components. */
  onPlaybackStateChange?(state: WebRTCPlaybackState, info?: Record<string, unknown>): void;
  /** Starts network/media demand only while the card is visible or explicitly focused. */
  demandActive?: boolean;
  /** Last known still image to keep the card from going black while video starts. */
  posterImageUrl?: string;
};

type MediaCredentials = {
  iceServers?: unknown;
};

type StreamTokenPayload = {
  token?: unknown;
};

const WHEP_PROXY_BASE = process.env.NEXT_PUBLIC_WHEP_PROXY_BASE || '/web-api/live/whep';
const STREAM_DEBUG_OVERLAYS = process.env.NEXT_PUBLIC_STREAM_DEBUG_OVERLAYS === 'true';
export const STREAM_START_DEADLINE_MS = 15_000;
export const STREAM_FIRST_FRAME_TARGET_MS = 4_000;
export const STREAM_CONNECT_ATTEMPT_MS = 3_000;
const CLOUD_RECOVERY_DEADLINE_MS = 60_000;
const WHEP_RETRY_INTERVAL_MS = Number(process.env.NEXT_PUBLIC_WHEP_RETRY_INTERVAL_MS || 800);
const WHEP_START_DELAY_MS = Number(process.env.NEXT_PUBLIC_WHEP_START_DELAY_MS || 0);
// There is deliberately no fallback ICE list. The previous one was Google's
// public STUN and nothing else, which was wrong twice over: it disclosed the IP
// address of every viewer to a third party on exactly the path where our own
// credentials had just failed, and it could never work anyway -- the cloud media
// server has no public candidate, so a STUN-only list has no route to offer and
// the session dies with a generic ICE failure instead of the real reason. A
// credential outage now fails loudly and says so.
const WHEP_LOOKUP_CACHE_TTL_MS = 2_000;
const DEFAULT_STREAM_PATH_SUFFIX: PlaybackStreamPathSuffix = 'hd_hevc';
const EMPTY_STATS: Stats = { bitrateKbps: 0, fps: 0, packetsLost: 0, framesDecoded: 0 };
const RECENT_VIEWER_ROUTES = new RecentMediaRoutes();
let recentRouteScope = '';
const STALE_STREAM_SECONDS = Math.max(
  1,
  Math.floor(Number(process.env.NEXT_PUBLIC_WEBRTC_STALE_SECONDS || 10)),
);
const SD_AUTO_RETRY_LIMIT = 1;
const STARTUP_RECONNECT_LIMIT = 3;
const HD_AUTO_RETRY_LIMIT = Math.max(
  1,
  Math.floor(Number(process.env.NEXT_PUBLIC_HD_WHEP_AUTO_RETRY_LIMIT || 3)),
);
const STREAM_POSTER_CAPTURE_INTERVAL_MS = Math.max(
  5000,
  Number(process.env.NEXT_PUBLIC_STREAM_POSTER_CAPTURE_INTERVAL_MS || 10000),
);
const STREAM_POSTER_CACHE_TTL_MS = Math.max(
  30000,
  Number(process.env.NEXT_PUBLIC_STREAM_POSTER_CACHE_TTL_MS || 300000),
);
const STREAM_POSTER_CACHE_MAX_WIDTH = Math.max(
  160,
  Number(process.env.NEXT_PUBLIC_STREAM_POSTER_CACHE_MAX_WIDTH || 640),
);
function posterCacheKey(
  scope: string,
  agentId: string | undefined,
  cameraId: string,
  streamPathSuffix: string,
) {
  return `${STREAM_POSTER_CACHE_PREFIX}${mediaCacheKey(scope, agentId, cameraId, streamPathSuffix)}`;
}

function readCachedPoster(key: string) {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { dataUrl?: unknown; expiresAt?: unknown };
    if (typeof parsed.dataUrl !== 'string' || typeof parsed.expiresAt !== 'number') {
      window.sessionStorage.removeItem(key);
      return null;
    }
    if (parsed.expiresAt <= Date.now()) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    return parsed.dataUrl;
  } catch {
    return null;
  }
}

function readBestCachedPoster(
  scope: string,
  agentId: string | undefined,
  cameraId: string,
  streamPathSuffix: string,
) {
  const preferred = readCachedPoster(posterCacheKey(scope, agentId, cameraId, streamPathSuffix));
  if (preferred) return preferred;

  const fallbackSuffixes =
    streamPathSuffix === 'sd_h264'
      ? ['sd', 'hd_hevc']
      : streamPathSuffix === 'sd'
        ? ['sd_h264', 'hd_hevc']
        : ['sd', 'sd_h264'];
  for (const suffix of fallbackSuffixes) {
    const fallback = readCachedPoster(posterCacheKey(scope, agentId, cameraId, suffix));
    if (fallback) return fallback;
  }
  return null;
}

function writeCachedPoster(key: string, dataUrl: string) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      key,
      JSON.stringify({
        dataUrl,
        expiresAt: Date.now() + STREAM_POSTER_CACHE_TTL_MS,
      }),
    );
  } catch {
    /* storage quota or private-mode errors should not affect playback */
  }
}

async function fetchCameraWhepUrl(
  scope: string,
  agentId: string,
  cameraId: string,
  streamPathSuffix: string,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) return null;
  const key = mediaCacheKey(scope, agentId, cameraId, streamPathSuffix);
  const cached = WHEP_LOOKUP_CACHE.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const items = await fetchLiveCameraPages<Record<string, unknown>>('/web-api/live/cameras', async (url) => {
      const res = await authenticatedFetch(scope, url, {
        headers: { accept: 'application/json' }, cache: 'no-store', signal,
      });
      if (!res.ok) throw new Error(`Camera inventory failed: ${res.status}`);
      return res.json();
    }, false, signal);
    if (signal?.aborted) return null;
    const expectedId = `${agentId}-${cameraId}`;
    const match = items.find((item) => {
      if (item?.agentId !== agentId) return false;
      return item?.cameraId === cameraId || item?.id === expectedId || item?.id === cameraId;
    });
    const streams = match?.streams as { hd?: string; sd?: string; sdH264?: string } | undefined;
    const resolved =
      streamPathSuffix === 'sd'
        ? typeof streams?.sd === 'string' && streams.sd.trim()
          ? streams.sd
          : null
        : streamPathSuffix === 'sd_h264'
          ? typeof streams?.sdH264 === 'string' && streams.sdH264.trim()
            ? streams.sdH264
            : null
          : typeof streams?.hd === 'string' && streams.hd.trim()
            ? streams.hd
            : null;
    if (resolved) {
      WHEP_LOOKUP_CACHE.set(key, {
        value: resolved,
        expiresAt: Date.now() + WHEP_LOOKUP_CACHE_TTL_MS,
      });
    } else {
      WHEP_LOOKUP_CACHE.delete(key);
    }
    return resolved;
  } catch {
    WHEP_LOOKUP_CACHE.delete(key);
    return null;
  }
}

export function invalidateLiveNetwork() {
  RECENT_VIEWER_ROUTES.clear();
}
export function prepareLiveNetwork(scope: string) {
  return fetchMediaCredentials(undefined, scope);
}
async function fetchMediaCredentials(
  signal?: AbortSignal,
  scope = '',
): Promise<MediaCredentials | null> {
  if (signal?.aborted) return null;
  return RECENT_VIEWER_ROUTES.prepareNetwork(scope, async () => {
    const request = (async () => {
      const res = await authenticatedFetch(scope, '/web-api/live/credentials', {
        headers: { accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error('Network credentials unavailable');
      const payload = (await res.json()) as { iceServers?: unknown };
      return {
        iceServers: payload?.iceServers,
      };
    })().catch(() => null);

    const value = await request;
    if (!value) throw new Error('Network credentials unavailable');
    return value;
  }).catch(() => null);
}

async function fetchStreamToken(
  scope: string,
  agentId: string,
  cameraId: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const url = new URL('/web-api/live/stream-token', window.location.origin);
  url.searchParams.set('agentId', agentId);
  url.searchParams.set('cameraId', cameraId);
  const res = await authenticatedFetch(scope, url.toString(), {
    headers: { accept: 'application/json' },
    cache: 'no-store',
    signal,
  });
  if (!res.ok) return null;
  const payload = (await res.json()) as StreamTokenPayload;
  return typeof payload?.token === 'string' ? payload.token : null;
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === 'AbortError';
}

/** null means "no usable ICE list", which the caller must treat as a failure. */
function parseIceServers(iceServers: unknown): RTCIceServer[] | null {
  if (!Array.isArray(iceServers)) {
    return null;
  }

  const normalized = iceServers
    .map((server) => {
      if (!server || typeof server !== 'object') return null;
      const candidate = server as {
        urls?: unknown;
        username?: unknown;
        credential?: unknown;
      };
      const urlsValue = candidate.urls;
      const urls =
        typeof urlsValue === 'string'
          ? [urlsValue]
          : Array.isArray(urlsValue)
            ? urlsValue.filter((value) => typeof value === 'string')
            : [];

      if (!urls.length) return null;
      const normalized: RTCIceServer = { urls };
      if (typeof candidate.username === 'string') normalized.username = candidate.username;
      if (typeof candidate.credential === 'string') normalized.credential = candidate.credential;
      return normalized;
    })
    .filter((item): item is RTCIceServer => item !== null);

  return normalized.length ? normalized : null;
}

function toProxyWhepUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed, window.location.origin);
    const normalizedPath = parsed.pathname.replace(/^\/whep\/?/, '/');
    const base = WHEP_PROXY_BASE.replace(/\/$/, '');
    return `${base}${normalizedPath}${parsed.search}`;
  } catch {
    return null;
  }
}

function waitForIceGatheringComplete(pc: RTCPeerConnection, timeoutMs: number) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      pc.removeEventListener('icegatheringstatechange', onState);
      resolve();
    }, timeoutMs);
    const onState = () => {
      if (done) return;
      if (pc.iceGatheringState === 'complete') {
        done = true;
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', onState);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', onState);
  });
}

function normalizeStreamPathSuffix(value?: string): PlaybackStreamPathSuffix {
  if (value === 'hd_source') return 'hd_source';
  if (value === 'sd_h264') return 'sd_h264';
  return value === 'sd' ? 'sd' : DEFAULT_STREAM_PATH_SUFFIX;
}

function defaultStreamLabel(streamPathSuffix: PlaybackStreamPathSuffix) {
  if (streamPathSuffix === 'sd') {
    return 'SD';
  }
  if (streamPathSuffix === 'sd_h264') {
    return 'SD';
  }
  return 'HD';
}

function embeddedFailureClassification(reason: string): StreamFailureClassification | null {
  const normalized = reason.trim().toLowerCase();
  const classifications: StreamFailureClassification[] = [
    'auth_failed',
    'ticket_failed',
    'publisher_absent',
    'publisher_disconnected',
    'stream_source_offline',
    'media_server_unavailable',
    'timeout',
  ];
  return classifications.find((classification) => normalized.includes(classification)) ?? null;
}

export function classifyWhepFailure(
  status: number,
  responseBody = '',
): StreamFailureClassification {
  const embedded = embeddedFailureClassification(responseBody);
  if (embedded) return embedded;
  const normalized = responseBody.trim().toLowerCase();
  if (status === 401 || status === 403 || /unauthor|forbidden|authentication/u.test(normalized)) {
    return 'auth_failed';
  }
  if (status === 404 || /no publisher|path not found|not found/u.test(normalized)) {
    return 'publisher_absent';
  }
  if (status === 408 || status === 504 || /timed? ?out/u.test(normalized)) return 'timeout';
  if (
    status === 502 ||
    status === 503 ||
    status >= 500 ||
    /connection refused|service unavailable|bad gateway/u.test(normalized)
  ) {
    return 'media_server_unavailable';
  }
  return 'ticket_failed';
}

export function humanizePlaybackReason(
  reason: string,
  streamLabel: string,
  status: 'idle' | 'connecting' | 'connected' | 'failed' | 'fallback',
  skipHdControl: boolean,
) {
  const normalized = reason.trim().toLowerCase();
  if (!normalized) return '';
  const classified = embeddedFailureClassification(normalized);
  if (classified === 'publisher_absent') return 'Waiting for publisher';
  if (classified === 'publisher_disconnected') return 'Publisher disconnected';
  if (classified === 'stream_source_offline' || classified === 'timeout') {
    return 'Stream source offline';
  }
  if (classified === 'auth_failed' || classified === 'ticket_failed') {
    return 'Stream authentication unavailable';
  }
  if (classified === 'media_server_unavailable') return 'Media server unavailable';
  if (normalized === 'waiting_for_hd_stream') return 'Preparing HD stream';
  if (normalized === 'waiting_for_sd_h264_stream') return 'Preparing compatible stream';
  if (normalized === 'hd_path_unavailable' || normalized === 'missing_whep_base') {
    return 'Waiting for publisher';
  }
  if (normalized === 'missing_stream_token') return 'Stream authentication unavailable';
  if (normalized === 'missing_agent_or_camera') return 'Camera details are still loading';
  if (normalized === 'hd_auto_retry') return 'Reconnecting HD stream';
  if (normalized === 'sd_auto_retry') return 'Reconnecting SD stream';
  if (normalized === 'stale_stream' || normalized.includes('ice disconnected')) {
    return 'Publisher disconnected';
  }
  if (normalized === 'timeout') {
    return 'Stream source offline';
  }
  if (normalized.startsWith('hd_control_403') || normalized.startsWith('hd_control_401')) {
    return 'Stream authentication unavailable';
  }
  if (normalized.startsWith('hd_control_')) return `${streamLabel} request did not complete`;
  if (normalized.startsWith('ice ') || normalized === 'pc failed') {
    return 'Playback connection was interrupted';
  }
  if (
    normalized.includes('timed out') ||
    normalized.includes('timeout') ||
    normalized.includes('connection reset') ||
    normalized.includes('whep_wait_') ||
    normalized.includes('whep_failed_') ||
    normalized.includes('whep_fetch_error') ||
    normalized.includes('no stream is available')
  ) {
    return 'Publisher disconnected';
  }
  if (skipHdControl) return 'Retrying secure playback';
  if (status === 'fallback') return 'Switching back to SD';
  if (status === 'connecting') return `${streamLabel} stream is starting`;
  return `${streamLabel} stream is temporarily unavailable`;
}

function buildProxyWhepUrlsFromProvided(whepUrl: string) {
  const cleaned = whepUrl.trim().replace(/\/$/, '');
  if (!cleaned) return [];
  const proxyUrl = toProxyWhepUrl(cleaned);
  if (!proxyUrl) return [];
  const candidates = proxyUrl.endsWith('/whep')
    ? [proxyUrl, proxyUrl.replace(/\/whep$/, '')]
    : [`${proxyUrl}/whep`, proxyUrl];
  return Array.from(new Set(candidates));
}

function hasDecodedFrameProof(stats: Stats) {
  return stats.framesDecoded > 0 || stats.fps > 0;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function attemptSignal(parent: AbortSignal, deadline: number) {
  const controller = new AbortController();
  const remaining = Math.max(0, deadline - Date.now());
  const timer = window.setTimeout(
    () => controller.abort(new DOMException('Connection attempt timed out', 'TimeoutError')),
    Math.min(STREAM_CONNECT_ATTEMPT_MS, remaining),
  );
  const abort = () => controller.abort(parent.reason);
  if (parent.aborted) abort();
  else parent.addEventListener('abort', abort, { once: true });
  return {
    signal: controller.signal,
    dispose: () => {
      window.clearTimeout(timer);
      parent.removeEventListener('abort', abort);
    },
  };
}

type SdViewingLease = {
  key: string;
  id?: string;
  closed?: boolean;
};

async function requestSdViewingLease(
  scope: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  leaseId: string | undefined,
  body?: unknown,
  parentSignal?: AbortSignal,
) {
  const timeoutMs = 3000;
  const attempt = parentSignal && attemptSignal(parentSignal, Date.now() + timeoutMs);
  const path = leaseId
    ? '/web-api/live/sd-demand-leases/' + encodeURIComponent(leaseId)
    : '/web-api/live/sd-demand-leases';
  try {
    const response = await authenticatedFetch(scope, path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: attempt?.signal ?? AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      throw Object.assign(new Error('SD demand authorization unavailable'), {
        status: response.status,
      });
    }
    const lease = response.status === 204 ? {} : await response.json();
    if (method === 'PATCH' && (lease.data?.state ?? lease.state) === 'missing') {
      throw Object.assign(new Error('SD viewing lease expired'), { status: 503 });
    }
    return lease;
  } finally {
    attempt?.dispose();
  }
}

function releaseSdViewingLease(scope: string, leaseId: string) {
  void requestSdViewingLease(scope, 'DELETE', leaseId, { reason: 'route_changed' })
    .catch(() => undefined);
}

function isRetryableWhepStatus(status: number) {
  return status !== 401 && status !== 403;
}

async function waitForAdvertisedWhepUrl(
  scope: string,
  agentId: string,
  cameraId: string,
  streamPathSuffix: PlaybackStreamPathSuffix,
  deadline: number,
  signal?: AbortSignal,
  onPending?: () => Promise<void> | void,
) {
  while (Date.now() < deadline && !signal?.aborted) {
    const advertised = await fetchCameraWhepUrl(scope, agentId, cameraId, streamPathSuffix, signal);
    if (signal?.aborted) {
      return null;
    }
    if (advertised) {
      return advertised;
    }
    await onPending?.();
    if (signal?.aborted) {
      return null;
    }
    await sleep(WHEP_RETRY_INTERVAL_MS);
  }
  return null;
}

export default function WebRTCPlayer(props: Props) {
  const scope = useAuthenticatedScope();
  const [loggedOutScope, setLoggedOutScope] = useState<string | null>(null);
  const previousAuthority = useRef(scope);
  const stalePoster = useRef<string>();
  if (previousAuthority.current !== scope) {
    previousAuthority.current = scope;
    stalePoster.current = props.posterImageUrl;
  }
  useLayoutEffect(() => {
    setLiveMediaScope(scope);
    if (!scope) invalidateLiveNetwork();
    const reset = () => {
      clearLiveMediaCaches();
      setLoggedOutScope(scope);
    };
    window.addEventListener(LIVE_MEDIA_RESET_EVENT, reset);
    window.addEventListener(AUTHENTICATED_SCOPE_CHANGED_EVENT, reset);
    return () => {
      window.removeEventListener(LIVE_MEDIA_RESET_EVENT, reset);
      window.removeEventListener(AUTHENTICATED_SCOPE_CHANGED_EVENT, reset);
    };
  }, [scope]);
  if (!scope || loggedOutScope === scope) {
    return (
      <div
        className={cn('relative overflow-hidden bg-black', props.className)}
        data-testid="webrtc-player"
        data-stream-status="idle"
      />
    );
  }
  // A new authority lifetime owns new DOM, refs, callbacks and media connections.
  return (
    <ScopedWebRTCPlayer
      key={scope}
      {...props}
      routeScope={scope}
      posterImageUrl={props.posterImageUrl === stalePoster.current ? undefined : props.posterImageUrl}
    />
  );
}

function ScopedWebRTCPlayer({
  onStartupTargetMiss,
  onCloudDemand,
  cameraId,
  agentId,
  className,
  whepUrl,
  streamPathSuffix,
  onConnected,
  onFallback,
  skipHdControl,
  labelOverride,
  onVideoMeta,
  onFrameCaptureReady,
  onStats,
  onPlaybackStateChange,
  demandActive = true,
  posterImageUrl,
  routeScope,
}: Props & { routeScope: string }) {
  const t = useTranslations('live.media');
  const effectiveStreamPathSuffix = normalizeStreamPathSuffix(streamPathSuffix);
  const sdPlayback = effectiveStreamPathSuffix === 'sd' || effectiveStreamPathSuffix === 'sd_h264';
  const effectivePosterCacheKey = posterCacheKey(
    routeScope, agentId, cameraId, effectiveStreamPathSuffix,
  );
  const activeRef = useRef(true);
  useLayoutEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const sessionUrlRef = useRef<string | null>(null);
  const streamTokenRef = useRef<string | null>(null);
  const connectedRef = useRef(false);
  const statsRef = useRef<Stats>(EMPTY_STATS);
  const fallbackTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastPosterCaptureAtRef = useRef(0);
  const sdAutoRetryCountRef = useRef(0);
  const hdAutoRetryCountRef = useRef(0);
  const startupReconnectCountRef = useRef(0);
  const streamIdentityRef = useRef('');
  const firstFrameAttemptRef = useRef<{ key: string; startedAt: number; complete: boolean }>();
  const [startupSlow, setStartupSlow] = useState(false);
  const [handoverPoster, setHandoverPoster] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (recentRouteScope !== routeScope) {
      RECENT_VIEWER_ROUTES.clear();
      recentRouteScope = routeScope;
    }
    const reset = () => RECENT_VIEWER_ROUTES.clear();
    const network = (navigator as Navigator & { connection?: EventTarget }).connection;
    network?.addEventListener('change', reset);
    window.addEventListener('online', reset);
    window.addEventListener('offline', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      network?.removeEventListener('change', reset);
      window.removeEventListener('online', reset);
      window.removeEventListener('offline', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, [routeScope]);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [observedMode, setObservedMode] = useState<ConnectionMode>('Connection mode unknown');
  useEffect(() => {
    console.info('Veyviz media route changed', { mode: observedMode });
  }, [observedMode]);
  const [sdRetryNonce, setSdRetryNonce] = useState(0);
  const [hdRetryNonce, setHdRetryNonce] = useState(0);
  const [startupRetryNonce, setStartupRetryNonce] = useState(0);
  const [status, setStatus] = useState<'idle' | 'connecting' | 'connected' | 'failed' | 'fallback'>(
    'idle',
  );
  const [reason, setReason] = useState<string>('');
  const [lastPosterDataUrl, setLastPosterDataUrl] = useState<string | null>(() =>
    readBestCachedPoster(routeScope, agentId, cameraId, effectiveStreamPathSuffix),
  );

  useEffect(() => {
    setLastPosterDataUrl(readBestCachedPoster(routeScope, agentId, cameraId, effectiveStreamPathSuffix));
  }, [routeScope, agentId, cameraId, effectivePosterCacheKey, effectiveStreamPathSuffix]);

  // The connection effect intentionally owns one selected media target lifecycle.
  // Callback props are read at startup time so parent re-renders do not tear down active WHEP.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!onFrameCaptureReady) return;

    const capture = async (): Promise<CapturedVideoFrame | null> => {
      const video = videoRef.current;
      if (
        !activeRef.current ||
        !video ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        video.videoWidth <= 0 ||
        video.videoHeight <= 0
      ) {
        return null;
      }

      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext('2d');
      if (!context) return null;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/png');
      const [, imageBase64 = ''] = dataUrl.split(',');
      if (!imageBase64) return null;

      return {
        streamVariant:
          effectiveStreamPathSuffix === 'sd' || effectiveStreamPathSuffix === 'sd_h264'
            ? 'sd'
            : 'hd',
        width: canvas.width,
        height: canvas.height,
        rotationDegrees: 0,
        mirrored: false,
        capturedAt: new Date().toISOString(),
        mimeType: 'image/png',
        imageBase64,
      };
    };

    onFrameCaptureReady(capture);
    return () => onFrameCaptureReady(null);
  }, [effectiveStreamPathSuffix, onFrameCaptureReady]);

  const capturePoster = React.useCallback(() => {
    if (!activeRef.current || !demandActive) {
      return;
    }
    const now = Date.now();
    if (now - lastPosterCaptureAtRef.current < 2000) {
      return;
    }
    const video = videoRef.current;
    if (
      !video ||
      video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      video.videoWidth <= 0 ||
      video.videoHeight <= 0
    ) {
      return;
    }
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, STREAM_POSTER_CACHE_MAX_WIDTH / video.videoWidth);
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return;
    try {
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      lastPosterCaptureAtRef.current = now;
      setLastPosterDataUrl(dataUrl);
      writeCachedPoster(effectivePosterCacheKey, dataUrl);
    } catch {
      /* cross-origin or transient decode errors should not affect playback */
    }
  }, [demandActive, effectivePosterCacheKey]);

  const viewingLeaseRef = useRef<SdViewingLease>();
  useLayoutEffect(() => {
    if (!demandActive || !sdPlayback || !agentId) return;
    const lease: SdViewingLease = { key: crypto.randomUUID() };
    viewingLeaseRef.current = lease;
    const release = () => {
      if (lease.closed) return;
      lease.closed = true;
      if (viewingLeaseRef.current === lease) viewingLeaseRef.current = undefined;
      if (lease.id) releaseSdViewingLease(routeScope, lease.id);
    };
    window.addEventListener(LIVE_MEDIA_RESET_EVENT, release);
    window.addEventListener(AUTHENTICATED_SCOPE_CHANGED_EVENT, release);
    return () => {
      window.removeEventListener(LIVE_MEDIA_RESET_EVENT, release);
      window.removeEventListener(AUTHENTICATED_SCOPE_CHANGED_EVENT, release);
      release();
    };
  }, [agentId, cameraId, demandActive, routeScope, sdPlayback]);

  useLayoutEffect(() => {
    activeRef.current = true;
    const playbackVideo = videoRef.current;
    let cancelled = false;
    const startupAbortController = new AbortController();
    const startupSignal = startupAbortController.signal;
    const streamIdentity = `${agentId ?? ''}:${cameraId ?? ''}:${effectiveStreamPathSuffix}:${
      whepUrl ?? ''
    }`;
    let prevBytes = 0;
    let prevTs = 0;
    let prevFrames = 0;
    let prevLost = 0;
    let startupReconnectTimer: NodeJS.Timeout | null = null;
    const startupDeadline = Date.now() + STREAM_START_DEADLINE_MS;
    const cloudRecoveryDeadline = Date.now() + CLOUD_RECOVERY_DEADLINE_MS;
    let mediaOrigin: 'connector' | 'cloud' = 'cloud';
    const routeKey = routeScope ? `${routeScope}:${agentId}:${cameraId}` : '';
    let connectorSelected = false;
    let handoverInProgress = false;
    let displayPendingCloudTrack: (() => void) | undefined;
    let connectorHandle: Awaited<ReturnType<typeof openConnectorPeer>> | undefined;
    let cloudPeer: RTCPeerConnection | undefined;
    let cloudPlayback: { peer: RTCPeerConnection; stream: MediaStream } | undefined;
    let cloudStarted = false;
    let statsPolling = false;
    const connectorController = new AbortController();
    const cloudController = new AbortController();
    let cloudTimer: ReturnType<typeof setTimeout> | undefined;
    let connectorTimer: ReturnType<typeof setTimeout> | undefined;
    const viewingLease = viewingLeaseRef.current;
    let demandRenewTimer: ReturnType<typeof setTimeout> | undefined;
    const demandRequest = (body?: unknown) =>
      requestSdViewingLease(routeScope, 'PATCH', viewingLease?.id, body, startupSignal);
    const renewDemand = async () => {
      if (cancelled || !viewingLease?.id) return;
      try {
        await demandRequest();
        if (!cancelled) {
          startupReconnectCountRef.current = 0;
          demandRenewTimer = setTimeout(() => void renewDemand(), 10000);
        }
      } catch (error) {
        if (!cancelled) {
          startupAbortController.abort();
          connectorController.abort();
          cloudController.abort();
          clearTimeout(cloudTimer);
          clearTimeout(connectorTimer);
          stopFallbackTimer();
          stopStaleCheck();
          cleanupPeer();
          setStatus('failed');
          setReason('auth_failed');
          const httpStatus = (error as { status?: number })?.status;
          // Stop media first. A transient outage may retry only by acquiring a
          // fresh authorized lease; denied/revoked access stays stopped.
          if (httpStatus == null || httpStatus === 429 || httpStatus >= 500)
            scheduleStartupReconnect();
          else cancelled = true;
        }
      }
    };
    const attemptKey = `${agentId || ''}:${cameraId}`;
    if (!demandActive) firstFrameAttemptRef.current = undefined;
    else if (
      firstFrameAttemptRef.current?.key !== attemptKey ||
      firstFrameAttemptRef.current.complete
    ) {
      firstFrameAttemptRef.current = { key: attemptKey, startedAt: performance.now(), complete: false };
    }
    setStartupSlow(false);
    const firstFrameAttempt = firstFrameAttemptRef.current;
    const mediaAttemptId = globalThis.crypto?.randomUUID?.() ?? String(performance.timeOrigin + performance.now());
    const mediaAttemptStartedAt = firstFrameAttempt?.startedAt ?? performance.now();
    let leaseGrantedAt: number | undefined;
    let cloudTiming: ReturnType<typeof playbackStartupTiming> | undefined;
    let cloudAttempt = 0;
    const targetTimer =
      firstFrameAttempt && !firstFrameAttempt.complete
        ? setTimeout(
            () => {
              if (cancelled || firstFrameAttempt.complete) return;
              setStartupSlow(true);
              onStartupTargetMiss?.();
              console.warn('Veyviz video startup target missed', {
                targetMs: STREAM_FIRST_FRAME_TARGET_MS,
              });
            },
            Math.max(0, firstFrameAttempt.startedAt + STREAM_FIRST_FRAME_TARGET_MS - performance.now()),
          )
        : undefined;
    const whepStartupDelayMs = effectiveStreamPathSuffix === 'sd_h264' ? 0 : WHEP_START_DELAY_MS;
    const connectorStartupDeadline =
      (firstFrameAttempt?.startedAt ?? performance.now()) + STREAM_START_DEADLINE_MS;
    if (streamIdentityRef.current !== streamIdentity) {
      streamIdentityRef.current = streamIdentity;
      sdAutoRetryCountRef.current = 0;
      hdAutoRetryCountRef.current = 0;
      startupReconnectCountRef.current = 0;
    }
    statsRef.current = EMPTY_STATS;
    setStats(EMPTY_STATS);
    setStatus('idle');
    setReason('');

    function cleanupPeer() {
      cloudTiming?.finish('stopped');
      connectorHandle?.close();
      connectorHandle = undefined;
      try {
        pcRef.current?.close();
      } catch {
        /* ignore close errors */
      }
      pcRef.current = null;
      connectedRef.current = false;
      cloudPeer?.close();
      cloudPeer = undefined;
      cloudPlayback = undefined;
      const video = playbackVideo;
      const stream = video?.srcObject as MediaStream | null;
      stream?.getTracks?.().forEach((track) => track.stop());
      if (video) {
        video.pause();
        video.srcObject = null;
        video.removeAttribute('src');
        video.load();
      }
    }

    function stopFallbackTimer() {
      if (fallbackTimerRef.current) {
        clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    }

    function handleStartupError(error: unknown) {
      if (cancelled) return;
      if (handoverInProgress) return;
      cloudTiming?.finish(connectorSelected ? 'superseded' : 'failed');
      RECENT_VIEWER_ROUTES.forget(routeKey);
      if (connectorSelected) {
        cloudPeer?.close();
        return;
      }
      if (isAbortError(error) || cancelled || startupSignal.aborted) {
        cleanupPeer();
        return;
      }
      cleanupPeer();
      const message = error instanceof Error ? error.message : 'error';
      setStatus('failed');
      setReason(message);
      onConnected?.(false, { reason: message });
      onFallback?.({ reason: message, stats: statsRef.current });
      scheduleStartupReconnect();
    }

    function scheduleStartupReconnect() {
      if (
        cancelled ||
        startupReconnectTimer ||
        startupReconnectCountRef.current >= STARTUP_RECONNECT_LIMIT
      )
        return;
      const attempt = startupReconnectCountRef.current++;
      const delayMs = Math.min(6_000, WHEP_RETRY_INTERVAL_MS * 2 ** attempt);
      startupReconnectTimer = setTimeout(() => {
        if (!cancelled && demandActive) setStartupRetryNonce((value) => value + 1);
      }, delayMs);
    }

    if (!demandActive) {
      onConnected?.(false, { reason: 'inactive' });
      return () => {
        cancelled = true;
        clearTimeout(targetTimer);
        startupAbortController.abort();
        stopFallbackTimer();
        cleanupPeer();
      };
    }

    function startFallbackTimer() {
      stopFallbackTimer();
      const timeoutMs = Math.max(0, startupDeadline - Date.now());
      fallbackTimerRef.current = setTimeout(() => {
        if (!connectedRef.current) {
          setStatus('fallback');
          setReason('timeout');
          onConnected?.(false, { reason: 'timeout' });
          onFallback?.({ reason: 'timeout' });
          // Keep the cloud attempt and its viewer lease alive after the target miss.
        }
      }, timeoutMs);
    }

    function markFirstUsableFrame(state = 'frame') {
      if (cancelled || connectedRef.current) return;
      connectedRef.current = true;
      setStatus('connected');
      clearTimeout(targetTimer);
      setStartupSlow(false);
      if (firstFrameAttempt && !firstFrameAttempt.complete) {
        firstFrameAttempt.complete = true;
        const elapsedMs = performance.now() - firstFrameAttempt.startedAt;
        console.info('Veyviz first video frame', {
          elapsedMs,
          targetMet: elapsedMs <= STREAM_FIRST_FRAME_TARGET_MS,
        });
      }
      setReason('');
      stopFallbackTimer();
      startStaleCheck();
      onConnected?.(true, { state, firstUsableFrame: true });
    }

    const pollStats = async () => {
      if (cancelled || !pcRef.current) return;
      try {
        const peer = pcRef.current;
        const stats = await peer.getStats();
        if (cancelled) return;
        if (peer !== pcRef.current) {
          window.setTimeout(pollStats, 0);
          return;
        }
        if (peer === cloudPeer) {
          cloudTiming?.observeIce(peer.iceConnectionState);
          cloudTiming?.sample(stats);
        }
        // This player opens cloud WHEP; ICE alone never implies connector P2P.
        const observed = connectionMode(mediaOrigin, stats);
        setObservedMode(observed);
        if (observed !== 'Connection mode unknown' && connectedRef.current)
          RECENT_VIEWER_ROUTES.remember(routeKey, mediaOrigin);
        let bytes = 0;
        let frames = 0;
        let lost = 0;
        let fpsNow = 0;
        stats.forEach((report) => {
          if (
            report.type === 'inbound-rtp' &&
            'kind' in report &&
            (report as VideoInboundStats).kind === 'video'
          ) {
            const inbound = report as VideoInboundStats;
            bytes += inbound.bytesReceived || 0;
            frames += inbound.framesDecoded || 0;
            lost += inbound.packetsLost || 0;
            fpsNow = inbound.framesPerSecond || fpsNow;
          }
        });
        const ts = performance.now();
        const dt = Math.max(1, ts - (prevTs || ts));
        const bitrateKbps = Math.round(((bytes - (prevBytes || bytes)) * 8) / dt);
        const fps = fpsNow || Math.max(0, frames - (prevFrames || frames));
        const nextStats = {
          bitrateKbps,
          fps,
          packetsLost: Math.max(0, lost - (prevLost || lost)),
          framesDecoded: frames,
        };
        statsRef.current = nextStats;
        const video = videoRef.current;
        // The cloud decoder can advance before the active element displays its stream.
        if (
          hasDecodedFrameProof(nextStats) && cloudPeer === peer && cloudPlayback?.peer === peer &&
          video && video === playbackVideo && video.srcObject === cloudPlayback.stream &&
          !video.paused && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
          video.videoWidth > 0 && video.videoHeight > 0
        ) {
          if (!video.requestVideoFrameCallback)
            cloudTiming?.finish('decoded');
          markFirstUsableFrame('decoded_frame');
        }
        onStats?.(nextStats);
        setStats((current) => {
          if (
            current.bitrateKbps === nextStats.bitrateKbps &&
            current.fps === nextStats.fps &&
            current.packetsLost === nextStats.packetsLost &&
            current.framesDecoded === nextStats.framesDecoded
          ) {
            return current;
          }
          return nextStats;
        });
        prevBytes = bytes;
        prevTs = ts;
        prevFrames = frames;
        prevLost = lost;
      } catch {
        if (!cancelled) setObservedMode('Connection mode unknown');
      }
      // React status here is the value captured when this attempt began.
      if (!cancelled) {
        window.setTimeout(pollStats, 500);
      }
    };

    // Detect stale playback using decoded-frame proof, not ICE state alone.
    let staleCheckTimer: NodeJS.Timeout | null = null;
    let lastCheckedFrames = 0;
    let staleCountdown = 0;

    function startStaleCheck() {
      if (staleCheckTimer) return;
      staleCheckTimer = setInterval(() => {
        const currentStats = statsRef.current;
        const currentFrames = currentStats.framesDecoded;
        const hasFrameProof = hasDecodedFrameProof(currentStats);
        if (!hasFrameProof || (currentFrames > 0 && currentFrames === lastCheckedFrames)) {
          staleCountdown++;
          if (staleCountdown >= STALE_STREAM_SECONDS && !cancelled) {
            if (
              effectiveStreamPathSuffix === 'sd' &&
              sdAutoRetryCountRef.current < SD_AUTO_RETRY_LIMIT
            ) {
              sdAutoRetryCountRef.current += 1;
              cancelled = true;
              startupAbortController.abort();
              cleanupPeer();
              stopFallbackTimer();
              stopStaleCheck();
              statsRef.current = EMPTY_STATS;
              setStats(EMPTY_STATS);
              setStatus('connecting');
              setReason('sd_auto_retry');
              setSdRetryNonce((value) => value + 1);
              return;
            }
            if (
              effectiveStreamPathSuffix === DEFAULT_STREAM_PATH_SUFFIX &&
              hdAutoRetryCountRef.current < HD_AUTO_RETRY_LIMIT
            ) {
              hdAutoRetryCountRef.current += 1;
              cancelled = true;
              startupAbortController.abort();
              cleanupPeer();
              stopFallbackTimer();
              stopStaleCheck();
              statsRef.current = EMPTY_STATS;
              setStats(EMPTY_STATS);
              setStatus('connecting');
              setReason('hd_auto_retry');
              setHdRetryNonce((value) => value + 1);
              return;
            }
            setStatus('fallback');
            setReason('publisher_disconnected');
            onConnected?.(false, { reason: 'publisher_disconnected' });
            onFallback?.({ reason: 'publisher_disconnected', stats: currentStats });
            cleanupPeer();
            stopStaleCheck();
          }
        } else {
          staleCountdown = 0;
        }
        lastCheckedFrames = currentFrames;
      }, 1000);
    }

    function stopStaleCheck() {
      if (staleCheckTimer) {
        clearInterval(staleCheckTimer);
        staleCheckTimer = null;
      }
    }

    async function startWhep() {
      if (connectorSelected || cancelled || cloudStarted) return;
      cloudStarted = true;
      cloudAttempt += 1;
      const timing = playbackStartupTiming('cloud', mediaAttemptStartedAt, leaseGrantedAt, mediaAttemptId, cloudAttempt);
      cloudTiming = timing;
      const startupSignal = cloudController.signal;
      const cloudSuffix = (await onCloudDemand?.(true)) ?? effectiveStreamPathSuffix;
      if (cancelled) return;
      if (connectorSelected) {
        await onCloudDemand?.(false);
        return;
      }
      function throwIfStopped() {
        if (cancelled || connectorSelected || startupSignal.aborted)
          throw new DOMException('Playback startup aborted', 'AbortError');
      }
      if (viewingLease?.id) await demandRequest({ cloudActive: true });
      if (cancelled) return;
      if (connectorSelected) {
        if (viewingLease?.id) await demandRequest({ cloudActive: false });
        await onCloudDemand?.(false);
        return;
      }
      if (!agentId?.trim() || !cameraId?.trim()) {
        timing.finish('failed');
        setStatus('failed');
        setReason('missing_agent_or_camera');
        return;
      }
      startFallbackTimer();
      const credentialAttempt = attemptSignal(startupSignal, cloudRecoveryDeadline);
      const credentials = await fetchMediaCredentials(credentialAttempt.signal, routeScope).finally(
        credentialAttempt.dispose,
      );
      throwIfStopped();
      const iceServers = parseIceServers(credentials?.iceServers);
      if (!iceServers) {
        timing.finish('failed');
        // Connecting anyway used to mean falling back to Google's public STUN,
        // which leaks the viewer's address and cannot reach our media server in
        // any case. Stopping here turns a silent no-video into a named failure.
        setStatus('failed');
        setReason('media_server_unavailable');
        return;
      }
      setStatus('connecting');
      setReason('');
      await sleep(Math.min(whepStartupDelayMs, Math.max(0, startupDeadline - Date.now())));
      throwIfStopped();

      const lookupDeadline = cloudRecoveryDeadline;
      let whepUrls: string[] = [];

      if (!whepUrls.length && cloudSuffix === 'sd') {
        if (whepUrl?.trim()) whepUrls = buildProxyWhepUrlsFromProvided(whepUrl);
        if (!whepUrls.length) {
          const advertisedWhep = await waitForAdvertisedWhepUrl(
            routeScope,
            agentId,
            cameraId,
            cloudSuffix,
            lookupDeadline,
            startupSignal,
          );
          throwIfStopped();
          if (advertisedWhep) whepUrls = buildProxyWhepUrlsFromProvided(advertisedWhep);
        }
      }

      if (!whepUrls.length && cloudSuffix === 'sd_h264') {
        setReason('waiting_for_sd_h264_stream');
        if (whepUrl?.trim()) whepUrls = buildProxyWhepUrlsFromProvided(whepUrl);
        if (!whepUrls.length) {
          const advertisedWhep = await waitForAdvertisedWhepUrl(
            routeScope,
            agentId,
            cameraId,
            cloudSuffix,
            lookupDeadline,
            startupSignal,
          );
          throwIfStopped();
          if (advertisedWhep) whepUrls = buildProxyWhepUrlsFromProvided(advertisedWhep);
        }
      }

      if (cloudSuffix === DEFAULT_STREAM_PATH_SUFFIX) {
        setReason('waiting_for_hd_stream');
        const advertisedWhep = await waitForAdvertisedWhepUrl(
          routeScope,
          agentId,
          cameraId,
          cloudSuffix,
          lookupDeadline,
          startupSignal,
        );
        throwIfStopped();
        if (advertisedWhep) {
          whepUrls = buildProxyWhepUrlsFromProvided(advertisedWhep);
        }
        if (!whepUrls.length && whepUrl?.trim()) {
          whepUrls = buildProxyWhepUrlsFromProvided(whepUrl);
        }
      } else if (!whepUrls.length && whepUrl?.trim()) {
        whepUrls = buildProxyWhepUrlsFromProvided(whepUrl);
      }

      if (!whepUrls.length) {
        timing.finish('failed');
        setStatus('failed');
        setReason('publisher_absent');
        onConnected?.(false, { reason: 'publisher_absent' });
        onFallback?.({ reason: 'publisher_absent' });
        return;
      }

      const tokenAttempt = attemptSignal(startupSignal, cloudRecoveryDeadline);
      const streamToken = await fetchStreamToken(routeScope, agentId, cameraId, tokenAttempt.signal).finally(
        tokenAttempt.dispose,
      );
      throwIfStopped();
      if (!streamToken) {
        timing.finish('failed');
        setStatus('failed');
        setReason('auth_failed');
        onConnected?.(false, { reason: 'auth_failed' });
        return;
      }
      streamTokenRef.current = streamToken;

      try {
        const pc = new RTCPeerConnection({ iceServers });
        if (connectorSelected || cancelled) {
          pc.close();
          return;
        }
        cloudPeer = pc;
        pcRef.current = pc;

        pc.addTransceiver('video', { direction: 'recvonly' });
        pc.ontrack = (ev) => {
          const [stream] = ev.streams;
          if (
            videoRef.current &&
            stream &&
            !connectorSelected &&
            !cancelled
          ) {
            const display = () => {
              if (cancelled || connectorSelected || cloudPeer !== pc || !videoRef.current) return;
              cloudPlayback = { peer: pc, stream };
              videoRef.current.srcObject = stream;
              videoRef.current.play().catch(() => {
                /* ignore autoplay errors */
              });
              // The displayed frame is authoritative when WebRTC stats lag behind playback.
              videoRef.current.requestVideoFrameCallback?.(() => {
                if (
                  videoRef.current?.srcObject === stream &&
                  cloudPeer === pc &&
                  !connectorSelected
                ) {
                  timing.displayed();
                  markFirstUsableFrame('cloud_decoded_frame');
                }
              });
            };
            if (handoverInProgress) displayPendingCloudTrack = display;
            else display();
          }
        };

        pc.oniceconnectionstatechange = () => {
          if (connectorSelected || cancelled) return;
          const st = pc.iceConnectionState;
          timing.observeIce(st);
          if (st === 'connected' || st === 'completed') {
            setReason('waiting_for_first_frame');
          } else if (st === 'failed' || st === 'disconnected') {
            setReason('publisher_disconnected');
          }
        };

        pc.onconnectionstatechange = () => {
          if (connectorSelected || cancelled) return;
          if (pc.connectionState === 'failed') {
            setReason('publisher_disconnected');
          }
        };

        const offer = await pc.createOffer({ offerToReceiveVideo: true });
        await pc.setLocalDescription(offer);
        await waitForIceGatheringComplete(
          pc,
          Math.min(STREAM_CONNECT_ATTEMPT_MS, Math.max(0, cloudRecoveryDeadline - Date.now())),
        );
        throwIfStopped();

        const sdp = pc.localDescription?.sdp || offer.sdp || '';
        let answerSdp = '';
        let answerLocation = '';
        let urlIndex = 0;
        const postDeadline = cloudRecoveryDeadline;
        while (true) {
          throwIfStopped();
          const whepUrl = whepUrls[urlIndex];
          let res: Response;
          try {
            const postAttempt = attemptSignal(startupSignal, cloudRecoveryDeadline);
            try {
              timing.offerPosted();
              res = await fetchMediaSession(routeScope, whepUrl, {
                method: 'POST',
                headers: {
                  'content-type': 'application/sdp',
                  accept: 'application/sdp',
                  'x-veyviz-stream-token': streamToken,
                },
                body: sdp,
                signal: postAttempt.signal,
              });
            } finally {
              postAttempt.dispose();
            }
          } catch (error) {
            if (isAbortError(error)) {
              throw error;
            }
            if (Date.now() < postDeadline) {
              setReason('media_server_unavailable');
              await sleep(Math.min(WHEP_RETRY_INTERVAL_MS, postDeadline - Date.now()));
              throwIfStopped();
              continue;
            }
            throw new Error('media_server_unavailable');
          }
          const responseText = await res.text().catch(() => '');
          throwIfStopped();
          const status = res.status;
          const hasSdpAnswer = responseText.trimStart().startsWith('v=');
          if (res.ok && hasSdpAnswer) {
            timing.answerReceived();
            answerSdp = responseText;
            answerLocation = res.headers.get('location') || res.headers.get('Location') || '';
            break;
          }

          const canRetry =
            status === 204 || (res.ok && !hasSdpAnswer) || isRetryableWhepStatus(status);
          const reasonText =
            res.ok && !hasSdpAnswer
              ? 'stream_source_offline'
              : classifyWhepFailure(status, responseText);
          urlIndex = (urlIndex + 1) % whepUrls.length;
          if (canRetry && Date.now() < postDeadline) {
            setReason(reasonText);
            await sleep(Math.min(WHEP_RETRY_INTERVAL_MS, postDeadline - Date.now()));
            throwIfStopped();
            continue;
          }
          throw new Error(reasonText);
        }
        throwIfStopped();
        await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
        timing.sdpApplied();
        throwIfStopped();

        window.setTimeout(() => {
          if (cancelled || connectorSelected || connectedRef.current || cloudPeer !== pc) return;
          timing.finish('failed');
          pc.close();
          cloudPeer = undefined;
          cloudStarted = false;
          if (sessionUrlRef.current) {
            void fetchMediaSession(routeScope, sessionUrlRef.current, {
              method: 'DELETE',
              headers: streamTokenRef.current
                ? { 'x-veyviz-stream-token': streamTokenRef.current }
                : undefined,
            }).catch(() => undefined);
            sessionUrlRef.current = null;
          }
          startCloud();
        }, 6000);

        if (answerLocation) {
          const resolvedBase = new URL(whepUrls[urlIndex], window.location.origin);
          sessionUrlRef.current = new URL(answerLocation, resolvedBase).toString();
        }

        if (!statsPolling) {
          statsPolling = true;
          window.setTimeout(pollStats, 0);
        }
      } catch (error) {
        handleStartupError(error);
      }
    }

    const startCloud = () => {
      void startWhep().catch(handleStartupError);
    };
    const startRoutes = async () => {
      if (sdPlayback && agentId) {
        connectorTimer = setTimeout(() => {
          if (!connectorSelected) connectorController.abort();
        }, Math.max(0, connectorStartupDeadline - performance.now()));
      }
      if (sdPlayback && agentId) {
        if (!viewingLease || viewingLease.closed) return;
        const lease = await requestSdViewingLease(
          routeScope,
          'POST',
          undefined,
          {
            agentId,
            cameraId,
            surfaceId: 'live_grid',
            tabId: viewingLease.key,
            idempotencyKey: viewingLease.key,
          },
          startupSignal,
        );
        const leaseId = lease.data?.leaseId ?? lease.leaseId;
        if (!leaseId) throw new Error('SD demand lease missing');
        if (viewingLease.closed) {
          releaseSdViewingLease(routeScope, leaseId);
          return;
        }
        if (cancelled) return;
        leaseGrantedAt = performance.now();
        viewingLease.id = leaseId;
        demandRenewTimer = setTimeout(() => void renewDemand(), 10000);
      }
      if (!sdPlayback || !agentId) {
        startCloud();
        return;
      }
      if (RECENT_VIEWER_ROUTES.preferred(routeKey) === 'cloud') startCloud();
      else
        cloudTimer = setTimeout(
          startCloud,
          Math.max(0, (firstFrameAttempt?.startedAt ?? performance.now()) + 1500 - performance.now()),
        );
      const connectorTiming = playbackStartupTiming('connector', mediaAttemptStartedAt, leaseGrantedAt, mediaAttemptId);
      try {
        const credentials = await fetchMediaCredentials(connectorController.signal, routeScope);
        const iceServers = parseIceServers(credentials?.iceServers);
        if (!iceServers || cancelled || connectorController.signal.aborted)
          throw new Error('Connector credentials unavailable');
        const candidate = await openConnectorPeer({
          expectedScope: routeScope,
          agentId,
          cameraId,
          iceServers,
          signal: connectorController.signal,
          startupDeadline: connectorStartupDeadline,
          startupTiming: connectorTiming,
          onFailure: () => {
            if (connectorSelected && !cancelled) {
              cleanupPeer();
              setStatus('connecting');
              scheduleStartupReconnect();
            }
          },
        });
        if (cancelled) {
          candidate.close();
          return;
        }
        const observed = connectionMode('connector', await candidate.peer.getStats());
        if (cancelled || connectorController.signal.aborted) {
          candidate.close();
          return;
        }
        if (connectedRef.current && observed !== 'P2P · Direct') {
          connectorTiming.finish('superseded');
          candidate.close();
          return;
        }
        const video = videoRef.current;
        if (!video) {
          connectorTiming.finish('failed');
          candidate.close();
          return;
        }
        if (video.videoWidth && video.videoHeight && video.readyState >= 2) {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            canvas.getContext('2d')?.drawImage(video, 0, 0);
            setHandoverPoster(canvas.toDataURL('image/jpeg', 0.85));
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          } catch {
            connectorTiming.finish('failed');
            candidate.close();
            return;
          }
        }
        if (cancelled || connectorController.signal.aborted) {
          candidate.close();
          return;
        }
        handoverInProgress = true;
        const previous = pcRef.current;
        try {
          await presentConnectorFrame(
            video,
            candidate.stream,
            connectorController.signal,
            connectorStartupDeadline,
          );
        } catch {
          connectorTiming.finish(cancelled || connectorController.signal.aborted ? 'stopped' : 'failed');
          candidate.close();
          handoverInProgress = false;
          displayPendingCloudTrack?.();
          displayPendingCloudTrack = undefined;
          setHandoverPoster(null);
          if (!connectedRef.current && !cancelled) scheduleStartupReconnect();
          return;
        }
        if (cancelled || connectorController.signal.aborted) {
          candidate.close();
          setHandoverPoster(null);
          return;
        }
        connectorHandle = candidate;
        connectorTiming.displayed();
        connectorSelected = true;
        cloudTiming?.finish('superseded');
        displayPendingCloudTrack = undefined;
        clearTimeout(cloudTimer);
        cloudController.abort();
        handoverInProgress = false;
        mediaOrigin = 'connector';
        clearTimeout(connectorTimer);
        pcRef.current = candidate.peer;
        setHandoverPoster(null);
        setObservedMode(observed);
        markFirstUsableFrame('connector_decoded_frame');
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        if (cancelled) return;
        previous?.close();
        if (cloudPeer !== previous) cloudPeer?.close();
        cloudPeer = undefined;
        if (sessionUrlRef.current) {
          void fetchMediaSession(routeScope, sessionUrlRef.current, {
            method: 'DELETE',
            headers: streamTokenRef.current
              ? { 'x-veyviz-stream-token': streamTokenRef.current }
              : undefined,
          }).catch(() => undefined);
          sessionUrlRef.current = null;
        }
        if (viewingLease?.id) await demandRequest({ cloudActive: false });
        if (cancelled) return;
        await onCloudDemand?.(false);
        if (cancelled) return;
        if (!statsPolling) {
          statsPolling = true;
          void pollStats();
        }
      } catch {
        connectorTiming.finish(cancelled || connectorController.signal.aborted ? 'stopped' : 'failed');
        if (!cancelled && !connectorSelected && !cloudPeer) {
          clearTimeout(cloudTimer);
          startCloud();
        }
      }
    };
    void startRoutes().catch(handleStartupError);

    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      cancelled = true;
      activeRef.current = false;
      connectorController.abort();
      cloudController.abort();
      clearTimeout(cloudTimer);
      clearTimeout(connectorTimer);
      clearTimeout(demandRenewTimer);
      clearTimeout(targetTimer);
      startupAbortController.abort();
      stopFallbackTimer();
      stopStaleCheck();
      if (startupReconnectTimer) clearTimeout(startupReconnectTimer);
      cleanupPeer();
      if (sessionUrlRef.current) {
        fetchMediaSession(routeScope, sessionUrlRef.current, {
          method: 'DELETE',
          headers: streamTokenRef.current
            ? { 'x-veyviz-stream-token': streamTokenRef.current }
            : undefined,
        }).catch(() => {
          /* ignore close errors */
        });
        sessionUrlRef.current = null;
      }
      streamTokenRef.current = null;
    };
    const reset = () => {
      invalidateLiveNetwork();
      stop();
    };
    window.addEventListener(LIVE_MEDIA_RESET_EVENT, reset);
    window.addEventListener(AUTHENTICATED_SCOPE_CHANGED_EVENT, reset);
    return () => {
      window.removeEventListener(LIVE_MEDIA_RESET_EVENT, reset);
      window.removeEventListener(AUTHENTICATED_SCOPE_CHANGED_EVENT, reset);
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cameraId,
    agentId,
    effectiveStreamPathSuffix,
    whepUrl,
    skipHdControl,
    sdRetryNonce,
    hdRetryNonce,
    startupRetryNonce,
    demandActive,
    routeScope,
  ]);

  useEffect(() => {
    onPlaybackStateChange?.(status, reason ? { reason } : undefined);
  }, [onPlaybackStateChange, reason, status]);

  useEffect(() => {
    if (!demandActive || status !== 'connected') {
      return;
    }

    capturePoster();
    const interval = window.setInterval(capturePoster, STREAM_POSTER_CAPTURE_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [capturePoster, demandActive, status]);

  const isOk = status === 'connected';
  const isBad = status === 'failed' || status === 'fallback';
  const streamLabel = labelOverride || defaultStreamLabel(effectiveStreamPathSuffix);
  const displayReason = reason
    ? humanizePlaybackReason(reason, streamLabel, status, Boolean(skipHdControl))
    : '';
  const hasLiveMetrics = stats.framesDecoded > 0 || stats.bitrateKbps > 0 || stats.fps > 0;
  const posterSrc = lastPosterDataUrl ?? posterImageUrl;
  const statusText =
    status === 'connected'
      ? hasLiveMetrics
        ? `${stats.fps} fps | ${stats.bitrateKbps} kbps`
        : 'live'
      : status;

  return (
    <div
      className={cn('relative overflow-hidden bg-black', className)}
      data-testid="webrtc-player"
      data-stream-status={status}
      data-stream-suffix={effectiveStreamPathSuffix}
      data-stream-demand={demandActive ? 'active' : 'inactive'}
    >
      {posterSrc && !isOk ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={posterSrc}
          alt={t('latestVideoFrame')}
          className="absolute inset-0 h-full w-full object-contain"
        />
      ) : null}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={cn('h-full w-full rounded-xl bg-black', !isOk && posterSrc && 'opacity-0')}
        style={{ objectFit: 'contain' }}
        onLoadedData={capturePoster}
        onLoadedMetadata={() => {
          const v = videoRef.current;
          if (v && onVideoMeta) onVideoMeta(v.videoWidth, v.videoHeight);
        }}
        onPlaying={capturePoster}
        onTimeUpdate={capturePoster}
      />
      <ConnectionModeBadge
        mode={
          isOk
            ? observedMode
            : status === 'connecting' || status === 'idle'
              ? 'Connecting'
              : 'Connection mode unknown'
        }
      />
      {handoverPoster ? (
        // Canvas frame is a transient data URL used only during route handover.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={handoverPoster}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 h-full w-full object-contain"
        />
      ) : null}
      {STREAM_DEBUG_OVERLAYS ? (
        <div
          className={cn(
            'absolute bottom-2 left-2 flex items-center gap-1.5 rounded-md px-2 py-1 text-xs',
            isOk
              ? 'bg-black/50 text-emerald-300'
              : isBad
                ? 'bg-red-900/70 text-red-200'
                : 'bg-black/60 text-white',
          )}
        >
          <span
            className={cn(
              'inline-block h-1.5 w-1.5 rounded-full',
              isOk ? 'bg-emerald-400' : isBad ? 'bg-red-400' : 'animate-pulse bg-amber-400',
            )}
          />
          {streamLabel} {statusText}
          {displayReason && !isOk ? ` (${displayReason})` : ''}
        </div>
      ) : null}
      {!isOk && (
        <div
          className={cn(
            'absolute inset-0 flex items-center justify-center',
            isBad ? 'bg-black/40' : 'bg-black/15',
          )}
        >
          <div className="text-center text-white">
            <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            {startupSlow ? (
              <p role="status" className="mt-2 text-xs">
                {t('takingLongerThanExpected')}
              </p>
            ) : null}
            {isBad ? (
              <p className="mt-2 text-xs opacity-70">
                {displayReason ||
                  (skipHdControl ? 'Stream source offline' : 'Publisher disconnected')}
              </p>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useTranslations } from 'next-intl';

export type Stats = {
  bitrateKbps: number;
  fps: number;
  packetsLost: number;
  framesDecoded: number;
};
type VideoInboundStats = RTCInboundRtpStreamStats & { framesPerSecond?: number };
type PlaybackStreamPathSuffix = 'sd' | 'sd_h264' | 'hd_source' | 'hd_hevc';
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
const FALLBACK_S = Number(process.env.WEBRTC_FALLBACK_SECONDS || 8);
const HD_TTL_SEC_ENV = process.env.NEXT_PUBLIC_HD_TTL_SEC;
const HD_TTL_SEC = Number(HD_TTL_SEC_ENV || 120);
const WHEP_RETRY_MS = Number(process.env.NEXT_PUBLIC_WHEP_RETRY_MS || 6000);
const WHEP_RETRY_INTERVAL_MS = Number(process.env.NEXT_PUBLIC_WHEP_RETRY_INTERVAL_MS || 800);
const WHEP_START_DELAY_MS = Number(process.env.NEXT_PUBLIC_WHEP_START_DELAY_MS || 1200);
const DEFAULT_SD_WHEP_MAX_WAIT_MS = Math.max(WHEP_RETRY_MS, Math.min(10_000, HD_TTL_SEC * 1000));
const DEFAULT_HD_WHEP_MAX_WAIT_MS = Math.max(
  WHEP_RETRY_MS,
  Math.min(90_000, Math.max(30_000, Math.floor((HD_TTL_SEC * 1000) / 2))),
);
const SD_WHEP_MAX_WAIT_MS =
  Number(process.env.NEXT_PUBLIC_SD_WHEP_MAX_WAIT_MS || 0) ||
  Number(process.env.NEXT_PUBLIC_WHEP_MAX_WAIT_MS || 0) ||
  DEFAULT_SD_WHEP_MAX_WAIT_MS;
const SD_H264_WHEP_MAX_WAIT_MS =
  Number(process.env.NEXT_PUBLIC_SD_H264_WHEP_MAX_WAIT_MS || 0) || 3000;
const HD_WHEP_MAX_WAIT_MS =
  Number(process.env.NEXT_PUBLIC_HD_WHEP_MAX_WAIT_MS || 0) || DEFAULT_HD_WHEP_MAX_WAIT_MS;
const WHEP_CREDENTIALS_CACHE = new Map<string, Promise<MediaCredentials | null>>();
const FALLBACK_ICE_SERVERS: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302'] }];
const WHEP_LOOKUP_CACHE_TTL_MS = 2_000;
const WHEP_LOOKUP_CACHE = new Map<string, { value: string; expiresAt: number }>();
const FALLBACK_KEY_SUFFIX = 'anon';
const DEFAULT_STREAM_PATH_SUFFIX: PlaybackStreamPathSuffix = 'hd_hevc';
const EMPTY_STATS: Stats = { bitrateKbps: 0, fps: 0, packetsLost: 0, framesDecoded: 0 };
const STALE_STREAM_SECONDS = Math.max(
  1,
  Math.floor(Number(process.env.NEXT_PUBLIC_WEBRTC_STALE_SECONDS || 10)),
);
const SD_AUTO_RETRY_LIMIT = 1;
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
const STREAM_POSTER_CACHE_PREFIX = 'veyviz-live-poster:';

function posterCacheKey(agentId: string | undefined, cameraId: string, streamPathSuffix: string) {
  return `${STREAM_POSTER_CACHE_PREFIX}${encodeURIComponent(agentId?.trim() || 'unknown')}:${encodeURIComponent(
    cameraId,
  )}:${encodeURIComponent(streamPathSuffix)}`;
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
  agentId: string | undefined,
  cameraId: string,
  streamPathSuffix: string,
) {
  const preferred = readCachedPoster(posterCacheKey(agentId, cameraId, streamPathSuffix));
  if (preferred) return preferred;

  const fallbackSuffixes =
    streamPathSuffix === 'sd_h264'
      ? ['sd', 'hd_hevc']
      : streamPathSuffix === 'sd'
        ? ['sd_h264', 'hd_hevc']
        : ['sd', 'sd_h264'];
  for (const suffix of fallbackSuffixes) {
    const fallback = readCachedPoster(posterCacheKey(agentId, cameraId, suffix));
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
  agentId: string,
  cameraId: string,
  streamPathSuffix: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const key = `${agentId}:${cameraId}:${streamPathSuffix}:${FALLBACK_KEY_SUFFIX}`;
  const cached = WHEP_LOOKUP_CACHE.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  try {
    const res = await fetch('/web-api/live/cameras', {
      headers: {
        accept: 'application/json',
      },
      cache: 'no-store',
      signal,
    });
    if (!res.ok) {
      WHEP_LOOKUP_CACHE.delete(key);
      return null;
    }
    const payload = (await res.json()) as { data?: Array<Record<string, unknown>> };
    const items = Array.isArray(payload?.data) ? payload.data : [];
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

async function fetchMediaCredentials(): Promise<MediaCredentials | null> {
  const key = FALLBACK_KEY_SUFFIX;
  const existing = WHEP_CREDENTIALS_CACHE.get(key);
  if (existing) return existing;

  const request = (async () => {
    const res = await fetch('/web-api/live/credentials', {
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { iceServers?: unknown };
    return {
      iceServers: payload?.iceServers,
    };
  })().catch(() => null);

  WHEP_CREDENTIALS_CACHE.set(key, request);
  return request;
}

async function fetchStreamToken(
  agentId: string,
  cameraId: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const url = new URL('/web-api/live/stream-token', window.location.origin);
  url.searchParams.set('agentId', agentId);
  url.searchParams.set('cameraId', cameraId);
  const res = await fetch(url.toString(), {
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

function parseIceServers(iceServers: unknown): RTCIceServer[] {
  if (!Array.isArray(iceServers)) {
    return FALLBACK_ICE_SERVERS;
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

  return normalized.length ? normalized : FALLBACK_ICE_SERVERS;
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

function humanizePlaybackReason(
  reason: string,
  streamLabel: string,
  status: 'idle' | 'connecting' | 'connected' | 'failed' | 'fallback',
  skipHdControl: boolean,
) {
  const normalized = reason.trim().toLowerCase();
  if (!normalized) return '';
  if (normalized === 'waiting_for_hd_stream') return 'Preparing HD stream';
  if (normalized === 'waiting_for_sd_h264_stream') return 'Preparing compatible stream';
  if (normalized === 'hd_path_unavailable') return 'HD stream is not ready yet';
  if (normalized === 'missing_stream_token') return 'Secure playback is starting';
  if (normalized === 'missing_agent_or_camera') return 'Camera details are still loading';
  if (normalized === 'hd_auto_retry') return 'Reconnecting HD stream';
  if (normalized === 'sd_auto_retry') return 'Reconnecting SD stream';
  if (normalized === 'stale_stream') return `${streamLabel} stream stopped responding`;
  if (normalized === 'timeout') {
    return streamLabel === 'HD' ? 'HD stream took too long to start' : 'Playback timed out';
  }
  if (normalized.startsWith('hd_control_403') || normalized.startsWith('hd_control_401')) {
    return `${streamLabel} access is not available`;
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
    return status === 'connecting' || status === 'fallback'
      ? `${streamLabel} stream is still starting`
      : 'Playback is reconnecting';
  }
  if (skipHdControl) return 'Retrying secure playback';
  if (status === 'fallback') return 'Switching back to SD';
  if (status === 'connecting') return `${streamLabel} stream is starting`;
  return `${streamLabel} stream is temporarily unavailable`;
}

function buildProxyWhepUrls(
  agentId: string,
  cameraId: string,
  streamPathSuffix: PlaybackStreamPathSuffix,
) {
  const cleanAgent = agentId.trim();
  const cleanCamera = cameraId.trim();
  const path = `agents/${encodeURIComponent(cleanAgent)}/${encodeURIComponent(cleanCamera)}/${encodeURIComponent(streamPathSuffix)}`;
  const base = WHEP_PROXY_BASE.replace(/\/$/, '');
  return [`${base}/${path}/whep`, `${base}/${path}`];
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

function resolveProxyWhepUrls(
  agentId: string,
  cameraId: string,
  streamPathSuffix: PlaybackStreamPathSuffix,
  whepUrl?: string,
) {
  if (whepUrl?.trim()) {
    const fromProvided = buildProxyWhepUrlsFromProvided(whepUrl);
    if (fromProvided.length) {
      return fromProvided;
    }
  }
  return buildProxyWhepUrls(agentId, cameraId, streamPathSuffix);
}

function hasDecodedFrameProof(stats: Stats) {
  return stats.framesDecoded > 0 || stats.fps > 0;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableWhepStatus(status: number) {
  return ![400, 401, 403].includes(status);
}

function whepMaxWaitMsFor(streamPathSuffix: PlaybackStreamPathSuffix) {
  if (streamPathSuffix === 'sd_h264') return SD_H264_WHEP_MAX_WAIT_MS;
  if (streamPathSuffix === 'sd') return SD_WHEP_MAX_WAIT_MS;
  return HD_WHEP_MAX_WAIT_MS;
}

async function waitForAdvertisedWhepUrl(
  agentId: string,
  cameraId: string,
  streamPathSuffix: PlaybackStreamPathSuffix,
  deadline: number,
  signal?: AbortSignal,
  onPending?: () => Promise<void> | void,
) {
  while (Date.now() < deadline && !signal?.aborted) {
    const advertised = await fetchCameraWhepUrl(agentId, cameraId, streamPathSuffix, signal);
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

export default function WebRTCPlayer({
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
  maxWaitMs,
  startupFailureGraceMs,
  onStats,
  onPlaybackStateChange,
  demandActive = true,
  posterImageUrl,
}: Props) {
  const t = useTranslations('live.media');
  const effectiveStreamPathSuffix = normalizeStreamPathSuffix(streamPathSuffix);
  const effectivePosterCacheKey = posterCacheKey(agentId, cameraId, effectiveStreamPathSuffix);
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
  const streamIdentityRef = useRef('');
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [sdRetryNonce, setSdRetryNonce] = useState(0);
  const [hdRetryNonce, setHdRetryNonce] = useState(0);
  const [status, setStatus] = useState<'idle' | 'connecting' | 'connected' | 'failed' | 'fallback'>(
    'idle',
  );
  const [reason, setReason] = useState<string>('');
  const [lastPosterDataUrl, setLastPosterDataUrl] = useState<string | null>(() =>
    readBestCachedPoster(agentId, cameraId, effectiveStreamPathSuffix),
  );

  useEffect(() => {
    setLastPosterDataUrl(readBestCachedPoster(agentId, cameraId, effectiveStreamPathSuffix));
  }, [agentId, cameraId, effectivePosterCacheKey, effectiveStreamPathSuffix]);

  // The connection effect intentionally owns one selected media target lifecycle.
  // Callback props are read at startup time so parent re-renders do not tear down active WHEP.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!onFrameCaptureReady) return;

    const capture = async (): Promise<CapturedVideoFrame | null> => {
      const video = videoRef.current;
      if (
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
    if (!demandActive) {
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

  useEffect(() => {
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
    const whepMaxWaitMs = Math.max(0, maxWaitMs ?? whepMaxWaitMsFor(effectiveStreamPathSuffix));
    const whepStartupDelayMs = effectiveStreamPathSuffix === 'sd_h264' ? 0 : WHEP_START_DELAY_MS;
    const startupGraceMs = Math.max(0, startupFailureGraceMs ?? 0);
    if (streamIdentityRef.current !== streamIdentity) {
      streamIdentityRef.current = streamIdentity;
      sdAutoRetryCountRef.current = 0;
      hdAutoRetryCountRef.current = 0;
    }
    statsRef.current = EMPTY_STATS;
    setStats(EMPTY_STATS);
    setStatus('idle');
    setReason('');

    function cleanupPeer() {
      try {
        pcRef.current?.close();
      } catch {
        /* ignore close errors */
      }
      pcRef.current = null;
      connectedRef.current = false;
    }

    function stopFallbackTimer() {
      if (fallbackTimerRef.current) {
        clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    }

    function throwIfStopped() {
      if (cancelled || startupSignal.aborted) {
        throw new DOMException('Playback startup aborted', 'AbortError');
      }
    }

    function handleStartupError(error: unknown) {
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
    }

    if (!demandActive) {
      onConnected?.(false, { reason: 'inactive' });
      return () => {
        cancelled = true;
        startupAbortController.abort();
        stopFallbackTimer();
        cleanupPeer();
      };
    }

    function startFallbackTimer() {
      stopFallbackTimer();
      const baseTimeoutMs = FALLBACK_S * 1000;
      const whepBudgetMs = whepStartupDelayMs + whepMaxWaitMs + 2000;
      const timeoutMs = Math.max(baseTimeoutMs, whepBudgetMs + startupGraceMs);
      fallbackTimerRef.current = setTimeout(() => {
        if (status !== 'connected') {
          setStatus('fallback');
          setReason(reason || 'timeout');
          onConnected?.(false, { reason: 'timeout' });
          onFallback?.({ reason: 'timeout' });
          cleanupPeer();
        }
      }, timeoutMs);
    }

    const pollStats = async () => {
      if (!pcRef.current) return;
      try {
        const stats = await pcRef.current.getStats();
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
        /* ignore stats errors */
      }
      if (!cancelled && status !== 'failed' && status !== 'fallback') {
        window.setTimeout(pollStats, 1000);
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
            setReason('stale_stream');
            onConnected?.(false, { reason: 'stale_stream' });
            onFallback?.({ reason: 'stale_stream', stats: currentStats });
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
      if (!agentId?.trim() || !cameraId?.trim()) {
        setStatus('failed');
        setReason('missing_agent_or_camera');
        return;
      }
      const credentials = await fetchMediaCredentials();
      throwIfStopped();
      const iceServers = parseIceServers(credentials?.iceServers);
      setStatus('connecting');
      setReason('');
      startFallbackTimer();
      await sleep(whepStartupDelayMs);
      throwIfStopped();

      const lookupDeadline = Date.now() + whepMaxWaitMs;
      let whepUrls: string[] = [];

      if (!whepUrls.length && effectiveStreamPathSuffix === 'sd') {
        const fallbackWhep = await fetchCameraWhepUrl(
          agentId,
          cameraId,
          effectiveStreamPathSuffix,
          startupSignal,
        );
        throwIfStopped();
        if (fallbackWhep) {
          whepUrls = buildProxyWhepUrlsFromProvided(fallbackWhep);
        }
        if (!whepUrls.length) {
          whepUrls = buildProxyWhepUrls(agentId, cameraId, effectiveStreamPathSuffix);
        }
      }

      if (!whepUrls.length && effectiveStreamPathSuffix === 'sd_h264') {
        setReason('waiting_for_sd_h264_stream');
        const advertisedWhep = await waitForAdvertisedWhepUrl(
          agentId,
          cameraId,
          effectiveStreamPathSuffix,
          lookupDeadline,
          startupSignal,
        );
        throwIfStopped();
        if (advertisedWhep) {
          whepUrls = buildProxyWhepUrlsFromProvided(advertisedWhep);
        }
        if (!whepUrls.length && whepUrl?.trim()) {
          whepUrls = resolveProxyWhepUrls(agentId, cameraId, effectiveStreamPathSuffix, whepUrl);
        }
        if (!whepUrls.length) {
          whepUrls = buildProxyWhepUrls(agentId, cameraId, effectiveStreamPathSuffix);
        }
      }

      if (effectiveStreamPathSuffix === DEFAULT_STREAM_PATH_SUFFIX) {
        setReason('waiting_for_hd_stream');
        const advertisedWhep = await waitForAdvertisedWhepUrl(
          agentId,
          cameraId,
          effectiveStreamPathSuffix,
          lookupDeadline,
          startupSignal,
        );
        throwIfStopped();
        if (advertisedWhep) {
          whepUrls = buildProxyWhepUrlsFromProvided(advertisedWhep);
        }
        if (!whepUrls.length && whepUrl?.trim()) {
          whepUrls = resolveProxyWhepUrls(agentId, cameraId, effectiveStreamPathSuffix, whepUrl);
        }
      } else if (whepUrl?.trim()) {
        whepUrls = resolveProxyWhepUrls(agentId, cameraId, effectiveStreamPathSuffix, whepUrl);
      }

      if (!whepUrls.length) {
        setStatus('failed');
        setReason(
          effectiveStreamPathSuffix === DEFAULT_STREAM_PATH_SUFFIX
            ? 'hd_path_unavailable'
            : 'missing_whep_base',
        );
        onConnected?.(false, {
          reason:
            effectiveStreamPathSuffix === DEFAULT_STREAM_PATH_SUFFIX
              ? 'hd_path_unavailable'
              : 'missing_whep_base',
        });
        onFallback?.({
          reason:
            effectiveStreamPathSuffix === DEFAULT_STREAM_PATH_SUFFIX
              ? 'hd_path_unavailable'
              : 'missing_whep_base',
        });
        return;
      }

      const streamToken = await fetchStreamToken(agentId, cameraId, startupSignal);
      throwIfStopped();
      if (!streamToken) {
        setStatus('failed');
        setReason('missing_stream_token');
        return;
      }
      streamTokenRef.current = streamToken;

      try {
        const pc = new RTCPeerConnection({ iceServers });
        pcRef.current = pc;

        pc.addTransceiver('video', { direction: 'recvonly' });
        pc.ontrack = (ev) => {
          const [stream] = ev.streams;
          if (videoRef.current && stream) {
            videoRef.current.srcObject = stream;
            videoRef.current.play().catch(() => {
              /* ignore autoplay errors */
            });
          }
        };

        pc.oniceconnectionstatechange = () => {
          const st = pc.iceConnectionState;
          if (st === 'connected' || st === 'completed') {
            setStatus('connected');
            connectedRef.current = true;
            stopFallbackTimer();
            startStaleCheck();
            onConnected?.(true, { state: st });
          } else if (st === 'failed' || st === 'disconnected') {
            setReason(`ice ${st}`);
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed') {
            setReason('pc failed');
          }
        };

        const offer = await pc.createOffer({ offerToReceiveVideo: true });
        await pc.setLocalDescription(offer);
        await waitForIceGatheringComplete(pc, 5000);
        throwIfStopped();

        const sdp = pc.localDescription?.sdp || offer.sdp || '';
        let answerSdp = '';
        let answerLocation = '';
        let urlIndex = 0;
        const postDeadline =
          effectiveStreamPathSuffix === 'sd_h264' ? lookupDeadline : Date.now() + whepMaxWaitMs;
        while (true) {
          throwIfStopped();
          const whepUrl = whepUrls[urlIndex];
          let res: Response;
          try {
            res = await fetch(whepUrl, {
              method: 'POST',
              headers: {
                'content-type': 'application/sdp',
                accept: 'application/sdp',
                'x-veyviz-stream-token': streamToken,
              },
              body: sdp,
              signal: startupSignal,
            });
          } catch (error) {
            if (isAbortError(error)) {
              throw error;
            }
            const message =
              error instanceof Error && error.message.trim()
                ? error.message.trim()
                : 'whep_fetch_error';
            if (Date.now() < postDeadline) {
              setReason(message);
              await sleep(WHEP_RETRY_INTERVAL_MS);
              throwIfStopped();
              continue;
            }
            throw error;
          }
          const responseText = await res.text().catch(() => '');
          throwIfStopped();
          const status = res.status;
          const hasSdpAnswer = responseText.trimStart().startsWith('v=');
          if (res.ok && hasSdpAnswer) {
            answerSdp = responseText;
            answerLocation = res.headers.get('location') || res.headers.get('Location') || '';
            break;
          }

          const canRetry =
            status === 204 || (res.ok && !hasSdpAnswer) || isRetryableWhepStatus(status);
          const reasonText =
            responseText ||
            (res.ok && !hasSdpAnswer ? `whep_empty_answer_${status}` : `whep_wait_${status}`);
          urlIndex = (urlIndex + 1) % whepUrls.length;
          if (canRetry && Date.now() < postDeadline) {
            setReason(reasonText);
            await sleep(WHEP_RETRY_INTERVAL_MS);
            throwIfStopped();
            continue;
          }
          throw new Error(responseText || `whep_failed_${status}`);
        }
        throwIfStopped();
        await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
        throwIfStopped();

        if (answerLocation) {
          const resolvedBase = new URL(whepUrls[urlIndex], window.location.origin);
          sessionUrlRef.current = new URL(answerLocation, resolvedBase).toString();
        }

        window.setTimeout(pollStats, 1000);
      } catch (error) {
        handleStartupError(error);
      }
    }

    void startWhep().catch(handleStartupError);

    return () => {
      cancelled = true;
      startupAbortController.abort();
      stopFallbackTimer();
      stopStaleCheck();
      cleanupPeer();
      if (sessionUrlRef.current) {
        fetch(sessionUrlRef.current, {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    cameraId,
    agentId,
    effectiveStreamPathSuffix,
    whepUrl,
    skipHdControl,
    sdRetryNonce,
    hdRetryNonce,
    demandActive,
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
      {STREAM_DEBUG_OVERLAYS ? (
        <div
          className={cn(
            'absolute left-2 top-2 flex items-center gap-1.5 rounded-md px-2 py-1 text-xs',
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
            {STREAM_DEBUG_OVERLAYS && isBad ? (
              <p className="mt-2 text-xs opacity-70">
                {displayReason ||
                  (skipHdControl ? 'Retrying secure playback' : 'Attempting fallback to SD')}
              </p>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

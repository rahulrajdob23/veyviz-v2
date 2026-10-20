'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import type { CapturedVideoFrame } from '@/components/webrtc/WebRTCPlayer';
import ConnectionModeBadge from '@/components/webrtc/ConnectionModeBadge';
import { cn } from '@/lib/utils';
import { resolveWebSocketUrl } from '@/lib/ws-url';
import { fetchWsTicket } from '@/lib/ws-ticket';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import type { EffectiveAccessSummary } from '@/lib/access-control';
import { buildEffectiveAccessScope } from '@/components/providers/effective-access-cache';
import {
  buildSdMqttJpegQueryParams,
  estimateMqttJpegFps,
  formatSdPreviewStatusLabel,
  isMqttJpegFrameStale,
} from './sd-preview-status';
import { useTranslations } from 'next-intl';

type Props = {
  cameraId: string;
  agentId?: string;
  className?: string;
  fallbackImageUrl?: string;
  fallbackSurface?: string;
  fallbackPriority?: string;
  fallbackTargetFps?: number;
  onStatus?(s: { connected: boolean; fps: number; stale: boolean }): void;
  onFrameCaptureReady?(capture: (() => Promise<CapturedVideoFrame | null>) | null): void;
  showStatusOverlay?: boolean;
  streamVariant?: CapturedVideoFrame['streamVariant'];
  demandActive?: boolean;
  admissionFailurePresentation?: 'standalone' | 'fallback';
};

const WS_BASE = resolveWebSocketUrl(process.env.NEXT_PUBLIC_SD_WS_BASE, '/');
const STREAM_DEBUG_OVERLAYS = process.env.NEXT_PUBLIC_STREAM_DEBUG_OVERLAYS === 'true';
const REJECT_LOW_INFORMATION_JPEGS =
  process.env.NEXT_PUBLIC_STREAM_REJECT_LOW_INFO_JPEG !== 'false';
const MIN_JPEG_LUMA_STDEV = Math.max(
  0,
  Number(process.env.NEXT_PUBLIC_STREAM_MIN_JPEG_LUMA_STDEV || 3.5),
);
const LAST_FRAME_CACHE_LIMIT = 100;
const lastSdFrames = new Map<string, { blob: Blob; at: number }>();

function frameCacheKey(agentId: string | undefined, cameraId: string) {
  return `${agentId?.trim() || 'unknown'}:${cameraId.trim()}`;
}

function rememberLastFrame(key: string, blob: Blob) {
  lastSdFrames.delete(key);
  lastSdFrames.set(key, { blob, at: Date.now() });
  while (lastSdFrames.size > LAST_FRAME_CACHE_LIMIT) {
    const oldest = lastSdFrames.keys().next().value as string | undefined;
    if (!oldest) break;
    lastSdFrames.delete(oldest);
  }
}

type FrameQualityDecision =
  | { ok: true }
  | { ok: false; reason: 'blank_frame' | 'low_information_frame' | 'decode_error' };

function inspectJpegFrameQuality(bitmap: ImageBitmap): FrameQualityDecision {
  if (!REJECT_LOW_INFORMATION_JPEGS) {
    return { ok: true };
  }
  if (bitmap.width <= 0 || bitmap.height <= 0) {
    return { ok: false, reason: 'decode_error' };
  }

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = Math.min(24, bitmap.width);
  sampleCanvas.height = Math.min(24, bitmap.height);
  const sampleContext = sampleCanvas.getContext('2d', {
    willReadFrequently: true,
  });
  if (!sampleContext) {
    return { ok: true };
  }
  sampleContext.drawImage(bitmap, 0, 0, sampleCanvas.width, sampleCanvas.height);
  const data = sampleContext.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height).data;
  const samples = data.length / 4;
  if (samples <= 0) {
    return { ok: false, reason: 'decode_error' };
  }

  let sum = 0;
  let sumSq = 0;
  let min = 255;
  let max = 0;
  for (let index = 0; index < data.length; index += 4) {
    const luma = 0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2];
    sum += luma;
    sumSq += luma * luma;
    min = Math.min(min, luma);
    max = Math.max(max, luma);
  }

  const mean = sum / samples;
  const variance = Math.max(0, sumSq / samples - mean * mean);
  const stdev = Math.sqrt(variance);
  if ((mean < 2 || mean > 253) && stdev < 1) {
    return { ok: false, reason: 'blank_frame' };
  }
  if (stdev < MIN_JPEG_LUMA_STDEV && max - min < MIN_JPEG_LUMA_STDEV * 3) {
    return { ok: false, reason: 'low_information_frame' };
  }
  return { ok: true };
}

function logRejectedFrame(
  reason: Extract<FrameQualityDecision, { ok: false }>['reason'],
  agentId: string,
  cameraId: string,
) {
  if (!STREAM_DEBUG_OVERLAYS) {
    return;
  }
  // Debug-only signal for operators; normal users should never see frame quality labels.
  console.debug('[sd-preview] rejected jpeg frame', { reason, agentId, cameraId });
}

export default function SDPreviewCanvas({
  cameraId,
  agentId,
  className,
  fallbackImageUrl,
  fallbackSurface = 'live_grid',
  fallbackPriority = 'visible',
  fallbackTargetFps = 1,
  onStatus,
  onFrameCaptureReady,
  showStatusOverlay = true,
  streamVariant = 'sd',
  demandActive = true,
  admissionFailurePresentation = 'standalone',
}: Props) {
  const t = useTranslations('live.media');
  const { access, loading: accessLoading } = useEffectiveAccess();
  const { data: session, status: sessionStatus } = useSession();
  const actorScope = session?.tenant ? `${session.subject ?? ''}|${buildEffectiveAccessScope(session)}` : '';
  const [admission, setAdmission] = useState<'checking' | 'allowed' | 'denied' | 'unavailable'>('checking');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [, setConnected] = useState(false);
  const [, setFps] = useState(0);
  const [stale, setStale] = useState(true);
  const [hasFrame, setHasFrame] = useState(false);
  const [lastFrameAgeSeconds, setLastFrameAgeSeconds] = useState(0);

  const lastTsRef = useRef<number>(0);
  const lastFrameAtRef = useRef<number>(0);
  const connectedRef = useRef<boolean>(false);
  const fpsRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const hasFrameRef = useRef(false);
  const frameGenerationRef = useRef(0);

  useEffect(() => {
    if (!onFrameCaptureReady) return;

    const capture = async (): Promise<CapturedVideoFrame | null> => {
      const canvas = canvasRef.current;
      if (!canvas || canvas.width <= 0 || canvas.height <= 0 || !hasFrameRef.current) {
        return null;
      }
      const dataUrl = canvas.toDataURL('image/png');
      const [, imageBase64 = ''] = dataUrl.split(',');
      if (!imageBase64) return null;
      return {
        streamVariant,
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
  }, [onFrameCaptureReady, streamVariant]);

  useEffect(() => {
    let stop = false;
    let retry = 1000;
    let connectAttempt = 0;
    let admitted = false;
    const admissionAbort = new AbortController();
    const normalizedAgentId = agentId?.trim() || '';
    const normalizedCameraId = cameraId.trim();
    const key = `${actorScope}:${frameCacheKey(normalizedAgentId, normalizedCameraId)}`;

    const resetFrame = () => {
      frameGenerationRef.current += 1;
      admitted = false;
      hasFrameRef.current = false;
      connectedRef.current = false;
      fpsRef.current = 0;
      lastTsRef.current = 0;
      lastFrameAtRef.current = 0;
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
      setHasFrame(false);
      setConnected(false);
      setFps(0);
      setStale(true);
      setLastFrameAgeSeconds(0);
    };
    const isCurrentFrame = (generation: number) =>
      !stop && admitted && generation === frameGenerationRef.current;
    const cleanup = () => {
      stop = true;
      admitted = false;
      frameGenerationRef.current += 1;
      hasFrameRef.current = false;
      admissionAbort.abort();
      connectAttempt += 1;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      wsRef.current?.close();
      wsRef.current = null;
    };
    resetFrame();

    if (!normalizedAgentId || !normalizedCameraId) {
      setConnected(false);
      connectedRef.current = false;
      setStale(true);
      setHasFrame(false);
      hasFrameRef.current = false;
      setLastFrameAgeSeconds(0);
      onStatus?.({ connected: false, fps: 0, stale: true });
      return cleanup;
    }

    const drawBlob = async (
      blob: Blob,
      frameTimeMs = Date.now(),
      options?: { trusted?: boolean },
    ) => {
      const generation = frameGenerationRef.current;
      if (!isCurrentFrame(generation)) return false;
      const imgBitmap = await createImageBitmap(blob);
      if (!isCurrentFrame(generation)) {
        imgBitmap.close();
        return false;
      }
      if (!options?.trusted) {
        const quality = inspectJpegFrameQuality(imgBitmap);
        if (!quality.ok) {
          imgBitmap.close();
          logRejectedFrame(quality.reason, normalizedAgentId, normalizedCameraId);
          return false;
        }
      }
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!ctx) {
        imgBitmap.close();
        return false;
      }
      const { width, height } = imgBitmap;
      if (!isCurrentFrame(generation) || canvasRef.current !== canvas) {
        imgBitmap.close();
        return false;
      }
      if (canvas!.width !== width || canvas!.height !== height) {
        canvas!.width = width;
        canvas!.height = height;
      }
      ctx.drawImage(imgBitmap, 0, 0);
      imgBitmap.close();
      if (!isCurrentFrame(generation)) return false;
      hasFrameRef.current = true;
      setHasFrame(true);

      const now = performance.now();
      const frameAgeMs = Math.max(0, Date.now() - frameTimeMs);
      lastFrameAtRef.current = now - frameAgeMs;
      setLastFrameAgeSeconds(Math.max(0, Math.floor(frameAgeMs / 1000)));
      const staleNow = isMqttJpegFrameStale(now, lastFrameAtRef.current);
      setStale(staleNow);
      onStatus?.({ connected: connectedRef.current, fps: fpsRef.current, stale: staleNow });
      return true;
    };

    if (!demandActive || accessLoading || sessionStatus !== 'authenticated' || !actorScope || !access) {
      if (demandActive && !accessLoading && sessionStatus !== 'loading') setAdmission('unavailable');
      setConnected(false);
      connectedRef.current = false;
      onStatus?.({ connected: false, fps: 0, stale: !hasFrameRef.current });
      return cleanup;
    }

    const admittedAccess = access;

    function connect() {
      if (stop) return;
      resetFrame();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      const attempt = ++connectAttempt;
      const params = buildSdMqttJpegQueryParams({
        cameraId: normalizedCameraId,
        agentId: normalizedAgentId,
        surface: fallbackSurface,
        priority: fallbackPriority,
        targetFps: fallbackTargetFps,
      });
      void (async () => {
        setAdmission('checking');
        try {
          const response = await fetch(`/web-api/iam/me?cameraId=${encodeURIComponent(normalizedCameraId)}`, {
            cache: 'no-store', signal: admissionAbort.signal,
          });
          if (!response.ok) throw new Error('SD preview admission unavailable');
          const summary = await response.json() as EffectiveAccessSummary;
          if (stop || attempt !== connectAttempt) return;
          const capability = summary.runtimeCapabilities?.sdTicket;
          if (
            capability?.cameraId !== normalizedCameraId || typeof capability.allowed !== 'boolean' ||
            summary.principalType !== admittedAccess.principalType ||
            !Array.isArray(summary.principalIds) ||
            [...summary.principalIds].sort().join('|') !== [...admittedAccess.principalIds].sort().join('|')
          ) throw new Error('SD preview admission does not match the current actor and camera');
          if (!capability.allowed) {
            setAdmission('denied');
            onStatus?.({ connected: false, fps: 0, stale: true });
            return;
          }
          admitted = true;
          setAdmission('allowed');
          const cached = lastSdFrames.get(key);
          if (cached) void drawBlob(cached.blob, cached.at, { trusted: true }).catch(() => undefined);
        } catch {
          if (!stop) {
            setAdmission('unavailable');
            onStatus?.({ connected: false, fps: 0, stale: true });
          }
          return;
        }
        if (stop || attempt !== connectAttempt) return;
        const url = `${WS_BASE}/ws/sd?${params.toString()}`;
        const ticket = await fetchWsTicket('sd', {
          agentId: normalizedAgentId,
          cameraId: normalizedCameraId,
        });
        if (stop || attempt !== connectAttempt) {
          return;
        }
        if (!ticket) {
          if (!stop) {
            setTimeout(connect, retry + Math.floor(Math.random() * 500));
            retry = Math.min(retry * 1.7, 30_000);
          }
          return;
        }

        const ws = new WebSocket(url, [`ticket.${ticket}`]);
        ws.binaryType = 'blob';
        wsRef.current = ws;

        ws.onopen = () => {
          if (stop || wsRef.current !== ws) return;
          retry = 1000;
          setConnected(true);
          connectedRef.current = true;
          onStatus?.({ connected: true, fps: 0, stale: true });
        };
        ws.onclose = () => {
          if (stop || wsRef.current !== ws) return;
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          setConnected(false);
          connectedRef.current = false;
          onStatus?.({ connected: false, fps: 0, stale: true });
          if (!stop) {
            setTimeout(connect, retry + Math.floor(Math.random() * 500));
            retry = Math.min(retry * 1.7, 30_000);
          }
        };
        ws.onmessage = async (ev) => {
          if (stop || wsRef.current !== ws) return;
          try {
            const generation = frameGenerationRef.current;
            const blob = ev.data as Blob;
            const drawn = await drawBlob(blob);
            if (!isCurrentFrame(generation) || wsRef.current !== ws) return;
            if (!drawn) {
              onStatus?.({
                connected: true,
                fps: fpsRef.current,
                stale: !hasFrameRef.current,
              });
              return;
            }
            rememberLastFrame(key, blob);

            const now = performance.now();
            lastFrameAtRef.current = now;
            if (lastTsRef.current > 0) {
              const calc = estimateMqttJpegFps(lastTsRef.current, now);
              setFps(calc);
              fpsRef.current = calc;
            }
            lastTsRef.current = now;
            setStale(false);
            onStatus?.({ connected: true, fps: fpsRef.current, stale: false });
          } catch {
            // Keep the previous frame visible when a sparse or malformed JPEG arrives.
          }
        };

        const loop = () => {
          if (stop || !admitted || wsRef.current !== ws) return;
          const now = performance.now();
          const staleNow = isMqttJpegFrameStale(now, lastFrameAtRef.current);
          const ageSeconds =
            lastFrameAtRef.current > 0
              ? Math.max(0, Math.floor((now - lastFrameAtRef.current) / 1000))
              : 0;
          setLastFrameAgeSeconds((current) => (current === ageSeconds ? current : ageSeconds));
          setStale(staleNow);
          onStatus?.({
            connected: connectedRef.current,
            fps: fpsRef.current,
            stale: staleNow,
          });
          rafRef.current = requestAnimationFrame(loop);
        };
        rafRef.current = requestAnimationFrame(loop);
      })();
    }
    connect();
    return cleanup;
  }, [cameraId, agentId, demandActive, accessLoading, access, sessionStatus, actorScope, fallbackPriority, fallbackSurface, fallbackTargetFps]); // eslint-disable-line react-hooks/exhaustive-deps

  const isOk = hasFrame && !stale;
  const isBad = hasFrame && stale;
  const statusLabel = formatSdPreviewStatusLabel({
    mode: 'jpeg_fallback',
    hasFrame,
    stale,
    frameAgeMs: lastFrameAgeSeconds * 1000,
  });

  return (
    <div
      className={cn('relative overflow-hidden bg-black', className)}
      data-testid="sd-jpeg-player"
      data-sd-jpeg-status={hasFrame ? (stale ? 'stale' : 'fresh') : 'empty'}
      data-stream-demand={demandActive ? 'active' : 'inactive'}
      data-sd-admission={admission}
    >
      {fallbackImageUrl && !hasFrame ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={fallbackImageUrl}
          alt={t('latestSdFrame')}
          className="absolute inset-0 h-full w-full object-contain"
        />
      ) : null}
      <canvas
        key={`${actorScope}:${agentId ?? ''}:${cameraId}`}
        ref={canvasRef}
        className={cn(
          'h-full w-full rounded-lg',
          hasFrame ? 'bg-black' : fallbackImageUrl ? 'opacity-0' : 'bg-black',
        )}
      />
      {demandActive && (admission === 'denied' || admission === 'unavailable') ? (
        <div role="status" className="absolute inset-0 flex items-center justify-center bg-black text-sm font-medium text-white">
          {t(admissionFailurePresentation === 'fallback'
            ? 'previewFallbackUnavailable'
            : admission === 'denied' ? 'previewAccessDenied' : 'previewAccessUnavailable')}
        </div>
      ) : !hasFrame && !fallbackImageUrl ? (
        <div className="absolute inset-0 flex items-center justify-center bg-black text-sm font-medium text-white">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-white/30 border-t-white" />
        </div>
      ) : null}
      {admission !== 'denied' && admission !== 'unavailable' ? (
        <ConnectionModeBadge mode={hasFrame ? 'Preview fallback' : 'Connecting'} />
      ) : null}
      {showStatusOverlay && STREAM_DEBUG_OVERLAYS ? (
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
          {statusLabel}
        </div>
      ) : null}
    </div>
  );
}

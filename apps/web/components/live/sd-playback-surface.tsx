'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import SDPreviewCanvas from '@/components/SDPreviewCanvas';
import WebRTCPlayer from '@/components/webrtc/WebRTCPlayer';
import { useSdH264Lease } from '@/hooks/use-sd-h264-lease';
import type { CapturedVideoFrame, WebRTCPlaybackState } from '@/components/webrtc/WebRTCPlayer';
import type { Stats } from '@/components/webrtc/WebRTCPlayer';
import {
  resolveSdCameraId,
  sdCodecRequiresBrowserProbe,
  shouldKeepSdH264LeaseForPlayback,
  type SdPlaybackCameraLike,
} from '@/components/live/sd-playback-utils';

export type SdFallbackSurface =
  | 'live_grid'
  | 'fullscreen'
  | 'dashboard'
  | 'dashboard_eye'
  | 'camera_detail'
  | 'inventory'
  | 'analytics'
  | 'drawing'
  | 'topology'
  | 'lnpr';
export type SdFallbackPriority = 'focused' | 'visible' | 'background';

type Props = {
  camera?: SdPlaybackCameraLike | null;
  cameraId?: string;
  agentId?: string;
  whepUrl?: string;
  className?: string;
  labelOverride?: string;
  preferMqttJpeg?: boolean;
  fallbackSurface?: SdFallbackSurface;
  fallbackPriority?: SdFallbackPriority;
  fallbackTargetFps?: number;
  showStatusOverlay?: boolean;
  demandActive?: boolean;
  onConnected?(ok: boolean, info?: Record<string, unknown>): void;
  onVideoMeta?(width: number, height: number): void;
  onFrameCaptureReady?(capture: (() => Promise<CapturedVideoFrame | null>) | null): void;
  onStats?(stats: Stats): void;
  onPlaybackStateChange?(state: WebRTCPlaybackState, info?: Record<string, unknown>): void;
};

const WHEP_RECOVERY_INITIAL_DELAY_MS = Math.max(
  0,
  Number(process.env.NEXT_PUBLIC_WHEP_RECOVERY_INITIAL_DELAY_MS || 2000),
);
const WHEP_RECOVERY_INTERVAL_MS = Math.max(
  1000,
  Number(process.env.NEXT_PUBLIC_WHEP_RECOVERY_INTERVAL_MS || 5000),
);
const WHEP_RECOVERY_MAX_INTERVAL_MS = Math.max(
  WHEP_RECOVERY_INTERVAL_MS,
  Number(process.env.NEXT_PUBLIC_WHEP_RECOVERY_MAX_INTERVAL_MS || 15000),
);

function resolveAgentId(camera?: SdPlaybackCameraLike | null, explicit?: string) {
  return explicit?.trim() || camera?.agentId?.trim() || undefined;
}

function prefersMqttJpeg(_camera?: SdPlaybackCameraLike | null, explicit?: boolean) {
  return explicit === true;
}

let browserH265OfferPromise: Promise<boolean> | null = null;

async function browserCanOfferH265WebRtc() {
  if (typeof window === 'undefined' || typeof RTCPeerConnection === 'undefined') {
    return false;
  }
  if (!browserH265OfferPromise) {
    browserH265OfferPromise = (async () => {
      const pc = new RTCPeerConnection();
      try {
        pc.addTransceiver('video', { direction: 'recvonly' });
        const offer = await pc.createOffer({ offerToReceiveVideo: true });
        return /(?:H265|HEVC)/i.test(offer.sdp || '');
      } catch {
        return false;
      } finally {
        pc.close();
      }
    })();
  }
  return browserH265OfferPromise;
}

function shouldUseSdH264AfterFailure(info?: Record<string, unknown>) {
  const reason = typeof info?.reason === 'string' ? info.reason.toLowerCase() : '';
  const stats = info?.stats as { bitrateKbps?: number; framesDecoded?: number } | undefined;
  return (
    reason.includes('codecs not supported') ||
    reason.includes('unsupported') ||
    reason.includes('whep_failed_400') ||
    (Number(stats?.bitrateKbps) > 0 && Number(stats?.framesDecoded) <= 0)
  );
}

export default function SdPlaybackSurface({
  camera,
  cameraId,
  agentId,
  whepUrl,
  className = 'relative aspect-video w-full',
  labelOverride = 'SD',
  preferMqttJpeg,
  fallbackSurface = 'live_grid',
  fallbackPriority = 'visible',
  fallbackTargetFps = 1,
  showStatusOverlay = false,
  demandActive = true,
  onConnected,
  onVideoMeta,
  onFrameCaptureReady,
  onStats,
  onPlaybackStateChange,
}: Props) {
  const t = useTranslations('live.media');
  const resolvedCameraId = resolveSdCameraId(camera, cameraId);
  const resolvedAgentId = resolveAgentId(camera, agentId);
  const resolvedWhepUrl = whepUrl ?? camera?.streams?.sd;
  const resolvedSdH264WhepUrl = camera?.streams?.sdH264;
  const fallbackImageUrl = camera?.snapshotUrl?.trim() || undefined;
  const [mqttFallbackActive, setMqttFallbackActive] = React.useState(false);
  const [startupTargetMissed, setStartupTargetMissed] = React.useState(false);
  const [playbackVariant, setPlaybackVariant] = React.useState<'sd' | 'sd_h264'>('sd');
  const [browserOffersH265, setBrowserOffersH265] = React.useState<boolean | null>(null);
  const [sdH264RetryNonce, setSdH264RetryNonce] = React.useState(0);
  const [webrtcPlaybackState, setWebrtcPlaybackState] = React.useState<WebRTCPlaybackState>('idle');
  const recoveryDelayMsRef = React.useRef(WHEP_RECOVERY_INITIAL_DELAY_MS);
  const sdH264RetryTimerRef = React.useRef<number | null>(null);
  const sdH264Lease = useSdH264Lease();
  const explicitMqttFallback = prefersMqttJpeg(camera, preferMqttJpeg);
  const effectiveDemandActive = demandActive !== false;
  const useMqtt = effectiveDemandActive && explicitMqttFallback;
  // Keep the same video component mounted while a preview appears underneath it.
  const useSdH264VisualFallback = effectiveDemandActive;
  const playbackStateRef = React.useRef(webrtcPlaybackState);
  playbackStateRef.current = webrtcPlaybackState;
  React.useEffect(() => {
    if (!effectiveDemandActive || explicitMqttFallback) return;
    const timer = setTimeout(() => {
      if (playbackStateRef.current !== 'connected') setMqttFallbackActive(true);
    }, 3000);
    return () => clearTimeout(timer);
  }, [effectiveDemandActive, explicitMqttFallback, resolvedAgentId, resolvedCameraId]);
  const surfaceId = `${fallbackSurface}:${resolvedAgentId ?? ''}:${resolvedCameraId}`;

  const clearSdH264RetryTimer = React.useCallback(() => {
    if (sdH264RetryTimerRef.current) {
      window.clearTimeout(sdH264RetryTimerRef.current);
      sdH264RetryTimerRef.current = null;
    }
  }, []);

  const scheduleSdH264Retry = React.useCallback(() => {
    if (!effectiveDemandActive || playbackVariant !== 'sd_h264') {
      return;
    }
    clearSdH264RetryTimer();
    const delayMs = recoveryDelayMsRef.current;
    recoveryDelayMsRef.current = Math.min(
      WHEP_RECOVERY_MAX_INTERVAL_MS,
      Math.max(WHEP_RECOVERY_INTERVAL_MS, delayMs + WHEP_RECOVERY_INTERVAL_MS),
    );
    sdH264RetryTimerRef.current = window.setTimeout(() => {
      sdH264RetryTimerRef.current = null;
      setSdH264RetryNonce((current) => current + 1);
    }, delayMs);
  }, [clearSdH264RetryTimer, effectiveDemandActive, playbackVariant]);

  React.useEffect(() => {
    setMqttFallbackActive(false);
    setStartupTargetMissed(false);
    setPlaybackVariant('sd');
    setSdH264RetryNonce(0);
    setWebrtcPlaybackState('idle');
    clearSdH264RetryTimer();
    recoveryDelayMsRef.current = WHEP_RECOVERY_INITIAL_DELAY_MS;
  }, [clearSdH264RetryTimer, resolvedAgentId, resolvedCameraId, resolvedWhepUrl, preferMqttJpeg]);

  React.useEffect(() => {
    if (effectiveDemandActive) {
      return;
    }
    clearSdH264RetryTimer();
    setMqttFallbackActive(false);
    setWebrtcPlaybackState('idle');
    void sdH264Lease.stop('route_changed');
    onConnected?.(false, { reason: 'inactive' });
    onPlaybackStateChange?.('idle', { reason: 'inactive' });
  }, [
    clearSdH264RetryTimer,
    effectiveDemandActive,
    onConnected,
    onPlaybackStateChange,
    sdH264Lease,
  ]);

  React.useEffect(() => {
    let cancelled = false;
    if (!sdCodecRequiresBrowserProbe(camera)) {
      setBrowserOffersH265(null);
      return;
    }
    void browserCanOfferH265WebRtc().then((supported) => {
      if (!cancelled) {
        setBrowserOffersH265(supported);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [camera]);

  const handleCloudDemand = React.useCallback(
    async (active: boolean): Promise<'sd' | 'sd_h264'> => {
      if (!active) {
        await sdH264Lease.stop('route_changed');
        return 'sd';
      }
      const offersH265 =
        browserOffersH265 ??
        (sdCodecRequiresBrowserProbe(camera) ? await browserCanOfferH265WebRtc() : null);
      if (!shouldKeepSdH264LeaseForPlayback(camera, offersH265, playbackVariant)) return 'sd';
      if (!resolvedAgentId || !resolvedCameraId) throw new Error(t('cameraIdentityUnavailable'));
      const ok = await sdH264Lease.start(
        { agentId: resolvedAgentId, cameraId: resolvedCameraId, surfaceId },
        'browser_lacks_h265_webrtc_offer',
      );
      if (!ok) throw new Error(t('compatibleStreamUnavailable'));
      return 'sd_h264';
    },
    [
      browserOffersH265,
      camera,
      playbackVariant,
      resolvedAgentId,
      resolvedCameraId,
      sdH264Lease,
      surfaceId,
      t,
    ],
  );

  React.useEffect(() => {
    if (
      !mqttFallbackActive ||
      explicitMqttFallback ||
      !effectiveDemandActive ||
      playbackVariant === 'sd_h264'
    ) {
      return;
    }
    const delayMs = recoveryDelayMsRef.current;
    const timer = window.setTimeout(() => {
      recoveryDelayMsRef.current = Math.min(
        WHEP_RECOVERY_MAX_INTERVAL_MS,
        Math.max(WHEP_RECOVERY_INTERVAL_MS, delayMs + WHEP_RECOVERY_INTERVAL_MS),
      );
      setMqttFallbackActive(false);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [effectiveDemandActive, explicitMqttFallback, mqttFallbackActive, playbackVariant]);

  React.useEffect(() => clearSdH264RetryTimer, [clearSdH264RetryTimer]);

  const handleMqttStatus = React.useCallback(
    (status: { connected: boolean; fps: number; stale: boolean }) => {
      onConnected?.(status.connected && !status.stale, {
        reason: status.stale ? 'mqtt_jpeg_stale' : 'mqtt_jpeg',
        fps: status.fps,
      });
      onPlaybackStateChange?.(
        status.connected && !status.stale ? 'connected' : 'connecting',
        status.stale ? { reason: 'mqtt_jpeg_stale' } : undefined,
      );
    },
    [onConnected, onPlaybackStateChange],
  );

  if (!resolvedCameraId || !resolvedAgentId) {
    return (
      <div className={className || 'relative'}>
        <div className="flex h-full w-full items-center justify-center bg-black text-center text-white">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-white/30 border-t-white" />
        </div>
      </div>
    );
  }

  if (useMqtt) {
    return (
      <SDPreviewCanvas
        cameraId={resolvedCameraId}
        agentId={resolvedAgentId}
        className={className}
        fallbackImageUrl={fallbackImageUrl}
        fallbackSurface={fallbackSurface}
        fallbackPriority={fallbackPriority}
        fallbackTargetFps={fallbackTargetFps}
        showStatusOverlay={showStatusOverlay}
        onStatus={handleMqttStatus}
        onFrameCaptureReady={onFrameCaptureReady}
        streamVariant="sd"
        demandActive={effectiveDemandActive}
      />
    );
  }

  if (useSdH264VisualFallback) {
    const fallbackDemandActive =
      effectiveDemandActive && mqttFallbackActive && webrtcPlaybackState !== 'connected';
    return (
      <div className={`${className || 'relative'} relative overflow-hidden bg-black`}>
        {startupTargetMissed && webrtcPlaybackState !== 'connected' ? (
          <span
            role="status"
            className="absolute bottom-2 left-2 z-30 rounded bg-black/90 px-2 py-1 text-xs text-white"
          >
            {t('takingLongerThanExpected')}
          </span>
        ) : null}
        <SDPreviewCanvas
          cameraId={resolvedCameraId}
          agentId={resolvedAgentId}
          className={`absolute inset-0 h-full w-full ${
            webrtcPlaybackState === 'connected' ? 'invisible' : ''
          }`}
          fallbackImageUrl={fallbackImageUrl}
          fallbackSurface={fallbackSurface}
          fallbackPriority={fallbackPriority}
          fallbackTargetFps={fallbackTargetFps}
          showStatusOverlay={showStatusOverlay}
          onStatus={handleMqttStatus}
          onFrameCaptureReady={onFrameCaptureReady}
          streamVariant="sd"
          demandActive={fallbackDemandActive}
          admissionFailurePresentation="fallback"
        />
        <WebRTCPlayer
          onStartupTargetMiss={() => setStartupTargetMissed(true)}
          onCloudDemand={handleCloudDemand}
          key={`sd-h264-retry:${sdH264RetryNonce}`}
          cameraId={resolvedCameraId}
          agentId={resolvedAgentId}
          whepUrl={playbackVariant === 'sd_h264' ? resolvedSdH264WhepUrl : resolvedWhepUrl}
          streamPathSuffix={playbackVariant}
          skipHdControl
          labelOverride={labelOverride}
          className={`absolute inset-0 h-full w-full transition-opacity ${
            webrtcPlaybackState === 'connected' ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
          onConnected={(ok, info) => {
            if (ok) {
              recoveryDelayMsRef.current = WHEP_RECOVERY_INITIAL_DELAY_MS;
              clearSdH264RetryTimer();
            }
            onConnected?.(ok, info);
          }}
          onVideoMeta={onVideoMeta}
          onFrameCaptureReady={onFrameCaptureReady}
          onStats={onStats}
          onPlaybackStateChange={(state, info) => {
            setWebrtcPlaybackState(state);
            onPlaybackStateChange?.(state, info);
          }}
          demandActive={effectiveDemandActive}
          posterImageUrl={fallbackImageUrl}
          onFallback={(info) => {
            onConnected?.(false, info);
            if (info?.reason === 'timeout') return;
            scheduleSdH264Retry();
          }}
        />
      </div>
    );
  }

  return (
    <WebRTCPlayer
      onCloudDemand={handleCloudDemand}
      key={`${playbackVariant}:${sdH264RetryNonce}`}
      cameraId={resolvedCameraId}
      agentId={resolvedAgentId}
      whepUrl={playbackVariant === 'sd_h264' ? resolvedSdH264WhepUrl : resolvedWhepUrl}
      streamPathSuffix={playbackVariant}
      skipHdControl
      labelOverride={labelOverride}
      className={className}
      onConnected={(ok, info) => {
        if (ok) {
          recoveryDelayMsRef.current = WHEP_RECOVERY_INITIAL_DELAY_MS;
        }
        onConnected?.(ok, info);
      }}
      onVideoMeta={onVideoMeta}
      onFrameCaptureReady={onFrameCaptureReady}
      onStats={onStats}
      onPlaybackStateChange={(state, info) => {
        setWebrtcPlaybackState(state);
        onPlaybackStateChange?.(state, info);
      }}
      demandActive={effectiveDemandActive}
      posterImageUrl={fallbackImageUrl}
      onFallback={(info) => {
        if (!effectiveDemandActive) {
          return;
        }
        if (playbackVariant === 'sd' && shouldUseSdH264AfterFailure(info)) {
          void sdH264Lease
            .start(
              {
                agentId: resolvedAgentId,
                cameraId: resolvedCameraId,
                surfaceId,
              },
              'sd_whep_decode_or_codec_failure',
            )
            .then((ok) => {
              if (ok) {
                setPlaybackVariant('sd_h264');
                return;
              }
              setMqttFallbackActive(true);
            })
            .catch(() => setMqttFallbackActive(true));
          return;
        }
        if (playbackVariant === 'sd_h264') {
          setMqttFallbackActive(true);
          scheduleSdH264Retry();
          onConnected?.(false, { reason: 'sd_h264_preparing' });
          return;
        }
        setMqttFallbackActive(true);
        void sdH264Lease.stop('playback_failed');
        onConnected?.(false, { reason: 'sd_emergency_image_fallback' });
      }}
    />
  );
}

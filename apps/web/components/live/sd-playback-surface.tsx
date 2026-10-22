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

function resolveAgentId(camera?: SdPlaybackCameraLike | null, explicit?: string) {
  return explicit?.trim() || camera?.agentId?.trim() || undefined;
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

export default function SdPlaybackSurface({
  camera,
  cameraId,
  agentId,
  whepUrl,
  className = 'relative aspect-video w-full',
  labelOverride = 'SD',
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
  const fallbackImageUrl = camera?.snapshotUrl?.trim() || undefined;
  const [mqttFallbackActive, setMqttFallbackActive] = React.useState(false);
  const [startupTargetMissed, setStartupTargetMissed] = React.useState(false);
  const [browserOffersH265, setBrowserOffersH265] = React.useState<boolean | null>(null);
  const [webrtcPlaybackState, setWebrtcPlaybackState] = React.useState<WebRTCPlaybackState>('idle');
  const sdH264Lease = useSdH264Lease();
  const effectiveDemandActive = demandActive !== false;
  const surfaceId = `${fallbackSurface}:${resolvedAgentId ?? ''}:${resolvedCameraId}`;

  React.useEffect(() => {
    setMqttFallbackActive(false);
    setStartupTargetMissed(false);
    setWebrtcPlaybackState('idle');
  }, [resolvedAgentId, resolvedCameraId, resolvedWhepUrl]);

  React.useEffect(() => {
    if (effectiveDemandActive) {
      return;
    }
    setMqttFallbackActive(false);
    setWebrtcPlaybackState('idle');
    void sdH264Lease.stop('route_changed');
    onConnected?.(false, { reason: 'inactive' });
    onPlaybackStateChange?.('idle', { reason: 'inactive' });
  }, [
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
    async (active: boolean, ownership?: { owner: object; signal: AbortSignal }): Promise<'sd' | 'sd_h264'> => {
      if (!active) {
        await sdH264Lease.stop('route_changed', undefined, ownership?.owner);
        return 'sd';
      }
      const offersH265 =
        browserOffersH265 ??
        (sdCodecRequiresBrowserProbe(camera) ? await browserCanOfferH265WebRtc() : null);
      if (!shouldKeepSdH264LeaseForPlayback(camera, offersH265, 'sd')) return 'sd';
      if (!resolvedAgentId || !resolvedCameraId) throw new Error(t('cameraIdentityUnavailable'));
      const ok = await sdH264Lease.start(
        { agentId: resolvedAgentId, cameraId: resolvedCameraId, surfaceId },
        'browser_lacks_h265_webrtc_offer',
        ownership,
      );
      if (!ok) throw new Error(t('compatibleStreamUnavailable'));
      return 'sd_h264';
    },
    [
      browserOffersH265,
      camera,
      resolvedAgentId,
      resolvedCameraId,
      sdH264Lease,
      surfaceId,
      t,
    ],
  );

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
          cameraId={resolvedCameraId}
          agentId={resolvedAgentId}
          whepUrl={resolvedWhepUrl}
          streamPathSuffix="sd"
          skipHdControl
          labelOverride={labelOverride}
          className={`absolute inset-0 h-full w-full transition-opacity ${
            !fallbackDemandActive ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
          onConnected={onConnected}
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
            // WebRTCPlayer emits this only when the server policy permits JPEG.
            setMqttFallbackActive(true);
          }}
        />
      </div>
    );
}

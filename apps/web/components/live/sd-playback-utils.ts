import type { SdH264LeaseStopReason } from '@/hooks/use-sd-h264-lease';

/**
 * Why a live surface is dropping its sd_h264 lease when viewport demand stops.
 *
 * `useStreamViewportDemand` already runs a tab-hidden grace window of its own
 * (NEXT_PUBLIC_STREAM_TAB_HIDDEN_RELEASE_GRACE_MS, 120s by default), and coming
 * back to the tab re-activates demand, which restarts the lease. So a demand
 * drop while the tab is hidden *is* the hidden timeout, and a second timer
 * inside the lease hook would both duplicate that window and release behind the
 * surface's back — leaving a returning viewer with a dead player and nothing to
 * restart it. Report the reason the existing timer already earned.
 */
export function resolveSdH264DemandStopReason(
  visibilityState?: string | null,
): SdH264LeaseStopReason {
  return visibilityState === 'hidden' ? 'tab_hidden_timeout' : 'route_changed';
}

export type SdCapability = {
  codec?: string;
  ready?: boolean;
  browserPlayable?: boolean;
  preferredPlayback?: 'whep' | 'mqtt_jpeg' | 'unavailable' | string;
};

export type SdPlaybackCameraLike = {
  id?: string;
  agentId?: string;
  cameraId?: string;
  snapshotUrl?: string;
  streams?: {
    sd?: string;
    sdH264?: string;
  };
  streamCapabilities?: {
    sd?: SdCapability;
  };
};

export function resolveSdCameraId(camera?: SdPlaybackCameraLike | null, explicit?: string) {
  const normalize = (value?: string | null) => {
    const trimmed = value?.trim();
    const agentId = camera?.agentId?.trim();
    if (trimmed && agentId && trimmed.startsWith(`${agentId}-`)) {
      return trimmed.slice(agentId.length + 1);
    }
    return trimmed || '';
  };
  const candidate = normalize(explicit) || normalize(camera?.cameraId);
  if (candidate) return candidate;
  return normalize(camera?.id);
}

export function sdCodecRequiresBrowserProbe(camera?: SdPlaybackCameraLike | null) {
  const codec = camera?.streamCapabilities?.sd?.codec?.trim().toLowerCase();
  return codec === 'h265' || codec === 'hevc';
}

export function shouldKeepSdH264LeaseForPlayback(
  camera: SdPlaybackCameraLike | null | undefined,
  browserOffersH265: boolean | null,
  playbackVariant: 'sd' | 'sd_h264',
) {
  return (
    playbackVariant === 'sd_h264' ||
    (sdCodecRequiresBrowserProbe(camera) && browserOffersH265 === false)
  );
}

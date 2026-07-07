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

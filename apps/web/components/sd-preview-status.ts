export const MQTT_JPEG_STALE_AFTER_MS = 30_000;

type SdPreviewStatusLabelInput =
  | { mode: 'sd_live' }
  | { mode: 'unavailable' }
  | {
      mode: 'jpeg_fallback';
      hasFrame: boolean;
      stale: boolean;
      frameAgeMs: number;
    };

type SdMqttJpegQueryInput = {
  cameraId: string;
  agentId?: string;
  surface?: string;
  priority?: string;
  targetFps?: number;
};

export function isMqttJpegFrameStale(nowMs: number, lastFrameAtMs: number) {
  return lastFrameAtMs <= 0 || nowMs - lastFrameAtMs > MQTT_JPEG_STALE_AFTER_MS;
}

export function estimateMqttJpegFps(previousFrameAtMs: number, currentFrameAtMs: number) {
  const deltaMs = currentFrameAtMs - previousFrameAtMs;
  if (!Number.isFinite(deltaMs) || deltaMs <= 0 || deltaMs > MQTT_JPEG_STALE_AFTER_MS) {
    return 0;
  }
  return 1000 / deltaMs;
}

export function formatMqttJpegFps(fps: number) {
  if (!Number.isFinite(fps) || fps <= 0) {
    return '0';
  }
  if (fps < 10) {
    return fps.toFixed(1);
  }
  return String(Math.round(fps));
}

export function normalizeSdMqttJpegTargetFps(value: number | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.max(0.1, Math.min(Number(value), 5));
}

export function formatSdPreviewStatusLabel(input: SdPreviewStatusLabelInput) {
  if (input.mode === 'sd_live') return 'SD live';
  if (input.mode === 'unavailable' || !input.hasFrame) return 'SD unavailable';

  const ageSeconds = Math.max(0, Math.floor(input.frameAgeMs / 1000));
  return input.stale
    ? `JPEG fallback stale · ${ageSeconds}s old`
    : `JPEG fallback · ${ageSeconds}s old`;
}

export function buildSdMqttJpegQueryParams(input: SdMqttJpegQueryInput) {
  const params = new URLSearchParams({ cameraId: input.cameraId.trim() });
  const agentId = input.agentId?.trim();
  const surface = input.surface?.trim();
  const priority = input.priority?.trim();
  if (agentId) params.set('agentId', agentId);
  if (surface) params.set('surface', surface);
  if (priority) params.set('priority', priority);
  params.set('targetFps', String(normalizeSdMqttJpegTargetFps(input.targetFps)));
  return params;
}

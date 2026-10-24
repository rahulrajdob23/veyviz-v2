export const LIVE_MEDIA_RESET_EVENT = 'veyviz:live-media-reset';
export const STREAM_POSTER_CACHE_PREFIX = 'veyviz-live-poster:';
export const WHEP_LOOKUP_CACHE = new Map<string, { value: string; expiresAt: number }>();
let currentScope: string | null | undefined;

export function mediaCacheKey(
  scope: string,
  agentId: string | undefined,
  cameraId: string,
  suffix: string,
) {
  return [scope, agentId?.trim() || 'unknown', cameraId, suffix].map(encodeURIComponent).join(':');
}

export function clearLiveMediaCaches() {
  WHEP_LOOKUP_CACHE.clear();
  try {
    if (typeof sessionStorage === 'undefined') return;
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(STREAM_POSTER_CACHE_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage may be unavailable; playback still stops on identity changes.
  }
}

export function setLiveMediaScope(scope: string | null) {
  if (currentScope === scope) return;
  clearLiveMediaCaches();
  currentScope = scope;
}

export function resetLiveMedia() {
  currentScope = null;
  clearLiveMediaCaches();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(LIVE_MEDIA_RESET_EVENT));
}

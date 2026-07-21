export type LiveStreamListener = (streamUrl: string | undefined) => void;

const streams = new Map<string, string>();
const listeners = new Map<string, Set<LiveStreamListener>>();

/**
 * Returns the coordinator observer for a camera. Stream handles remain in memory only;
 * this module deliberately exposes no enumeration, serialization or diagnostic API.
 */
export function observeLiveStream(cameraResourceId: string): LiveStreamListener {
  const resourceId = requireResourceId(cameraResourceId);
  return (streamUrl) => updateStream(resourceId, streamUrl);
}

export function subscribeLiveStream(
  cameraResourceId: string,
  listener: LiveStreamListener,
): () => void {
  const resourceId = requireResourceId(cameraResourceId);
  const cameraListeners = listeners.get(resourceId) ?? new Set<LiveStreamListener>();
  cameraListeners.add(listener);
  listeners.set(resourceId, cameraListeners);
  listener(streams.get(resourceId));
  return () => {
    cameraListeners.delete(listener);
    if (cameraListeners.size === 0) listeners.delete(resourceId);
  };
}

export function getLiveStream(cameraResourceId: string): string | undefined {
  return streams.get(requireResourceId(cameraResourceId));
}

export function clearLiveStream(cameraResourceId: string): void {
  updateStream(requireResourceId(cameraResourceId), undefined);
}

function updateStream(cameraResourceId: string, streamUrl: string | undefined): void {
  const next = streamUrl?.trim() || undefined;
  const previous = streams.get(cameraResourceId);
  if (next === previous) return;
  if (next) streams.set(cameraResourceId, next);
  else streams.delete(cameraResourceId);
  for (const listener of Array.from(listeners.get(cameraResourceId) ?? [])) listener(next);
}

function requireResourceId(cameraResourceId: string): string {
  const resourceId = cameraResourceId.trim();
  if (!resourceId) throw new Error('A camera resource ID is required.');
  return resourceId;
}

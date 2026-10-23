import { normalizeId } from '@/lib/normalize-id';

type RegisteredCamera = {
  id: string;
  cameraId: string;
  site: string;
  tenantId?: string;
  permitted?: boolean;
};

/** Resolve URL aliases only after the authenticated registry has fully loaded. */
export function resolveAlertsCameraScope(
  selectedCamera: string,
  cameras: readonly RegisteredCamera[],
  scope: { tenantId: string | null; siteId: string; ready: boolean },
): { available: boolean; cameraId?: string } {
  if (!scope.tenantId) return { available: false };
  const selected = normalizeId(selectedCamera);
  if (!selected) return { available: false };
  if (selected === 'all') return { available: true };
  if (!scope.ready) return { available: false };
  const exact = cameras.filter((camera) => camera.id === selectedCamera.trim());
  const canonical = exact.length ? exact : cameras.filter((camera) => normalizeId(camera.id) === selected);
  const matches = canonical.length ? canonical : cameras.filter((camera) => normalizeId(camera.cameraId) === selected);
  if (matches.length !== 1) return { available: false };
  const camera = matches[0];
  if (
    !camera.id.trim() ||
    camera.permitted === false ||
    (camera.tenantId !== undefined && camera.tenantId !== scope.tenantId) ||
    (scope.siteId !== 'all' && normalizeId(camera.site) !== normalizeId(scope.siteId))
  ) return { available: false };
  // Gateway authorization compares the registered resource ID exactly.
  return { available: true, cameraId: camera.id };
}

export function alertsCameraMembershipId(selectedCamera: string, registeredCameraId?: string) {
  return normalizeId(registeredCameraId) || selectedCamera;
}

/** Exact canonical keys win; ambiguous folded keys and aliases remain unavailable. */
export function buildAlertsCameraMetadataMap<T extends { cameraId: string; alias?: string }>(items: readonly T[]) {
  const map = new Map<string, T>();
  for (const item of items) map.set(item.cameraId, item);
  const canonicalKeys = new Set(items.map((item) => normalizeId(item.cameraId)));
  for (const [index, keyOf] of [(item: T) => normalizeId(item.cameraId), (item: T) => normalizeId(item.alias)].entries()) {
    const groups = new Map<string, T[]>();
    for (const item of items) {
      const key = keyOf(item);
      if (key) groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    for (const [key, matches] of groups) {
      if (!map.has(key) && matches.length === 1 && (index === 0 || !canonicalKeys.has(key))) map.set(key, matches[0]);
    }
  }
  return map;
}

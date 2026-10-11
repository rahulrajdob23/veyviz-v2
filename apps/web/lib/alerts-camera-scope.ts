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
  const matches = cameras.filter(
    (camera) => normalizeId(camera.id) === selected || normalizeId(camera.cameraId) === selected,
  );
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

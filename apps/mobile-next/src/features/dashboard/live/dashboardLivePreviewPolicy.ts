import type { MobileLiveTarget } from '@veyviz/mobile-runtime';

const PREVIEWABLE_AVAILABILITY = new Set(['available', 'partial', 'stale']);

/**
 * Dashboard owns at most one preview. The API order is authoritative; the client
 * neither derives identities nor invents a replacement camera.
 */
export function selectDashboardLivePreview(
  cameras: readonly MobileLiveTarget[],
): MobileLiveTarget | undefined {
  return cameras.find(isDashboardLivePreviewEligible);
}

export function isDashboardLivePreviewEligible(camera: MobileLiveTarget): boolean {
  return (
    hasText(camera.identity.resourceId) &&
    hasText(camera.identity.cameraId) &&
    hasText(camera.identity.agentId) &&
    camera.capabilities.live === true &&
    PREVIEWABLE_AVAILABILITY.has(camera.availability)
  );
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

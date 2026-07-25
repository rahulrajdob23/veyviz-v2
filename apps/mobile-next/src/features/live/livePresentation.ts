import type { MobileLiveTarget } from '@veyviz/mobile-runtime';

export type LiveCameraGroup = Readonly<{
  key: string;
  zoneId?: string;
  zoneName?: string;
  floorName?: string;
  cameras: MobileLiveTarget[];
}>;

type LiveFailure = Readonly<{ code: string; retryable: boolean }>;

export function groupCamerasByZone(cameras: readonly MobileLiveTarget[]): LiveCameraGroup[] {
  const groups = new Map<string, LiveCameraGroup>();
  for (const camera of cameras) {
    const zoneId = camera.identity.zoneId;
    const key = zoneId ? `zone:${zoneId}` : 'zone:unassigned';
    const existing = groups.get(key);
    if (existing) {
      existing.cameras.push(camera);
      continue;
    }
    groups.set(key, {
      key,
      ...(zoneId ? { zoneId } : {}),
      ...(camera.location.zoneName ? { zoneName: camera.location.zoneName } : {}),
      ...(camera.location.floorName ? { floorName: camera.location.floorName } : {}),
      cameras: [camera],
    });
  }
  return [...groups.values()].map((group) => ({
    ...group,
    cameras: [...group.cameras].sort(compareLiveTargets),
  }));
}

export function liveFailureMessage(error: LiveFailure) {
  if (error.code === 'HTTP_401') return 'Your session has expired. Sign in again to continue.';
  if (error.code === 'HTTP_403') return 'Live cameras are not available for this account.';
  if (error.code === 'NETWORK_ERROR' || error.code === 'MOBILE_UPSTREAM_UNAVAILABLE') {
    return 'Live cameras could not be loaded. Check your connection and retry.';
  }
  return error.retryable
    ? 'Live cameras could not be loaded. Try again.'
    : 'Live cameras are currently unavailable.';
}

export function liveAvailabilityLabel(target: MobileLiveTarget) {
  if (target.availability === 'available') return 'Available';
  if (target.availability === 'partial') return 'Limited';
  if (target.availability === 'stale') return 'Status may be outdated';
  if (target.availability === 'denied') return 'Not available for this account';
  if (target.availability === 'unsupported') return 'Not supported';
  if (target.availability === 'empty') return 'No live source';
  return 'Unavailable';
}

export function liveSourceStatusLabel(target: MobileLiveTarget) {
  if (target.sourceStatus === 'online') return 'Online';
  if (target.sourceStatus === 'offline') return 'Offline';
  return 'Status unknown';
}

export function canOpenLive(target: MobileLiveTarget) {
  return (
    target.capabilities.live && ['available', 'partial', 'stale'].includes(target.availability)
  );
}

export function liveCameraDestination(cameraResourceId: string) {
  return { pathname: '/live/[cameraResourceId]' as const, params: { cameraResourceId } };
}

/**
 * A SectionList runs its key extractor over section headers and footers as well
 * as rows — see `VirtualizedSectionList._convertViewable`, which calls it for
 * every viewable token. Headers arrive as the section itself, which has a `key`
 * and no `identity`, so a key extractor typed as if it only ever sees a camera
 * reads through a missing field and takes the whole app down instead of keying
 * one header.
 */
export function liveRowKey(row: unknown, index: number) {
  return isLiveTarget(row) ? row.identity.resourceId : (liveGroupKey(row) ?? `live-row-${index}`);
}

/** A row of the Live grid is a camera; anything else in the list is a section. */
export function isLiveTarget(row: unknown): row is MobileLiveTarget {
  return typeof (row as MobileLiveTarget | undefined)?.identity?.resourceId === 'string';
}

function liveGroupKey(row: unknown) {
  const key = (row as LiveCameraGroup | undefined)?.key;
  return typeof key === 'string' ? key : undefined;
}

function compareLiveTargets(left: MobileLiveTarget, right: MobileLiveTarget) {
  const leftOrder = left.displayOrder;
  const rightOrder = right.displayOrder;
  if (leftOrder !== undefined || rightOrder !== undefined) {
    if (leftOrder === undefined) return 1;
    if (rightOrder === undefined) return -1;
    if (leftOrder !== rightOrder) return leftOrder - rightOrder;
  }
  return left.location.cameraName.localeCompare(right.location.cameraName);
}

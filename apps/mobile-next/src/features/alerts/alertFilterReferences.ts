import { MobileCameraSummarySchema } from '@veyviz/contracts';
import type { CanonicalCamera, CanonicalZone } from '@veyviz/mobile-runtime';

export type AlertFilterOption = Readonly<{ id: string; label: string }>;
export type AlertFilterReferences = Readonly<{
  floors: AlertFilterOption[];
  zones: AlertFilterOption[];
  cameras: AlertFilterOption[];
}>;

export function buildAlertFilterReferences(
  cameras: CanonicalCamera[],
  zones: CanonicalZone[],
  siteId: string,
): AlertFilterReferences {
  const floorLabels = new Map<string, string>();
  const zoneLabels = new Map<string, string>();
  const cameraOptions: AlertFilterOption[] = [];

  for (const camera of cameras) {
    const summary = MobileCameraSummarySchema.safeParse(camera.mobileP0);
    const identity = summary.success ? summary.data.identity : undefined;
    const location = summary.success ? summary.data.location : undefined;
    const cameraSiteId = identity?.siteId ?? bounded(camera.siteId);
    if (cameraSiteId && cameraSiteId !== siteId) continue;

    const resourceId = identity?.resourceId ?? bounded(camera.id);
    if (resourceId) {
      cameraOptions.push({
        id: resourceId,
        label: location?.cameraName ?? bounded(camera.name) ?? 'Unnamed camera',
      });
    }

    const floorId = identity?.floorId ?? bounded(camera.floorId);
    if (floorId)
      floorLabels.set(floorId, location?.floorName ?? floorLabels.get(floorId) ?? floorId);
    const zoneId = identity?.zoneId ?? bounded(camera.zoneId);
    if (zoneId) zoneLabels.set(zoneId, location?.zoneName ?? zoneLabels.get(zoneId) ?? zoneId);
  }

  for (const zone of zones) {
    const zoneId = bounded(zone.id);
    if (!zoneId || (zone.siteId && zone.siteId !== siteId)) continue;
    zoneLabels.set(zoneId, bounded(zone.name) ?? zoneLabels.get(zoneId) ?? zoneId);
  }

  return {
    floors: sortedOptions(floorLabels),
    zones: sortedOptions(zoneLabels),
    cameras: distinctSorted(cameraOptions),
  };
}

function sortedOptions(labels: Map<string, string>) {
  return distinctSorted(Array.from(labels, ([id, label]) => ({ id, label })));
}

function distinctSorted(options: AlertFilterOption[]) {
  const byId = new Map(options.map((option) => [option.id, option]));
  return Array.from(byId.values()).sort((left, right) =>
    left.label.localeCompare(right.label, undefined, { sensitivity: 'base' }),
  );
}

function bounded(value: unknown) {
  return typeof value === 'string' &&
    value === value.trim() &&
    value.length > 0 &&
    value.length <= 256
    ? value
    : undefined;
}

// Local reader and name-resolution primitives for the Alerts tab.
//
// The foundation-revision plan specifies these as shared modules at
// `state/records.ts` / `state/nameResolution.ts`. As of this task neither exists in
// the committed foundation (same gap `home/records.ts` and `live/records.ts` hit
// first). This is a third scoped copy, kept local to `alerts/` so this tab's plan
// stays free of a cross-tab dependency on a sibling task's own directory while the
// shared module remains unbuilt. Behaviour matches the payload ground truth spec
// exactly; only the file location differs from the plan text.

export type NameMaps = {
  camera: ReadonlyMap<string, string>;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

// Unknown is never fabricated: a row that is not an object, or a key that is
// missing or not a non-empty string, returns null rather than a default.
export function readString(record: unknown, ...keys: string[]): string | null {
  const row = asRecord(record);
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim().length > 0) return value;
  }
  return null;
}

// Unknown is never false: a missing or non-boolean value returns null, never false.
export function readBoolean(record: unknown, ...keys: string[]): boolean | null {
  const row = asRecord(record);
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'boolean') return value;
  }
  return null;
}

// Built once from getCameras/listSites/listZones rows. Every id-like key on a row
// maps to its name, so a lookup succeeds whether the caller has the `id` or the
// `cameraId`.
export function buildNameMaps(input: {
  cameras: readonly unknown[];
  sites: readonly unknown[];
  zones: readonly unknown[];
}): NameMaps {
  const camera = new Map<string, string>();
  for (const row of input.cameras) {
    const name = readString(row, 'name', 'displayName', 'label');
    if (!name) continue;
    const id = readString(row, 'id');
    const cameraId = readString(row, 'cameraId');
    if (id) camera.set(id, name);
    if (cameraId) camera.set(cameraId, name);
  }

  const site = new Map<string, string>();
  for (const row of input.sites) {
    const id = readString(row, 'id', 'siteId');
    const name = readString(row, 'name', 'label', 'displayName');
    if (id && name) site.set(id, name);
  }

  const zone = new Map<string, string>();
  for (const row of input.zones) {
    const id = readString(row, 'id', 'zoneId');
    const name = readString(row, 'name', 'label');
    if (id && name) zone.set(id, name);
  }

  return { camera, site, zone };
}

export function resolveCameraName(names: NameMaps, cameraId: string | null): string | null {
  if (!cameraId) return null;
  return names.camera.get(cameraId) ?? null;
}

// A location chain (site, zone): every level that cannot be named is omitted, never
// replaced by its identifier. Floor is never resolvable - there is no listFloors
// port - so floorId is never read here (matches live/records.ts).
export function resolveLocation(names: NameMaps, row: unknown): string {
  const siteId = readString(row, 'siteId');
  const zoneId = readString(row, 'zoneId');
  const parts = [
    siteId ? names.site.get(siteId) : undefined,
    zoneId ? names.zone.get(zoneId) : undefined,
  ].filter((part): part is string => Boolean(part));
  return parts.join(' \u00B7 ');
}

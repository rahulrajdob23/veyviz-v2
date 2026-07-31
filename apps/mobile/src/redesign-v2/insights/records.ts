// Local reader and name-resolution primitives for the Insights tab.
//
// The plan for this tab specifies these as shared modules at `state/records.ts` and
// `state/nameResolution.ts` (foundation-revision R1). As of this task neither file
// exists in the committed foundation. `home/records.ts` already hit this same gap and
// documents the same rationale: building a local copy here, scoped to `insights/`,
// keeps every sibling tab plan free to land its own copy (or a shared one, later)
// without a five-way collision on `state/`, which is off-limits to a feature plan.
// Behaviour matches the payload ground truth spec exactly; only the file location
// differs from the plan text. `readNumber`, `readBoolean`, `readRecord` and `readRows`
// are added here because this tab's projections need them and `home/records.ts` does
// not yet export them.

export type NameMaps = {
  camera: ReadonlyMap<string, string>;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function asPlainObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

// Unknown is never zero and never false: a row that is not an object, or a key that is
// missing or not a non-empty string, returns null rather than a fabricated default.
export function readString(record: unknown, ...keys: string[]): string | null {
  const row = asRecord(record);
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'string' && value.trim().length > 0) return value;
  }
  return null;
}

export function readNumber(record: unknown, ...keys: string[]): number | null {
  const row = asRecord(record);
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

export function readBoolean(record: unknown, ...keys: string[]): boolean | null {
  const row = asRecord(record);
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'boolean') return value;
  }
  return null;
}

// A nested object, never an array and never the row itself.
export function readRecord(record: unknown, ...keys: string[]): Record<string, unknown> | null {
  const row = asRecord(record);
  if (!row) return null;
  for (const key of keys) {
    const nested = asPlainObject(row[key]);
    if (nested) return nested;
  }
  return null;
}

// An array, or an empty one when nothing at any key is one. Never undefined: callers
// iterate the result directly.
export function readRows(record: unknown, ...keys: string[]): unknown[] {
  const row = asRecord(record);
  if (!row) return [];
  for (const key of keys) {
    const value = row[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

// Built once from getCameras/listSites/listZones rows. Every id-like key on a row maps to
// its name, so a lookup succeeds whether the caller has the `id` or the `cameraId`.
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
// replaced by its identifier. Floor is never resolvable - there is no listFloors port -
// so floorId is never read here.
export function resolveLocation(names: NameMaps, row: unknown): string {
  const siteId = readString(row, 'siteId');
  const zoneId = readString(row, 'zoneId');
  const parts = [
    siteId ? names.site.get(siteId) : undefined,
    zoneId ? names.zone.get(zoneId) : undefined,
  ].filter((part): part is string => Boolean(part));
  return parts.join(' · ');
}

// Local reader and name-resolution primitives for the Live tab.
//
// The foundation-revision plan (R1/R2) specifies these as shared modules at
// `state/records.ts`, `state/nameResolution.ts` and `state/cameraHealth.ts`. As of this
// task none of those three files exist in the committed foundation (same gap the Home
// tab hit first - see `home/records.ts`). Building them here, scoped to `live/`, keeps
// this tab's plan free to land its own copy without a collision on `state/`, which is
// explicitly off-limits to a feature plan. Behaviour matches the payload ground truth
// spec exactly; only the file location differs from the plan text.

export type CameraHealth = 'online' | 'offline' | 'degraded';

export type NameMaps = {
  camera: ReadonlyMap<string, string>;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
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

// Camera health is a three-value string enum (contracts.ts:303), never a boolean.
//
// See the twin of this function in home/records.ts for the evidence: production sends
// `status: "unknown"` on `GET /api/mobile/v1/cameras`, so mapping unrecognised values
// to 'degraded' invented a fault out of the server admitting ignorance. Camera Detail
// reads that same endpoint, so it told the same lie about the same cameras.
//
// Only the three names the enum defines are claims this app may make. Anything else is
// null, and null renders as "status unknown" - which is also what keeps the Live
// verdict line from saying "all online" about cameras it never heard from.
export function readCameraHealth(row: unknown): CameraHealth | null {
  const status = readString(row, 'status');
  if (!status) return null;
  return status === 'online' || status === 'offline' || status === 'degraded' ? status : null;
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

// The Live tree's top level. Same rule as everywhere else here: a site that cannot be
// named is null, never its own identifier.
export function resolveSiteName(names: NameMaps, row: unknown): string | null {
  const siteId = readString(row, 'siteId');
  if (!siteId) return null;
  return names.site.get(siteId) ?? null;
}

// The Live tree's middle level, and the one level that is usually absent. The gateway
// emits `floorId: camera.floorId || camera.floorLabel` (mobile-live.service.ts:99), so
// that single key holds either a human floor name or an opaque id and nothing on the row
// says which. There is no floors endpoint anywhere in api-gateway to resolve it against,
// so guessing would eventually print an id as a heading - the one thing DESIGN_SYSTEM.md
// forbids outright. Only a field that is unambiguously a label is read. Today that field
// does not exist, so every floor is null and the tree collapses to site -> zone -> cameras;
// the day the row carries `floorLabel`, the middle level appears with no further change.
export function resolveFloorName(row: unknown): string | null {
  return readString(row, 'floorLabel');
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
  return parts.join(' \u00B7 ');
}

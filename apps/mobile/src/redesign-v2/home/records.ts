// Local reader and name-resolution primitives for the Home tab.
//
// The foundation-revision plan (R1/R2) specifies these as shared modules at
// `state/records.ts`, `state/nameResolution.ts` and `state/cameraHealth.ts`. As of this
// task none of those three files exist in the committed foundation - see the report for
// this task. Building them here, scoped to `home/`, keeps every sibling tab plan free to
// land its own copy (or a shared one, later) without a five-way collision on `state/`,
// which is explicitly off-limits to a feature plan. Behaviour matches the payload ground
// truth spec exactly; only the file location differs from the plan text.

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

// Same rule for booleans: a key that is absent or not a boolean is unknown, and unknown
// is never false. `hasPreview`/`hasClip` are required on projectedAlertSchema, so null
// here means the row arrived off-contract - which the caller must say, not paper over.
export function readBoolean(record: unknown, key: string): boolean | null {
  const row = asRecord(record);
  if (!row) return null;
  const value = row[key];
  return typeof value === 'boolean' ? value : null;
}

// Camera health is a three-value string enum (contracts.ts:303), never a boolean.
//
// This used to map every unrecognised non-empty status to 'degraded', on the premise
// that the server had already normalised anything it did not recognise. That premise
// was wrong. Captured from production on 2026-07-28, `GET /api/mobile/v1/cameras`
// returns `status: "unknown"` for all five of this tenant's cameras - while
// `GET /api/mobile/v1/live/cameras` reports the same five as online. So the old rule
// took the server explicitly saying "I do not know" and reported it to the owner as
// "Camera not working properly" with "Live feed is unreliable" underneath: five
// invented faults on the Home screen, for five healthy cameras.
//
// Unknown is not a fault. Only the three names the enum defines are claims this app is
// entitled to make; everything else - 'unknown', a missing status, a value from a
// future server - reads as null, and callers already render null as "status unknown"
// rather than counting it against the site.
//
// `sourceStatus` is read first, `status` second. The two endpoints disagree about the
// same cameras - `/cameras` says `status: "unknown"` for all five, `/live/cameras` says
// `sourceStatus: "online"` for the same five - so whichever row a caller merges the live
// answer onto, the fresher field must win over the stale one rather than the first key
// present. A caller that never merges in the live row still falls back to `status`
// exactly as before. See home/records.ts UX findings: Home's cameras tile reads "—"
// against a Live tab that reports the same five cameras online, because nothing upstream
// of this function was merging the live answer in - that half of the fix is
// HomeNavigator's, not this file's.
export function readCameraHealth(row: unknown): CameraHealth | null {
  const status = readString(row, 'sourceStatus', 'status');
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

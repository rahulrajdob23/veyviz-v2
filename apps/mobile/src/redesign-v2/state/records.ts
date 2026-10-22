// Reader and name-resolution primitives, shared by every tab.
//
// This is the `state/records.ts` the foundation-revision plan (R1/R2) always
// specified. Until now it did not exist, so five tabs each landed their own
// scoped copy - `alerts/`, `home/`, `insights/`, `live/` and `more/` - and each
// of those files carried a header apologising for being the second, third,
// fourth and fifth copy. The cost was not the duplication itself but the drift:
// `readCameraHealth` was wrong in two copies at once, and every fix to one had
// to be found and repeated in the others by hand.
//
// What stayed behind in a tab's own directory is only what genuinely differs
// there: `home/records.ts` and `live/records.ts` each keep a `readCameraHealth`
// that reads a different field precedence on purpose, and `live/records.ts`
// keeps the Live tree's site and floor resolution.

export type NameMaps = {
  camera: ReadonlyMap<string, string>;
  cameraInventoryAvailable?: boolean;
  site: ReadonlyMap<string, string>;
  zone: ReadonlyMap<string, string>;
};

// Camera health is a three-value string enum (contracts.ts:303), never a boolean.
export type CameraHealth = 'online' | 'offline' | 'degraded';

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function asPlainObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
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

// Unknown is never zero: a missing or non-finite value returns null, never 0.
export function readNumber(record: unknown, ...keys: string[]): number | null {
  const row = asRecord(record);
  if (!row) return null;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

// Unknown is never false: a missing or non-boolean value returns null, never false.
// `hasPreview`/`hasClip` are required on projectedAlertSchema, so null here means the
// row arrived off-contract - which the caller must say, not paper over.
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

// Registered IDs take precedence; legacy camera codes resolve only when unambiguous.
export function buildNameMaps(input: {
  cameras: readonly unknown[];
  sites: readonly unknown[];
  zones: readonly unknown[];
  cameraInventoryAvailable?: boolean;
}): NameMaps {
  const camera = new Map<string, string>();
  const cameraIds = new Set<string>();
  const aliases = new Map<string, string | null>();
  for (const row of input.cameras) {
    const id = readString(row, 'id');
    if (id) cameraIds.add(id);
    const cameraId = readString(row, 'cameraId');
    const name = readBoolean(row, 'permitted') === false ? null : readString(row, 'name', 'displayName', 'label');
    if (id && name) camera.set(id, name);
    if (cameraId) aliases.set(cameraId, aliases.has(cameraId) ? null : name);
  }
  for (const [alias, name] of aliases) {
    if (name && !cameraIds.has(alias)) camera.set(alias, name);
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

  return { camera, site, zone, cameraInventoryAvailable: input.cameraInventoryAvailable !== false };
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

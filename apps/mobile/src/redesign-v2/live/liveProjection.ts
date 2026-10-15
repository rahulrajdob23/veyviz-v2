import { liveText } from './copy';
// apps/mobile/src/redesign-v2/live/liveProjection.ts
import { readString, resolveCameraName, resolveLocation } from '../state/records';
import type { CameraHealth, NameMaps } from '../state/records';
import {
  readCameraHealth,
  readStreamingHealth,
  type CameraStreamingHealth,
  resolveFloorName,
  resolveSiteName,
} from './records';

export type LiveCamera = {
  id: string;
  cameraId: string;
  resourceId: string;
  agentId: string | null;
  streamable: boolean;
  name: string;
  unnamed?: boolean;
  location: string;
  site: string | null;
  floor: string | null;
  zone: string | null;
  // Three states plus absent. A boolean cannot hold 'degraded', and collapsing it is
  // how a genuinely degraded camera gets painted as "Status unknown".
  health: CameraHealth | null;
  healthState?: CameraStreamingHealth;
  lastFrameAt?: string | null;
};

// The Live tab is a place tree, not a camera wall. The prototype computes a flat
// six-tile grid (line 1189) and never renders it - the wall is the design's rejected
// option. The screen's job is to answer "which of my places can I not see?" before it
// shows any video: three site cards and their verdict lines answer that, 210 tiles do
// not. It is also the cheap default, because a collapsed node contributes no tiles and
// therefore no preview sockets.
//
// A level whose name cannot be resolved is not rendered as a level at all - its
// children rise to the parent - rather than being given an invented heading or, worse,
// an identifier. Floor is that case today; see records.ts:resolveFloorName.
export type LiveZone = {
  key: string;
  name: string | null;
  cameraCount: number;
  cameras: LiveCamera[];
};
export type LiveFloor = { key: string; name: string | null; zoneCount: number; zones: LiveZone[] };
export type LiveSite = {
  key: string;
  name: string;
  cameraCount: number;
  // ONLY health === 'offline'. A recovering camera is not a camera the owner has lost,
  // and counting it here is the verdict line crying wolf - which is the one thing on
  // this screen an owner will actually act on (prototype line 1210: if(k==='down')sOff++).
  offlineCount: number;
  // Cameras the server says are present but not working properly. Counted separately
  // from offline because they are a different thing to act on - but counted at all,
  // because without this a site whose every camera was degraded read "all online"
  // directly underneath a header that said otherwise.
  degradedCount: number;
  // False when any camera in the site reported no status at all, which is what stops
  // the verdict line saying "all online" about cameras it never heard from.
  healthKnown: boolean;
  floors: LiveFloor[];
};

// A camera whose site cannot be named is still a camera the owner owns, so it is never
// dropped and never filed under an identifier. This heading says exactly what is known:
// these are cameras, and where they are is not.
const UNGROUPED_KEY = 'ungrouped';

// The row DOES carry a name: mobile-live.service.ts:97 emits
// `name: camera.name?.trim() || cameraId`. Read it first, or every operator's camera
// name is thrown away.
//
// That `|| cameraId` fallback is the catch: an unnamed camera arrives with its id AS
// the name. Rendering it unchecked would put a raw identifier in a label, which the
// spec forbids twice. So read `name`, reject it when it is really an id, and only then
// fall back. The key is `name`: there is no displayName and no label on this row.
// Exported so a caller passing this camera's name somewhere else can tell a real name
// apart from this stand-in, and decline to repeat the stand-in as though it were one.
export const UNNAMED_CAMERA_LABEL = 'Unnamed camera';
const UNNAMED = UNNAMED_CAMERA_LABEL;

// Only an explicit `false` is a refusal. A gateway that omits capabilities entirely -
// every fixture and every older build - must not have all its cameras silently turned
// unplayable, so an absent flag stays unknown and the agent id decides.
function refusesLive(row: unknown): boolean {
  if (row === null || typeof row !== 'object') return false;
  return (row as Record<string, unknown>).liveCapable === false;
}

// A name that equals the row's own identifier is the endpoint's fallback, not a name.
function readRowName(row: unknown, cameraId: string | null, id: string | null): string | null {
  const name = readString(row, 'name');
  if (!name) return null;
  return name === cameraId || name === id ? null : name;
}

// What `GET /api/mobile/v1/live/cameras` actually sends, captured from production
// on 2026-07-28 through the running app's own network layer:
//
//   identity.resourceId  identity.cameraId  identity.agentId
//   identity.siteId      identity.zoneId
//   location.cameraName
//   sourceStatus ("online")   availability ("available")
//   capabilities.live (boolean)   freshness.generatedAt / .completeness
//
// This projection - and every helper in records.ts - was written against a FLAT row
// (`cameraId`, `id`, `name`, `status`, `zoneLabel`), which is what the comments above
// still describe. Nothing on the wire matches that. `readString(row,'cameraId')` and
// `readString(row,'id')` both returned null, `addressable` was null, and the loop
// dropped all five real cameras on the first `continue` - so the Live tab showed
// "No cameras yet" while the server was sending five online cameras.
//
// The row is flattened once here rather than rewriting every read, so resolveLocation,
// resolveSiteName, resolveFloorName and readCameraHealth keep working unchanged. A row
// that is already flat passes straight through, which keeps older gateways and the
// existing fixtures working.
//
// ponytail: `availability` is carried on the wire but has nowhere to go - CameraHealth
// is online/offline/degraded only. A camera that is `sourceStatus: online` but
// `availability: unavailable` will read as online. Widen CameraHealth if that pairing
// shows up in the field.
function normaliseLiveRow(row: unknown): unknown {
  if (!row || typeof row !== 'object') return row;
  const record = row as Record<string, unknown>;
  const identity = record.identity;
  if (!identity || typeof identity !== 'object') return row;

  const id = identity as Record<string, unknown>;
  const location = (record.location ?? {}) as Record<string, unknown>;
  const capabilities = (record.capabilities ?? {}) as Record<string, unknown>;

  return {
    ...record,
    // The wire says per camera whether live view is offered at all. Nothing read it
    // before, so the client's only test of playability was "does it have an agent id".
    liveCapable: capabilities.live,
    cameraId: id.cameraId,
    id: id.resourceId ?? id.cameraId,
    resourceId: id.resourceId,
    agentId: id.agentId,
    siteId: id.siteId,
    floorId: id.floorId,
    zoneId: id.zoneId,
    name: location.cameraName,
    zoneLabel: location.zoneName,
    floorLabel: location.floorName,
    // readCameraHealth reads `status`; the wire calls it `sourceStatus`. Without this
    // every camera fell through its unrecognised branch and was reported degraded.
    status: record.sourceStatus,
  };
}

// Matches LastFrameAtSchema: only the owner's canonical UTC Hub receipt is a frame time.
export function readLastFrameAt(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) && epoch > 0 && new Date(epoch).toISOString() === value
    ? value : null;
}

export function projectLiveCameras(rows: unknown[], maps: NameMaps): LiveCamera[] {
  const cameras: LiveCamera[] = [];
  for (const rawRow of rows) {
    const row = normaliseLiveRow(rawRow);
    const cameraId = readString(row, 'cameraId');
    const id = readString(row, 'id');
    const addressable = cameraId ?? id;
    // A row with no identifier at all cannot be addressed, streamed or keyed. That is
    // the only reason to drop one - a missing name never is.
    if (!addressable) continue;

    const agentId = readString(row, 'agentId');
    // Resolve against both identifier forms, because getCameras rows are indexed by
    // cameraId and by id and either may be the one that carries the name.
    // Prefer the name on the row itself; fall back to the lookup maps for rows whose
    // name was really the id; only then use the generic label.
    const resolvedName =
      readRowName(row, cameraId, id) ??
      resolveCameraName(maps, cameraId) ??
      resolveCameraName(maps, id);
    const name = resolvedName ?? UNNAMED;
    // The endpoint's key is zoneLabel (mobile-live.service.ts:92-111). Reading a
    // zoneName that does not exist drops every camera into the catch-all group while
    // the correct zone name sits unread on the row.
    const zone =
      readString(row, 'zoneLabel') ?? maps.zone.get(readString(row, 'zoneId') ?? '') ?? null;

    cameras.push({
      id: id ?? addressable,
      cameraId: addressable,
      // The payload has no resourceId, so none is read: the row's own id is what
      // the playback pool wants here. cameraId is a different identifier and the
      // gateway rejects it.
      resourceId: id ?? addressable,
      agentId,
      // No agent id means no video session at all - the playback pool cannot key one
      // without it. A camera the server says does not offer live view is equally
      // unplayable, and offering it anyway is how a "Connecting" tile that can never
      // succeed gets put in front of an owner.
      streamable: Boolean(agentId) && !refusesLive(row),
      name,
      unnamed: resolvedName === null,
      location: resolveLocation(maps, row),
      site: resolveSiteName(maps, row),
      floor: resolveFloorName(row),
      zone,
      lastFrameAt: readLastFrameAt((row as Record<string, unknown>).lastFrameAt),
      health: readCameraHealth(row),
      ...(readStreamingHealth(row) ? { healthState: readStreamingHealth(row) } : {}),
    });
  }
  return cameras;
}

// Unnamed levels sort first - their cameras render straight under the parent, so
// pushing them below named siblings would separate a heading from the tiles that sit
// under it. The catch-all site sorts last for the opposite reason: it is the least
// informative card on the screen.
function byName(left: { name: string | null }, right: { name: string | null }): number {
  if (left.name === right.name) return 0;
  if (left.name === null) return -1;
  if (right.name === null) return 1;
  return left.name.localeCompare(right.name);
}

export function buildLiveTree(cameras: readonly LiveCamera[]): LiveSite[] {
  // site name -> floor name -> zone name, keyed by the resolved human name because that
  // is what the owner is grouping by; ids never enter the key and never reach a heading.
  const sites = new Map<string | null, Map<string | null, Map<string | null, LiveCamera[]>>>();
  for (const camera of cameras) {
    const siteName = camera.site;
    let floors = sites.get(siteName);
    if (!floors) sites.set(siteName, (floors = new Map()));
    let zones = floors.get(camera.floor);
    if (!zones) floors.set(camera.floor, (zones = new Map()));
    const bucket = zones.get(camera.zone);
    if (bucket) bucket.push(camera);
    else zones.set(camera.zone, [camera]);
  }

  const tree: LiveSite[] = [];
  for (const [siteName, floorMap] of Array.from(sites)) {
    const siteKey = siteName === null ? UNGROUPED_KEY : `site:${siteName}`;
    const floors: LiveFloor[] = [];
    let cameraCount = 0;
    let offlineCount = 0;
    let degradedCount = 0;
    let healthKnown = true;
    for (const [floorName, zoneMap] of Array.from(floorMap)) {
      const floorKey = `${siteKey}/floor:${floorName ?? ''}`;
      const zones: LiveZone[] = [];
      for (const [zoneName, zoneCameras] of Array.from(zoneMap)) {
        cameraCount += zoneCameras.length;
        for (const camera of zoneCameras) {
          if (camera.health === 'offline') offlineCount += 1;
          if (camera.health === 'degraded') degradedCount += 1;
          if (camera.health === null) healthKnown = false;
        }
        zones.push({
          key: `${floorKey}/zone:${zoneName ?? ''}`,
          name: zoneName,
          cameraCount: zoneCameras.length,
          cameras: zoneCameras,
        });
      }
      zones.sort(byName);
      floors.push({ key: floorKey, name: floorName, zoneCount: zones.length, zones });
    }
    floors.sort(byName);
    tree.push({
      key: siteKey,
      name: siteName ?? liveText('otherCameras'),
      cameraCount,
      offlineCount,
      degradedCount,
      healthKnown,
      floors,
    });
  }
  return tree.sort((left, right) => {
    if (left.key === UNGROUPED_KEY) return 1;
    if (right.key === UNGROUPED_KEY) return -1;
    return byName(left, right);
  });
}

export function filterLiveCameras(cameras: readonly LiveCamera[], search: string): LiveCamera[] {
  const needle = search.trim().toLowerCase();
  if (!needle) return [...cameras];
  return cameras.filter(
    (camera) =>
      camera.name.toLowerCase().includes(needle) || camera.location.toLowerCase().includes(needle),
  );
}

// apps/mobile/src/redesign-v2/live/liveProjection.ts
import { readCameraHealth, readString, resolveCameraName, resolveLocation } from './records';
import type { CameraHealth, NameMaps } from './records';

export type LiveCamera = {
  id: string;
  cameraId: string;
  resourceId: string;
  agentId: string | null;
  streamable: boolean;
  name: string;
  location: string;
  zone: string | null;
  // Three states plus absent. A boolean cannot hold 'degraded', and collapsing it is
  // how a genuinely degraded camera gets painted as "Status unknown".
  health: CameraHealth | null;
};

export type LiveGroup = { key: string; title: string; cameras: LiveCamera[] };

const UNGROUPED = 'Other cameras';

// The row DOES carry a name: mobile-live.service.ts:97 emits
// `name: camera.name?.trim() || cameraId`. Read it first, or every operator's camera
// name is thrown away.
//
// That `|| cameraId` fallback is the catch: an unnamed camera arrives with its id AS
// the name. Rendering it unchecked would put a raw identifier in a label, which the
// spec forbids twice. So read `name`, reject it when it is really an id, and only then
// fall back. The key is `name`: there is no displayName and no label on this row.
const UNNAMED = 'Unnamed camera';

// A name that equals the row's own identifier is the endpoint's fallback, not a name.
function readRowName(row: unknown, cameraId: string | null, id: string | null): string | null {
  const name = readString(row, 'name');
  if (!name) return null;
  return name === cameraId || name === id ? null : name;
}

export function projectLiveCameras(rows: unknown[], maps: NameMaps): LiveCamera[] {
  const cameras: LiveCamera[] = [];
  for (const row of rows) {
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
    const name =
      readRowName(row, cameraId, id) ??
      resolveCameraName(maps, cameraId) ??
      resolveCameraName(maps, id) ??
      UNNAMED;
    // The endpoint's key is zoneLabel (mobile-live.service.ts:92-111). Reading a
    // zoneName that does not exist drops every camera into the catch-all group while
    // the correct zone name sits unread on the row.
    const zone =
      readString(row, 'zoneLabel') ?? maps.zone.get(readString(row, 'zoneId') ?? '') ?? null;

    cameras.push({
      id: id ?? addressable,
      cameraId: addressable,
      // The payload has no resourceId, so none is read. v1 passes the row's id
      // (NativeApp.tsx:633); cameraId is a different identifier and the gateway
      // rejects it here.
      resourceId: id ?? addressable,
      agentId,
      // No agent id means no preview socket and no WHEP peer - requestSdPreviewTicket
      // throws on a blank agent id and gridKey returns undefined without one.
      streamable: Boolean(agentId),
      name,
      location: resolveLocation(maps, row),
      zone,
      // The row carries no timestamp of any kind, so this projection emits none. A
      // freshness field here would be null for every camera in every tenant.
      health: readCameraHealth(row),
    });
  }
  return cameras;
}

export function groupLiveCameras(cameras: readonly LiveCamera[]): LiveGroup[] {
  const groups = new Map<string, LiveGroup>();
  for (const camera of cameras) {
    const title = camera.zone ?? UNGROUPED;
    const existing = groups.get(title);
    if (existing) existing.cameras.push(camera);
    else groups.set(title, { key: title, title, cameras: [camera] });
  }
  // Named zones first in alphabetical order, with the catch-all last.
  return Array.from(groups.values()).sort((left, right) => {
    if (left.title === UNGROUPED) return 1;
    if (right.title === UNGROUPED) return -1;
    return left.title.localeCompare(right.title);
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

import { liveText } from './copy';
// The reader rules that are the Live tree's own. Everything else this tab reads
// rows with - readString, buildNameMaps, resolveCameraName, resolveLocation,
// NameMaps, CameraHealth - now lives in `state/records.ts`, which is where the
// foundation plan always put it; this file used to hold a full second copy of
// all of it.
import { readString, type CameraHealth, type NameMaps } from '../state/records';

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
//
// Deliberately reads `status` alone, where Home's twin prefers `sourceStatus`: that is
// the one real difference between the two, and it is why they are not one function.
export function readCameraHealth(row: unknown): CameraHealth | null {
  const status = readString(row, 'status');
  if (!status) return null;
  return status === 'online' || status === 'offline' || status === 'degraded' ? status : null;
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

export type CameraStreamingHealth =
  | 'idle'
  | 'starting'
  | 'streaming'
  | 'stream_fault'
  | 'offline'
  | 'status_unavailable';
export function readStreamingHealth(row: unknown): CameraStreamingHealth | undefined {
  const value = readString(row, 'healthState');
  return value &&
    ['idle', 'starting', 'streaming', 'stream_fault', 'offline', 'status_unavailable'].includes(
      value,
    )
    ? (value as CameraStreamingHealth)
    : undefined;
}
export function streamingHealthLabel(health: CameraStreamingHealth): string {
  return {
    idle: liveText('onlineIdle'),
    starting: liveText('starting'),
    streaming: liveText('streaming'),
    stream_fault: liveText('streamFault'),
    offline: liveText('offline'),
    status_unavailable: liveText('streamingUnavailable'),
  }[health];
}

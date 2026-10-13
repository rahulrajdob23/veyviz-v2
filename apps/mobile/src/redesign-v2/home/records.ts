// The one reader rule that is Home's own. Everything else this tab reads rows
// with - readString, readBoolean, buildNameMaps, resolveCameraName,
// resolveLocation, NameMaps, CameraHealth - now lives in `state/records.ts`,
// which is where the foundation plan always put it; this file used to hold a
// full second copy of all of it.
import { readString, type CameraHealth } from '../state/records';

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
// exactly as before. This is deliberately NOT the same rule as `live/records.ts`'s
// twin, which is why the two are still separate functions in separate files.
export function readCameraHealth(row: unknown): CameraHealth | null {
  const status = readString(row, 'sourceStatus', 'status');
  if (!status) return null;
  return status === 'online' || status === 'offline' || status === 'degraded' ? status : null;
}

// Saving zones is a whole-camera replace, so the editor must know which camera the zones currently
// on screen were read from. A boolean "the last read failed" cannot answer that: it still holds the
// PREVIOUS camera's verdict while the newly selected camera's read is in flight, so a Clear issued
// during that window writes an empty (or the previous camera's) zone list onto the new camera.
// Carrying the camera key instead makes "in flight", "read failed" and "read a different camera"
// the same, safe answer.
export type ZonesReadForCamera = string | null;

/** A read that is in flight, or that failed, attributes the canvas to no camera at all. */
export const ZONES_NOT_READ: ZonesReadForCamera = null;

export function zonesReadFrom(cameraKey: string, gotZones: boolean): ZonesReadForCamera {
  return gotZones && cameraKey.length > 0 ? cameraKey : ZONES_NOT_READ;
}

export function canReplaceCameraZones(
  readForCamera: ZonesReadForCamera,
  cameraKey: string,
): boolean {
  return cameraKey.length > 0 && readForCamera === cameraKey;
}

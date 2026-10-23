import { createHash } from 'node:crypto';

export function forensicsFaceSearchSourceEpoch(
  recording: Record<string, unknown>,
  faceAttachmentId: unknown,
): string {
  const fields = [
    recording.id,
    recording.cameraId,
    recording.zoneId ?? null,
    recording.siteId ?? null,
    recording.tStart,
    recording.tEnd,
    recording.vaultKey,
    recording.sizeBytes ?? null,
    faceAttachmentId,
  ];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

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

export function forensicsPhotoSearchSourceEpoch(recording: Record<string, unknown>, subject: {
  subjectRef: string; version: string; sha256: string; policyRevision: string;
}): string {
  return forensicsFaceSearchSourceEpoch(recording, {
    kind: 'photo', subjectRef: subject.subjectRef, version: subject.version,
    sha256: subject.sha256, policyRevision: subject.policyRevision,
  });
}

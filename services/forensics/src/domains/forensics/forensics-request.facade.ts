import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  ForensicsSearchStartSchema,
  type ForensicsSearchSource,
  type ForensicsSearchStart,
} from '../../services/forensics.types';

/**
 * Rows returned by the topology camera registry lookup. Declared once here — the owner facade
 * imports it rather than keeping a second copy that can drift away from this one.
 */
export type CameraRegistryItem = {
  id?: string;
  cameraId?: string;
  zoneId?: string;
  site?: string;
};

type RequestedBy = {
  sub: string;
  email?: string;
  principalType?: 'user' | 'client' | 'device';
  sid?: string;
  jti?: string;
};

type FaceAttachment = {
  id?: string;
  url?: string;
  label?: string;
  uploadedAt?: string;
  uploadedBy?: string;
  meta?: Record<string, unknown>;
};

type WatchlistPersonContext = {
  id?: string;
  name?: string;
  riskLevel?: 'low' | 'medium' | 'high';
  similarityThreshold?: number;
  attachments?: FaceAttachment[];
};

type RecordingContext = {
  recordingId: string;
  tStart?: unknown;
  tEnd?: unknown;
  cameraId?: string;
  zoneId?: string;
  meta?: Record<string, unknown>;
  signedUrl?: string;
  cameraRegistry?: CameraRegistryItem[];
};

export type ForensicsFacadeStartInput = {
  featureEnabled: boolean;
  request: {
    requestId?: string;
    personIds: string[];
    source: ForensicsSearchSource;
  };
  requestedBy?: RequestedBy;
  allowedCameraIds: string[];
  watchlistPeople: WatchlistPersonContext[];
  recording?: RecordingContext;
};

export function prepareForensicsSearchRequest(
  input: ForensicsFacadeStartInput,
): ForensicsSearchStart {
  if (!input.featureEnabled) {
    throw new ForbiddenException('Forensics search is disabled for this tenant');
  }

  const personIds = uniqueReferences(input.request.personIds);
  if (!personIds.length) {
    throw new BadRequestException('At least one personId is required');
  }

  const peopleById = new Map(
    input.watchlistPeople
      .map((person) => [normalizeReference(person.id), person] as const)
      .filter((entry): entry is [string, WatchlistPersonContext] => Boolean(entry[0])),
  );
  const people = personIds.flatMap((personId) => {
    const person = peopleById.get(personId);
    if (!person) {
      return [];
    }
    const faceReferences = buildFaceReferences(person.attachments);
    const primaryFace = faceReferences[0];
    const personName = normalizeReference(person.name);
    if (!primaryFace || !personName) {
      return [];
    }
    return [
      {
        personId,
        personName,
        riskLevel: person.riskLevel,
        similarityThreshold: person.similarityThreshold,
        faceUrl: primaryFace.faceUrl,
        faceLabel: primaryFace.faceLabel,
        faceReferences,
      },
    ];
  });
  if (!people.length) {
    throw new BadRequestException(
      'None of the selected watchlist people has a usable face attachment',
    );
  }

  const source = prepareSource(input);
  const parsed = ForensicsSearchStartSchema.safeParse({
    requestId: normalizeReference(input.request.requestId),
    source,
    people,
    requestedBy: input.requestedBy,
  });
  if (!parsed.success) {
    throw new BadRequestException('Face search source or face references are invalid');
  }
  return parsed.data;
}

function prepareSource(input: ForensicsFacadeStartInput): ForensicsSearchSource {
  const requested = input.request.source;
  if (requested.type === 'approvedUrl') {
    const cameraId = normalizeReference(requested.cameraId);
    if (!cameraId) {
      throw new BadRequestException('approvedUrl searches require cameraId context');
    }
    assertCameraAllowed(cameraId, input.allowedCameraIds);
    return { ...requested, cameraId };
  }

  const recording = input.recording;
  if (
    !recording ||
    normalizeReference(recording.recordingId) !== normalizeReference(requested.recordingId)
  ) {
    throw new NotFoundException(`Recording ${requested.recordingId} not found`);
  }

  const camera = findCameraRecord(recording.cameraRegistry ?? [], recording.cameraId);
  const actualCameraId = normalizeReference(camera?.id ?? recording.cameraId ?? camera?.cameraId);
  const actualZoneId = normalizeReference(recording.zoneId ?? camera?.zoneId);
  const actualSiteId = normalizeReference(camera?.site ?? recording.meta?.siteId);
  assertContextMatches('cameraId', requested.cameraId, actualCameraId);
  assertContextMatches('zoneId', requested.zoneId, actualZoneId);
  assertContextMatches('siteId', requested.siteId, actualSiteId);
  if (!actualCameraId) {
    throw new BadRequestException('recording does not contain registered camera context');
  }
  assertCameraAllowed(actualCameraId, input.allowedCameraIds);

  const signedUrl = normalizeReference(recording.signedUrl);
  if (!signedUrl) {
    throw new BadRequestException(
      `Recording ${requested.recordingId} has no readable media source`,
    );
  }
  return {
    type: 'recording',
    recordingId: requested.recordingId,
    cameraId: actualCameraId,
    zoneId: actualZoneId,
    siteId: actualSiteId,
    url: signedUrl,
    recordingInterval: ownerRecordingInterval(recording),
  };
}

function ownerRecordingInterval(recording: RecordingContext) {
  if (recording.tStart === undefined || recording.tEnd === undefined) return undefined;
  const { tStart, tEnd } = recording;
  if (typeof tStart !== 'number' || typeof tEnd !== 'number' || !Number.isSafeInteger(tStart) || !Number.isSafeInteger(tEnd) ||
    Math.abs(tStart) > 8640000000000000 || Math.abs(tEnd) > 8640000000000000 || tStart >= tEnd) {
    throw new BadRequestException('Recording owner interval is invalid');
  }
  return { from: new Date(tStart).toISOString(), to: new Date(tEnd).toISOString(), basis: 'recordings_owner' as const };
}

function buildFaceReferences(attachments: FaceAttachment[] | undefined) {
  return (attachments ?? []).flatMap((attachment) => {
    const faceUrl = normalizeReference(attachment.url);
    if (!faceUrl) {
      return [];
    }
    const snapshotUrl = [
      attachment.meta?.snapshotUrl,
      attachment.meta?.snapshot_url,
      attachment.meta?.imageUrl,
      attachment.meta?.image_url,
    ]
      .map(normalizeReference)
      .find(Boolean);
    return [
      {
        faceUrl,
        attachmentId: normalizeReference(attachment.id),
        faceLabel: normalizeReference(attachment.label),
        snapshotUrl,
        uploadedAt: normalizeReference(attachment.uploadedAt),
        uploadedBy: normalizeReference(attachment.uploadedBy),
      },
    ];
  });
}

function findCameraRecord(
  cameras: CameraRegistryItem[],
  recordingCameraId: unknown,
): CameraRegistryItem | undefined {
  const expected = normalizeComparableReference(recordingCameraId);
  if (!expected) {
    return undefined;
  }
  return cameras.find(
    (camera) =>
      normalizeComparableReference(camera.id) === expected ||
      normalizeComparableReference(camera.cameraId) === expected,
  );
}

function assertContextMatches(
  label: 'cameraId' | 'zoneId' | 'siteId',
  provided: unknown,
  actual: unknown,
) {
  const normalizedProvided = normalizeComparableReference(provided);
  const normalizedActual = normalizeComparableReference(actual);
  if (normalizedProvided && normalizedActual && normalizedProvided !== normalizedActual) {
    throw new BadRequestException(`${label} does not match the selected recording`);
  }
}

function assertCameraAllowed(cameraId: string, allowedCameraIds: string[]) {
  const allowed = new Set(allowedCameraIds.map(normalizeComparableReference).filter(Boolean));
  if (!allowed.has(normalizeComparableReference(cameraId))) {
    throw new ForbiddenException('forensics source camera access denied');
  }
}

function uniqueReferences(values: unknown[]): string[] {
  return Array.from(
    new Set(values.map(normalizeReference).filter((value): value is string => Boolean(value))),
  );
}

function normalizeReference(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  return value.trim() || undefined;
}

function normalizeComparableReference(value: unknown): string | undefined {
  return normalizeReference(value)?.toLowerCase();
}

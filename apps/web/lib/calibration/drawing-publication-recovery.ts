import type { CameraCalibrationDraftInput, CameraCalibrationModel } from '@veyviz/shared';

export function prepareDrawingPublicationDraft(
  draft: CameraCalibrationModel | null,
  dirty: boolean,
  publishedDraftUpdatedAt: string | undefined,
  recoveredDraftUpdatedAt: string | undefined,
  save: (input?: CameraCalibrationDraftInput) => Promise<CameraCalibrationModel | null>,
) {
  if (!draft || dirty) return save();
  if (draft.audit.updatedAt !== publishedDraftUpdatedAt || draft.audit.updatedAt === recoveredDraftUpdatedAt) return draft;
  const { schemaVersion, frame, entranceLines, perimeterPolygons, ignoreRegions, detectionGate, drawingRuleSet, validationErrors } = draft;
  return save({ schemaVersion, frame, entranceLines, perimeterPolygons, ignoreRegions, detectionGate, drawingRuleSet,
    validationErrors, expectedDraftUpdatedAt: draft.audit.updatedAt });
}

// Called only by the operator's explicit Publish action. A transport failure preserves the
// pending identity; resolving it never generates a replacement request or saves a draft.
export async function retryUncertainDrawingPublication<T, P>(
  pending: P | null,
  publish: (input: P) => Promise<T>,
  clear: () => void,
): Promise<T | null> {
  if (!pending) return null;
  const result = await publish(pending);
  clear();
  return result;
}

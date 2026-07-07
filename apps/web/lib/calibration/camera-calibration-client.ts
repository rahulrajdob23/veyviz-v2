import type {
  AiRuleCriteria,
  CameraCalibrationDraftInput,
  CameraCalibrationFrameCreateInput,
  CameraCalibrationFrameRecord,
  CameraCalibrationModel,
} from '@veyviz/shared';
import type { CameraCalibrationReadinessState } from './camera-calibration-readiness';

export type CameraCalibrationState = {
  data?: {
    draft?: CameraCalibrationModel | null;
    published?: CameraCalibrationModel | null;
  };
};

type PublishPayload = {
  expectedDraftVersion?: number;
  changeReason?: string;
};

async function readJson<T>(response: Response): Promise<T> {
  const payload = (await response.json()) as T;
  if (!response.ok) {
    const error = new Error(`Request failed with status ${response.status}`) as Error & {
      status?: number;
      payload?: T;
    };
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function calibrationPath(registryId: string) {
  return `/web-api/topology/cameras/${encodeURIComponent(registryId)}/calibration`;
}

function calibrationFramePath(registryId: string) {
  return `/web-api/topology/cameras/${encodeURIComponent(registryId)}/calibration-frame`;
}

function calibrationReadinessPath(registryId: string) {
  return `/web-api/topology/cameras/${encodeURIComponent(registryId)}/calibration-readiness`;
}

function aiRuleCriteriaPath(registryId: string) {
  return `/web-api/topology/cameras/${encodeURIComponent(registryId)}/ai-rule-criteria`;
}

export async function getCameraCalibration(registryId: string) {
  const response = await fetch(calibrationPath(registryId), {
    cache: 'no-store',
  });
  return readJson<CameraCalibrationState>(response);
}

export async function saveCameraCalibrationDraft(
  registryId: string,
  payload: CameraCalibrationDraftInput,
) {
  const response = await fetch(calibrationPath(registryId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return readJson<{ data: CameraCalibrationModel }>(response);
}

export async function publishCameraCalibration(registryId: string, payload?: PublishPayload) {
  const response = await fetch(`${calibrationPath(registryId)}/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return readJson<{ data: CameraCalibrationModel }>(response);
}

export async function deleteCameraCalibration(registryId: string) {
  const response = await fetch(calibrationPath(registryId), {
    method: 'DELETE',
  });
  return readJson(response);
}

export async function createCameraCalibrationFrame(
  registryId: string,
  payload: CameraCalibrationFrameCreateInput,
) {
  const response = await fetch(calibrationFramePath(registryId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return readJson<{ data: CameraCalibrationFrameRecord }>(response);
}

export async function getCameraCalibrationFrame(registryId: string, frameId?: string) {
  const suffix = frameId ? `?frameId=${encodeURIComponent(frameId)}` : '';
  const response = await fetch(`${calibrationFramePath(registryId)}${suffix}`, {
    cache: 'no-store',
  });
  return readJson<{ data: CameraCalibrationFrameRecord | null }>(response);
}

export async function getCameraCalibrationReadiness(registryId: string) {
  const response = await fetch(calibrationReadinessPath(registryId), {
    cache: 'no-store',
  });
  return readJson<CameraCalibrationReadinessState>(response);
}

export async function getAiRuleCriteria(registryId: string, calibrationVersion?: number) {
  const suffix = calibrationVersion ? `?calibrationVersion=${calibrationVersion}` : '';
  const response = await fetch(`${aiRuleCriteriaPath(registryId)}${suffix}`, {
    cache: 'no-store',
  });
  return readJson<{ data: Array<{ criteria: AiRuleCriteria; active: boolean }> }>(response);
}

export async function activateAiRuleCriteria(registryId: string, payload: Record<string, unknown>) {
  const response = await fetch(aiRuleCriteriaPath(registryId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return readJson<{ data: { criteria: AiRuleCriteria; active: boolean } }>(response);
}

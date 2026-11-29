import type {
  AiRuleCriteria,
  CameraCalibrationDraftInput,
  CameraCalibrationFrameCreateInput,
  CameraCalibrationFrameRecord,
  CameraCalibrationModel,
} from '@veyviz/shared';
import {
  CameraCalibrationPublishInputSchema,
  type CameraCalibrationPublishInput,
} from '@veyviz/shared/dist/domain/camera-calibration';
import type { CameraCalibrationReadinessState } from './camera-calibration-readiness';
import type { DrawingRuntimeCapabilitiesV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import {MeasurementCurrentOutputResultSchema} from '@veyviz/contracts/dist/measurement-current-output-v1';

type ScopedCalibrationRequest = { scope: string | null; signal?: AbortSignal };

function calibrationFetch(path: string, init: RequestInit, request?: ScopedCalibrationRequest) {
  return request
    ? authenticatedFetch(request.scope, path, { ...init, signal: request.signal })
    : fetch(path, init);
}

export type CameraCalibrationState = {
  data?: {
    draft?: CameraCalibrationModel | null;
    published?: CameraCalibrationModel | null;
    publishedDraftUpdatedAt?: string;
    canonicalRuntimeCapabilities?: DrawingRuntimeCapabilitiesV2 | null;
  };
};

function pendingPublicationKey(scope: string, registryId: string) {
  return `drawing-publication:${JSON.stringify([scope, registryId])}`;
}

export function readPendingCameraPublication(scope: string, registryId: string) {
  const stored = localStorage.getItem(pendingPublicationKey(scope, registryId));
  return stored ? CameraCalibrationPublishInputSchema.parse(JSON.parse(stored)) : null;
}

export function savePendingCameraPublication(
  scope: string,
  registryId: string,
  input: CameraCalibrationPublishInput,
) {
  localStorage.setItem(pendingPublicationKey(scope, registryId), JSON.stringify(input));
}

export function clearPendingCameraPublication(scope: string, registryId: string) {
  localStorage.removeItem(pendingPublicationKey(scope, registryId));
}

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

export async function getCameraCalibration(registryId: string, request?: ScopedCalibrationRequest) {
  const response = await calibrationFetch(calibrationPath(registryId), {
    cache: 'no-store',
  }, request);
  return readJson<CameraCalibrationState>(response);
}

export async function getCameraCalibrationAtVersion(registryId: string, version: number, request: ScopedCalibrationRequest) {
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('A positive calibration revision is required');
  const response = await calibrationFetch(`${calibrationPath(registryId)}?version=${version}`, { cache: 'no-store' }, request);
  return readJson<CameraCalibrationState>(response);
}

export async function saveCameraCalibrationDraft(
  registryId: string,
  payload: CameraCalibrationDraftInput,
  request?: ScopedCalibrationRequest,
) {
  const response = await calibrationFetch(calibrationPath(registryId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, request);
  return readJson<{ data: CameraCalibrationModel }>(response);
}

export async function publishCameraCalibration(
  registryId: string,
  payload: CameraCalibrationPublishInput,
  request?: ScopedCalibrationRequest,
) {
  const response = await calibrationFetch(`${calibrationPath(registryId)}/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  }, request);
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
  request?: ScopedCalibrationRequest,
) {
  const response = await calibrationFetch(calibrationFramePath(registryId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, request);
  return readJson<{ data: CameraCalibrationFrameRecord }>(response);
}

export async function getCameraCalibrationFrame(registryId: string, frameId?: string) {
  const suffix = frameId ? `?frameId=${encodeURIComponent(frameId)}` : '';
  const response = await fetch(`${calibrationFramePath(registryId)}${suffix}`, {
    cache: 'no-store',
  });
  return readJson<{ data: CameraCalibrationFrameRecord | null }>(response);
}

export async function getCameraCalibrationReadiness(registryId: string, request?: ScopedCalibrationRequest) {
  const response = await calibrationFetch(calibrationReadinessPath(registryId), {
    cache: 'no-store',
  }, request);
  return readJson<CameraCalibrationReadinessState>(response);
}

export async function getCameraCurrentOutput(registryId:string,tenantId:string,calibrationVersion:number,request:ScopedCalibrationRequest){
  const response=await calibrationFetch(`${calibrationReadinessPath(registryId)}?view=output-v1`,{cache:'no-store'},request);
  const result=MeasurementCurrentOutputResultSchema.parse(await readJson<unknown>(response));
  if(result.data.registryId!==registryId||result.data.tenantId!==tenantId||result.data.calibrationVersion!==calibrationVersion)throw new Error('Current output scope changed');
  return result.data;
}

export async function getAiRuleCriteria(registryId: string, calibrationVersion?: number, request?: ScopedCalibrationRequest) {
  const suffix = calibrationVersion ? `?calibrationVersion=${calibrationVersion}` : '';
  const response = await calibrationFetch(`${aiRuleCriteriaPath(registryId)}${suffix}`, {
    cache: 'no-store',
  }, request);
  return readJson<{ data: Array<{ criteria: AiRuleCriteria; active: boolean }> }>(response);
}

export async function activateAiRuleCriteria(registryId: string, payload: Record<string, unknown>, request?: ScopedCalibrationRequest) {
  const response = await calibrationFetch(aiRuleCriteriaPath(registryId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, request);
  return readJson<{ data: { criteria: AiRuleCriteria; active: boolean } }>(response);
}

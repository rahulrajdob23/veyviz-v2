import { ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import {
  ForensicsEvidenceUploadGrantSchema,
  ForensicsEvidencePolicyBindingsSchema,
  type ForensicsEvidenceUploadGrant,
  type ForensicsEvidenceUploadRequest,
  type ForensicsEvidenceUploadLookup,
  type ForensicsEvidenceObjectMetadata,
} from '@veyviz/contracts';
import type { ForensicsSearchRecord, ForensicsSearchTask } from './forensics.types';

export function evidenceUploadTask(record: ForensicsSearchRecord, taskId: string, clientId: string, activeOnly = true) {
  const task = record.tasks.find((item) => item.taskId === taskId);
  if (!task) throw new NotFoundException('Forensics task not found');
  if (task.callbackAssignmentVersion === 1 && !task.assignedCallbackClientId)
    throw new ServiceUnavailableException('Forensics task has no committed upload client assignment');
  if (task.assignedCallbackClientId && task.assignedCallbackClientId !== clientId)
    throw new ForbiddenException('Forensics task is assigned to another client');
  if (activeOnly) assertActiveEvidenceTask(task);
  // Legacy tasks acquire the exact configured, verified callback client on first reservation.
  task.assignedCallbackClientId ??= clientId;
  return task;
}

function assertActiveEvidenceTask(task: ForensicsSearchTask) {
  if (task.status === 'done' || task.status === 'error' ||
      ['completed', 'failed', 'timed_out', 'cancelled'].includes(task.internalStatus ?? ''))
    throw new ConflictException('Forensics task is not active');
}

export function reserveEvidenceUpload(record: ForensicsSearchRecord, request: ForensicsEvidenceUploadRequest,
  clientId: string, now = Date.now()): ForensicsEvidenceUploadGrant {
  if (request.searchId !== record.id) throw new NotFoundException('Forensics search not found');
  const task = evidenceUploadTask(record, request.taskId, clientId, false);
  const prior = task.evidenceUploads?.find((grant) => grant.request.requestId === request.requestId);
  if (prior) {
    if (!isDeepStrictEqual(prior.request, request) || prior.serviceClientId !== clientId)
      throw new ConflictException('Forensics upload requestId conflicts with its reservation');
    if (!prior.completedAt) assertActiveEvidenceTask(task);
    if (!prior.completedAt && prior.expiresAt <= now) throw new ConflictException('Forensics upload grant expired');
    return prior;
  }
  assertActiveEvidenceTask(task);
  if ((task.evidenceUploads?.length ?? 0) >= 1000) throw new ConflictException('Forensics task upload limit reached');
  if (task.evidenceUploads?.some((grant) => grant.request.resultId === request.resultId && grant.request.kind === request.kind &&
      (grant.completedAt || grant.expiresAt > now)))
    throw new ConflictException('Forensics result evidence is already reserved');
  let binding;
  try {
    binding = ForensicsEvidencePolicyBindingsSchema.parse(JSON.parse(process.env.FORENSICS_EVIDENCE_POLICY_BINDINGS_JSON ?? '{}'))[record.tenantId];
  } catch { throw new ServiceUnavailableException('Forensics evidence policy binding is invalid'); }
  if (!binding) throw new ServiceUnavailableException('Forensics evidence existing tenant policy binding is not configured');
  const { bucket, retentionDays } = binding;
  const retentionPolicyRef = `${binding.policyId}:${binding.bindingRef}`;
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4' }[request.contentType];
  const objectKey = `tenants/${record.tenantId}/forensics/uploads/${record.id}/${task.taskId}/${request.resultId}/${request.kind}-${request.requestId}.${extension}`;
  if (binding.storageBinding && !record.source.cameraId) throw new ServiceUnavailableException('Forensics evidence camera binding unavailable');
  const storedObject = binding.storageBinding ? { provider: binding.storageBinding.provider, bindingId: binding.storageBinding.id, bindingRevision: binding.storageBinding.revision, tenantId: record.tenantId, cameraId: record.source.cameraId!, owner: 'forensics' as const, objectKey } : undefined;
  const grant = ForensicsEvidenceUploadGrantSchema.parse({ request, tenantId: record.tenantId,
    serviceClientId: clientId, bucket, objectKey, retentionPolicyRef, retentionDays,
    storedObject,
    locator: storedObject ? `veyviz-evidence://object/${encodeURIComponent(storedObject.bindingId)}/${objectKey}` : `https://storage.googleapis.com/${bucket}/${objectKey}`, expiresAt: now + 300_000 });
  (task.evidenceUploads ??= []).push(grant);
  return grant;
}

export function lookupEvidenceUpload(record: ForensicsSearchRecord, lookup: ForensicsEvidenceUploadLookup,
  clientId: string, now = Date.now()) {
  if (lookup.searchId !== record.id) throw new NotFoundException('Forensics search not found');
  const task = evidenceUploadTask(record, lookup.taskId, clientId, false);
  const grant = task.evidenceUploads?.find((item) => item.request.requestId === lookup.requestId);
  if (!grant || grant.serviceClientId !== clientId) throw new NotFoundException('Forensics upload grant not found');
  if (!grant.completedAt) assertActiveEvidenceTask(task);
  if (!grant.completedAt && grant.expiresAt <= now) throw new ConflictException('Forensics upload grant expired');
  return grant;
}

export function completeEvidenceUpload(grant: ForensicsEvidenceUploadGrant, metadata: ForensicsEvidenceObjectMetadata,
  now = Date.now()) {
  if (metadata.byteLength !== grant.request.byteLength || metadata.contentType !== grant.request.contentType || metadata.md5 !== grant.request.md5)
    throw new ConflictException('Forensics evidence object does not match its reservation');
  if (grant.generation && grant.generation !== metadata.generation)
    throw new ConflictException('Forensics evidence object generation changed');
  if (grant.objectVersion && grant.objectVersion !== metadata.objectVersion) throw new ConflictException('Forensics evidence object version changed');
  if (grant.storedObject?.provider === 's3' && !metadata.objectVersion) throw new ConflictException('Forensics evidence native version unavailable');
  if (grant.uploadedAt && grant.uploadedAt !== metadata.timeCreated)
    throw new ConflictException('Forensics evidence object creation time changed');
  grant.generation = metadata.generation;
  grant.objectVersion = metadata.objectVersion;
  if (grant.storedObject) grant.storedObject.version = metadata.objectVersion ?? metadata.generation;
  grant.uploadedAt = metadata.timeCreated;
  grant.temporaryHold = metadata.temporaryHold;
  grant.eventBasedHold = metadata.eventBasedHold;
  grant.completedAt ??= now;
  return grant;
}

/** New uploads cannot be referenced until the exact result object has been verified. */
export function assertUploadedCallbackEvidence(task: ForensicsSearchTask, body: unknown) {
  const grants = task.evidenceUploads ?? [];
  const walk = (value: unknown, resultId?: string) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach((item) => walk(item, resultId)); return; }
    const object = value as Record<string, unknown>;
    const id = typeof object.resultId === 'string' ? object.resultId :
      typeof object.id === 'string' ? object.id : typeof object.externalId === 'string' ? object.externalId : resultId;
    for (const [key, item] of Object.entries(object)) {
      if (/url$/i.test(key) && typeof item === 'string') {
        let path = '';
        try { path = decodeURIComponent(new URL(item).pathname); } catch { /* Existing URL validation handles other references. */ }
        if (path.includes('/forensics/uploads/')) {
          const grant = grants.find((entry) => entry.locator === item);
          const kind = key === 'snippetUrl' ? 'snippet' : key === 'frameUrl' ? 'frame' : object.kind;
          if (!grant?.completedAt || grant.request.resultId !== id || grant.request.kind !== kind)
            throw new ForbiddenException('Forensics callback evidence has no completed result-bound upload');
        }
      } else walk(item, id);
    }
  };
  walk(body);
}

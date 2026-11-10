import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { ForensicsNativeUploadAbortSchema, ForensicsNativeUploadCompletionSchema, ForensicsNativeUploadSessionSchema, PhotoSubjectAuthoritySchema,
  PhotoSubjectRequestSchema, PhotoSubjectRecordBaseSchema, PhotoSubjectDispositionSchema,
  type PhotoSubjectRequest } from '@veyviz/contracts';
import { z } from 'zod';

export { PhotoSubjectAuthoritySchema, PhotoSubjectRequestSchema } from '@veyviz/contracts';
export type { PhotoSubjectAuthority, PhotoSubjectRequest } from '@veyviz/contracts';
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
export const PhotoSubjectSchema = PhotoSubjectRecordBaseSchema.superRefine((subject, ctx) => {
    const expected = 'sha256:' + createHash('sha256').update(JSON.stringify([subject.request, subject.authority])).digest('hex');
    if (subject.bindingHash !== expected || (subject.state === 'initializing' && !subject.attemptId) ||
        (subject.state === 'issued' && (!subject.attemptId || !subject.session)) ||
        (subject.state === 'completing' && (!subject.session || !subject.operationId)) ||
        (subject.state === 'ready' && (!subject.session || !subject.receipt || !subject.verifiedSha256)))
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Photo subject state is invalid' });
  });
export type PhotoSubject = z.infer<typeof PhotoSubjectSchema>;

function currentAuthority(input: unknown, request: PhotoSubjectRequest, now: number, upload = true) {
  const parsed = PhotoSubjectAuthoritySchema.safeParse(input);
  if (!parsed.success) throw new ServiceUnavailableException('Photo search policy is not configured');
  const authority = parsed.data;
  if (authority.tenantId !== request.tenantId || authority.actorId !== request.actorId ||
      authority.recordingId !== request.recordingId || authority.cameraId !== request.cameraId ||
      !authority.objectKey.startsWith(`tenants/${request.tenantId}/forensics/uploads/subjects/${request.subjectRef}/`) ||
      authority.objectKey.split('/').some(part => !part || part === '.' || part === '..'))
    throw new ForbiddenException('Photo subject authority does not match the request');
  if (!Number.isSafeInteger(now) || request.createdAt > now || authority.authorizationValidUntil <= now || (upload && authority.uploadExpiresAt <= now) ||
      authority.authorizationAt > now ||
      (authority.authorizationMethod === 'operator_declared' && authority.authorizationAt !== request.createdAt) ||
      (authority.authorizationMethod === 'operator_declared' && !request.authorizationDeclared) ||
      authority.retentionUntil !== request.createdAt + authority.retentionDays * 86_400_000 ||
      authority.retentionUntil <= now || authority.uploadExpiresAt > authority.retentionUntil)
    throw new ServiceUnavailableException('Photo search policy has expired');
  return authority;
}

// Call each transition under the durable subject lock; authority is freshly resolved by the owner.
export function reservePhotoSubject(raw: PhotoSubjectRequest, policy: unknown, now: number, existing?: PhotoSubject): PhotoSubject {
  const request = PhotoSubjectRequestSchema.parse(raw);
  const authority = currentAuthority(policy, request, now, !existing || existing.state !== 'ready');
  if (existing) {
    if (!isDeepStrictEqual(existing.request, request) || !isDeepStrictEqual(existing.authority, authority) ||
        ['reconciling', 'revoked'].includes(existing.state)) throw new ConflictException('Photo subject reservation changed');
    return existing;
  }
  const bindingHash = 'sha256:' + createHash('sha256').update(JSON.stringify([request, authority])).digest('hex');
  return { request, authority, bindingHash, state: 'reserved' };
}

export function initializePhotoSubject(subject: PhotoSubject, attemptId: string, policy: unknown, now: number) {
  if (!isDeepStrictEqual(currentAuthority(policy, subject.request, now), subject.authority) || subject.state !== 'reserved')
    throw new ConflictException('Photo subject initialization is unavailable');
  subject.attemptId = z.string().uuid().parse(attemptId); subject.state = 'initializing';
}

export function issuePhotoSubject(subject: PhotoSubject, attemptId: string, raw: unknown, policy: unknown, now: number) {
  const session = ForensicsNativeUploadSessionSchema.parse(raw);
  if (['issued', 'reconciling'].includes(subject.state) && subject.attemptId === attemptId && isDeepStrictEqual(subject.session, session)) return;
  if (subject.state !== 'initializing' || subject.attemptId !== attemptId || session.bindingHash !== subject.bindingHash)
    throw new ConflictException('Photo subject native session changed');
  subject.session = session;
  try {
    subject.state = isDeepStrictEqual(currentAuthority(policy, subject.request, now), subject.authority) ? 'issued' : 'reconciling';
  } catch { subject.state = 'reconciling'; }
  if (subject.state === 'reconciling') subject.reconciliationKind = 'abort';
}

export function beginPhotoSubjectCompletion(subject: PhotoSubject, operationId: string, policy: unknown, now: number) {
  if (subject.state === 'completing' && subject.operationId === operationId &&
      isDeepStrictEqual(currentAuthority(policy, subject.request, now), subject.authority)) return;
  if (!isDeepStrictEqual(currentAuthority(policy, subject.request, now), subject.authority) || subject.state !== 'issued')
    throw new ConflictException('Photo subject completion is unavailable');
  subject.operationId = z.string().uuid().parse(operationId); subject.state = 'completing';
}

export function settlePhotoSubjectNative(subject: PhotoSubject, operationId: string, raw: unknown) {
  const receipt = ForensicsNativeUploadCompletionSchema.parse(raw);
  if (!['completing', 'reconciling'].includes(subject.state) || subject.operationId !== operationId || !subject.session ||
      receipt.protocol !== subject.session.protocol || receipt.bindingHash !== subject.bindingHash ||
      receipt.sessionHash !== subject.session.sessionHash ||
      receipt.sizeBytes !== subject.request.content.byteLength || receipt.contentType !== subject.request.content.contentType ||
      receipt.md5Base64 !== subject.request.content.md5 || (subject.receipt && !isDeepStrictEqual(subject.receipt, receipt)))
    throw new ConflictException('Photo subject native completion binding changed');
  subject.receipt = receipt;
  if (subject.state === 'reconciling') subject.reconciliationKind = 'delete';
}

// Verification is a trusted storage-owner result, not a browser-provided digest.
export function completePhotoSubject(subject: PhotoSubject, operationId: string,
  verified: { version: string; sha256: string }, policy: unknown, now: number) {
  const sha256 = hash.parse(verified.sha256);
  if (subject.state === 'ready' && subject.operationId === operationId && subject.receipt?.version === verified.version &&
      subject.verifiedSha256 === sha256 && isDeepStrictEqual(currentAuthority(policy, subject.request, now, false), subject.authority)) return;
  if (!isDeepStrictEqual(currentAuthority(policy, subject.request, now), subject.authority) ||
      subject.state !== 'completing' || subject.operationId !== operationId || !subject.receipt ||
      subject.receipt.version !== verified.version) throw new ConflictException('Photo subject completion binding changed');
  subject.verifiedSha256 = sha256; subject.state = 'ready';
}

export function requirePhotoSubject(subject: PhotoSubject, policy: unknown, now: number) {
  if (!isDeepStrictEqual(currentAuthority(policy, subject.request, now, false), subject.authority) ||
      subject.state !== 'ready' || !subject.receipt || !subject.verifiedSha256)
    throw new ForbiddenException('Photo subject is unavailable');
  return { subjectRef: subject.request.subjectRef, bindingHash: subject.bindingHash,
    version: subject.receipt.version, sha256: subject.verifiedSha256 };
}

export function revokePhotoSubject(subject: PhotoSubject) {
  if (subject.state === 'revoked' || subject.state === 'reconciling') return;
  if (subject.state === 'reserved') { subject.state = 'revoked'; return; }
  subject.reconciliationKind = subject.state === 'initializing' ? 'initialization' : subject.state === 'issued' ? 'abort'
    : subject.receipt ? 'delete' : 'completion';
  subject.state = 'reconciling';
}

export function beginPhotoSubjectRevocation(subject: PhotoSubject, operationId: string) {
  const operation = z.string().uuid().parse(operationId);
  if (subject.state !== 'reconciling' || subject.reconciliationKind === 'initialization')
    throw new ConflictException('Photo subject native initialization remains unresolved');
  if (subject.operationId && subject.operationId !== operation) throw new ConflictException('Photo subject recovery operation changed');
  subject.operationId ??= operation;
}

export function settlePhotoSubjectAbort(subject: PhotoSubject, operationId: string, raw: unknown) {
  const receipt = ForensicsNativeUploadAbortSchema.parse(raw);
  if (subject.state !== 'reconciling' || subject.reconciliationKind !== 'abort' || subject.operationId !== operationId || !subject.session ||
      receipt.bindingHash !== subject.bindingHash || receipt.sessionHash !== subject.session.sessionHash || receipt.protocol !== subject.session.protocol)
    throw new ConflictException('Photo subject native abort binding changed');
  if (subject.abortReceipt && !isDeepStrictEqual(subject.abortReceipt, receipt)) throw new ConflictException('Photo subject abort receipt changed');
  subject.abortReceipt = receipt;
  if (receipt.outcome === 'completed' && receipt.completion) {
    settlePhotoSubjectNative(subject, operationId, receipt.completion);
  }
}

// A verified storage-owner reconciliation must settle native writes before declaring deletion.
export function settlePhotoSubjectRevocation(subject: PhotoSubject, raw: unknown) {
  const proof = PhotoSubjectDispositionSchema.parse(raw);
  if (subject.state === 'revoked' && isDeepStrictEqual(subject.disposition, proof)) return;
  if (subject.state !== 'reconciling' || proof.bindingHash !== subject.bindingHash ||
      proof.nativeWriteSettled !== true || proof.objectAbsent !== true ||
      subject.reconciliationKind === 'initialization' ||
      (subject.reconciliationKind === 'abort' && !subject.abortReceipt) ||
      (subject.reconciliationKind === 'completion' && !subject.receipt) ||
      (subject.attemptId && proof.attemptId !== subject.attemptId) ||
      (subject.operationId && proof.operationId !== subject.operationId) ||
      (subject.session && proof.sessionHash !== subject.session.sessionHash) ||
      (subject.receipt && proof.version !== subject.receipt.version))
    throw new ConflictException('Photo subject revocation remains unresolved');
  subject.disposition = proof; subject.state = 'revoked';
}

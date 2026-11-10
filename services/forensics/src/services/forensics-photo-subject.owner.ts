import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Optional, ConflictException } from '@nestjs/common';
import { z } from 'zod';
import { ForensicsOwnerFacade, type ForensicsPrincipalContext } from '../domains/forensics/forensics-owner.facade';
import { ForensicsPhotoPolicyService, type PhotoConsentAuthority } from './forensics-photo-policy.service';
import { ForensicsPhotoSubjectStore } from './forensics-photo-subject.store';
import { beginPhotoSubjectCompletion, beginPhotoSubjectRevocation, completePhotoSubject, initializePhotoSubject, issuePhotoSubject,
  PhotoSubjectRequestSchema, requirePhotoSubject, reservePhotoSubject, revokePhotoSubject,
  settlePhotoSubjectAbort, settlePhotoSubjectNative, settlePhotoSubjectRevocation, type PhotoSubject } from './forensics-photo-subject';

export const FORENSICS_PHOTO_CONSENT_AUTHORITY = 'FORENSICS_PHOTO_CONSENT_AUTHORITY';
const reserveSchema = z.object({ requestId: PhotoSubjectRequestSchema.shape.requestId,
  recordingId: PhotoSubjectRequestSchema.shape.recordingId, content: PhotoSubjectRequestSchema.shape.content,
  authorizationRef: z.string().trim().min(1).max(500), authorizationDeclared: z.boolean() }).strict();
type Context = { tenantId: string; principal: ForensicsPrincipalContext; sourceIp?: string; requestId?: string };

@Injectable()
export class ForensicsPhotoSubjectOwner {
  constructor(private readonly store: ForensicsPhotoSubjectStore, private readonly policy: ForensicsPhotoPolicyService,
    private readonly facade: ForensicsOwnerFacade,
    @Optional() @Inject(FORENSICS_PHOTO_CONSENT_AUTHORITY) private readonly consent?: PhotoConsentAuthority) {}

  async reserve(raw: unknown, context: Context) {
    const input = reserveSchema.parse(raw), now = Date.now();
    const recording = await this.facade.authorizePhotoRecording(context.tenantId, input.recordingId, context);
    const previous = await this.store.findByRequest(context.tenantId, context.principal.sub, input.requestId);
    const request = PhotoSubjectRequestSchema.parse({ subjectRef: previous?.request.subjectRef ?? randomUUID(),
      requestId: input.requestId, tenantId: context.tenantId, actorId: context.principal.sub,
      recordingId: recording.recordingId, cameraId: recording.cameraId,
      createdAt: previous?.request.createdAt ?? now, authorizationDeclared: input.authorizationDeclared, content: input.content });
    const authority = await this.policy.resolve(request, input.authorizationRef, this.consent, now);
    const candidate = reservePhotoSubject(request, authority, Date.now(), previous);
    const saved = previous ?? await this.store.reserve(candidate);
    return { subjectRef: saved.request.subjectRef, state: saved.state };
  }

  private async fresh(subject: PhotoSubject, context: Context, now: number) {
    const recording = await this.facade.authorizePhotoRecording(context.tenantId, subject.request.recordingId, context);
    if (recording.cameraId !== subject.request.cameraId) throw new ConflictException('Photo recording camera changed');
    return this.policy.resolve(subject.request, subject.authority.authorizationRef, this.consent, now);
  }

  async initialize(subjectRef: string, attemptId: string, context: Context) {
    const current = await this.store.get(context.tenantId, context.principal.sub, subjectRef), now = Date.now();
    const authority = await this.fresh(current, context, now);
    return this.store.update(context.tenantId, context.principal.sub, subjectRef,
      value => initializePhotoSubject(value, attemptId, authority, Date.now()), true);
  }

  async lookup(subjectRef: string, context: Context) {
    return this.store.get(context.tenantId, context.principal.sub, subjectRef);
  }

  // Native receipts are accepted only from the authenticated internal storage owner.
  async issued(subjectRef: string, attemptId: string, session: unknown, context: Context) {
    const current = await this.store.get(context.tenantId, context.principal.sub, subjectRef), now = Date.now();
    let authority: unknown;
    try { authority = await this.fresh(current, context, now); } catch { authority = undefined; }
    return this.store.update(context.tenantId, context.principal.sub, subjectRef,
      value => issuePhotoSubject(value, attemptId, session, authority, Date.now()));
  }

  async beginCompletion(subjectRef: string, operationId: string, context: Context) {
    const current = await this.store.get(context.tenantId, context.principal.sub, subjectRef), now = Date.now();
    const authority = await this.fresh(current, context, now);
    return this.store.update(context.tenantId, context.principal.sub, subjectRef,
      value => beginPhotoSubjectCompletion(value, operationId, authority, Date.now()), true);
  }

  async settleNative(subjectRef: string, operationId: string, receipt: unknown, context: Context) {
    return this.store.update(context.tenantId, context.principal.sub, subjectRef,
      value => settlePhotoSubjectNative(value, operationId, receipt));
  }

  async approve(subjectRef: string, operationId: string, verified: { version: string; sha256: string }, context: Context) {
    const current = await this.store.get(context.tenantId, context.principal.sub, subjectRef), now = Date.now();
    const authority = await this.fresh(current, context, now);
    if (!current.receipt || current.receipt.version !== verified.version) throw new ConflictException('Photo object version changed');
    await this.policy.verifyCurrentAuthorization({ ...current, verifiedSha256: verified.sha256 }, this.consent);
    return this.store.update(context.tenantId, context.principal.sub, subjectRef,
      value => completePhotoSubject(value, operationId, verified, authority, Date.now()), true);
  }

  async readReady(subjectRef: string, context: Context) {
    const current = await this.store.get(context.tenantId, context.principal.sub, subjectRef), now = Date.now();
    const authority = await this.fresh(current, context, now);
    const checked = await this.store.get(context.tenantId, context.principal.sub, subjectRef, true);
    requirePhotoSubject(checked, authority, Date.now());
    return checked;
  }

  async authorizeSearch(subjectRef: string, recordingId: string, context: Context) {
    const subject = await this.store.get(context.tenantId, context.principal.sub, subjectRef);
    if (subject.request.recordingId !== recordingId) throw new ConflictException('Photo subject recording changed');
    return this.readReady(subjectRef, context);
  }

  async assertCurrentAuthorization(subject: PhotoSubject) {
    return this.policy.verifyCurrentAuthorization(subject, this.consent);
  }

  async revoke(subjectRef: string, context: Context) {
    const subject = await this.store.update(context.tenantId, context.principal.sub, subjectRef, revokePhotoSubject);
    return { subjectRef, state: subject.state };
  }

  async settleRevocation(subjectRef: string, proof: unknown, context: Context) {
    const subject = await this.store.update(context.tenantId, context.principal.sub, subjectRef,
      value => settlePhotoSubjectRevocation(value, proof));
    return { subjectRef, state: subject.state };
  }

  async beginRevocation(subjectRef: string, operationId: string, context: Context) {
    return this.store.update(context.tenantId, context.principal.sub, subjectRef,
      value => beginPhotoSubjectRevocation(value, operationId));
  }

  async settleAbort(subjectRef: string, operationId: string, receipt: unknown, context: Context) {
    return this.store.update(context.tenantId, context.principal.sub, subjectRef,
      value => settlePhotoSubjectAbort(value, operationId, receipt));
  }
}

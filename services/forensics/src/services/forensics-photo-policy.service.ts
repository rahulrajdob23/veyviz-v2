import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { ForensicsDbService } from '../persistence/forensics-db.service';
import { lockAiInboxTenant } from './ai-inbox.store';
import { PhotoSubjectAuthoritySchema, type PhotoSubjectRequest, type PhotoSubject } from './forensics-photo-subject';

const reference = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/);
const inputSchema = z.object({ enabled: z.boolean(), purpose: z.literal('recording_photo_search'),
  authorizationMode: z.enum(['operator_declared', 'externally_verified']),
  retentionDays: z.number().int().positive().max(36500), uploadTtlMs: z.number().int().positive().max(900_000),
  retentionPolicyRef: z.string().trim().min(1).max(500), storageBindingId: reference, storageBindingRevision: reference,
  bucket: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/) }).strict()
  .refine(value => value.uploadTtlMs <= value.retentionDays * 86_400_000);
export type PhotoPurposePolicyInput = z.infer<typeof inputSchema>;

// The configured consent owner must verify this subject-specific decision; public values are never proof.
export interface PhotoConsentAuthority {
  verify(input: { tenantId: string; actorId: string; subjectRef: string; recordingId: string; cameraId: string;
    policyRevision: string; evidenceRef: string; sha256?: string; objectVersion?: string }): Promise<unknown>;
}
const consentSchema = z.object({ tenantId: reference, actorId: z.string().trim().min(1).max(256), subjectRef: reference,
  recordingId: reference, cameraId: reference, purpose: z.literal('recording_photo_search'), policyRevision: z.string().min(1),
  evidenceRef: z.string().min(1).max(500), revision: z.string().min(1).max(500), authorizedAt: z.number().int().positive().safe(), validUntil: z.number().int().positive().safe(),
  subjectSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(), objectVersion: z.string().min(1).max(2048).optional(),
  authorized: z.literal(true) }).strict();

@Injectable()
export class ForensicsPhotoPolicyService {
  constructor(private readonly db: ForensicsDbService) {}

  async verifyCurrentAuthorization(subject: PhotoSubject, consentOwner?: PhotoConsentAuthority) {
    const { request, authority } = subject;
    if (authority.authorizationValidUntil <= Date.now()) throw new ServiceUnavailableException('Photo authorization has expired');
    if (authority.authorizationMethod === 'operator_declared') {
      if (!request.authorizationDeclared || !authority.authorizationRef.trim()) throw new ServiceUnavailableException('Photo authorization is unavailable');
      return;
    }
    if (!consentOwner) throw new ServiceUnavailableException('Configure photo search consent authority');
    if (!subject.verifiedSha256 || !subject.receipt?.version) throw new ServiceUnavailableException('Version-bound photo authorization is unavailable');
    const parsed = consentSchema.safeParse(await consentOwner.verify({ tenantId: request.tenantId, actorId: request.actorId,
      subjectRef: request.subjectRef, recordingId: request.recordingId, cameraId: request.cameraId,
      policyRevision: authority.policyRevision, evidenceRef: authority.authorizationRef,
      sha256: subject.verifiedSha256, objectVersion: subject.receipt.version }));
    if (!parsed.success || parsed.data.tenantId !== request.tenantId || parsed.data.actorId !== request.actorId ||
        parsed.data.subjectRef !== request.subjectRef || parsed.data.recordingId !== request.recordingId ||
        parsed.data.cameraId !== request.cameraId || parsed.data.policyRevision !== authority.policyRevision ||
        parsed.data.evidenceRef !== authority.authorizationRef || parsed.data.revision !== authority.authorizationRevision ||
        parsed.data.subjectSha256 !== subject.verifiedSha256 || parsed.data.objectVersion !== subject.receipt.version ||
        parsed.data.authorizedAt !== authority.authorizationAt || parsed.data.validUntil !== authority.authorizationValidUntil ||
        parsed.data.validUntil <= Date.now()) throw new ServiceUnavailableException('Photo authorization is unavailable');
  }

  async current(tenantId: string) {
    const result = await this.db.query<{ revision: string; config_json: unknown }>(
      'SELECT revision::text,config_json FROM forensics_photo_policies WHERE tenant_id=$1 ORDER BY revision DESC LIMIT 1', [tenantId]);
    const row = result.rows[0];
    return row ? { revision: row.revision, config: inputSchema.parse(row.config_json) } : undefined;
  }

  // Caller must authenticate a human administrator with forensics.photo_policy.configure.
  async revise(tenantId: string, actorId: string, input: unknown) {
    const tenant = reference.parse(tenantId), actor = z.string().trim().min(1).max(256).parse(actorId);
    const config = inputSchema.parse(input);
    return this.db.transaction(async client => {
      const tenantHash = await lockAiInboxTenant(client, tenant);
      if ((await client.query('SELECT 1 FROM forensics_ai_tenant_fences WHERE tenant_hash=$1', [tenantHash])).rows.length)
        throw new ConflictException('Forensics tenant is permanently fenced');
      const previous = await client.query<{ revision: string }>('SELECT COALESCE(MAX(revision),0)::text AS revision FROM forensics_photo_policies WHERE tenant_id=$1', [tenant]);
      const revision = Number(previous.rows[0].revision) + 1;
      if (!Number.isSafeInteger(revision)) throw new ConflictException('Photo policy revision limit reached');
      await client.query('INSERT INTO forensics_photo_policies (tenant_id,revision,config_json,actor_id) VALUES ($1,$2,$3::jsonb,$4)',
        [tenant, revision, JSON.stringify(config), actor]);
      await client.query(`INSERT INTO forensics_audit_events (audit_id,tenant_id,actor_id,actor_type,event_type,detail_json)
        VALUES ($1,$2,$3,'user','forensics.photo_policy.revise',$4::jsonb)`,
        [randomUUID(), tenant, actor, JSON.stringify({ revision, enabled: config.enabled, purpose: config.purpose })]);
      return { revision: String(revision), config };
    });
  }

  async resolve(request: PhotoSubjectRequest, evidenceRef: string, consentOwner: PhotoConsentAuthority | undefined, now: number) {
    const current = await this.current(request.tenantId);
    if (!current?.config.enabled) throw new ServiceUnavailableException('Configure photo search policy');
    const retentionUntil = request.createdAt + current.config.retentionDays * 86_400_000, uploadExpiresAt = request.createdAt + current.config.uploadTtlMs;
    let authorizationRevision = current.revision, authorizationValidUntil = retentionUntil, authorizationAt = request.createdAt;
    if (current.config.authorizationMode === 'operator_declared') {
      if (!request.authorizationDeclared || !evidenceRef.trim()) throw new ServiceUnavailableException('An operator authorization declaration is required');
    } else {
      if (!consentOwner) throw new ServiceUnavailableException('Configure photo search consent authority');
      const consent = consentSchema.safeParse(await consentOwner.verify({ tenantId: request.tenantId, actorId: request.actorId,
        subjectRef: request.subjectRef, recordingId: request.recordingId, cameraId: request.cameraId,
        policyRevision: current.revision, evidenceRef }));
      if (!consent.success || consent.data.tenantId !== request.tenantId || consent.data.actorId !== request.actorId ||
          consent.data.subjectRef !== request.subjectRef || consent.data.recordingId !== request.recordingId ||
          consent.data.cameraId !== request.cameraId || consent.data.policyRevision !== current.revision ||
          consent.data.evidenceRef !== evidenceRef) throw new ServiceUnavailableException('Photo search consent authority is unavailable');
      authorizationRevision = consent.data.revision; authorizationValidUntil = consent.data.validUntil; authorizationAt = consent.data.authorizedAt;
    }
    const checkedAt = Math.max(now, Date.now());
    if (!Number.isSafeInteger(retentionUntil) || !Number.isSafeInteger(uploadExpiresAt) || request.createdAt > checkedAt || retentionUntil <= checkedAt)
      throw new ServiceUnavailableException('Photo subject policy has expired');
    if (authorizationAt > checkedAt || authorizationValidUntil <= checkedAt)
      throw new ServiceUnavailableException('Photo search authorization has expired');
    return PhotoSubjectAuthoritySchema.parse({ tenantId: request.tenantId, actorId: request.actorId,
      recordingId: request.recordingId, cameraId: request.cameraId, purpose: current.config.purpose,
      policyRevision: current.revision, authorizationRef: evidenceRef, authorizationRevision, authorizationValidUntil,
      authorizationMethod: current.config.authorizationMode, authorizationAt, retentionPolicyRef: current.config.retentionPolicyRef, retentionDays: current.config.retentionDays,
      retentionUntil, uploadExpiresAt, storageBindingId: current.config.storageBindingId,
      storageBindingRevision: current.config.storageBindingRevision, bucket: current.config.bucket,
      objectKey: `tenants/${request.tenantId}/forensics/uploads/subjects/${request.subjectRef}/photo` });
  }
}

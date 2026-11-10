import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import { ForensicsDbService } from '../persistence/forensics-db.service';
import { lockAiInboxTenant } from './ai-inbox.store';
import { PhotoSubjectSchema, type PhotoSubject } from './forensics-photo-subject';

@Injectable()
export class ForensicsPhotoSubjectStore {
  constructor(private readonly db: ForensicsDbService) {}

  private async lockTenant(client: PoolClient, tenantId: string) {
    const tenantHash = await lockAiInboxTenant(client, tenantId);
    const fenced = await client.query('SELECT 1 FROM forensics_ai_tenant_fences WHERE tenant_hash=$1', [tenantHash]);
    if (fenced.rows.length) throw new ConflictException('Forensics tenant is permanently fenced');
  }

  private async requireCurrentPolicy(client: PoolClient, subject: PhotoSubject) {
    const result = await client.query<{ revision: string; config_json: Record<string, unknown> }>(
      'SELECT revision::text,config_json FROM forensics_photo_policies WHERE tenant_id=$1 ORDER BY revision DESC LIMIT 1', [subject.request.tenantId]);
    const row = result.rows[0], config = row?.config_json, authority = subject.authority;
    if (!row || row.revision !== authority.policyRevision || config?.enabled !== true ||
        config.purpose !== authority.purpose || config.authorizationMode !== authority.authorizationMethod || config.retentionDays !== authority.retentionDays ||
        config.retentionPolicyRef !== authority.retentionPolicyRef || config.storageBindingId !== authority.storageBindingId ||
        config.storageBindingRevision !== authority.storageBindingRevision || config.bucket !== authority.bucket ||
        config.uploadTtlMs !== authority.uploadExpiresAt - subject.request.createdAt)
      throw new ConflictException('Photo subject policy is no longer current');
  }

  async assertReadyTx(client: PoolClient, tenantId: string, actorId: string, subjectRef: string) {
    await this.lockTenant(client, tenantId);
    const found = await client.query<{ record_json: unknown }>(
      'SELECT record_json FROM forensics_photo_subjects WHERE tenant_id=$1 AND subject_ref=$2 FOR UPDATE',
      [tenantId, subjectRef]);
    if (found.rows.length !== 1) throw new NotFoundException('Photo subject is unavailable');
    const current = PhotoSubjectSchema.parse(found.rows[0].record_json);
    await this.requireCurrentPolicy(client, current);
    if (current.request.tenantId !== tenantId || current.request.actorId !== actorId || current.request.subjectRef !== subjectRef ||
        current.state !== 'ready' || !current.receipt || !current.verifiedSha256 ||
        current.authority.retentionUntil <= Date.now() || current.authority.authorizationValidUntil <= Date.now())
      throw new ConflictException('Photo subject changed before commit');
    return current;
  }

  async findByRequest(tenantId: string, actorId: string, requestId: string) {
    return this.db.transaction(async client => {
      await this.lockTenant(client, tenantId);
      const result = await client.query<{ record_json: unknown }>(
        'SELECT record_json FROM forensics_photo_subjects WHERE tenant_id=$1 AND request_id=$2 FOR UPDATE',
        [tenantId, requestId],
      );
      if (!result.rows.length) return undefined;
      const subject = PhotoSubjectSchema.parse(result.rows[0].record_json);
      if (subject.request.tenantId !== tenantId || subject.request.actorId !== actorId || subject.request.requestId !== requestId)
        throw new NotFoundException('Photo subject is unavailable');
      return subject;
    });
  }

  async reserve(input: PhotoSubject) {
    const candidate = PhotoSubjectSchema.parse(input);
    if (candidate.state !== 'reserved') throw new ConflictException('Photo subject reservation is unavailable');
    const { tenantId, actorId, requestId, subjectRef } = candidate.request;
    return this.db.transaction(async client => {
      await this.lockTenant(client, tenantId);
      await this.requireCurrentPolicy(client, candidate);
      const found = await client.query<{ record_json: unknown }>(
        'SELECT record_json FROM forensics_photo_subjects WHERE tenant_id=$1 AND (request_id=$2 OR subject_ref=$3) FOR UPDATE',
        [tenantId, requestId, subjectRef],
      );
      if (found.rows.length) {
        if (found.rows.length !== 1) throw new ConflictException('Photo subject reservation conflicts');
        const existing = PhotoSubjectSchema.parse(found.rows[0].record_json);
        if (existing.request.actorId !== actorId || !isDeepStrictEqual(existing.request, candidate.request) ||
            !isDeepStrictEqual(existing.authority, candidate.authority) || ['reconciling', 'revoked'].includes(existing.state))
          throw new ConflictException('Photo subject reservation conflicts');
        return existing;
      }
      await client.query(
        'INSERT INTO forensics_photo_subjects (tenant_id,subject_ref,request_id,actor_id,record_json) VALUES ($1,$2,$3,$4,$5::jsonb)',
        [tenantId, subjectRef, requestId, actorId, JSON.stringify(candidate)],
      );
      await this.audit(client, candidate, 'forensics.photo_subject.reserve');
      return candidate;
    });
  }

  async get(tenantId: string, actorId: string, subjectRef: string, currentPolicy = false) {
    return this.db.transaction(async client => {
      await this.lockTenant(client, tenantId);
      const found = await client.query<{ record_json: unknown }>(
        'SELECT record_json FROM forensics_photo_subjects WHERE tenant_id=$1 AND subject_ref=$2 FOR UPDATE', [tenantId, subjectRef]);
      if (!found.rows.length) throw new NotFoundException('Photo subject is unavailable');
      const subject = PhotoSubjectSchema.parse(found.rows[0].record_json);
      if (subject.request.tenantId !== tenantId || subject.request.actorId !== actorId || subject.request.subjectRef !== subjectRef)
        throw new NotFoundException('Photo subject is unavailable');
      if (currentPolicy) await this.requireCurrentPolicy(client, subject);
      return subject;
    });
  }

  async update(tenantId: string, actorId: string, subjectRef: string, transition: (subject: PhotoSubject) => void, currentPolicy = false) {
    return this.db.transaction(async client => {
      await this.lockTenant(client, tenantId);
      const found = await client.query<{ record_json: unknown }>(
        'SELECT record_json FROM forensics_photo_subjects WHERE tenant_id=$1 AND subject_ref=$2 FOR UPDATE',
        [tenantId, subjectRef],
      );
      if (!found.rows.length) throw new NotFoundException('Photo subject is unavailable');
      const subject = PhotoSubjectSchema.parse(found.rows[0].record_json);
      if (subject.request.tenantId !== tenantId || subject.request.actorId !== actorId || subject.request.subjectRef !== subjectRef)
        throw new NotFoundException('Photo subject is unavailable');
      if (currentPolicy) await this.requireCurrentPolicy(client, subject);
      const before = { request: structuredClone(subject.request), authority: structuredClone(subject.authority), bindingHash: subject.bindingHash };
      transition(subject);
      if (!isDeepStrictEqual(before, { request: subject.request, authority: subject.authority, bindingHash: subject.bindingHash }))
        throw new ConflictException('Photo subject immutable binding changed');
      const validated = PhotoSubjectSchema.parse(subject);
      await client.query('UPDATE forensics_photo_subjects SET record_json=$3::jsonb,updated_at=NOW() WHERE tenant_id=$1 AND subject_ref=$2',
        [tenantId, subjectRef, JSON.stringify(validated)]);
      await this.audit(client, validated, 'forensics.photo_subject.transition');
      return validated;
    });
  }

  private async audit(client: PoolClient, subject: PhotoSubject, eventType: string) {
    await client.query(`INSERT INTO forensics_audit_events (audit_id,tenant_id,actor_id,actor_type,event_type,detail_json)
      VALUES ($1,$2,$3,'user',$4,$5::jsonb)`, [randomUUID(), subject.request.tenantId, subject.request.actorId,
      eventType, JSON.stringify({ subjectRef: subject.request.subjectRef, state: subject.state,
        purpose: subject.authority.purpose, recordingId: subject.request.recordingId, cameraId: subject.request.cameraId,
        policyRevision: subject.authority.policyRevision, authorizationMethod: subject.authority.authorizationMethod,
        authorizationRef: subject.authority.authorizationRef, authorizationAt: subject.authority.authorizationAt,
        ...(subject.verifiedSha256 ? { subjectSha256: subject.verifiedSha256 } : {}) })]);
  }
}

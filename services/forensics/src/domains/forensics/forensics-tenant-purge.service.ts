import { Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import { ForensicsEvidenceUploadGrantSchema, ForensicsNativeDisposeResponseSchema, ForensicsNativeUploadAbortSchema,
  type ForensicsEvidenceUploadGrant, type TenantPurgeResult } from '@veyviz/contracts';
import { lockAiInboxTenant } from '../../services/ai-inbox.store';
import { settleEvidenceNativeCompletion } from '../../services/forensics-evidence-upload';
import { ForensicsDbService } from '../../persistence/forensics-db.service';
import { ForensicsDependencyClient } from '../../dependencies/forensics-dependency.client';
import { beginPhotoSubjectRevocation, PhotoSubjectSchema, revokePhotoSubject, settlePhotoSubjectAbort,
  settlePhotoSubjectNative, settlePhotoSubjectRevocation, type PhotoSubject } from '../../services/forensics-photo-subject';

type TaskRow = { search_id: string; task_id: string; task_json: unknown };
type Inventory = { tasks: TaskRow[]; media: Array<{ media_json: unknown }>; photos?: PhotoSubject[] };
class PurgeHeld extends Error { constructor(readonly reason: string) { super(reason); } }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PurgeHeld('forensics_purge_media_catalog_unknown');
  return value as Record<string, unknown>;
}
function taskGrants(task: TaskRow) {
  const raw = object(task.task_json).evidenceUploads;
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new PurgeHeld('forensics_purge_media_catalog_unknown');
  return raw.map(grant => ForensicsEvidenceUploadGrantSchema.parse(grant));
}
export function assertForensicsPurgeCoverage(inventory: Inventory) {
  const known = new Set(inventory.tasks.flatMap(task => taskGrants(task).flatMap(grant => [grant.locator, grant.objectKey])));
  const walk = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(walk); return; }
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'evidenceUploads') continue;
      if (typeof entry === 'string' && /(?:url|uri|objectkey|storagekey)$/i.test(key) && entry && !known.has(entry))
        throw new PurgeHeld('forensics_purge_legacy_media_unreconciled');
      walk(entry);
    }
  };
  inventory.tasks.forEach(task => walk(task.task_json));
  inventory.media.forEach(row => walk(row.media_json));
}
export function forensicsGrantDisposed(grant: ForensicsEvidenceUploadGrant) {
  const disposition = grant.nativeDisposition, session = grant.nativeSession, init = grant.nativeInit;
  if (!disposition?.confirmedAt || !['removed', 'missing'].includes(disposition.state) || !session || !init) return false;
  if (init.state === 'completed' && grant.nativeCompletion) {
    const receipt = grant.nativeCompletion;
    return receipt.nativeWriteSettled && receipt.bindingHash === init.bindingHash && receipt.sessionHash === session.sessionHash && disposition.version === receipt.version;
  }
  const aborted = grant.nativeAbort;
  return init.state === 'aborted' && aborted?.outcome === 'aborted' && aborted.nativeWriteSettled &&
    aborted.bindingHash === init.bindingHash && aborted.sessionHash === session.sessionHash && disposition.state === 'missing';
}

@Injectable()
export class ForensicsTenantPurgeService {
  private readonly logger = new Logger(ForensicsTenantPurgeService.name);
  constructor(private readonly db: ForensicsDbService, @Optional() private readonly dependencies?: ForensicsDependencyClient) {}

  private async authorize(tenantId: string, purgeId: string) {
    if (!this.dependencies || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(purgeId)) throw new PurgeHeld('forensics_purge_authority_unavailable');
    const proof = object(await this.dependencies.send('tenancy.tenant.purge_authorize_owner',
      { tenantId: 'platform', targetTenantId: tenantId, purgeId, owner: 'forensics' }));
    if (proof.allowed !== true || !Number.isSafeInteger(proof.authorizedUntil) || Number(proof.authorizedUntil) <= Date.now() || Number(proof.authorizedUntil) > Date.now() + 30000)
      throw new PurgeHeld('forensics_purge_not_authorized');
  }
  private async inventory(client: PoolClient, tenantId: string): Promise<Inventory> {
    // Search row locks serialize existing callback updates with the final checked graph deletion.
    await client.query('SELECT search_id FROM forensics_searches WHERE tenant_id=$1 ORDER BY search_id FOR UPDATE', [tenantId]);
    const photoSubjects = await client.query<{ record_json: unknown }>('SELECT record_json FROM forensics_photo_subjects WHERE tenant_id=$1 ORDER BY subject_ref FOR UPDATE', [tenantId]);
    const photos = photoSubjects.rows.map(row => PhotoSubjectSchema.parse(row.record_json));
    if (photos.some(subject => subject.request.tenantId !== tenantId)) throw new PurgeHeld('forensics_photo_subject_binding_changed');
    const tasks = await client.query<TaskRow>('SELECT search_id,task_id,task_json FROM forensics_search_tasks WHERE tenant_id=$1 ORDER BY task_id', [tenantId]);
    const media = await client.query<{ media_json: unknown }>(`SELECT result_json AS media_json FROM forensics_search_results WHERE tenant_id=$1
      UNION ALL SELECT result_payload_json AS media_json FROM forensics_results WHERE tenant_id=$1
      UNION ALL SELECT evidence_json AS media_json FROM forensics_evidence_artifacts WHERE tenant_id=$1
      UNION ALL SELECT event_json AS media_json FROM forensics_callback_events WHERE tenant_id=$1
      UNION ALL SELECT result_json AS media_json FROM forensics_ai_jobs WHERE tenant_id=$1`, [tenantId]);
    return { tasks: tasks.rows, media: media.rows, photos };
  }
  private async mutateGrant(tenantId: string, task: TaskRow, requestId: string, change: (grant: ForensicsEvidenceUploadGrant) => void) {
    return this.db.transaction(async client => {
      await lockAiInboxTenant(client, tenantId);
      await client.query('SELECT search_id FROM forensics_searches WHERE tenant_id=$1 AND search_id=$2 FOR UPDATE', [tenantId, task.search_id]);
      const locked = await client.query<TaskRow>('SELECT search_id,task_id,task_json FROM forensics_search_tasks WHERE tenant_id=$1 AND task_id=$2 AND search_id=$3 FOR UPDATE', [tenantId, task.task_id, task.search_id]);
      if (locked.rows.length !== 1) throw new PurgeHeld('forensics_purge_media_binding_changed');
      const value = object(locked.rows[0].task_json), grants = taskGrants(locked.rows[0]);
      const grant = grants.find(item => item.request.requestId === requestId);
      if (!grant || grant.tenantId !== tenantId || grant.request.searchId !== task.search_id || grant.request.taskId !== task.task_id)
        throw new PurgeHeld('forensics_purge_media_binding_changed');
      change(grant);
      value.evidenceUploads = grants;
      await client.query('UPDATE forensics_search_tasks SET task_json=$4::jsonb,updated_row_at=NOW() WHERE tenant_id=$1 AND task_id=$2 AND search_id=$3',
        [tenantId, task.task_id, task.search_id, JSON.stringify(value)]);
      return grant;
    });
  }
  private async dispose(tenantId: string, purgeId: string, task: TaskRow, original: ForensicsEvidenceUploadGrant) {
    if (forensicsGrantDisposed(original)) return;
    if (!original.nativeSession || !original.nativeInit || original.nativeInit.state === 'reserved')
      throw new PurgeHeld('forensics_purge_native_initialization_unknown');
    let current = await this.mutateGrant(tenantId, task, original.request.requestId, grant => {
      if (!isDeepStrictEqual(grant.nativeSession, original.nativeSession) || grant.objectKey !== original.objectKey)
        throw new PurgeHeld('forensics_purge_media_binding_changed');
      if (grant.nativeInit?.state === 'issued') { grant.nativeInit.state = 'aborting'; grant.nativeInit.operationId = randomUUID(); }
      if (!grant.nativeInit?.operationId) throw new PurgeHeld('forensics_purge_native_operation_unknown');
      grant.nativeDisposition ??= { purgeId, state: 'pending', operationId: grant.nativeInit.operationId };
    });
    for (let step = 0; step < 2 && !forensicsGrantDisposed(current); step += 1) {
      const init = current.nativeInit!;
      const action = init.state === 'completing' ? 'reconcile' : init.state === 'aborting' ? 'abort' :
        ['completed', 'aborted'].includes(init.state) ? 'delete' : undefined;
      if (!action) throw new PurgeHeld('forensics_purge_native_operation_unknown');
      const result = ForensicsNativeDisposeResponseSchema.parse(await this.dependencies!.send('forensics.evidence.native-dispose',
        { tenantId, purgeId, grant: current, action }));
      const before = current;
      current = await this.mutateGrant(tenantId, task, current.request.requestId, grant => {
        if (!isDeepStrictEqual(grant.nativeSession, before.nativeSession) || grant.nativeInit?.operationId !== before.nativeInit?.operationId)
          throw new PurgeHeld('forensics_purge_native_operation_changed');
        if (result.action === 'settled' && result.nativeCompletion && action !== 'delete') {
          settleEvidenceNativeCompletion(grant, grant.nativeInit!.operationId!, result.nativeCompletion);
        } else if (result.action === 'aborted' && result.nativeAbort && action === 'abort') {
          const receipt = ForensicsNativeUploadAbortSchema.parse(result.nativeAbort);
          if (receipt.bindingHash !== grant.nativeInit!.bindingHash || receipt.sessionHash !== grant.nativeSession!.sessionHash || receipt.protocol !== grant.nativeSession!.protocol)
            throw new PurgeHeld('forensics_purge_native_receipt_changed');
          grant.nativeAbort = receipt; grant.nativeInit!.state = 'aborted';
        } else if (action === 'delete' && ['removed', 'missing'].includes(result.action)) {
          grant.nativeDisposition = { purgeId, state: result.action as 'removed' | 'missing', operationId: grant.nativeInit!.operationId!,
            version: grant.nativeCompletion?.version, confirmedAt: Date.now() };
        } else throw new PurgeHeld('forensics_purge_native_receipt_unexpected');
      });
    }
    if (!forensicsGrantDisposed(current)) throw new PurgeHeld('forensics_purge_media_pending');
  }

  private photoDisposed(subject: PhotoSubject) {
    if (subject.state !== 'revoked') return false;
    if (!subject.attemptId && !subject.session && !subject.receipt) return true;
    const proof = subject.disposition;
    return !!proof && !!subject.session && proof.nativeWriteSettled && proof.objectAbsent &&
      proof.bindingHash === subject.bindingHash && proof.attemptId === subject.attemptId &&
      proof.operationId === subject.operationId && proof.sessionHash === subject.session.sessionHash &&
      (subject.receipt ? proof.version === subject.receipt.version : subject.abortReceipt?.outcome === 'aborted' && !proof.version);
  }

  private async mutatePhoto(tenantId: string, original: PhotoSubject, change: (subject: PhotoSubject) => void) {
    return this.db.transaction(async client => {
      await lockAiInboxTenant(client, tenantId);
      const found = await client.query<{ record_json: unknown }>(
        'SELECT record_json FROM forensics_photo_subjects WHERE tenant_id=$1 AND subject_ref=$2 FOR UPDATE',
        [tenantId, original.request.subjectRef]);
      if (found.rows.length !== 1) throw new PurgeHeld('forensics_photo_subject_binding_changed');
      const current = PhotoSubjectSchema.parse(found.rows[0].record_json);
      if (current.request.tenantId !== tenantId || current.bindingHash !== original.bindingHash ||
          !isDeepStrictEqual(current.request, original.request) || !isDeepStrictEqual(current.authority, original.authority))
        throw new PurgeHeld('forensics_photo_subject_binding_changed');
      change(current); PhotoSubjectSchema.parse(current);
      await client.query('UPDATE forensics_photo_subjects SET record_json=$3::jsonb,updated_at=NOW() WHERE tenant_id=$1 AND subject_ref=$2',
        [tenantId, current.request.subjectRef, JSON.stringify(current)]);
      return current;
    });
  }

  private async disposePhoto(tenantId: string, purgeId: string, original: PhotoSubject) {
    if (this.photoDisposed(original)) return;
    let current = await this.mutatePhoto(tenantId, original, subject => {
      revokePhotoSubject(subject);
      if (subject.state === 'reconciling' && subject.reconciliationKind !== 'initialization')
        beginPhotoSubjectRevocation(subject, subject.operationId ?? randomUUID());
    });
    if (this.photoDisposed(current)) return;
    if (current.state !== 'reconciling' || current.reconciliationKind === 'initialization' || !current.session || !current.operationId)
      throw new PurgeHeld('forensics_photo_subject_native_initialization_unknown');
    for (let step = 0; step < 2 && !this.photoDisposed(current); step += 1) {
      const action = current.reconciliationKind === 'abort' && !current.abortReceipt ? 'abort' :
        current.reconciliationKind === 'completion' && !current.receipt ? 'reconcile' : 'delete';
      const result = ForensicsNativeDisposeResponseSchema.parse(await this.dependencies!.send('forensics.photo.native-dispose',
        { tenantId, purgeId, subject: current, action }));
      const before = current;
      current = await this.mutatePhoto(tenantId, before, subject => {
        if (subject.state !== 'reconciling' || subject.operationId !== before.operationId ||
            !isDeepStrictEqual(subject.session, before.session) || !isDeepStrictEqual(subject.receipt, before.receipt))
          throw new PurgeHeld('forensics_photo_subject_binding_changed');
        if (result.action === 'settled' && result.nativeCompletion && action !== 'delete')
          settlePhotoSubjectNative(subject, subject.operationId!, result.nativeCompletion);
        else if (result.action === 'aborted' && result.nativeAbort && action === 'abort')
          settlePhotoSubjectAbort(subject, subject.operationId!, result.nativeAbort);
        else if (action === 'delete' && ['removed', 'missing'].includes(result.action))
          settlePhotoSubjectRevocation(subject, { bindingHash: subject.bindingHash, nativeWriteSettled: true, objectAbsent: true,
            attemptId: subject.attemptId, operationId: subject.operationId, sessionHash: subject.session?.sessionHash,
            ...(subject.receipt ? { version: subject.receipt.version } : {}) });
        else throw new PurgeHeld('forensics_photo_subject_receipt_unexpected');
      });
    }
    if (!this.photoDisposed(current)) throw new PurgeHeld('forensics_photo_subject_disposal_pending');
  }

  async purgeTenant(tenantId: string, purgeId = ''): Promise<TenantPurgeResult> {
    const tenant = tenantId?.trim();
    if (!tenant) return { ok: false, reason: 'forensics_purge_tenant_id_required' };
    try {
      await this.authorize(tenant, purgeId);
      const initial = await this.db.transaction(async client => {
        const tenantHash = await lockAiInboxTenant(client, tenant);
        await client.query('INSERT INTO forensics_ai_tenant_fences (tenant_hash) VALUES ($1) ON CONFLICT DO NOTHING', [tenantHash]);
        return this.inventory(client, tenant);
      });
      assertForensicsPurgeCoverage(initial);
      const deadline = Date.now() + 18000;
      for (const task of initial.tasks) for (const grant of taskGrants(task)) {
        if (Date.now() >= deadline) throw new PurgeHeld('forensics_purge_media_pass_pending');
        await this.dispose(tenant, purgeId, task, grant);
      }
      for (const subject of initial.photos ?? []) {
        if (Date.now() >= deadline) throw new PurgeHeld('forensics_purge_media_pass_pending');
        await this.disposePhoto(tenant, purgeId, subject);
      }
      return await this.db.transaction(async client => {
        await lockAiInboxTenant(client, tenant);
        const final = await this.inventory(client, tenant);
        assertForensicsPurgeCoverage(final);
        if (final.tasks.some(task => taskGrants(task).some(grant => !forensicsGrantDisposed(grant)))) throw new PurgeHeld('forensics_purge_media_pending');
        if ((final.photos ?? []).some(subject => !this.photoDisposed(subject))) throw new PurgeHeld('forensics_photo_subject_disposal_pending');
        await this.authorize(tenant, purgeId);
        const journal: unknown[] = final.tasks.flatMap(task => taskGrants(task).map(grant => ({ searchId: task.search_id, taskId: task.task_id, grant })));
        journal.push(...(final.photos ?? []).map(subject => ({ photoSubjectRef: subject.request.subjectRef,
          bindingHash: subject.bindingHash, policyRevision: subject.authority.policyRevision,
          sessionHash: subject.session?.sessionHash, version: subject.receipt?.version, disposition: subject.disposition })));
        if (journal.length) {
          const tenantHash = await lockAiInboxTenant(client, tenant);
          const retained = await client.query(`UPDATE forensics_ai_tenant_fences
            SET native_disposition_journal=native_disposition_journal || jsonb_build_object($2::text,$3::jsonb)
            WHERE tenant_hash=$1`, [tenantHash, purgeId, JSON.stringify(journal)]);
          if (retained.rowCount !== 1) throw new PurgeHeld('forensics_purge_native_journal_unavailable');
        }
        const notices = await client.query('DELETE FROM forensics_ai_notices WHERE tenant_id = $1', [tenant]);
        const jobs = await client.query('DELETE FROM forensics_ai_jobs WHERE tenant_id = $1', [tenant]);
        const configurations = await client.query('DELETE FROM forensics_ai_execution_configurations WHERE tenant_id = $1', [tenant]);
        const photoSubjects = await client.query('DELETE FROM forensics_photo_subjects WHERE tenant_id = $1', [tenant]);
        const photoPolicies = await client.query('DELETE FROM forensics_photo_policies WHERE tenant_id = $1', [tenant]);
        const outbox = await client.query('DELETE FROM forensics_dispatch_outbox WHERE tenant_id = $1', [tenant]);
        const searches = await client.query('DELETE FROM forensics_searches WHERE tenant_id = $1', [tenant]);
        return { ok: true, deleted: { forensicsAiNotices: notices.rowCount ?? 0, forensicsAiJobs: jobs.rowCount ?? 0,
          forensicsAiExecutionConfigs: configurations.rowCount ?? 0, forensicsPhotoSubjects: photoSubjects.rowCount ?? 0, forensicsPhotoPolicies: photoPolicies.rowCount ?? 0,
          forensicsOutbox: outbox.rowCount ?? 0, forensicsSearches: searches.rowCount ?? 0 } };
      });
    } catch (error) {
      if (error instanceof PurgeHeld) return { ok: false, reason: error.reason, retryable: true };
      this.logger.error('forensics.tenant.purge incomplete; native bindings retained');
      return { ok: false, reason: 'forensics_purge_store_or_media_unavailable', retryable: true };
    }
  }
}

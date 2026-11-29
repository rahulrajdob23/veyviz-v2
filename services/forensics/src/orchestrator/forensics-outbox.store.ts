import { ConflictException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { AiInboxRequestSchema, type AiInboxRequest } from '@veyviz/contracts';
import { asIsoString, readPositiveInt } from '../common/values';
import { ForensicsDbService } from '../persistence/forensics-db.service';
import { ForensicsStore, retryablePersonIds, retryablePhotoSubjectRef } from '../services/forensics.store';
import { ForensicsPhotoSubjectStore } from '../services/forensics-photo-subject.store';
import {
  ForensicsSearchPersonSchema,
  ForensicsSearchRecordSchema,
  ForensicsSearchSourceSchema,
  type ForensicsSearchPerson,
  type ForensicsSearchRecord,
  type ForensicsSearchSource,
} from '../services/forensics.types';

type DispatchRequestBase = {
  searchId: string;
  taskId: string;
  tenantId: string;
  source: ForensicsSearchSource;
  person: ForensicsSearchPerson;
  requestId?: string;
};

const DispatchDeliverySchema = z.object({
  clientId: z.string().min(1).max(180),
  version: z.number().int().positive(),
  associationVersion: z.number().int().positive(),
}).strict();
type DispatchDelivery = z.infer<typeof DispatchDeliverySchema>;

export type ForensicsDispatchRequest =
  | (DispatchRequestBase & { target: 'processor'; callbackUrl: string; delivery?: DispatchDelivery & { endpointVersion: string } })
  | (DispatchRequestBase & { target: 'ai_inbox'; aiRequest: AiInboxRequest; delivery?: DispatchDelivery })
  | (Omit<DispatchRequestBase, 'person'> & {
      target: 'ai_inbox'; subjectKind: 'photo'; subjectRef: string; aiRequest: AiInboxRequest; delivery?: DispatchDelivery;
    });

type DispatchRecordStatus = 'pending' | 'processing' | 'retry' | 'accepted' | 'dead';

type DispatchRow = {
  outbox_id: string;
  tenant_id: string;
  search_id: string;
  task_id: string;
  person_id: string | null;
  subject_ref: string | null;
  status: DispatchRecordStatus;
  attempt_count: number;
  max_attempts: number;
  created_at: Date | string;
  updated_at: Date | string;
  next_attempt_at: Date | string;
  lease_until: Date | string | null;
  last_attempt_at: Date | string | null;
  accepted_at: Date | string | null;
  completed_at: Date | string | null;
  external_job_id: string | null;
  last_error: string | null;
  request_json: unknown;
};

const DispatchRequestBaseSchema = z
  .object({
    searchId: z.string().trim().min(1),
    taskId: z.string().trim().min(1),
    tenantId: z.string().trim().min(1),
    source: ForensicsSearchSourceSchema,
    person: ForensicsSearchPersonSchema,
    requestId: z.string().trim().min(1).optional(),
  })
  .passthrough();
const DispatchRequestSchema = z.preprocess(
  (value) =>
    isRecord(value) && !Object.prototype.hasOwnProperty.call(value, 'target')
      ? { ...value, target: 'processor' }
      : value,
  z.union([
    DispatchRequestBaseSchema.extend({
      target: z.literal('processor'),
      callbackUrl: z.string().trim().min(1),
      delivery: DispatchDeliverySchema.extend({ endpointVersion: z.string().min(1) }).optional(),
    }).passthrough(),
    DispatchRequestBaseSchema.extend({
      target: z.literal('ai_inbox'),
      aiRequest: AiInboxRequestSchema,
      delivery: DispatchDeliverySchema.optional(),
    }).passthrough(),
    DispatchRequestBaseSchema.omit({ person: true }).extend({
      target: z.literal('ai_inbox'), subjectKind: z.literal('photo'),
      subjectRef: z.string().trim().min(1), aiRequest: AiInboxRequestSchema,
      delivery: DispatchDeliverySchema.optional(),
    }).strict(),
  ]),
);

const DispatchRecordSchema = z
  .object({
    id: z.string().trim().min(1),
    tenantId: z.string().trim().min(1),
    searchId: z.string().trim().min(1),
    taskId: z.string().trim().min(1),
    personId: z.string().trim().min(1).optional(),
    subjectRef: z.string().trim().min(1).optional(),
    status: z.enum(['pending', 'processing', 'retry', 'accepted', 'dead']),
    attemptCount: z.number().int().nonnegative(),
    maxAttempts: z.number().int().positive(),
    createdAt: z.string().trim().min(1),
    updatedAt: z.string().trim().min(1),
    request: DispatchRequestSchema,
    nextAttemptAt: z.number().nonnegative(),
    leaseUntil: z.number().nonnegative().optional(),
    lastAttemptAt: z.string().trim().min(1).optional(),
    acceptedAt: z.string().trim().min(1).optional(),
    completedAt: z.string().trim().min(1).optional(),
    externalJobId: z.string().trim().min(1).optional(),
    lastError: z.string().trim().min(1).optional(),
  })
  .passthrough().superRefine((record, context) => {
    const photo = 'subjectKind' in record.request && record.request.subjectKind === 'photo';
    const person = ForensicsSearchPersonSchema.safeParse('person' in record.request ? record.request.person : undefined);
    const subject = 'subjectRef' in record.request ? record.request.subjectRef : undefined;
    if (record.request.tenantId !== record.tenantId || record.request.searchId !== record.searchId || record.request.taskId !== record.taskId ||
      (photo ? !record.subjectRef || record.personId || record.subjectRef !== subject || person.success ||
      record.request.target !== 'ai_inbox' || record.request.aiRequest.binding.subjectRef !== record.subjectRef ||
      record.request.aiRequest.capability !== 'forensics.photo_subject_search.v1' ||
      record.request.aiRequest.binding.tenantId !== record.tenantId || record.request.source.type !== 'recording' ||
      record.request.aiRequest.binding.jobId !== record.taskId || record.request.aiRequest.requester.owner !== 'forensics' ||
      record.request.aiRequest.requester.referenceId !== record.searchId
      : !record.personId || record.subjectRef || !person.success || record.personId !== person.data.personId)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Dispatch subject binding mismatch' });
    }
    if (record.request.target === 'ai_inbox' && record.request.delivery &&
        (record.request.delivery.clientId !== record.request.aiRequest.binding.serviceClientId ||
          record.request.delivery.associationVersion !== record.request.aiRequest.binding.associationVersion)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Dispatch recipient binding mismatch' });
    }
  });

export type ForensicsDispatchRecord = z.infer<typeof DispatchRecordSchema>;

// Every mutation returns the full row so mapRowToDispatchRecord can rebuild the record.
// Keep in step with DispatchRow.
const DISPATCH_RETURNING_COLUMNS = `outbox_id,
          tenant_id,
          search_id,
          task_id,
          person_id,
          subject_ref,
          status,
          attempt_count,
          max_attempts,
          created_at,
          updated_at,
          next_attempt_at,
          lease_until,
          last_attempt_at,
          accepted_at,
          completed_at,
          external_job_id,
          last_error,
          request_json`;

@Injectable()
export class ForensicsDispatchOutboxStore {
  private readonly maxAttempts = readPositiveInt(process.env.FORENSICS_DISPATCH_MAX_ATTEMPTS, 5);
  private readonly leaseMs = readPositiveInt(process.env.FORENSICS_DISPATCH_LEASE_MS, 30_000);
  private readonly initialBackoffMs = readPositiveInt(
    process.env.FORENSICS_DISPATCH_INITIAL_BACKOFF_MS,
    500,
  );
  private readonly maxBackoffMs = readPositiveInt(
    process.env.FORENSICS_DISPATCH_MAX_BACKOFF_MS,
    30_000,
  );

  constructor(
    private readonly db: ForensicsDbService,
    private readonly store: ForensicsStore,
    @Optional() private readonly photoSubjects?: ForensicsPhotoSubjectStore,
  ) {}

  async persistSearchAndDispatches(
    search: ForensicsSearchRecord,
    requests: ForensicsDispatchRequest[],
    retry?: { predecessorId: string; retryKey: string; actorId: string },
  ): Promise<ForensicsSearchRecord> {
    const validatedSearch = ForensicsSearchRecordSchema.parse(search);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const dispatchRecords = requests.map((request) =>
      this.createDispatchRecord(request, nowIso, nowMs),
    );
    for (const record of dispatchRecords) {
      if (!record.subjectRef) continue;
      const task = validatedSearch.tasks.find(item => item.taskId === record.taskId);
      // The subject-aware search model must commit the same identity atomically.
      // Until it exists this fails closed instead of enqueuing an orphan photo job.
      if (record.tenantId !== validatedSearch.tenantId || record.searchId !== validatedSearch.id ||
          !task || task.personId || task.subjectRef !== record.subjectRef) {
        throw new ConflictException('Photo dispatch requires a committed subject-bound task');
      }
    }

    let committedId = validatedSearch.id;
    await this.store.withTransaction(async (client) => {
      await this.store.assertTenantWritableTx(client, validatedSearch.tenantId);
      for (const record of dispatchRecords) {
        if (!record.subjectRef) continue;
        if (!this.photoSubjects || !validatedSearch.requestedBy?.sub || record.request.target !== 'ai_inbox' ||
            validatedSearch.source.type !== 'recording') throw new ServiceUnavailableException('Photo dispatch owner is unavailable');
        if (record.request.source.type !== 'recording' || record.request.source.recordingId !== validatedSearch.source.recordingId ||
            record.request.aiRequest.binding.cameraRef !== validatedSearch.source.cameraId ||
            record.request.aiRequest.binding.scopeRef !== (validatedSearch.source.siteId ?? validatedSearch.source.zoneId) ||
            record.request.aiRequest.binding.scopeKind !== (validatedSearch.source.siteId ? 'site' : 'zone'))
          throw new ConflictException('Photo dispatch source changed');
        const subject = await this.photoSubjects.assertReadyTx(client, validatedSearch.tenantId, validatedSearch.requestedBy.sub, record.subjectRef);
        if (subject.request.recordingId !== validatedSearch.source.recordingId || subject.request.cameraId !== validatedSearch.source.cameraId)
          throw new ConflictException('Photo dispatch recording changed');
        const config = await client.query<{ revision: string; state: string; photo_subject_enabled: boolean; photo_max_runtime_ms: number | null }>(
          `SELECT revision::text,state,photo_subject_enabled,photo_max_runtime_ms FROM forensics_ai_execution_configurations
           WHERE tenant_id=$1 AND service_client_id=$2 ORDER BY revision DESC LIMIT 1`,
          [validatedSearch.tenantId, record.request.aiRequest.binding.serviceClientId]);
        if (config.rows[0]?.state !== 'active' || !config.rows[0]?.photo_subject_enabled ||
            config.rows[0]?.revision !== record.request.aiRequest.binding.configurationRevision ||
            config.rows[0]?.photo_max_runtime_ms !== record.request.aiRequest.costBudget.maxRuntimeMs ||
            Date.parse(record.request.aiRequest.deadlineAt) - Date.parse(record.request.aiRequest.createdAt) !== config.rows[0]?.photo_max_runtime_ms ||
            Date.parse(record.request.aiRequest.deadlineAt) > Math.min(subject.authority.retentionUntil, subject.authority.authorizationValidUntil))
          throw new ConflictException('Photo dispatch configuration changed');
      }
      if (retry) {
        const previous = await this.store.getSearchForUpdateTx(client, validatedSearch.tenantId, retry.predecessorId);
        if (!previous) throw new NotFoundException('Forensics predecessor search not found');
        const replay = await this.store.findRetrySearchTx(client, validatedSearch.tenantId, retry.predecessorId, retry.retryKey, retry.actorId);
        if (replay) { committedId = replay.id; return; }
        if (dispatchRecords.some(record => record.subjectRef)) {
          const expected = retryablePhotoSubjectRef(previous);
          if (dispatchRecords.length !== 1 || dispatchRecords[0].subjectRef !== expected || validatedSearch.tasks.length !== 1 ||
              validatedSearch.tasks[0].subjectRef !== expected || validatedSearch.people.length)
            throw new ConflictException('Photo retry subject changed before commit');
        } else {
          const expected = retryablePersonIds(previous).sort();
          if (await this.store.hasUncertainProcessorDispatch(validatedSearch.tenantId, retry.predecessorId, expected, client)) {
            throw new ConflictException('Forensics processor outcome requires reconciliation before retry');
          }
          if (JSON.stringify(expected) !== JSON.stringify(validatedSearch.people.map(person => person.personId).sort())) {
            throw new ConflictException('Forensics retry tasks changed before commit');
          }
        }
      }
      await this.store.saveSearchTx(client, validatedSearch);
      for (const record of dispatchRecords) {
        await this.insertDispatchRecordTx(client, record);
      }
      if (retry) {
        await client.query(`INSERT INTO forensics_retry_receipts
          (tenant_id,predecessor_search_id,retry_key,actor_sub,search_id) VALUES ($1,$2,$3,$4,$5)`,
          [validatedSearch.tenantId, retry.predecessorId, retry.retryKey, retry.actorId, validatedSearch.id]);
      }
      await this.store.insertAuditEntryTx(client, {
        tenantId: validatedSearch.tenantId,
        searchId: validatedSearch.id,
        actorId: validatedSearch.requestedBy?.sub,
        actorType: validatedSearch.requestedBy?.sub ? 'requester' : 'system',
        eventType: 'forensics.search.accepted',
        detail: {
          tenantId: validatedSearch.tenantId,
          searchId: validatedSearch.id,
          personCount: validatedSearch.people.length,
          sourceType: validatedSearch.source.type,
        },
      });
    });

    return (
      (await this.store.getSearch(validatedSearch.tenantId, committedId)) ?? validatedSearch
    );
  }

  async claimDueDispatches(
    limit = 10,
    eligibleTargets: Array<'processor' | 'ai_inbox'> = ['processor', 'ai_inbox'],
  ): Promise<ForensicsDispatchRecord[]> {
    if (!eligibleTargets.length) return [];
    return this.db.transaction(async (client) => {
      const { rows } = await client.query<DispatchRow>(
        `
          WITH due AS (
            SELECT outbox_id
            FROM forensics_dispatch_attempts
            WHERE status IN ('pending', 'retry', 'processing')
              AND next_attempt_at <= NOW()
              AND (lease_until IS NULL OR lease_until <= NOW())
              AND COALESCE(request_json->>'target', 'processor') = ANY($3::text[])
            ORDER BY next_attempt_at ASC, created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT $1
          )
          UPDATE forensics_dispatch_attempts AS outbox
          SET
            status = 'processing',
            attempt_count = outbox.attempt_count + 1,
            last_attempt_at = NOW(),
            lease_until = NOW() + ($2 * INTERVAL '1 millisecond'),
            next_attempt_at = NOW() + ($2 * INTERVAL '1 millisecond'),
            updated_at = NOW()
          FROM due
          WHERE outbox.outbox_id = due.outbox_id
          RETURNING
            outbox.outbox_id,
            outbox.tenant_id,
            outbox.search_id,
            outbox.task_id,
            outbox.person_id,
            outbox.subject_ref,
            outbox.status,
            outbox.attempt_count,
            outbox.max_attempts,
            outbox.created_at,
            outbox.updated_at,
            outbox.next_attempt_at,
            outbox.lease_until,
            outbox.last_attempt_at,
            outbox.accepted_at,
            outbox.completed_at,
            outbox.external_job_id,
            outbox.last_error,
            outbox.request_json
        `,
        [limit, this.leaseMs, eligibleTargets],
      );
      return rows.map((row) => this.mapRowToDispatchRecord(row));
    });
  }

  async readTaskDispatch(tenantId: string, searchId: string, taskId: string) {
    const { rows } = await this.db.query<Pick<DispatchRow, 'request_json'>>(
      `SELECT request_json FROM forensics_dispatch_attempts
       WHERE tenant_id = $1 AND search_id = $2 AND task_id = $3`,
      [tenantId, searchId, taskId],
    );
    return rows[0] ? DispatchRequestSchema.parse(rows[0].request_json) : undefined;
  }

  async isDispatchCurrent(record: ForensicsDispatchRecord): Promise<boolean> {
    const result = await this.db.query(`SELECT 1 FROM forensics_dispatch_attempts d
      JOIN forensics_search_tasks t ON t.tenant_id=d.tenant_id AND t.search_id=d.search_id AND t.task_id=d.task_id
        AND t.person_id IS NOT DISTINCT FROM d.person_id AND t.subject_ref IS NOT DISTINCT FROM d.subject_ref
      WHERE d.outbox_id=$1 AND d.tenant_id=$2 AND d.search_id=$3 AND d.task_id=$4
      AND d.status='processing' AND d.attempt_count=$5 AND d.lease_until > NOW()
      AND COALESCE(t.task_json->>'internalStatus','')<>'cancelled'`,
      [record.id, record.tenantId, record.searchId, record.taskId, record.attemptCount]);
    return result.rows.length > 0;
  }

  async markAccepted(
    record: ForensicsDispatchRecord,
    externalJobId?: string,
    updateSearch?: (current: ForensicsSearchRecord) => ForensicsSearchRecord,
  ): Promise<ForensicsDispatchRecord> {
    if (updateSearch) {
      return this.store.withTransaction(async (client) => {
        const search = await this.store.getSearchForUpdateTx(client, record.tenantId, record.searchId);
        if (!search) throw new NotFoundException('Forensics search not found');
        const accepted = await this.markAcceptedTx((sql, values) => client.query<DispatchRow>(sql, values), record, externalJobId);
        await this.store.saveSearchTx(client, updateSearch(search));
        return accepted;
      });
    }
    return this.markAcceptedTx((sql, values) => this.db.query<DispatchRow>(sql, values), record, externalJobId);
  }

  private async markAcceptedTx(
    query: (sql: string, values: unknown[]) => Promise<{ rows: DispatchRow[] }>,
    record: ForensicsDispatchRecord,
    externalJobId?: string,
  ): Promise<ForensicsDispatchRecord> {
    const { rows } = await query(
      `
        UPDATE forensics_dispatch_attempts
        SET
          status = 'accepted',
          accepted_at = NOW(),
          completed_at = NOW(),
          external_job_id = COALESCE($2, external_job_id),
          last_error = NULL,
          lease_until = NULL,
          updated_at = NOW()
        WHERE outbox_id = $1
          AND tenant_id = $3
          AND search_id = $4
          AND task_id = $5
          AND status = 'processing'
          AND attempt_count = $6
          AND lease_until > NOW()
        RETURNING
          ${DISPATCH_RETURNING_COLUMNS}
      `,
      [record.id, externalJobId ?? null, record.tenantId, record.searchId, record.taskId, record.attemptCount],
    );
    assertTenantScopedOutboxMutation(rows, record, 'accepted');
    return this.mapRowToDispatchRecord(rows[0]);
  }

  async markRetry(
    record: ForensicsDispatchRecord,
    errorMessage: string,
  ): Promise<ForensicsDispatchRecord> {
    const nowMs = Date.now();
    const nextAttemptAt = nowMs + this.computeBackoffMs(record.attemptCount);
    const { rows } = await this.db.query<DispatchRow>(
      `
        UPDATE forensics_dispatch_attempts
        SET
          status = 'retry',
          next_attempt_at = $2,
          lease_until = NULL,
          last_error = $3,
          updated_at = NOW()
        WHERE outbox_id = $1
          AND tenant_id = $4
          AND search_id = $5
          AND task_id = $6
          AND status = 'processing'
          AND attempt_count = $7
          AND lease_until > NOW()
        RETURNING
          ${DISPATCH_RETURNING_COLUMNS}
      `,
      [
        record.id,
        new Date(nextAttemptAt),
        errorMessage,
        record.tenantId,
        record.searchId,
        record.taskId,
        record.attemptCount,
      ],
    );
    assertTenantScopedOutboxMutation(rows, record, 'retry');
    return this.mapRowToDispatchRecord(rows[0]);
  }

  async markDead(
    record: ForensicsDispatchRecord,
    errorMessage: string,
    updateSearch?: (current: ForensicsSearchRecord) => ForensicsSearchRecord,
  ): Promise<ForensicsDispatchRecord> {
    if (updateSearch) {
      return this.store.withTransaction(async (client) => {
        const search = await this.store.getSearchForUpdateTx(client, record.tenantId, record.searchId);
        if (!search) throw new NotFoundException('Forensics search not found');
        const dead = await this.markDeadTx((sql, values) => client.query<DispatchRow>(sql, values), record, errorMessage);
        await this.store.saveSearchTx(client, updateSearch(search));
        return dead;
      });
    }
    return this.markDeadTx((sql, values) => this.db.query<DispatchRow>(sql, values), record, errorMessage);
  }

  private async markDeadTx(
    query: (sql: string, values: unknown[]) => Promise<{ rows: DispatchRow[] }>,
    record: ForensicsDispatchRecord,
    errorMessage: string,
  ): Promise<ForensicsDispatchRecord> {
    const { rows } = await query(
      `
        UPDATE forensics_dispatch_attempts
        SET
          status = 'dead',
          completed_at = NOW(),
          lease_until = NULL,
          last_error = $2,
          updated_at = NOW()
        WHERE outbox_id = $1
          AND tenant_id = $3
          AND search_id = $4
          AND task_id = $5
          AND status = 'processing'
          AND attempt_count = $6
          AND lease_until > NOW()
        RETURNING
          ${DISPATCH_RETURNING_COLUMNS}
      `,
      [record.id, errorMessage, record.tenantId, record.searchId, record.taskId, record.attemptCount],
    );
    assertTenantScopedOutboxMutation(rows, record, 'dead');
    return this.mapRowToDispatchRecord(rows[0]);
  }

  private createDispatchRecord(
    request: ForensicsDispatchRequest,
    nowIso: string,
    nowMs: number,
  ): ForensicsDispatchRecord {
    return DispatchRecordSchema.parse({
      id: randomUUID(),
      tenantId: request.tenantId,
      searchId: request.searchId,
      taskId: request.taskId,
      ...('person' in request ? { personId: request.person.personId } : { subjectRef: request.subjectRef }),
      status: 'pending',
      attemptCount: 0,
      maxAttempts: this.maxAttempts,
      createdAt: nowIso,
      updatedAt: nowIso,
      request,
      nextAttemptAt: nowMs,
    });
  }

  private async insertDispatchRecordTx(client: PoolClient, record: ForensicsDispatchRecord) {
    await client.query(
      `
        INSERT INTO forensics_dispatch_attempts (
          outbox_id,
          search_id,
          task_id,
          tenant_id,
          person_id,
          subject_ref,
          status,
          attempt_count,
          max_attempts,
          next_attempt_at,
          lease_until,
          last_attempt_at,
          accepted_at,
          completed_at,
          external_job_id,
          last_error,
          request_json,
          created_at,
          updated_at
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
          $11, $12, $13, $14, $15, $16, $17::jsonb, $18, $19
        )
      `,
      [
        record.id,
        record.searchId,
        record.taskId,
        record.tenantId,
        record.personId ?? null,
        record.subjectRef ?? null,
        record.status,
        record.attemptCount,
        record.maxAttempts,
        new Date(record.nextAttemptAt),
        record.leaseUntil ? new Date(record.leaseUntil) : null,
        record.lastAttemptAt ? new Date(record.lastAttemptAt) : null,
        record.acceptedAt ? new Date(record.acceptedAt) : null,
        record.completedAt ? new Date(record.completedAt) : null,
        record.externalJobId ?? null,
        record.lastError ?? null,
        JSON.stringify(record.request),
        new Date(record.createdAt),
        new Date(record.updatedAt),
      ],
    );
  }

  private mapRowToDispatchRecord(row: DispatchRow): ForensicsDispatchRecord {
    return DispatchRecordSchema.parse({
      id: row.outbox_id,
      tenantId: row.tenant_id,
      searchId: row.search_id,
      taskId: row.task_id,
      personId: row.person_id ?? undefined,
      subjectRef: row.subject_ref ?? undefined,
      status: row.status,
      attemptCount: row.attempt_count,
      maxAttempts: row.max_attempts,
      createdAt: asIsoString(row.created_at),
      updatedAt: asIsoString(row.updated_at),
      request: DispatchRequestSchema.parse(row.request_json),
      nextAttemptAt: asMillis(row.next_attempt_at),
      leaseUntil: row.lease_until ? asMillis(row.lease_until) : undefined,
      lastAttemptAt: row.last_attempt_at ? asIsoString(row.last_attempt_at) : undefined,
      acceptedAt: row.accepted_at ? asIsoString(row.accepted_at) : undefined,
      completedAt: row.completed_at ? asIsoString(row.completed_at) : undefined,
      externalJobId: row.external_job_id ?? undefined,
      lastError: row.last_error ?? undefined,
    });
  }

  private computeBackoffMs(attemptCount: number): number {
    const exponent = Math.max(0, attemptCount - 1);
    const raw = this.initialBackoffMs * 2 ** exponent;
    return Math.min(raw, this.maxBackoffMs);
  }
}

function asMillis(value: Date | string): number {
  const parsed = value instanceof Date ? value : new Date(value);
  const ms = parsed.getTime();
  return Number.isFinite(ms) ? ms : Date.now();
}

function assertTenantScopedOutboxMutation(
  rows: DispatchRow[],
  record: ForensicsDispatchRecord,
  targetStatus: DispatchRecordStatus,
) {
  if (rows.length === 1) {
    return;
  }
  throw new Error(
    `forensics_dispatch_attempts tenant boundary check failed or dispatch claim lost for ${targetStatus} ` +
      `(tenantId=${record.tenantId}, searchId=${record.searchId}, taskId=${record.taskId}, outboxId=${record.id})`,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

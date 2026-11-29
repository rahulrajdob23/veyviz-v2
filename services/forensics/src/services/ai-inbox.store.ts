import {
  Injectable,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { AiJobClaimRequest, AiWakeNotice, AiClientWakeSchema, type AiClientWake, AI_WAKE_MQTT_OPTIONS } from '@veyviz/contracts';
import { ForensicsDbService } from '../persistence/forensics-db.service';
import {
  AiClaimedJob,
  AiInboxGrant,
  AiInboxRequest,
  AiInboxResult,
  AiWorkerLease,
} from './ai-inbox.types';

type JobRow = {
  job_id: string;
  request_json: AiInboxRequest;
  request_hash: string;
  status: string;
  lease_hash: string | null;
  lease_epoch: number;
  lease_until: Date | null;
  installation_ref: string | null;
  session_epoch: number | null;
  result_json: AiInboxResult | null;
  result_hash: string | null;
  result_id: string | null;
  application_state: string | null;
};
type NoticeRow = {
  notice_id: string;
  notice_json: AiWakeNotice;
  attempts: number;
  publication_token: string;
};
export type AiNoticePublication = {
  noticeId: string;
  notice: AiWakeNotice;
  token: string;
  attempts: number;
};
export interface AiWakePublisher {
  publish(topic: string, payload: string, options: typeof AI_WAKE_MQTT_OPTIONS): Promise<void>;
  publishClientNotice?(notice: AiClientWake): Promise<void>;
}

/** Stable hash includes complete immutable source request/result, independent of JSON key order. */
export function aiInboxHash(value: unknown): string {
  const canonical = (v: unknown): string =>
    Array.isArray(v)
      ? `[${v.map(canonical).join(',')}]`
      : v !== null && typeof v === 'object'
        ? `{${Object.keys(v)
            .sort()
            .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
            .join(',')}}`
        : JSON.stringify(v);
  return createHash('sha256').update(canonical(value)).digest('hex');
}

export async function lockAiInboxTenant(client: PoolClient, tenantId: string): Promise<string> {
  const tenantHash = aiInboxHash(tenantId);
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `ai-inbox-tenant:${tenantHash}`,
  ]);
  return tenantHash;
}

@Injectable()
export class AiInboxStore {
  constructor(private readonly db: ForensicsDbService) {}

  async enqueue(
    request: AiInboxRequest,
    now: Date,
    noticeTtlMs: number,
  ): Promise<{ jobId: string; duplicate: boolean }> {
    const b = request.binding;
    const hash = aiInboxHash(request);
    return this.db.transaction(async (client) => {
      const tenantHash = await lockAiInboxTenant(client, b.tenantId);
      const fence = await client.query(
        'SELECT 1 FROM forensics_ai_tenant_fences WHERE tenant_hash=$1',
        [tenantHash],
      );
      if (fence.rows.length) throw new ForbiddenException('AI tenant is permanently fenced');
      const inserted = await client.query(
        `INSERT INTO forensics_ai_jobs
        (tenant_id, job_id, request_id, service_client_id, connector_agent_id, association_version, capability,
         camera_ref, scope_ref, kind, status, priority, deadline_at, request_json, request_hash, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'queued',$11,$12,$13::jsonb,$14,$15)
        ON CONFLICT (tenant_id, request_id) DO NOTHING RETURNING job_id`,
        [
          b.tenantId,
          b.jobId,
          request.requestId,
          b.serviceClientId,
          b.connectorAgentId,
          b.associationVersion,
          request.capability,
          b.cameraRef,
          b.scopeRef,
          request.kind,
          request.priority,
          request.deadlineAt,
          JSON.stringify(request),
          hash,
          now,
        ],
      );
      if (!inserted.rows.length) {
        const existing = await client.query<JobRow>(
          'SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1 AND request_id=$2 FOR UPDATE',
          [b.tenantId, request.requestId],
        );
        if (existing.rows[0]?.request_hash !== hash)
          throw new ConflictException('AI request identity reused with different content');
        if (!await this.searchAllowsWorkTx(client, request)) throw new ConflictException('Forensics task is cancelled');
        return { jobId: existing.rows[0].job_id, duplicate: true };
      }
      if (!await this.searchAllowsWorkTx(client, request)) throw new ConflictException('Forensics task is cancelled');
      const notice: AiWakeNotice = {
        schemaVersion: 'veyviz.ai-wake.v1',
        noticeId: randomUUID(),
        tenantId: b.tenantId,
        connectorAgentId: b.connectorAgentId,
        serviceClientId: b.serviceClientId,
        associationVersion: b.associationVersion,
        kind: 'ai.jobs.available',
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + noticeTtlMs).toISOString(),
      };
      // One pending hint per association. Coalescing never removes any authoritative job.
      await client.query(
        `INSERT INTO forensics_ai_notices
        (notice_id,tenant_id,service_client_id,connector_agent_id,association_version,notice_json,status,next_attempt_at)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,'pending',$7)
        ON CONFLICT (tenant_id,service_client_id,connector_agent_id,association_version) WHERE status='pending' DO NOTHING`,
        [
          notice.noticeId,
          b.tenantId,
          b.serviceClientId,
          b.connectorAgentId,
          b.associationVersion,
          JSON.stringify(notice),
          now,
        ],
      );
      return { jobId: b.jobId, duplicate: false };
    });
  }

  async claim(
    grant: AiInboxGrant,
    request: AiJobClaimRequest,
    now: Date,
    leaseMs: number,
  ): Promise<AiClaimedJob[]> {
    const a = grant.association;
    return this.db.transaction(async (client) => {
      // Serialize capacity admission for this assignment; unrelated assignments keep progressing.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        JSON.stringify([a.tenantId, a.serviceClientId]),
      ]);
      const claimed: AiClaimedJob[] = [];
      for (const capability of Object.keys(request.availableSlots).sort()) {
        if (
          !Object.prototype.hasOwnProperty.call(grant.capabilities, capability) ||
          claimed.length >= request.maxJobs
        )
          continue;
        const active = await client.query<{ count: string }>(
          `SELECT count(*) FROM forensics_ai_jobs WHERE tenant_id=$1
          AND service_client_id=$2 AND capability=$3 AND status IN ('leased','accepted','running') AND lease_until>$4 AND deadline_at>$4`,
          [a.tenantId, a.serviceClientId, capability, now],
        );
        const slots = Math.min(
          request.availableSlots[capability],
          grant.capabilities[capability] - Number(active.rows[0].count),
          request.maxJobs - claimed.length,
        );
        if (slots <= 0) continue;
        const rows = await client.query<JobRow>(
          `SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1 AND service_client_id=$2
          AND connector_agent_id=$3 AND association_version=$4 AND capability=$5 AND camera_ref=ANY($6::text[])
          AND scope_ref=ANY($7::text[]) AND kind=ANY($8::text[]) AND deadline_at>$9
          AND (status='queued' OR (status IN ('leased','accepted','running') AND lease_until<=$9))
          ORDER BY priority DESC,created_at,job_id FOR UPDATE SKIP LOCKED LIMIT $10`,
          [
            a.tenantId,
            a.serviceClientId,
            a.connectorAgentId,
            a.associationVersion,
            capability,
            grant.cameraRefs,
            grant.scopeRefs,
            grant.kinds,
            now,
            slots,
          ],
        );
        // AI rows are already locked. Acquire any search locks in deterministic order.
        for (const row of rows.rows.sort((left, right) => left.request_json.requester.referenceId.localeCompare(right.request_json.requester.referenceId) || left.job_id.localeCompare(right.job_id))) {
          if (!await this.searchAllowsWorkTx(client, row.request_json)) {
            await client.query(`UPDATE forensics_ai_jobs SET status='cancelled',lease_until=NULL,updated_at=$3 WHERE tenant_id=$1 AND job_id=$2`, [a.tenantId, row.job_id, now]);
            continue;
          }
          const leaseToken = randomUUID();
          const leaseUntil = new Date(
            Math.min(now.getTime() + leaseMs, Date.parse(row.request_json.deadlineAt)),
          );
          const leaseEpoch = row.lease_epoch + 1;
          await client.query(
            `UPDATE forensics_ai_jobs SET status='leased',lease_hash=$3,lease_epoch=$4,lease_until=$5,
            installation_ref=$6,session_epoch=$7,updated_at=$8 WHERE tenant_id=$1 AND job_id=$2`,
            [
              a.tenantId,
              row.job_id,
              aiInboxHash(leaseToken),
              leaseEpoch,
              leaseUntil,
              grant.installationRef,
              grant.sessionEpoch,
              now,
            ],
          );
          claimed.push({
            schemaVersion: 'veyviz.ai-job.v1.target',
            jobId: row.job_id,
            kind: row.request_json.kind,
            binding: row.request_json.binding,
            capability,
            requestedInterval: row.request_json.requestedInterval,
            deadlineAt: row.request_json.deadlineAt,
            costBudget: row.request_json.costBudget,
            lease: {
              leaseToken,
              leaseEpoch,
              leaseUntil: leaseUntil.toISOString(),
              installationRef: grant.installationRef,
              sessionEpoch: grant.sessionEpoch,
            },
          });
        }
      }
      return claimed;
    });
  }

  async getRequest(tenantId: string, jobId: string): Promise<AiInboxRequest> {
    const result = await this.db.query<JobRow>(
      'SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1 AND job_id=$2',
      [tenantId, jobId],
    );
    if (!result.rows[0]) throw new NotFoundException('AI job not found');
    return result.rows[0].request_json;
  }

  async updateLease(
    grant: AiInboxGrant,
    jobId: string,
    lease: AiWorkerLease,
    action: 'accept' | 'renew' | 'reject',
    now: Date,
    leaseMs: number,
    reason?: string,
  ) {
    return this.db.transaction(async (client) => {
      const row = await this.lockJob(client, grant, jobId);
      if (!await this.searchAllowsWorkTx(client, row.request_json)) throw new ConflictException('Forensics task is cancelled');
      this.assertLease(row, grant, lease, now);
      const leaseUntil = new Date(
        Math.min(now.getTime() + leaseMs, Date.parse(row.request_json.deadlineAt)),
      );
      await client.query(
        `UPDATE forensics_ai_jobs SET status=$3,lease_until=$4,rejection_reason=$5,updated_at=$6 WHERE tenant_id=$1 AND job_id=$2`,
        [
          grant.association.tenantId,
          jobId,
          action === 'reject' ? 'rejected' : action === 'accept' ? 'accepted' : row.status,
          action === 'renew' ? leaseUntil : row.lease_until,
          reason ?? null,
          now,
        ],
      );
      return {
        jobId,
        status: action === 'reject' ? 'rejected' : action === 'accept' ? 'accepted' : row.status,
        leaseUntil: (action === 'renew' ? leaseUntil : row.lease_until!).toISOString(),
      };
    });
  }

  async recordResult(
    grant: AiInboxGrant,
    jobId: string,
    result: AiInboxResult,
    now: Date,
    apply: (client: PoolClient, request: AiInboxRequest) => Promise<void>,
  ) {
    const hash = aiInboxHash(result);
    return this.db.transaction(async (client) => {
      await lockAiInboxTenant(client, grant.association.tenantId);
      const row = await this.lockJob(client, grant, jobId);
      if (!await this.searchAllowsWorkTx(client, row.request_json)) throw new ConflictException('Forensics task is cancelled');
      this.assertLease(row, grant, result.boundary.lease, now, Boolean(row.result_id));
      if (row.result_id) {
        if (row.result_id !== result.boundary.resultId || row.result_hash !== hash)
          throw new ConflictException('AI result identity/content conflict');
        return {
          accepted: true as const,
          jobId,
          resultId: row.result_id,
          status: 'accepted' as const,
          applicationStatus: row.application_state,
          duplicate: true,
        };
      }
      await client.query(
        `UPDATE forensics_ai_jobs SET status=$3,result_id=$4,result_hash=$5,result_json=$6::jsonb,
        application_state='pending',updated_at=$7 WHERE tenant_id=$1 AND job_id=$2`,
        [
          grant.association.tenantId,
          jobId,
          result.boundary.status === 'completed' ? 'completed' : 'rejected',
          result.boundary.resultId,
          hash,
          JSON.stringify(result),
          now,
        ],
      );
      await apply(client, row.request_json);
      await client.query(
        `UPDATE forensics_ai_jobs SET application_state='applied',updated_at=$3
        WHERE tenant_id=$1 AND job_id=$2`,
        [grant.association.tenantId, jobId, now],
      );
      return {
        accepted: true as const,
        jobId,
        resultId: result.boundary.resultId,
        status: 'accepted' as const,
        applicationStatus: 'applied',
        duplicate: false,
      };
    });
  }

  async verifyActiveLease(grant: AiInboxGrant, jobId: string, lease: AiWorkerLease, now: Date) {
    return this.db.transaction(async client => {
      await lockAiInboxTenant(client, grant.association.tenantId);
      const row = await this.lockJob(client, grant, jobId);
      if (!await this.searchAllowsWorkTx(client, row.request_json)) throw new ConflictException('Forensics task is cancelled');
      this.assertLease(row, grant, lease, now);
      return { request: row.request_json,
        leaseUntil: new Date(Math.min(row.lease_until!.getTime(), Date.parse(row.request_json.deadlineAt))).toISOString() };
    });
  }

  private async searchAllowsWorkTx(client: PoolClient, request: AiInboxRequest): Promise<boolean> {
    if (request.requester.owner !== 'forensics' ||
        !['forensics.face_search.v1', 'forensics.photo_subject_search.v1'].includes(request.capability)) return true;
    const search = await client.query(`SELECT search_id FROM forensics_searches WHERE tenant_id=$1 AND search_id=$2 FOR UPDATE`,
      [request.binding.tenantId, request.requester.referenceId]);
    if (!search.rows.length) throw new NotFoundException('Forensics search no longer exists');
    const task = await client.query(`SELECT task_json->>'internalStatus' AS internal_status FROM forensics_search_tasks WHERE tenant_id=$1 AND search_id=$2 AND task_id=$3`,
      [request.binding.tenantId, request.requester.referenceId, request.binding.jobId]);
    if (!task.rows.length) throw new NotFoundException('Forensics task no longer exists');
    return task.rows[0].internal_status !== 'cancelled';
  }

  async cancelSearchJobs(tenantId: string, searchId: string) {
    // Post-commit cleanup only: always lock AI job before checking its search fence.
    return this.db.transaction(async (client) => {
      const rows = await client.query<JobRow>(`SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1
        AND request_json->'requester'->>'owner'='forensics' AND request_json->'requester'->>'referenceId'=$2
        AND status IN ('queued','leased','accepted','running') ORDER BY job_id FOR UPDATE SKIP LOCKED`, [tenantId, searchId]);
      for (const row of rows.rows) {
        if (!await this.searchAllowsWorkTx(client, row.request_json)) {
          await client.query(`UPDATE forensics_ai_jobs SET status='cancelled',lease_until=NULL,updated_at=NOW() WHERE tenant_id=$1 AND job_id=$2`, [tenantId, row.job_id]);
        }
      }
    });
  }

  async fencePhotoRetryJobs(tenantId: string, searchId: string, subjectRef: string) {
    return this.db.transaction(async client => {
      await lockAiInboxTenant(client, tenantId);
      const jobs = await client.query<JobRow>(`SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1
        AND request_json->'requester'->>'owner'='forensics' AND request_json->'requester'->>'referenceId'=$2
        AND request_json->>'capability'='forensics.photo_subject_search.v1'
        AND status IN ('queued','leased','accepted','running') ORDER BY job_id FOR UPDATE`, [tenantId, searchId]);
      const tasks = await client.query<{ subject_ref: string | null; internal_status: string | null }>(
        `SELECT subject_ref,task_json->>'internalStatus' AS internal_status FROM forensics_search_tasks
         WHERE tenant_id=$1 AND search_id=$2 FOR UPDATE`, [tenantId, searchId]);
      if (tasks.rows.length !== 1 || tasks.rows[0].subject_ref !== subjectRef ||
          !['failed', 'timed_out', 'cancelled'].includes(tasks.rows[0].internal_status ?? ''))
        throw new ConflictException('Photo retry predecessor changed');
      for (const row of jobs.rows) {
        if (row.request_json.binding.subjectRef !== subjectRef) throw new ConflictException('Photo retry job binding changed');
        await client.query(`UPDATE forensics_ai_jobs SET status='cancelled',lease_until=NULL,updated_at=NOW()
          WHERE tenant_id=$1 AND job_id=$2`, [tenantId, row.job_id]);
      }
    });
  }

  async claimNotice(now: Date, leaseMs: number): Promise<AiNoticePublication | null> {
    return this.db.transaction(async (client) => {
      const found = await client.query<NoticeRow>(
        `SELECT * FROM forensics_ai_notices WHERE
        (status IN ('pending','retry') AND next_attempt_at<=$1) OR (status='publishing' AND publication_lease_until<=$1)
        ORDER BY next_attempt_at,notice_id FOR UPDATE SKIP LOCKED LIMIT 1`,
        [now],
      );
      const row = found.rows[0];
      if (!row) return null;
      const token = randomUUID();
      await client.query(
        `UPDATE forensics_ai_notices SET status='publishing',publication_token=$2,publication_lease_until=$3,
        attempts=attempts+1 WHERE notice_id=$1`,
        [row.notice_id, token, new Date(now.getTime() + leaseMs)],
      );
      return {
        noticeId: row.notice_id,
        notice: row.notice_json,
        token,
        attempts: row.attempts + 1,
      };
    });
  }

  async finishNotice(
    item: AiNoticePublication,
    status: 'published' | 'pending' | 'unavailable',
    now: Date,
    nextAttemptAt = now,
  ) {
    // Another enqueue may already have created a pending coalesced hint while this one was in flight.
    // Keep the failed hint separate in retry state rather than conflicting with that pending row.
    await this.db.query(
      `UPDATE forensics_ai_notices SET status=$3,next_attempt_at=$4,publication_lease_until=NULL,
      published_at=CASE WHEN $3='published' THEN $5::timestamptz ELSE NULL END WHERE notice_id=$1 AND publication_token=$2 AND status='publishing'`,
      [item.noticeId, item.token, status === 'pending' ? 'retry' : status, nextAttemptAt, now],
    );
  }

  async readWakeDestinations(notice: AiWakeNotice, now: Date) {
    const { rows } = await this.db.query<{ camera_ref: string; route_version: string | null }>(
      `SELECT DISTINCT job.camera_ref, dispatch.request_json->'delivery'->>'version' AS route_version
       FROM forensics_ai_jobs AS job
       LEFT JOIN forensics_dispatch_attempts AS dispatch
         ON dispatch.tenant_id = job.tenant_id AND dispatch.task_id = job.job_id
        AND dispatch.search_id = job.request_json->'requester'->>'referenceId'
       WHERE job.tenant_id = $1 AND job.service_client_id = $2 AND job.connector_agent_id = $3
         AND job.association_version = $4 AND job.status IN ('queued','leased','accepted','running')
         AND job.deadline_at > $5 AND job.created_at <= $6`,
      [notice.tenantId, notice.serviceClientId, notice.connectorAgentId, notice.associationVersion,
        now, new Date(notice.expiresAt)],
    );
    // One existing durable hint may cover multiple cameras. Each camera still receives
    // its own route-scoped message with a stable receipt identity across publication retries.
    return {
      legacy: rows.some((row) => row.route_version === null),
      recipients: rows.filter((row) => row.route_version !== null).map((row) => AiClientWakeSchema.parse({
        schemaVersion: 'veyviz.ai-client-wake.v1',
        noticeId: aiInboxHash([notice.noticeId, row.camera_ref, row.route_version]),
        tenantId: notice.tenantId,
        serviceClientId: notice.serviceClientId,
        family: 'forensics',
        scopeRef: row.camera_ref,
        routeVersion: Number(row.route_version),
        createdAt: notice.createdAt,
        expiresAt: notice.expiresAt,
      })),
    };
  }

  async readLastCompletedClientJob(tenantId: string, serviceClientId: string, routeVersion: number) {
    const { rows } = await this.db.query<{ updated_at: Date | string }>(
      `SELECT job.updated_at
       FROM forensics_ai_jobs AS job
       JOIN forensics_dispatch_attempts AS dispatch
         ON dispatch.tenant_id = job.tenant_id AND dispatch.task_id = job.job_id
        AND dispatch.search_id = job.request_json->'requester'->>'referenceId'
       WHERE job.tenant_id = $1 AND job.service_client_id = $2
         AND job.status = 'completed' AND job.application_state = 'applied'
         AND job.result_id IS NOT NULL AND job.result_hash IS NOT NULL
         AND dispatch.request_json->>'target' = 'ai_inbox'
         AND dispatch.request_json->'delivery'->>'clientId' = $2
         AND dispatch.request_json->'delivery'->>'version' = $3
         AND dispatch.request_json->'delivery'->>'associationVersion' = job.association_version::text
       ORDER BY job.updated_at DESC LIMIT 1`,
      [tenantId, serviceClientId, String(routeVersion)],
    );
    const at = rows[0]?.updated_at;
    const timestamp = at instanceof Date ? at.getTime() : at ? Date.parse(at) : NaN;
    return Number.isFinite(timestamp) ? { state: 'job_completed' as const, at: new Date(timestamp).toISOString() } : null;
  }

  private async lockJob(client: PoolClient, grant: AiInboxGrant, jobId: string): Promise<JobRow> {
    const a = grant.association;
    const row = (
      await client.query<JobRow>(
        `SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1 AND job_id=$2
      AND service_client_id=$3 AND connector_agent_id=$4 AND association_version=$5 FOR UPDATE`,
        [a.tenantId, jobId, a.serviceClientId, a.connectorAgentId, a.associationVersion],
      )
    ).rows[0];
    if (!row) throw new NotFoundException('AI job not found');
    return row;
  }

  private assertLease(
    row: JobRow,
    grant: AiInboxGrant,
    lease: AiWorkerLease,
    now: Date,
    replay = false,
  ) {
    if (
      row.lease_hash !== aiInboxHash(lease.leaseToken) ||
      row.lease_epoch !== lease.leaseEpoch ||
      row.installation_ref !== grant.installationRef ||
      Number(row.session_epoch) !== grant.sessionEpoch ||
      lease.installationRef !== grant.installationRef ||
      lease.sessionEpoch !== grant.sessionEpoch
    )
      throw new ForbiddenException('AI worker lease fenced');
    if (
      !replay &&
      (!['leased', 'accepted', 'running'].includes(row.status) ||
        !row.lease_until ||
        row.lease_until.getTime() <= now.getTime() ||
        Date.parse(row.request_json.deadlineAt) <= now.getTime())
    )
      throw new ConflictException('AI job lease or deadline expired');
  }
}

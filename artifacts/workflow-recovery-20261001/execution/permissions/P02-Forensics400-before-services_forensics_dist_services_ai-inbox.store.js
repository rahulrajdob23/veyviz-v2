"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AiInboxStore = void 0;
exports.aiInboxHash = aiInboxHash;
exports.lockAiInboxTenant = lockAiInboxTenant;
const common_1 = require("@nestjs/common");
const node_crypto_1 = require("node:crypto");
const forensics_db_service_1 = require("../persistence/forensics-db.service");
function aiInboxHash(value) {
    const canonical = (v) => Array.isArray(v)
        ? `[${v.map(canonical).join(',')}]`
        : v !== null && typeof v === 'object'
            ? `{${Object.keys(v)
                .sort()
                .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
                .join(',')}}`
            : JSON.stringify(v);
    return (0, node_crypto_1.createHash)('sha256').update(canonical(value)).digest('hex');
}
async function lockAiInboxTenant(client, tenantId) {
    const tenantHash = aiInboxHash(tenantId);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `ai-inbox-tenant:${tenantHash}`,
    ]);
    return tenantHash;
}
let AiInboxStore = class AiInboxStore {
    constructor(db) {
        this.db = db;
    }
    async enqueue(request, now, noticeTtlMs) {
        const b = request.binding;
        const hash = aiInboxHash(request);
        return this.db.transaction(async (client) => {
            const tenantHash = await lockAiInboxTenant(client, b.tenantId);
            const fence = await client.query('SELECT 1 FROM forensics_ai_tenant_fences WHERE tenant_hash=$1', [tenantHash]);
            if (fence.rows.length)
                throw new common_1.ForbiddenException('AI tenant is permanently fenced');
            const inserted = await client.query(`INSERT INTO forensics_ai_jobs
        (tenant_id, job_id, request_id, service_client_id, connector_agent_id, association_version, capability,
         camera_ref, scope_ref, kind, status, priority, deadline_at, request_json, request_hash, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'queued',$11,$12,$13::jsonb,$14,$15)
        ON CONFLICT (tenant_id, request_id) DO NOTHING RETURNING job_id`, [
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
            ]);
            if (!inserted.rows.length) {
                const existing = await client.query('SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1 AND request_id=$2 FOR UPDATE', [b.tenantId, request.requestId]);
                if (existing.rows[0]?.request_hash !== hash)
                    throw new common_1.ConflictException('AI request identity reused with different content');
                if (!await this.searchAllowsWorkTx(client, request))
                    throw new common_1.ConflictException('Forensics task is cancelled');
                return { jobId: existing.rows[0].job_id, duplicate: true };
            }
            if (!await this.searchAllowsWorkTx(client, request))
                throw new common_1.ConflictException('Forensics task is cancelled');
            const notice = {
                schemaVersion: 'veyviz.ai-wake.v1',
                noticeId: (0, node_crypto_1.randomUUID)(),
                tenantId: b.tenantId,
                connectorAgentId: b.connectorAgentId,
                serviceClientId: b.serviceClientId,
                associationVersion: b.associationVersion,
                kind: 'ai.jobs.available',
                createdAt: now.toISOString(),
                expiresAt: new Date(now.getTime() + noticeTtlMs).toISOString(),
            };
            await client.query(`INSERT INTO forensics_ai_notices
        (notice_id,tenant_id,service_client_id,connector_agent_id,association_version,notice_json,status,next_attempt_at)
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,'pending',$7)
        ON CONFLICT (tenant_id,service_client_id,connector_agent_id,association_version) WHERE status='pending' DO NOTHING`, [
                notice.noticeId,
                b.tenantId,
                b.serviceClientId,
                b.connectorAgentId,
                b.associationVersion,
                JSON.stringify(notice),
                now,
            ]);
            return { jobId: b.jobId, duplicate: false };
        });
    }
    async claim(grant, request, now, leaseMs) {
        const a = grant.association;
        return this.db.transaction(async (client) => {
            await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
                JSON.stringify([a.tenantId, a.serviceClientId]),
            ]);
            const claimed = [];
            for (const capability of Object.keys(request.availableSlots).sort()) {
                if (!Object.prototype.hasOwnProperty.call(grant.capabilities, capability) ||
                    claimed.length >= request.maxJobs)
                    continue;
                const active = await client.query(`SELECT count(*) FROM forensics_ai_jobs WHERE tenant_id=$1
          AND service_client_id=$2 AND capability=$3 AND status IN ('leased','accepted','running') AND lease_until>$4 AND deadline_at>$4`, [a.tenantId, a.serviceClientId, capability, now]);
                const slots = Math.min(request.availableSlots[capability], grant.capabilities[capability] - Number(active.rows[0].count), request.maxJobs - claimed.length);
                if (slots <= 0)
                    continue;
                const rows = await client.query(`SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1 AND service_client_id=$2
          AND connector_agent_id=$3 AND association_version=$4 AND capability=$5 AND camera_ref=ANY($6::text[])
          AND scope_ref=ANY($7::text[]) AND kind=ANY($8::text[]) AND deadline_at>$9
          AND (status='queued' OR (status IN ('leased','accepted','running') AND lease_until<=$9))
          ORDER BY priority DESC,created_at,job_id FOR UPDATE SKIP LOCKED LIMIT $10`, [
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
                ]);
                for (const row of rows.rows.sort((left, right) => left.request_json.requester.referenceId.localeCompare(right.request_json.requester.referenceId) || left.job_id.localeCompare(right.job_id))) {
                    if (!await this.searchAllowsWorkTx(client, row.request_json)) {
                        await client.query(`UPDATE forensics_ai_jobs SET status='cancelled',lease_until=NULL,updated_at=$3 WHERE tenant_id=$1 AND job_id=$2`, [a.tenantId, row.job_id, now]);
                        continue;
                    }
                    const leaseToken = (0, node_crypto_1.randomUUID)();
                    const leaseUntil = new Date(Math.min(now.getTime() + leaseMs, Date.parse(row.request_json.deadlineAt)));
                    const leaseEpoch = row.lease_epoch + 1;
                    await client.query(`UPDATE forensics_ai_jobs SET status='leased',lease_hash=$3,lease_epoch=$4,lease_until=$5,
            installation_ref=$6,session_epoch=$7,updated_at=$8 WHERE tenant_id=$1 AND job_id=$2`, [
                        a.tenantId,
                        row.job_id,
                        aiInboxHash(leaseToken),
                        leaseEpoch,
                        leaseUntil,
                        grant.installationRef,
                        grant.sessionEpoch,
                        now,
                    ]);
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
    async getRequest(tenantId, jobId) {
        const result = await this.db.query('SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1 AND job_id=$2', [tenantId, jobId]);
        if (!result.rows[0])
            throw new common_1.NotFoundException('AI job not found');
        return result.rows[0].request_json;
    }
    async updateLease(grant, jobId, lease, action, now, leaseMs, reason) {
        return this.db.transaction(async (client) => {
            const row = await this.lockJob(client, grant, jobId);
            if (!await this.searchAllowsWorkTx(client, row.request_json))
                throw new common_1.ConflictException('Forensics task is cancelled');
            this.assertLease(row, grant, lease, now);
            const leaseUntil = new Date(Math.min(now.getTime() + leaseMs, Date.parse(row.request_json.deadlineAt)));
            await client.query(`UPDATE forensics_ai_jobs SET status=$3,lease_until=$4,rejection_reason=$5,updated_at=$6 WHERE tenant_id=$1 AND job_id=$2`, [
                grant.association.tenantId,
                jobId,
                action === 'reject' ? 'rejected' : action === 'accept' ? 'accepted' : row.status,
                action === 'renew' ? leaseUntil : row.lease_until,
                reason ?? null,
                now,
            ]);
            return {
                jobId,
                status: action === 'reject' ? 'rejected' : action === 'accept' ? 'accepted' : row.status,
                leaseUntil: (action === 'renew' ? leaseUntil : row.lease_until).toISOString(),
            };
        });
    }
    async recordResult(grant, jobId, result, now, apply) {
        const hash = aiInboxHash(result);
        return this.db.transaction(async (client) => {
            const row = await this.lockJob(client, grant, jobId);
            if (!await this.searchAllowsWorkTx(client, row.request_json))
                throw new common_1.ConflictException('Forensics task is cancelled');
            this.assertLease(row, grant, result.boundary.lease, now, Boolean(row.result_id));
            if (row.result_id) {
                if (row.result_id !== result.boundary.resultId || row.result_hash !== hash)
                    throw new common_1.ConflictException('AI result identity/content conflict');
                return {
                    accepted: true,
                    jobId,
                    resultId: row.result_id,
                    status: 'accepted',
                    applicationStatus: row.application_state,
                    duplicate: true,
                };
            }
            await client.query(`UPDATE forensics_ai_jobs SET status=$3,result_id=$4,result_hash=$5,result_json=$6::jsonb,
        application_state='pending',updated_at=$7 WHERE tenant_id=$1 AND job_id=$2`, [
                grant.association.tenantId,
                jobId,
                result.boundary.status === 'completed' ? 'completed' : 'rejected',
                result.boundary.resultId,
                hash,
                JSON.stringify(result),
                now,
            ]);
            await apply(client, row.request_json);
            await client.query(`UPDATE forensics_ai_jobs SET application_state='applied',updated_at=$3
        WHERE tenant_id=$1 AND job_id=$2`, [grant.association.tenantId, jobId, now]);
            return {
                accepted: true,
                jobId,
                resultId: result.boundary.resultId,
                status: 'accepted',
                applicationStatus: 'applied',
                duplicate: false,
            };
        });
    }
    async searchAllowsWorkTx(client, request) {
        if (request.requester.owner !== 'forensics' || request.capability !== 'forensics.face_search.v1')
            return true;
        const search = await client.query(`SELECT search_id FROM forensics_searches WHERE tenant_id=$1 AND search_id=$2 FOR UPDATE`, [request.binding.tenantId, request.requester.referenceId]);
        if (!search.rows.length)
            throw new common_1.NotFoundException('Forensics search no longer exists');
        const task = await client.query(`SELECT task_json->>'internalStatus' AS internal_status FROM forensics_search_tasks WHERE tenant_id=$1 AND search_id=$2 AND task_id=$3`, [request.binding.tenantId, request.requester.referenceId, request.binding.jobId]);
        if (!task.rows.length)
            throw new common_1.NotFoundException('Forensics task no longer exists');
        return task.rows[0].internal_status !== 'cancelled';
    }
    async cancelSearchJobs(tenantId, searchId) {
        return this.db.transaction(async (client) => {
            const rows = await client.query(`SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1
        AND request_json->'requester'->>'owner'='forensics' AND request_json->'requester'->>'referenceId'=$2
        AND status IN ('queued','leased','accepted','running') ORDER BY job_id FOR UPDATE SKIP LOCKED`, [tenantId, searchId]);
            for (const row of rows.rows) {
                if (!await this.searchAllowsWorkTx(client, row.request_json)) {
                    await client.query(`UPDATE forensics_ai_jobs SET status='cancelled',lease_until=NULL,updated_at=NOW() WHERE tenant_id=$1 AND job_id=$2`, [tenantId, row.job_id]);
                }
            }
        });
    }
    async claimNotice(now, leaseMs) {
        return this.db.transaction(async (client) => {
            const found = await client.query(`SELECT * FROM forensics_ai_notices WHERE
        (status IN ('pending','retry') AND next_attempt_at<=$1) OR (status='publishing' AND publication_lease_until<=$1)
        ORDER BY next_attempt_at,notice_id FOR UPDATE SKIP LOCKED LIMIT 1`, [now]);
            const row = found.rows[0];
            if (!row)
                return null;
            const token = (0, node_crypto_1.randomUUID)();
            await client.query(`UPDATE forensics_ai_notices SET status='publishing',publication_token=$2,publication_lease_until=$3,
        attempts=attempts+1 WHERE notice_id=$1`, [row.notice_id, token, new Date(now.getTime() + leaseMs)]);
            return {
                noticeId: row.notice_id,
                notice: row.notice_json,
                token,
                attempts: row.attempts + 1,
            };
        });
    }
    async finishNotice(item, status, now, nextAttemptAt = now) {
        await this.db.query(`UPDATE forensics_ai_notices SET status=$3,next_attempt_at=$4,publication_lease_until=NULL,
      published_at=CASE WHEN $3='published' THEN $5::timestamptz ELSE NULL END WHERE notice_id=$1 AND publication_token=$2 AND status='publishing'`, [item.noticeId, item.token, status === 'pending' ? 'retry' : status, nextAttemptAt, now]);
    }
    async lockJob(client, grant, jobId) {
        const a = grant.association;
        const row = (await client.query(`SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1 AND job_id=$2
      AND service_client_id=$3 AND connector_agent_id=$4 AND association_version=$5 FOR UPDATE`, [a.tenantId, jobId, a.serviceClientId, a.connectorAgentId, a.associationVersion])).rows[0];
        if (!row)
            throw new common_1.NotFoundException('AI job not found');
        return row;
    }
    assertLease(row, grant, lease, now, replay = false) {
        if (row.lease_hash !== aiInboxHash(lease.leaseToken) ||
            row.lease_epoch !== lease.leaseEpoch ||
            row.installation_ref !== grant.installationRef ||
            Number(row.session_epoch) !== grant.sessionEpoch ||
            lease.installationRef !== grant.installationRef ||
            lease.sessionEpoch !== grant.sessionEpoch)
            throw new common_1.ForbiddenException('AI worker lease fenced');
        if (!replay &&
            (!['leased', 'accepted', 'running'].includes(row.status) ||
                !row.lease_until ||
                row.lease_until.getTime() <= now.getTime() ||
                Date.parse(row.request_json.deadlineAt) <= now.getTime()))
            throw new common_1.ConflictException('AI job lease or deadline expired');
    }
};
exports.AiInboxStore = AiInboxStore;
exports.AiInboxStore = AiInboxStore = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [forensics_db_service_1.ForensicsDbService])
], AiInboxStore);

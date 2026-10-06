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
exports.ForensicsDispatchOutboxStore = void 0;
const common_1 = require("@nestjs/common");
const node_crypto_1 = require("node:crypto");
const zod_1 = require("zod");
const contracts_1 = require("@veyviz/contracts");
const values_1 = require("../common/values");
const forensics_db_service_1 = require("../persistence/forensics-db.service");
const forensics_store_1 = require("../services/forensics.store");
const forensics_types_1 = require("../services/forensics.types");
const DispatchRequestBaseSchema = zod_1.z
    .object({
    searchId: zod_1.z.string().trim().min(1),
    taskId: zod_1.z.string().trim().min(1),
    tenantId: zod_1.z.string().trim().min(1),
    source: forensics_types_1.ForensicsSearchSourceSchema,
    person: forensics_types_1.ForensicsSearchPersonSchema,
    requestId: zod_1.z.string().trim().min(1).optional(),
})
    .passthrough();
const DispatchRequestSchema = zod_1.z.preprocess((value) => isRecord(value) && !Object.prototype.hasOwnProperty.call(value, 'target')
    ? { ...value, target: 'processor' }
    : value, zod_1.z.discriminatedUnion('target', [
    DispatchRequestBaseSchema.extend({
        target: zod_1.z.literal('processor'),
        callbackUrl: zod_1.z.string().trim().min(1),
    }).passthrough(),
    DispatchRequestBaseSchema.extend({
        target: zod_1.z.literal('ai_inbox'),
        aiRequest: contracts_1.AiInboxRequestSchema,
    }).passthrough(),
]));
const DispatchRecordSchema = zod_1.z
    .object({
    id: zod_1.z.string().trim().min(1),
    tenantId: zod_1.z.string().trim().min(1),
    searchId: zod_1.z.string().trim().min(1),
    taskId: zod_1.z.string().trim().min(1),
    personId: zod_1.z.string().trim().min(1),
    status: zod_1.z.enum(['pending', 'processing', 'retry', 'accepted', 'dead']),
    attemptCount: zod_1.z.number().int().nonnegative(),
    maxAttempts: zod_1.z.number().int().positive(),
    createdAt: zod_1.z.string().trim().min(1),
    updatedAt: zod_1.z.string().trim().min(1),
    request: DispatchRequestSchema,
    nextAttemptAt: zod_1.z.number().nonnegative(),
    leaseUntil: zod_1.z.number().nonnegative().optional(),
    lastAttemptAt: zod_1.z.string().trim().min(1).optional(),
    acceptedAt: zod_1.z.string().trim().min(1).optional(),
    completedAt: zod_1.z.string().trim().min(1).optional(),
    externalJobId: zod_1.z.string().trim().min(1).optional(),
    lastError: zod_1.z.string().trim().min(1).optional(),
})
    .passthrough();
const DISPATCH_RETURNING_COLUMNS = `outbox_id,
          tenant_id,
          search_id,
          task_id,
          person_id,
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
let ForensicsDispatchOutboxStore = class ForensicsDispatchOutboxStore {
    constructor(db, store) {
        this.db = db;
        this.store = store;
        this.maxAttempts = (0, values_1.readPositiveInt)(process.env.FORENSICS_DISPATCH_MAX_ATTEMPTS, 5);
        this.leaseMs = (0, values_1.readPositiveInt)(process.env.FORENSICS_DISPATCH_LEASE_MS, 30_000);
        this.initialBackoffMs = (0, values_1.readPositiveInt)(process.env.FORENSICS_DISPATCH_INITIAL_BACKOFF_MS, 500);
        this.maxBackoffMs = (0, values_1.readPositiveInt)(process.env.FORENSICS_DISPATCH_MAX_BACKOFF_MS, 30_000);
    }
    async persistSearchAndDispatches(search, requests, retry) {
        const validatedSearch = forensics_types_1.ForensicsSearchRecordSchema.parse(search);
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const dispatchRecords = requests.map((request) => this.createDispatchRecord(request, nowIso, nowMs));
        let committedId = validatedSearch.id;
        await this.store.withTransaction(async (client) => {
            if (retry) {
                const previous = await this.store.getSearchForUpdateTx(client, validatedSearch.tenantId, retry.predecessorId);
                if (!previous)
                    throw new common_1.NotFoundException('Forensics predecessor search not found');
                const replay = await this.store.findRetrySearchTx(client, validatedSearch.tenantId, retry.predecessorId, retry.retryKey, retry.actorId);
                if (replay) {
                    committedId = replay.id;
                    return;
                }
                const expected = (0, forensics_store_1.retryablePersonIds)(previous).sort();
                if (JSON.stringify(expected) !== JSON.stringify(validatedSearch.people.map(person => person.personId).sort())) {
                    throw new common_1.ConflictException('Forensics retry tasks changed before commit');
                }
            }
            await this.store.saveSearchTx(client, validatedSearch);
            for (const record of dispatchRecords) {
                await this.insertDispatchRecordTx(client, record);
            }
            if (retry) {
                await client.query(`INSERT INTO forensics_retry_receipts
          (tenant_id,predecessor_search_id,retry_key,actor_sub,search_id) VALUES ($1,$2,$3,$4,$5)`, [validatedSearch.tenantId, retry.predecessorId, retry.retryKey, retry.actorId, validatedSearch.id]);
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
        return ((await this.store.getSearch(validatedSearch.tenantId, committedId)) ?? validatedSearch);
    }
    async claimDueDispatches(limit = 10, eligibleTargets = ['processor', 'ai_inbox']) {
        if (!eligibleTargets.length)
            return [];
        return this.db.transaction(async (client) => {
            const { rows } = await client.query(`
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
        `, [limit, this.leaseMs, eligibleTargets]);
            return rows.map((row) => this.mapRowToDispatchRecord(row));
        });
    }
    async isDispatchCurrent(record) {
        const result = await this.db.query(`SELECT 1 FROM forensics_dispatch_attempts d
      JOIN forensics_search_tasks t ON t.tenant_id=d.tenant_id AND t.search_id=d.search_id AND t.task_id=d.task_id
      WHERE d.outbox_id=$1 AND d.tenant_id=$2 AND d.search_id=$3 AND d.task_id=$4
      AND d.status='processing' AND d.attempt_count=$5
      AND COALESCE(t.task_json->>'internalStatus','')<>'cancelled'`, [record.id, record.tenantId, record.searchId, record.taskId, record.attemptCount]);
        return result.rows.length > 0;
    }
    async markAccepted(record, externalJobId) {
        const { rows } = await this.db.query(`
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
        RETURNING
          ${DISPATCH_RETURNING_COLUMNS}
      `, [record.id, externalJobId ?? null, record.tenantId, record.searchId, record.taskId, record.attemptCount]);
        assertTenantScopedOutboxMutation(rows, record, 'accepted');
        return this.mapRowToDispatchRecord(rows[0]);
    }
    async markRetry(record, errorMessage) {
        const nowMs = Date.now();
        const nextAttemptAt = nowMs + this.computeBackoffMs(record.attemptCount);
        const { rows } = await this.db.query(`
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
        RETURNING
          ${DISPATCH_RETURNING_COLUMNS}
      `, [
            record.id,
            new Date(nextAttemptAt),
            errorMessage,
            record.tenantId,
            record.searchId,
            record.taskId,
            record.attemptCount,
        ]);
        assertTenantScopedOutboxMutation(rows, record, 'retry');
        return this.mapRowToDispatchRecord(rows[0]);
    }
    async markDead(record, errorMessage) {
        const { rows } = await this.db.query(`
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
        RETURNING
          ${DISPATCH_RETURNING_COLUMNS}
      `, [record.id, errorMessage, record.tenantId, record.searchId, record.taskId, record.attemptCount]);
        assertTenantScopedOutboxMutation(rows, record, 'dead');
        return this.mapRowToDispatchRecord(rows[0]);
    }
    createDispatchRecord(request, nowIso, nowMs) {
        return DispatchRecordSchema.parse({
            id: (0, node_crypto_1.randomUUID)(),
            tenantId: request.tenantId,
            searchId: request.searchId,
            taskId: request.taskId,
            personId: request.person.personId,
            status: 'pending',
            attemptCount: 0,
            maxAttempts: this.maxAttempts,
            createdAt: nowIso,
            updatedAt: nowIso,
            request,
            nextAttemptAt: nowMs,
        });
    }
    async insertDispatchRecordTx(client, record) {
        await client.query(`
        INSERT INTO forensics_dispatch_attempts (
          outbox_id,
          search_id,
          task_id,
          tenant_id,
          person_id,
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
          $11, $12, $13, $14, $15, $16::jsonb, $17, $18
        )
      `, [
            record.id,
            record.searchId,
            record.taskId,
            record.tenantId,
            record.personId,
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
        ]);
    }
    mapRowToDispatchRecord(row) {
        return DispatchRecordSchema.parse({
            id: row.outbox_id,
            tenantId: row.tenant_id,
            searchId: row.search_id,
            taskId: row.task_id,
            personId: row.person_id,
            status: row.status,
            attemptCount: row.attempt_count,
            maxAttempts: row.max_attempts,
            createdAt: (0, values_1.asIsoString)(row.created_at),
            updatedAt: (0, values_1.asIsoString)(row.updated_at),
            request: DispatchRequestSchema.parse(row.request_json),
            nextAttemptAt: asMillis(row.next_attempt_at),
            leaseUntil: row.lease_until ? asMillis(row.lease_until) : undefined,
            lastAttemptAt: row.last_attempt_at ? (0, values_1.asIsoString)(row.last_attempt_at) : undefined,
            acceptedAt: row.accepted_at ? (0, values_1.asIsoString)(row.accepted_at) : undefined,
            completedAt: row.completed_at ? (0, values_1.asIsoString)(row.completed_at) : undefined,
            externalJobId: row.external_job_id ?? undefined,
            lastError: row.last_error ?? undefined,
        });
    }
    computeBackoffMs(attemptCount) {
        const exponent = Math.max(0, attemptCount - 1);
        const raw = this.initialBackoffMs * 2 ** exponent;
        return Math.min(raw, this.maxBackoffMs);
    }
};
exports.ForensicsDispatchOutboxStore = ForensicsDispatchOutboxStore;
exports.ForensicsDispatchOutboxStore = ForensicsDispatchOutboxStore = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [forensics_db_service_1.ForensicsDbService,
        forensics_store_1.ForensicsStore])
], ForensicsDispatchOutboxStore);
function asMillis(value) {
    const parsed = value instanceof Date ? value : new Date(value);
    const ms = parsed.getTime();
    return Number.isFinite(ms) ? ms : Date.now();
}
function assertTenantScopedOutboxMutation(rows, record, targetStatus) {
    if (rows.length === 1) {
        return;
    }
    throw new Error(`forensics_dispatch_attempts tenant boundary check failed or dispatch claim lost for ${targetStatus} ` +
        `(tenantId=${record.tenantId}, searchId=${record.searchId}, taskId=${record.taskId}, outboxId=${record.id})`);
}
function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

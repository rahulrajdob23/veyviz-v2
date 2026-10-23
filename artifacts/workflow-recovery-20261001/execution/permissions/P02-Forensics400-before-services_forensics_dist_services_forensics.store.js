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
exports.ForensicsStore = void 0;
exports.aggregateForensicsStatus = aggregateForensicsStatus;
exports.flattenForensicsResults = flattenForensicsResults;
exports.retryablePersonIds = retryablePersonIds;
const common_1 = require("@nestjs/common");
const node_crypto_1 = require("node:crypto");
const node_util_1 = require("node:util");
const forensics_callback_event_1 = require("../callbacks/forensics-callback-event");
const values_1 = require("../common/values");
const forensics_state_machine_1 = require("../orchestrator/forensics-state-machine");
const forensics_db_service_1 = require("../persistence/forensics-db.service");
const forensics_read_model_1 = require("../read-models/forensics-read-model");
const forensics_types_1 = require("./forensics.types");
let ForensicsStore = class ForensicsStore {
    constructor(db) {
        this.db = db;
    }
    async saveSearch(record) {
        const validated = reconcileSearchRecord(record);
        await this.withTransaction(async (client) => {
            await this.saveSearchTx(client, validated);
        });
        return (await this.getSearch(validated.tenantId, validated.id)) ?? validated;
    }
    async getSearch(tenantId, id) {
        return this.db.withClient((client) => this.getSearchTx(client, tenantId, id));
    }
    async getSiteSummary(input) {
        const result = await this.db.query(`
        WITH scoped_searches AS (
          SELECT search_id, status, created_at
          FROM forensics_searches
          WHERE tenant_id = $1
            AND ($2 = 'all' OR source_json ->> 'siteId' = $2)
            AND source_json ->> 'cameraId' = ANY($3::text[])
            AND created_at >= $4::timestamptz
            AND created_at < $5::timestamptz
        ), retained AS (
          SELECT MIN(created_at) AS earliest, MAX(created_at) AS latest
          FROM forensics_searches
          WHERE tenant_id = $1
            AND ($2 = 'all' OR source_json ->> 'siteId' = $2)
            AND source_json ->> 'cameraId' = ANY($3::text[])
        ), task_results AS (
          SELECT t.task_id, t.status, COUNT(r.result_row_id)::bigint AS result_count
          FROM forensics_search_tasks t
          JOIN scoped_searches s ON s.search_id = t.search_id
          LEFT JOIN forensics_results r
            ON r.task_id = t.task_id AND r.tenant_id = $1
          WHERE t.tenant_id = $1
          GROUP BY t.task_id, t.status
        ), task_totals AS (
          SELECT
            COUNT(*)::bigint AS total,
            COUNT(*) FILTER (WHERE status IN ('queued', 'running'))::bigint AS pending,
            COUNT(*) FILTER (WHERE status = 'done')::bigint AS completed,
            COUNT(*) FILTER (WHERE status = 'error')::bigint AS failed,
            COUNT(*) FILTER (WHERE status = 'done' AND result_count > 0)::bigint AS completed_with_results,
            COUNT(*) FILTER (WHERE status = 'done' AND result_count = 0)::bigint AS completed_without_results,
            COALESCE(SUM(result_count) FILTER (WHERE status = 'done'), 0)::bigint AS result_count
          FROM task_results
        )
        SELECT
          retained.earliest AS retained_earliest,
          retained.latest AS retained_latest,
          (SELECT COUNT(*) FROM scoped_searches)::bigint AS search_total,
          (SELECT COUNT(*) FROM scoped_searches WHERE status = 'queued')::bigint AS search_queued,
          (SELECT COUNT(*) FROM scoped_searches WHERE status = 'running')::bigint AS search_running,
          (SELECT COUNT(*) FROM scoped_searches WHERE status = 'done')::bigint AS search_completed,
          (SELECT COUNT(*) FROM scoped_searches WHERE status = 'error')::bigint AS search_failed,
          task_totals.total AS task_total,
          task_totals.pending AS task_pending,
          task_totals.completed AS task_completed,
          task_totals.failed AS task_failed,
          task_totals.completed_with_results AS task_completed_with_results,
          task_totals.completed_without_results AS task_completed_without_results,
          task_totals.result_count AS result_count
        FROM retained CROSS JOIN task_totals
      `, [input.tenantId, input.siteRef, input.cameraRefs, input.from, input.to]);
        const row = result.rows[0];
        if (!row)
            throw new Error('Forensics site summary query returned no aggregate row');
        return {
            tenantId: input.tenantId,
            siteRef: input.siteRef,
            cameraRefs: [...input.cameraRefs],
            interval: { from: input.from, to: input.to },
            capturedAt: new Date().toISOString(),
            retainedCoverage: {
                earliestEventAt: row.retained_earliest ? (0, values_1.asIsoString)(row.retained_earliest) : null,
                latestEventAt: row.retained_latest ? (0, values_1.asIsoString)(row.retained_latest) : null,
                basis: 'retained_search_rows',
                complete: false,
            },
            searches: {
                total: numberCount(row.search_total),
                queued: numberCount(row.search_queued),
                running: numberCount(row.search_running),
                completed: numberCount(row.search_completed),
                failed: numberCount(row.search_failed),
            },
            personTasks: {
                total: numberCount(row.task_total),
                pending: numberCount(row.task_pending),
                completed: numberCount(row.task_completed),
                failed: numberCount(row.task_failed),
                completedWithResults: numberCount(row.task_completed_with_results),
                completedWithoutResults: numberCount(row.task_completed_without_results),
            },
            resultCount: numberCount(row.result_count),
        };
    }
    async updateSearch(tenantId, id, mutator, options) {
        return this.withTransaction(async (client) => {
            const current = await this.getSearchForUpdateTx(client, tenantId, id);
            if (!current) {
                return null;
            }
            const baseline = forensics_types_1.ForensicsSearchRecordSchema.parse(cloneSearch(current));
            const mutation = mutator(cloneSearch(baseline));
            if (options?.skipIfNull && mutation == null)
                return current;
            const updated = forensics_types_1.ForensicsSearchRecordSchema.parse(mutation ?? baseline);
            let callbackEventId;
            if (options?.callbackEvent) {
                callbackEventId = await this.insertCallbackEventTx(client, tenantId, options.callbackEvent);
            }
            if (!(0, node_util_1.isDeepStrictEqual)(updated, baseline)) {
                await this.saveSearchTx(client, updated);
            }
            if (callbackEventId) {
                await this.markCallbackEventProcessedTx(client, tenantId, callbackEventId);
            }
            for (const auditEvent of [...(options?.auditEvent ? [options.auditEvent] : []), ...(options?.auditEvents ?? [])]) {
                await this.insertAuditEntryTx(client, {
                    ...auditEvent,
                    tenantId: auditEvent.tenantId,
                    searchId: auditEvent.searchId ?? updated.id,
                });
            }
            return this.getSearchTx(client, tenantId, id);
        });
    }
    async cancelSearch(tenantId, id, actorId, reason) {
        return this.withTransaction(async (client) => {
            const current = await this.getSearchForUpdateTx(client, tenantId, id);
            if (!current)
                return null;
            const active = current.tasks.filter((task) => !(0, forensics_state_machine_1.isTerminalInternalTaskStatus)((0, forensics_state_machine_1.normalizeInternalTaskStatus)(task)));
            if (!active.length)
                return current;
            const now = new Date().toISOString();
            for (const task of active) {
                task.internalStatus = 'cancelled';
                task.status = 'error';
                task.cancelledAt = now;
                task.cancelledBy = actorId;
                task.cancellationReason = reason;
                task.updatedAt = now;
                task.completedAt = now;
                task.error = 'Search cancelled by user';
                task.errorDetail = { message: task.error, code: 'user_cancelled', source: 'service',
                    retryable: false, taskId: task.taskId, searchId: id, at: now };
            }
            current.updatedAt = now;
            current.status = (0, forensics_state_machine_1.derivePublicSearchStatus)(current.tasks);
            current.results = flattenForensicsResults(current.tasks);
            current.errors = current.tasks.filter((task) => Boolean(task.error)).map((task) => ({
                taskId: task.taskId, personId: task.personId, status: task.status,
                message: task.error, code: task.errorDetail?.code, errorDetail: task.errorDetail,
            }));
            await this.saveSearchTx(client, current);
            await client.query(`UPDATE forensics_dispatch_attempts SET status='dead',last_error='user_cancelled',
         lease_until=NULL,completed_at=NOW(),updated_at=NOW()
         WHERE tenant_id=$1 AND search_id=$2 AND task_id=ANY($3::text[])
         AND status IN ('pending','retry','processing')`, [tenantId, id, active.map((task) => task.taskId)]);
            await this.insertAuditEntryTx(client, { tenantId, searchId: id, actorId, actorType: 'requester',
                eventType: 'forensics.search.cancelled', detail: { taskIds: active.map((task) => task.taskId), reason } });
            return this.getSearchTx(client, tenantId, id);
        });
    }
    async findTimedOutTasks(cutoffIso, limit) {
        const result = await this.db.query(`
        SELECT tenant_id, search_id, task_id
        FROM forensics_search_tasks
        WHERE updated_at <= $1::timestamptz
          AND task_json ->> 'internalStatus' IN ('submitted', 'running')
        ORDER BY updated_at ASC
        LIMIT $2
      `, [cutoffIso, limit]);
        return result.rows.map((row) => ({
            tenantId: row.tenant_id,
            searchId: row.search_id,
            taskId: row.task_id,
        }));
    }
    async withTransaction(handler) {
        return this.db.transaction(handler);
    }
    async findRetrySearch(tenantId, predecessorId, retryKey, actorId) {
        return this.withTransaction(client => this.findRetrySearchTx(client, tenantId, predecessorId, retryKey, actorId));
    }
    async findRetrySearchTx(client, tenantId, predecessorId, retryKey, actorId) {
        const receipt = (await client.query(`SELECT search_id,actor_sub FROM forensics_retry_receipts
       WHERE tenant_id=$1 AND predecessor_search_id=$2 AND retry_key=$3`, [tenantId, predecessorId, retryKey])).rows[0];
        if (!receipt)
            return null;
        if (receipt.actor_sub !== actorId)
            throw new common_1.ConflictException('Forensics retry key belongs to another requester');
        const search = await this.getSearchTx(client, tenantId, receipt.search_id);
        if (!search)
            throw new common_1.ConflictException('Forensics retry receipt has no committed search');
        return search;
    }
    async saveSearchTx(client, record) {
        const validated = reconcileSearchRecord(record);
        const searchMutation = await client.query(`
        INSERT INTO forensics_searches (
          search_id,
          tenant_id,
          status,
          request_id,
          source_json,
          requested_by_json,
          errors_json,
          created_at,
          updated_at,
          completed_at,
          predecessor_search_id,
          updated_row_at
        )
        VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8, $9, $10, $11, NOW())
        ON CONFLICT (search_id) DO UPDATE SET
          tenant_id = EXCLUDED.tenant_id,
          status = EXCLUDED.status,
          request_id = EXCLUDED.request_id,
          source_json = EXCLUDED.source_json,
          requested_by_json = EXCLUDED.requested_by_json,
          errors_json = EXCLUDED.errors_json,
          created_at = EXCLUDED.created_at,
          updated_at = EXCLUDED.updated_at,
          completed_at = EXCLUDED.completed_at,
          predecessor_search_id = EXCLUDED.predecessor_search_id,
          updated_row_at = NOW()
        WHERE forensics_searches.tenant_id = EXCLUDED.tenant_id
        RETURNING tenant_id
      `, [
            validated.id,
            validated.tenantId,
            validated.status,
            validated.requestId ?? null,
            JSON.stringify(validated.source),
            JSON.stringify(validated.requestedBy ?? null),
            JSON.stringify(validated.errors ?? []),
            toDate(validated.createdAt),
            toDate(validated.updatedAt),
            isTerminalStatus(validated.status) ? toDate(validated.updatedAt) : null,
            validated.predecessorSearchId ?? null,
        ]);
        assertTenantScopedMutation(searchMutation, 'forensics_searches', {
            tenantId: validated.tenantId,
            searchId: validated.id,
        });
        const sourceMutation = await client.query(`
        INSERT INTO forensics_search_source_snapshot (
          search_id,
          tenant_id,
          source_type,
          source_json,
          created_at
        )
        VALUES ($1, $2, $3, $4::jsonb, NOW())
        ON CONFLICT (search_id) DO UPDATE SET
          tenant_id = EXCLUDED.tenant_id,
          source_type = EXCLUDED.source_type,
          source_json = EXCLUDED.source_json
        WHERE forensics_search_source_snapshot.tenant_id = EXCLUDED.tenant_id
        RETURNING tenant_id
      `, [validated.id, validated.tenantId, validated.source.type, JSON.stringify(validated.source)]);
        assertTenantScopedMutation(sourceMutation, 'forensics_search_source_snapshot', {
            tenantId: validated.tenantId,
            searchId: validated.id,
        });
        await client.query('DELETE FROM forensics_search_people_snapshot WHERE tenant_id = $1 AND search_id = $2', [validated.tenantId, validated.id]);
        for (const [index, person] of validated.people.entries()) {
            const faceRefs = extractFaceRefs(person);
            await client.query(`
          INSERT INTO forensics_search_people_snapshot (
            snapshot_id,
            search_id,
            tenant_id,
            person_id,
            sort_index,
            face_refs_json,
            person_snapshot_json
          )
          VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
        `, [
                (0, node_crypto_1.randomUUID)(),
                validated.id,
                validated.tenantId,
                person.personId,
                index,
                JSON.stringify(faceRefs),
                JSON.stringify(person),
            ]);
        }
        for (const task of validated.tasks) {
            const parsedTask = forensics_types_1.ForensicsSearchTaskSchema.parse(task);
            const taskMutation = await client.query(`
          INSERT INTO forensics_search_tasks (
            task_id,
            search_id,
            tenant_id,
            person_id,
            status,
            processor_job_id,
            submitted_at,
            updated_at,
            completed_at,
            task_json,
            updated_row_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, NOW())
          ON CONFLICT (task_id) DO UPDATE SET
            status = EXCLUDED.status,
            processor_job_id = EXCLUDED.processor_job_id,
            updated_at = EXCLUDED.updated_at,
            completed_at = EXCLUDED.completed_at,
            task_json = EXCLUDED.task_json,
            updated_row_at = NOW()
          WHERE forensics_search_tasks.tenant_id = EXCLUDED.tenant_id
            AND forensics_search_tasks.search_id = EXCLUDED.search_id
          RETURNING tenant_id
        `, [
                parsedTask.taskId,
                validated.id,
                validated.tenantId,
                parsedTask.personId,
                parsedTask.status,
                parsedTask.processorJobId ?? null,
                toDate(parsedTask.submittedAt),
                toDate(parsedTask.updatedAt),
                parsedTask.completedAt ? toDate(parsedTask.completedAt) : null,
                JSON.stringify(parsedTask),
            ]);
            assertTenantScopedMutation(taskMutation, 'forensics_search_tasks', {
                tenantId: validated.tenantId,
                searchId: validated.id,
                taskId: parsedTask.taskId,
            });
        }
        await client.query('DELETE FROM forensics_results WHERE tenant_id = $1 AND search_id = $2', [
            validated.tenantId,
            validated.id,
        ]);
        await client.query('DELETE FROM forensics_evidence_artifacts WHERE tenant_id = $1 AND search_id = $2', [validated.tenantId, validated.id]);
        const results = validated.results.length > 0
            ? validated.results.map((result) => forensics_types_1.ForensicsResultSchema.parse(result))
            : flattenForensicsResults(validated.tasks);
        for (const [index, result] of results.entries()) {
            const parsedResult = forensics_types_1.ForensicsResultSchema.parse(result);
            await client.query(`
          INSERT INTO forensics_results (
            result_row_id,
            search_id,
            task_id,
            tenant_id,
            person_id,
            sort_index,
            result_id,
            captured_at_text,
            camera_id,
            callback_event_id,
            result_payload_json
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
        `, [
                (0, node_crypto_1.randomUUID)(),
                validated.id,
                parsedResult.taskId ?? findTaskIdForPerson(validated.tasks, parsedResult.personId),
                validated.tenantId,
                parsedResult.personId,
                index,
                parsedResult.id,
                parsedResult.capturedAt ?? null,
                parsedResult.cameraId ?? null,
                parsedResult.callbackEventId ?? null,
                JSON.stringify(parsedResult),
            ]);
            for (const evidence of collectEvidenceArtifacts(personForResult(validated, parsedResult), parsedResult)) {
                await client.query(`
            INSERT INTO forensics_evidence_artifacts (
              evidence_artifact_id,
              search_id,
              task_id,
              result_row_id,
              tenant_id,
              person_id,
              evidence_kind,
              evidence_key,
              evidence_json
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
          `, [
                    (0, node_crypto_1.randomUUID)(),
                    validated.id,
                    parsedResult.taskId ?? findTaskIdForPerson(validated.tasks, parsedResult.personId),
                    null,
                    validated.tenantId,
                    parsedResult.personId,
                    evidence.kind,
                    evidence.evidenceId,
                    JSON.stringify(evidence),
                ]);
            }
        }
    }
    async getSearchTx(client, tenantId, id) {
        const searchResult = await client.query(`
        SELECT
          search_id,
          tenant_id,
          status,
          request_id,
          predecessor_search_id,
          source_json,
          requested_by_json,
          errors_json,
          created_at,
          updated_at,
          completed_at
        FROM forensics_searches
        WHERE tenant_id = $1 AND search_id = $2
        LIMIT 1
      `, [tenantId, id]);
        const searchRow = searchResult.rows[0];
        if (!searchRow) {
            return null;
        }
        const [peopleResult, tasksResult, resultsResult, callbackResult] = await Promise.all([
            client.query(`
            SELECT person_snapshot_json AS payload_json
            FROM forensics_search_people_snapshot
            WHERE tenant_id = $1 AND search_id = $2
            ORDER BY sort_index ASC
        `, [tenantId, id]),
            client.query(`
          SELECT task_json AS payload_json
          FROM forensics_search_tasks
          WHERE tenant_id = $1 AND search_id = $2
          ORDER BY submitted_at ASC, created_at ASC, task_id ASC
        `, [tenantId, id]),
            client.query(`
            SELECT result_payload_json AS payload_json
            FROM forensics_results
            WHERE tenant_id = $1 AND search_id = $2
            ORDER BY sort_index ASC, created_at ASC
        `, [tenantId, id]),
            client.query(`
          SELECT event_json, received_at, processed_at
          FROM forensics_callback_events
          WHERE tenant_id = $1 AND search_id = $2
          ORDER BY received_at ASC, created_at ASC
        `, [tenantId, id]),
        ]);
        const callbackEvents = callbackResult.rows.map((row) => forensics_types_1.ForensicsCallbackEventSchema.parse({
            ...row.event_json,
            receivedAt: (0, values_1.asIsoString)(row.received_at),
            processedAt: row.processed_at ? (0, values_1.asIsoString)(row.processed_at) : undefined,
        }));
        const rawRecord = forensics_types_1.ForensicsSearchRecordSchema.parse({
            id: searchRow.search_id,
            tenantId: searchRow.tenant_id,
            status: searchRow.status,
            createdAt: (0, values_1.asIsoString)(searchRow.created_at),
            updatedAt: (0, values_1.asIsoString)(searchRow.updated_at),
            requestId: searchRow.request_id ?? undefined,
            predecessorSearchId: searchRow.predecessor_search_id ?? undefined,
            source: forensics_types_1.ForensicsSearchSourceSchema.parse(searchRow.source_json),
            requestedBy: searchRow.requested_by_json ?? undefined,
            people: peopleResult.rows.map((row) => forensics_types_1.ForensicsSearchPersonSchema.parse(row.payload_json)),
            tasks: tasksResult.rows.map((row) => forensics_types_1.ForensicsSearchTaskSchema.parse(row.payload_json)),
            results: resultsResult.rows.map((row) => forensics_types_1.ForensicsResultSchema.parse(row.payload_json)),
            errors: parseErrors(searchRow.errors_json),
        });
        return (0, forensics_read_model_1.buildForensicsSearchReadModel)({
            ...rawRecord,
            callbackHistory: buildCallbackHistoryFromEvents(callbackEvents),
            tasks: rawRecord.tasks.map((task) => ({
                ...task,
                callbackHistory: buildCallbackHistoryFromEvents(callbackEvents.filter((event) => event.taskId === task.taskId)),
            })),
        });
    }
    async getSearchForUpdateTx(client, tenantId, id) {
        const locked = await client.query('SELECT search_id FROM forensics_searches WHERE tenant_id=$1 AND search_id=$2 FOR UPDATE', [tenantId, id]);
        return locked.rows.length ? this.getSearchTx(client, tenantId, id) : null;
    }
    async insertAuditEntryTx(client, input) {
        assertTenantId(input.tenantId, 'forensics_audit_events');
        await client.query(`
        INSERT INTO forensics_audit_events (
          audit_id,
          tenant_id,
          search_id,
          task_id,
          actor_id,
          actor_type,
          event_type,
          detail_json
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
      `, [
            (0, node_crypto_1.randomUUID)(),
            input.tenantId,
            input.searchId ?? null,
            input.taskId ?? null,
            input.actorId ?? null,
            input.actorType,
            input.eventType,
            JSON.stringify(input.detail ?? {}),
        ]);
    }
    async insertCallbackEventTx(client, tenantId, event) {
        const normalizedTaskId = event.taskId?.trim() || event.opId?.trim() || event.job_id?.trim();
        if (!normalizedTaskId) {
            throw new Error('Callback event taskId, opId, or job_id is required.');
        }
        const eventId = event.eventId?.trim() || (0, node_crypto_1.randomUUID)();
        const dedupeKey = (0, forensics_callback_event_1.buildForensicsCallbackDedupeKey)({
            searchId: event.searchId,
            taskId: normalizedTaskId,
            status: event.status,
            results: event.results,
            error: event.error,
            text: event.text,
            rawPayloadSnapshot: event.payloadSnapshot,
        });
        const callbackMutation = await client.query(`
        INSERT INTO forensics_callback_events (
          event_id,
          search_id,
          task_id,
          tenant_id,
          processor_job_id,
          callback_status,
          dedupe_key,
          received_at,
          processed_at,
          event_json
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
        ON CONFLICT (search_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO UPDATE SET
          event_id = EXCLUDED.event_id,
          processor_job_id = EXCLUDED.processor_job_id,
          callback_status = EXCLUDED.callback_status,
          received_at = EXCLUDED.received_at,
          processed_at = EXCLUDED.processed_at,
          event_json = EXCLUDED.event_json
        WHERE forensics_callback_events.tenant_id = EXCLUDED.tenant_id
        RETURNING event_id
      `, [
            eventId,
            event.searchId,
            normalizedTaskId,
            tenantId,
            event.opId ?? event.job_id ?? null,
            event.status,
            dedupeKey,
            toDate(event.receivedAt ?? new Date().toISOString()),
            event.processedAt ? toDate(event.processedAt) : null,
            JSON.stringify({
                ...event,
                eventId,
                taskId: normalizedTaskId,
                tenantId,
                receivedAt: event.receivedAt ?? new Date().toISOString(),
            }),
        ]);
        assertTenantScopedMutation(callbackMutation, 'forensics_callback_events', {
            tenantId,
            searchId: event.searchId,
            taskId: normalizedTaskId,
        });
        return eventId;
    }
    async markCallbackEventProcessedTx(client, tenantId, eventId) {
        const mutation = await client.query(`
        UPDATE forensics_callback_events
        SET processed_at = NOW()
        WHERE tenant_id = $1 AND event_id = $2
        RETURNING event_id
      `, [tenantId, eventId]);
        assertTenantScopedMutation(mutation, 'forensics_callback_events.processed', {
            tenantId,
            eventId,
        });
    }
    createSearchId() {
        return (0, node_crypto_1.randomUUID)();
    }
    aggregateStatus(tasks) {
        return aggregateForensicsStatus(tasks.map((task) => task.status));
    }
    flattenResults(tasks) {
        return flattenForensicsResults(tasks);
    }
};
exports.ForensicsStore = ForensicsStore;
exports.ForensicsStore = ForensicsStore = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [forensics_db_service_1.ForensicsDbService])
], ForensicsStore);
function numberCount(value) {
    const count = Number(value);
    if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error('Forensics aggregate count is invalid');
    }
    return count;
}
function aggregateForensicsStatus(statuses) {
    if (!statuses.length) {
        return 'queued';
    }
    if (statuses.every((status) => status === 'queued')) {
        return 'queued';
    }
    if (statuses.some((status) => status === 'queued' || status === 'running')) {
        return 'running';
    }
    if (statuses.some((status) => status === 'done')) {
        return 'done';
    }
    return 'error';
}
function flattenForensicsResults(tasks) {
    const results = tasks.flatMap((task) => task.results ?? []);
    const seen = new Set();
    return results.filter((result) => {
        const key = result.id?.trim() ||
            `${result.personId}:${result.capturedAt ?? ''}:${result.description ?? ''}`;
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
}
function parseErrors(value) {
    if (!Array.isArray(value)) {
        return [];
    }
    return value.map((item) => forensics_types_1.ForensicsSearchErrorSchema.parse(item));
}
function reconcileSearchRecord(record) {
    const validated = forensics_types_1.ForensicsSearchRecordSchema.parse(record);
    const tasks = validated.tasks.map((task) => {
        const internalStatus = (0, forensics_state_machine_1.normalizeInternalTaskStatus)(task);
        return forensics_types_1.ForensicsSearchTaskSchema.parse({
            ...task,
            internalStatus,
            acceptedAt: task.acceptedAt ?? task.submittedAt,
            submittedAt: task.submittedAt ?? task.acceptedAt ?? validated.createdAt,
            status: (0, forensics_state_machine_1.mapInternalTaskStatusToPublicStatus)(internalStatus),
            results: task.results ?? [],
        });
    });
    const results = validated.results.length > 0
        ? validated.results.map((result) => forensics_types_1.ForensicsResultSchema.parse(result))
        : flattenForensicsResults(tasks);
    const aggregateOutcome = (0, forensics_state_machine_1.deriveSearchAggregateOutcome)(tasks);
    const status = (0, forensics_state_machine_1.derivePublicSearchStatus)(tasks);
    const errors = dedupeErrors(validated.errors.length > 0
        ? validated.errors
        : tasks
            .filter((task) => Boolean(task.error))
            .map((task) => ({
            personId: task.personId,
            taskId: task.taskId,
            status: task.status,
            message: task.error ?? 'forensics task failed',
            errorDetail: task.errorDetail,
        })));
    return forensics_types_1.ForensicsSearchRecordSchema.parse({
        ...validated,
        status,
        aggregateOutcome,
        tasks,
        results,
        errors,
    });
}
function buildCallbackHistoryFromEvents(events) {
    return (0, forensics_read_model_1.buildForensicsCallbackHistorySummary)(events.map((event) => (0, forensics_callback_event_1.buildForensicsCallbackHistoryItem)(event, {
        outcome: event.outcome === 'rejected' ? 'rejected' : 'accepted',
        processedAt: event.processedAt,
        rejectionReason: event.rejectionReason,
    })));
}
function dedupeErrors(errors) {
    const seen = new Set();
    return errors.filter((error) => {
        const parsed = forensics_types_1.ForensicsSearchErrorSchema.parse(error);
        const key = `${parsed.taskId ?? ''}:${parsed.personId ?? ''}:${parsed.message}`;
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
}
function findTaskIdForPerson(tasks, personId) {
    return tasks.find((task) => task.personId === personId)?.taskId ?? null;
}
function cloneSearch(record) {
    return JSON.parse(JSON.stringify(record));
}
function isTerminalStatus(status) {
    return status === 'done' || status === 'error';
}
function toDate(value) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}
function extractFaceRefs(person) {
    const raw = (person.faceReferences ?? []);
    if (!raw.length) {
        return person.faceUrl
            ? [
                forensics_types_1.ForensicsFaceRefSchema.parse({
                    faceRefId: `${person.personId}:primary`,
                    personId: person.personId,
                    personName: person.personName,
                    faceUrl: person.faceUrl,
                    label: person.faceLabel,
                    source: 'watchlist',
                }),
            ]
            : [];
    }
    return raw.map((entry, index) => forensics_types_1.ForensicsFaceRefSchema.parse({
        faceRefId: typeof entry.faceRefId === 'string'
            ? entry.faceRefId
            : typeof entry.attachmentId === 'string'
                ? entry.attachmentId
                : `${person.personId}:face:${index + 1}`,
        personId: person.personId,
        personName: person.personName,
        faceUrl: typeof entry.faceUrl === 'string' ? entry.faceUrl : person.faceUrl,
        label: typeof entry.faceLabel === 'string' ? entry.faceLabel : person.faceLabel,
        source: 'watchlist',
    }));
}
function personForResult(search, result) {
    return search.people.find((person) => person.personId === result.personId);
}
function collectEvidenceArtifacts(person, result) {
    const evidence = [...(result.evidenceRefs ?? [])].map((entry) => forensics_types_1.ForensicsEvidenceMetadataSchema.parse(entry));
    if (result.frameUrl) {
        evidence.push(forensics_types_1.ForensicsEvidenceMetadataSchema.parse({
            evidenceId: `${result.id}:frame`,
            kind: 'frame',
            url: result.frameUrl,
            personId: result.personId,
            taskId: result.taskId,
            resultId: result.id,
            sourceId: result.callbackEventId,
        }));
    }
    if (result.snippetUrl) {
        evidence.push(forensics_types_1.ForensicsEvidenceMetadataSchema.parse({
            evidenceId: `${result.id}:snippet`,
            kind: 'snippet',
            url: result.snippetUrl,
            personId: result.personId,
            taskId: result.taskId,
            resultId: result.id,
            sourceId: result.callbackEventId,
        }));
    }
    if (result.recordingUrl) {
        evidence.push(forensics_types_1.ForensicsEvidenceMetadataSchema.parse({
            evidenceId: `${result.id}:recording`,
            kind: 'recording',
            url: result.recordingUrl,
            personId: result.personId,
            taskId: result.taskId,
            resultId: result.id,
            sourceId: result.callbackEventId,
        }));
    }
    if (person) {
        for (const faceRef of extractFaceRefs(person)) {
            if (!faceRef.faceUrl) {
                continue;
            }
            evidence.push(forensics_types_1.ForensicsEvidenceMetadataSchema.parse({
                evidenceId: faceRef.faceRefId ?? `${person.personId}:face`,
                kind: 'face',
                url: faceRef.faceUrl,
                personId: person.personId,
                faceRefId: faceRef.faceRefId,
                sourceId: 'watchlist',
            }));
        }
    }
    return evidence;
}
function retryablePersonIds(record) {
    if (!record.tasks.length || record.tasks.some(task => !(0, forensics_state_machine_1.isTerminalInternalTaskStatus)((0, forensics_state_machine_1.normalizeInternalTaskStatus)(task)))) {
        throw new common_1.ConflictException('Forensics retry requires a terminal search');
    }
    const people = record.tasks.filter(task => ['failed', 'timed_out', 'cancelled'].includes((0, forensics_state_machine_1.normalizeInternalTaskStatus)(task))).map(task => task.personId);
    if (!people.length)
        throw new common_1.ConflictException('Forensics search has no failed or cancelled tasks to retry');
    return [...new Set(people)];
}
function assertTenantId(tenantId, tableName) {
    if (!tenantId?.trim()) {
        throw new Error(`${tableName} mutation blocked: tenantId is required`);
    }
}
function assertTenantScopedMutation(result, tableName, identifiers) {
    if ((result.rowCount ?? result.rows.length) === 1 && result.rows.length === 1) {
        return;
    }
    const details = Object.entries(identifiers)
        .filter(([, value]) => Boolean(value))
        .map(([key, value]) => `${key}=${value}`)
        .join(', ');
    throw new Error(`${tableName} tenant boundary check failed${details ? ` (${details})` : ''}`);
}

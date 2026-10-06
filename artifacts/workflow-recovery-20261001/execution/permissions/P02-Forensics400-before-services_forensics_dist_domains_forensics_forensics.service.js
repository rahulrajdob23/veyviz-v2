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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var ForensicsDomainService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ForensicsDomainService = exports.unconfiguredForensicsAiFaceSearchConfigurationReader = exports.ForensicsAiFaceSearchConfigurationSchema = exports.FORENSICS_AI_FACE_SEARCH_CONFIGURATION_READER = void 0;
const common_1 = require("@nestjs/common");
const node_crypto_1 = require("node:crypto");
const zod_1 = require("zod");
const contracts_1 = require("@veyviz/contracts");
const forensics_store_1 = require("../../services/forensics.store");
const forensics_outbox_store_1 = require("../../orchestrator/forensics-outbox.store");
const forensics_state_machine_1 = require("../../orchestrator/forensics-state-machine");
const processor_adapter_service_1 = require("../../services/processor-adapter.service");
const forensics_callback_event_1 = require("../../callbacks/forensics-callback-event");
const forensics_read_model_1 = require("../../read-models/forensics-read-model");
const forensics_types_1 = require("../../services/forensics.types");
const internal_service_jwt_1 = require("../internal-service-jwt");
const forensics_store_2 = require("../../services/forensics.store");
const ai_inbox_store_1 = require("../../services/ai-inbox.store");
const forensics_tenant_purge_service_1 = require("./forensics-tenant-purge.service");
const forensics_dependency_client_1 = require("../../dependencies/forensics-dependency.client");
const forensics_ai_execution_config_service_1 = require("../../services/forensics-ai-execution-config.service");
const ai_inbox_runtime_1 = require("../../services/ai-inbox.runtime");
const forensics_owner_facade_1 = require("./forensics-owner.facade");
exports.FORENSICS_AI_FACE_SEARCH_CONFIGURATION_READER = 'FORENSICS_AI_FACE_SEARCH_CONFIGURATION_READER';
const ForensicsAiReferenceSchema = contracts_1.AiRouteIdSchema;
exports.ForensicsAiFaceSearchConfigurationSchema = zod_1.z
    .object({
    tenantId: ForensicsAiReferenceSchema,
    serviceClientId: ForensicsAiReferenceSchema,
    recordingId: ForensicsAiReferenceSchema,
    cameraRef: ForensicsAiReferenceSchema,
    scopeKind: zod_1.z.enum(['site', 'zone']),
    scopeRef: ForensicsAiReferenceSchema,
    subjectRef: ForensicsAiReferenceSchema,
    sourceEpoch: ForensicsAiReferenceSchema,
    configurationRevision: ForensicsAiReferenceSchema,
    recipeVersion: ForensicsAiReferenceSchema,
    providerVersion: ForensicsAiReferenceSchema,
    modelGeneration: ForensicsAiReferenceSchema,
    executionMode: zod_1.z.enum(['live', 'mock']),
    requestedInterval: contracts_1.AiObservedIntervalSchema,
})
    .strict();
exports.unconfiguredForensicsAiFaceSearchConfigurationReader = {
    async readCommitted() {
        throw new common_1.ServiceUnavailableException('Forensics AI submission requires committed recipe, provider, model and configuration revisions');
    },
    async readRevision() {
        throw new common_1.ServiceUnavailableException('Forensics AI submission requires committed recipe, provider, model and configuration revisions');
    },
};
const CancelSearchBodySchema = zod_1.z.object({ reason: zod_1.z.string().trim().min(1).max(500).optional() }).strict();
const RetrySearchBodySchema = zod_1.z.object({ retryKey: zod_1.z.string().trim().min(1).max(128) }).strict();
const ForensicsSiteSummaryQuerySchema = zod_1.z
    .object({
    siteRef: zod_1.z.string().trim().min(1).max(180),
    cameraRefs: zod_1.z
        .array(ForensicsAiReferenceSchema)
        .max(100)
        .refine((values) => new Set(values).size === values.length, 'cameraRefs must be unique'),
    from: zod_1.z.string().datetime({ offset: true }),
    to: zod_1.z.string().datetime({ offset: true }),
})
    .strict();
let ForensicsDomainService = ForensicsDomainService_1 = class ForensicsDomainService {
    constructor(store, processor, dispatchOutbox, facade, tenantPurge, executionConfig, aiInboxAuthority, aiFaceSearchConfigurationReader, dependencyClient, aiInboxStore) {
        this.store = store;
        this.processor = processor;
        this.dispatchOutbox = dispatchOutbox;
        this.facade = facade;
        this.tenantPurge = tenantPurge;
        this.executionConfig = executionConfig;
        this.aiInboxAuthority = aiInboxAuthority;
        this.aiFaceSearchConfigurationReader = aiFaceSearchConfigurationReader;
        this.dependencyClient = dependencyClient;
        this.aiInboxStore = aiInboxStore;
        this.logger = new common_1.Logger(ForensicsDomainService_1.name);
    }
    async getAiExecutionConfig(payload) {
        const claims = await (0, internal_service_jwt_1.requireInternalServiceJwt)(payload, {
            expectedPurpose: 'forensics.execution-config.current.get',
        });
        const { tenantId } = this.bindVerifiedContext(payload, claims);
        return {
            data: await this.requireExecutionConfigService().getCurrent(tenantId, this.requireServiceClientId(payload)),
        };
    }
    async reviseAiExecutionConfig(payload) {
        const claims = await (0, internal_service_jwt_1.requireInternalServiceJwt)(payload, {
            expectedPurpose: 'forensics.execution-config.revise',
        });
        const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
        return {
            data: await this.requireExecutionConfigService().revise(tenantId, this.requireServiceClientId(payload), forensics_ai_execution_config_service_1.ForensicsAiExecutionConfigInputSchema.parse(payload.body), principal.sub),
        };
    }
    async revokeAiExecutionConfig(payload) {
        const claims = await (0, internal_service_jwt_1.requireInternalServiceJwt)(payload, {
            expectedPurpose: 'forensics.execution-config.revoke',
        });
        const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
        return {
            data: await this.requireExecutionConfigService().revoke(tenantId, this.requireServiceClientId(payload), principal.sub),
        };
    }
    async reportSiteSummary(payload) {
        const claims = await (0, internal_service_jwt_1.requireInternalServiceJwt)(payload, {
            expectedPurpose: 'forensics.report.site-summary',
        });
        const { tenantId } = this.bindVerifiedContext(payload, claims);
        const query = ForensicsSiteSummaryQuerySchema.parse({
            siteRef: payload.siteRef,
            cameraRefs: payload.cameraRefs,
            from: payload.from,
            to: payload.to,
        });
        const from = new Date(query.from);
        const to = new Date(query.to);
        const span = to.getTime() - from.getTime();
        if (span <= 0 || span > 366 * 24 * 60 * 60 * 1000) {
            throw new common_1.BadRequestException('Forensics summary interval must be within 366 days');
        }
        await this.assertSummaryScopeExists(tenantId, query.siteRef, query.cameraRefs);
        return {
            data: await this.store.getSiteSummary({
                tenantId,
                siteRef: query.siteRef,
                cameraRefs: query.cameraRefs,
                from: from.toISOString(),
                to: to.toISOString(),
            }),
        };
    }
    async startSearch(payload) {
        const claims = await (0, internal_service_jwt_1.requireInternalServiceJwt)(payload, {
            expectedPurpose: 'forensics.searches.start',
        });
        const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
        return this.createSearch(payload, tenantId, principal);
    }
    async createSearch(payload, tenantId, principal, retry) {
        const rawBody = payload.body;
        const target = configuredForensicsDispatchTarget();
        this.rejectPrincipalMismatch(extractStartPrincipal(rawBody), principal);
        const body = await this.prepareStartRequest(rawBody, tenantId, principal, payload, target);
        const searchId = this.store.createSearchId();
        const nowIso = new Date().toISOString();
        const search = forensics_types_1.ForensicsSearchRecordSchema.parse({
            id: searchId,
            tenantId,
            status: 'queued',
            createdAt: nowIso,
            updatedAt: nowIso,
            requestId: body.requestId ?? payload.requestId,
            predecessorSearchId: retry?.predecessorId,
            source: body.source,
            requestedBy: body.requestedBy,
            people: body.people,
            tasks: body.people.map((person) => this.buildTask(person, nowIso)),
            results: [],
            errors: [],
        });
        if (target === 'processor' && !this.processor.isEnabled()) {
            throw new common_1.ServiceUnavailableException('Forensics processor integration is not configured yet.');
        }
        const callbackUrl = target === 'processor' ? this.processor.buildCallbackUrl() : undefined;
        const dispatchRequests = await Promise.all(search.people.map(async (person, index) => {
            const task = search.tasks[index];
            if (!task)
                throw new Error('Forensics search task is missing for a selected person');
            const common = {
                searchId: search.id,
                taskId: task.taskId,
                tenantId,
                source: body.source,
                person,
                requestId: body.requestId ?? payload.requestId,
            };
            if (target === 'processor') {
                return {
                    ...common,
                    target,
                    callbackUrl: callbackUrl,
                };
            }
            return {
                ...common,
                target,
                aiRequest: await this.buildAiInboxRequest(search, task, person, nowIso),
            };
        }));
        const persisted = await this.dispatchOutbox.persistSearchAndDispatches(search, dispatchRequests, retry);
        if (persisted.id !== search.id)
            return { data: this.facade.project(persisted) };
        await this.store.updateSearch(tenantId, persisted.id, (record) => record, {
            auditEvent: {
                tenantId,
                actorId: body.requestedBy?.sub,
                actorType: 'requester',
                eventType: 'forensics.search.start',
                detail: { sourceType: body.source.type, personCount: body.people.length },
            },
        });
        const publicStatus = this.facade.project(persisted);
        await this.facade.recordPolicyAudit({
            tenantId,
            principal: body.requestedBy,
            action: 'forensics.search.start',
            sourceIp: payload.sourceIp,
            requestId: payload.requestId,
            context: { searchId: persisted.id, sourceType: body.source.type },
        });
        await this.facade
            .publishSearch(persisted, publicStatus)
            .catch(() => this.logger.debug(`forensics realtime publish dropped searchId=${persisted.id}`));
        return { data: publicStatus };
    }
    async prepareStartRequest(body, tenantId, principal, payload, target) {
        const prepared = isOwnerStartInput(body)
            ? await this.facade.hydrateStart(tenantId, {
                request: body.request,
                principal,
                sourceIp: payload.sourceIp,
                requestId: payload.requestId,
            })
            : this.parseLegacyStart(body);
        try {
            if (target === 'ai_inbox') {
                if (prepared.source.type !== 'recording') {
                    throw new Error('AI face search supports registered recordings only');
                }
                const allowedHosts = (process.env.FORENSICS_ALLOWED_SOURCE_HOSTS ?? '')
                    .split(',')
                    .map((host) => host.trim())
                    .filter(Boolean);
                (0, processor_adapter_service_1.assertRecordingSourceUrl)(prepared.source.url ?? '', allowedHosts);
            }
            else {
                this.processor.assertSourceAllowed(prepared.source);
            }
        }
        catch (error) {
            throw new common_1.BadRequestException(error instanceof Error ? error.message : 'forensics source is not allowed');
        }
        return prepared;
    }
    async buildAiInboxRequest(search, task, person, createdAt) {
        const source = search.source;
        const scopeKind = source.type === 'recording' && source.siteId ? 'site' : 'zone';
        const scopeRef = source.type === 'recording' ? (source.siteId ?? source.zoneId) : undefined;
        const cameraRef = source.type === 'recording' ? source.cameraId : undefined;
        if (source.type !== 'recording' ||
            !source.recordingId ||
            !cameraRef ||
            !scopeRef ||
            !search.requestedBy?.sub ||
            (search.requestedBy.principalType && search.requestedBy.principalType !== 'user')) {
            throw new common_1.ForbiddenException('AI face search requires a user-owned, registered recording with committed camera scope');
        }
        const faceRefs = Array.isArray(person.faceReferences)
            ? person.faceReferences.filter(isRecord)
            : [];
        const face = faceRefs.find((item) => typeof item.attachmentId === 'string' && typeof item.faceUrl === 'string');
        if (!face || typeof face.attachmentId !== 'string' || typeof face.faceUrl !== 'string') {
            throw new common_1.ForbiddenException('AI face search requires a committed Watchlist face attachment');
        }
        if (!this.aiInboxAuthority || !this.aiFaceSearchConfigurationReader) {
            throw new common_1.ServiceUnavailableException('Forensics AI owner configuration is not registered');
        }
        const assignment = await this.aiInboxAuthority.resolveRequestAssignment({
            tenantId: search.tenantId,
            cameraRef,
            scopeKind,
            scopeRef,
            capability: 'forensics.face_search.v1',
            kind: 'read_investigation',
        });
        if (assignment.tenantId !== search.tenantId) {
            throw new common_1.ForbiddenException('AI assignment tenant does not match the committed search');
        }
        const query = {
            tenantId: search.tenantId,
            searchId: search.id,
            taskId: task.taskId,
            recordingId: source.recordingId,
            cameraRef,
            scopeKind,
            scopeRef,
            subjectRef: person.personId,
            faceAttachmentId: face.attachmentId,
            faceUrl: face.faceUrl,
            serviceClientId: assignment.serviceClientId,
        };
        let configuration;
        try {
            configuration = exports.ForensicsAiFaceSearchConfigurationSchema.parse(await this.aiFaceSearchConfigurationReader.readCommitted(query));
        }
        catch {
            throw new common_1.ServiceUnavailableException('Committed Forensics AI source and configuration references are unavailable or invalid');
        }
        if (configuration.tenantId !== query.tenantId ||
            configuration.serviceClientId !== query.serviceClientId ||
            configuration.recordingId !== query.recordingId ||
            configuration.cameraRef !== query.cameraRef ||
            configuration.scopeKind !== query.scopeKind ||
            configuration.scopeRef !== query.scopeRef ||
            configuration.subjectRef !== query.subjectRef) {
            throw new common_1.ForbiddenException('Committed AI configuration does not match the search source');
        }
        const recordingInterval = search.source.type === 'recording' ? search.source.recordingInterval : undefined;
        if (recordingInterval && (Date.parse(configuration.requestedInterval.from) < Date.parse(recordingInterval.from) ||
            Date.parse(configuration.requestedInterval.to) > Date.parse(recordingInterval.to))) {
            throw new common_1.BadRequestException('Committed AI interval is outside the recording owner interval');
        }
        const createdAtMs = Date.parse(createdAt);
        return contracts_1.AiInboxRequestSchema.parse({
            schemaVersion: 'veyviz.ai-job.v1.target',
            requestId: `forensics-${task.taskId}`,
            kind: 'read_investigation',
            binding: {
                tenantId: assignment.tenantId,
                serviceClientId: assignment.serviceClientId,
                connectorAgentId: assignment.connectorAgentId,
                associationVersion: assignment.associationVersion,
                jobId: task.taskId,
                cameraRef,
                scopeRef,
                scopeKind,
                subjectRef: person.personId,
                sourceEpoch: configuration.sourceEpoch,
                configurationRevision: configuration.configurationRevision,
                recipeVersion: configuration.recipeVersion,
                providerVersion: configuration.providerVersion,
                modelGeneration: configuration.modelGeneration,
            },
            capability: 'forensics.face_search.v1',
            requestedInterval: configuration.requestedInterval,
            createdAt,
            deadlineAt: new Date(createdAtMs + 60_000).toISOString(),
            priority: 1,
            costBudget: { maxRuntimeMs: 60_000 },
            requester: { owner: 'forensics', referenceId: search.id, generation: 1 },
        });
    }
    async getSearch(payload) {
        const claims = await (0, internal_service_jwt_1.requireInternalServiceJwt)(payload, {
            expectedPurpose: 'forensics.searches.get',
        });
        const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
        this.rejectPrincipalMismatch(payload.authContext, principal);
        const searchId = this.requireSearchId(payload);
        const record = await this.store.getSearch(tenantId, searchId);
        if (!record)
            return { data: null };
        if (payload.mediaPath !== undefined) {
            const media = await this.facade.readEvidence(tenantId, record, {
                principal, sourceIp: payload.sourceIp, requestId: payload.requestId,
            }, payload.mediaPath);
            return { data: null, media };
        }
        const publicStatus = await this.facade.projectForRead(tenantId, record, {
            principal,
            sourceIp: payload.sourceIp,
            requestId: payload.requestId,
        });
        await this.store.updateSearch(tenantId, searchId, (current) => current, {
            auditEvent: {
                tenantId,
                actorId: principal.sub,
                actorType: 'requester',
                eventType: 'forensics.search.read',
                detail: {
                    status: record.status,
                    itemCount: Array.isArray(publicStatus.items) ? publicStatus.items.length : 0,
                },
            },
        });
        await this.facade.recordPolicyAudit({
            tenantId,
            principal,
            action: 'forensics.search.read',
            sourceIp: payload.sourceIp,
            requestId: payload.requestId,
            context: { searchId, status: record.status },
        });
        return { data: publicStatus };
    }
    async retrySearch(payload) {
        const claims = await (0, internal_service_jwt_1.requireInternalServiceJwt)(payload, { expectedPurpose: 'forensics.searches.retry' });
        const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
        this.rejectPrincipalMismatch(payload.authContext, principal);
        if (principal.principalType !== 'user')
            throw new common_1.ForbiddenException('Forensics retry requires a human principal');
        const id = zod_1.z.string().trim().min(1).max(200).safeParse(payload.id);
        const body = RetrySearchBodySchema.safeParse(payload.body);
        if (!id.success || !body.success)
            throw new common_1.BadRequestException('Invalid Forensics retry request');
        const previous = await this.store.getSearch(tenantId, id.data);
        if (!previous)
            throw new common_1.NotFoundException('Forensics search not found');
        await this.facade.authorizeMutation(tenantId, previous, { principal, sourceIp: payload.sourceIp, requestId: payload.requestId });
        const replay = await this.store.findRetrySearch(tenantId, id.data, body.data.retryKey, principal.sub);
        if (replay) {
            await this.facade.authorizeMutation(tenantId, replay, { principal, sourceIp: payload.sourceIp, requestId: payload.requestId });
            return { data: this.facade.project(replay) };
        }
        if (previous.source.type !== 'recording')
            throw new common_1.ConflictException('Forensics retry requires a registered recording; legacy URL sources cannot be rehydrated');
        const personIds = (0, forensics_store_2.retryablePersonIds)(previous);
        return this.createSearch({ ...payload, body: { request: { personIds, source: { type: 'recording', recordingId: previous.source.recordingId } } } }, tenantId, principal, { predecessorId: id.data, retryKey: body.data.retryKey, actorId: principal.sub });
    }
    async cancelSearch(payload) {
        const claims = await (0, internal_service_jwt_1.requireInternalServiceJwt)(payload, { expectedPurpose: 'forensics.searches.cancel' });
        const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
        this.rejectPrincipalMismatch(payload.authContext, principal);
        if (principal.principalType !== 'user')
            throw new common_1.ForbiddenException('Forensics cancellation requires a human principal');
        const id = zod_1.z.string().trim().min(1).max(200).safeParse(payload.id);
        const body = CancelSearchBodySchema.safeParse(payload.body ?? {});
        if (!id.success || !body.success)
            throw new common_1.BadRequestException('Invalid Forensics cancellation request');
        const current = await this.store.getSearch(tenantId, id.data);
        if (!current)
            throw new common_1.NotFoundException('Forensics search not found');
        await this.facade.authorizeMutation(tenantId, current, { principal, sourceIp: payload.sourceIp, requestId: payload.requestId });
        const cancelled = await this.store.cancelSearch(tenantId, id.data, principal.sub, body.data.reason);
        if (!cancelled)
            throw new common_1.NotFoundException('Forensics search not found');
        await this.aiInboxStore?.cancelSearchJobs(tenantId, id.data).catch(() => this.logger.warn('Forensics AI cancellation cleanup deferred to transaction fences'));
        const publicStatus = this.facade.project(cancelled);
        await this.facade.recordPolicyAudit({ tenantId, principal, action: 'forensics.search.cancel',
            sourceIp: payload.sourceIp, requestId: payload.requestId, context: { searchId: id.data } });
        await this.facade.publishSearch(cancelled, publicStatus).catch(() => this.logger.debug('Forensics cancellation realtime publication deferred'));
        return { data: publicStatus };
    }
    async ingestCallback(payload) {
        const claims = await (0, internal_service_jwt_1.requireInternalServiceJwt)(payload, {
            expectedPurpose: 'forensics.callbacks.ingest',
        });
        const { tenantId, principal } = this.bindVerifiedContext(payload, claims);
        this.rejectPrincipalMismatch(payload.authContext, principal);
        const callbackPrincipal = this.facade.assertCallbackIdentity(tenantId, principal);
        const body = forensics_types_1.ForensicsCallbackSchema.parse(payload.body);
        const taskId = body.taskId ?? body.opId ?? body.job_id;
        if (!taskId) {
            throw new common_1.BadRequestException('taskId, opId, or job_id is required');
        }
        const nowIso = new Date().toISOString();
        const callbackEventId = (0, forensics_callback_event_1.buildForensicsCallbackDedupeKey)({
            searchId: body.searchId,
            taskId,
            status: body.status,
            results: body.results,
            error: body.error,
            text: body.text,
            rawPayloadSnapshot: payload.body,
        });
        const rawEvent = (0, forensics_callback_event_1.normalizeForensicsCallbackEvent)({
            searchId: body.searchId,
            taskId,
            callbackEventId,
            receivedAt: nowIso,
            rawPayloadSnapshot: payload.body,
            callback: body,
        });
        const current = await this.store.getSearch(tenantId, body.searchId);
        if (!current) {
            await this.store.withTransaction(async (client) => {
                await this.store.insertAuditEntryTx(client, {
                    tenantId,
                    actorId: 'forensics-callback',
                    actorType: 'callback',
                    eventType: 'forensics.callback.rejected',
                    searchId: body.searchId,
                    taskId,
                    detail: {
                        eventId: rawEvent.eventId,
                        dedupeKey: rawEvent.dedupeKey,
                        status: rawEvent.status,
                        rejectionReason: `Forensics search ${body.searchId} not found`,
                    },
                });
            });
            throw new common_1.NotFoundException(`Forensics search ${body.searchId} not found`);
        }
        const task = this.findCallbackTask(current.tasks, taskId, body.opId, body.job_id);
        if (!task) {
            const rejectionReason = `Forensics task ${taskId} not found for search ${body.searchId}`;
            const rejectedEvent = {
                ...rawEvent,
                outcome: 'rejected',
                rejectionReason,
            };
            await this.store.updateSearch(tenantId, body.searchId, (record) => appendCallbackHistoryToSearch(record, rejectedEvent, 'rejected', rejectionReason), {
                callbackEvent: rejectedEvent,
                auditEvent: {
                    tenantId,
                    actorId: 'forensics-callback',
                    actorType: 'callback',
                    eventType: 'forensics.callback.rejected',
                    searchId: body.searchId,
                    taskId,
                    detail: {
                        eventId: rejectedEvent.eventId,
                        dedupeKey: rejectedEvent.dedupeKey,
                        status: rejectedEvent.status,
                        rejectionReason,
                    },
                },
            });
            throw new common_1.NotFoundException(`Forensics task ${taskId} not found for search ${body.searchId}`);
        }
        this.assertCallbackCorrelation(body, current, task);
        const enrichedEvent = this.enrichCallbackEvent(rawEvent, current, task, body);
        let duplicate = false;
        const projected = await this.store.updateSearch(tenantId, body.searchId, (record) => {
            const lockedTask = this.findCallbackTask(record.tasks, taskId, body.opId, body.job_id);
            if (!lockedTask)
                throw new common_1.NotFoundException('Forensics task no longer exists');
            if (lockedTask.internalStatus === 'cancelled')
                throw new common_1.ConflictException('Forensics task is cancelled');
            this.assertCallbackCorrelation(body, record, lockedTask);
            if (this.wasCallbackAlreadyApplied(lockedTask, enrichedEvent)) {
                duplicate = true;
                return null;
            }
            return this.applyCallbackEvent(record, enrichedEvent);
        }, {
            skipIfNull: true,
            callbackEvent: enrichedEvent,
            auditEvents: [{
                    tenantId, actorId: 'forensics-callback', actorType: 'callback',
                    eventType: 'forensics.callback.accepted', searchId: body.searchId, taskId,
                    detail: { eventId: rawEvent.eventId, dedupeKey: rawEvent.dedupeKey, status: rawEvent.status, resultCount: rawEvent.results?.length ?? 0 },
                }, {
                    tenantId,
                    actorId: 'forensics-callback',
                    actorType: 'callback',
                    eventType: 'forensics.callback.projected',
                    searchId: body.searchId,
                    taskId,
                    detail: {
                        eventId: rawEvent.eventId,
                        status: rawEvent.status,
                    },
                }],
        });
        if (!projected) {
            throw new common_1.NotFoundException(`Forensics search ${body.searchId} not found`);
        }
        const publicStatus = this.facade.project(projected);
        if (duplicate)
            return { data: publicStatus };
        await this.facade.recordPolicyAudit({
            tenantId,
            principal: callbackPrincipal,
            action: 'forensics.callback.write',
            sourceIp: payload.sourceIp,
            requestId: payload.requestId,
            context: { searchId: body.searchId, taskId, status: body.status },
        });
        await this.facade
            .publishSearch(projected, publicStatus)
            .catch(() => this.logger.debug(`forensics realtime publish dropped searchId=${projected.id}`));
        return { data: publicStatus };
    }
    async purgeTenant(payload) {
        const claims = await (0, internal_service_jwt_1.requireInternalServiceJwt)(payload, {
            expectedPurpose: 'forensics.tenant.purge',
        });
        const { tenantId } = this.bindVerifiedContext(payload, claims);
        return this.tenantPurge.purgeTenant(tenantId);
    }
    buildTask(person, nowIso) {
        return {
            taskId: (0, node_crypto_1.randomUUID)(),
            personId: person.personId,
            personName: person.personName,
            status: 'queued',
            internalStatus: 'dispatch_pending',
            acceptedAt: nowIso,
            submittedAt: nowIso,
            updatedAt: nowIso,
        };
    }
    requireTenant(payload) {
        const tenantId = payload?.tenantId?.trim();
        if (!tenantId) {
            throw new common_1.BadRequestException('tenantId is required');
        }
        return tenantId;
    }
    requireServiceClientId(payload) {
        return contracts_1.AiRouteIdSchema.parse(payload.serviceClientId);
    }
    requireExecutionConfigService() {
        if (!this.executionConfig) {
            throw new common_1.ServiceUnavailableException('Forensics AI configuration owner is unavailable');
        }
        return this.executionConfig;
    }
    async assertSummaryScopeExists(tenantId, siteRef, cameraRefs) {
        if (!this.dependencyClient) {
            throw new common_1.ServiceUnavailableException('Forensics topology scope validation is unavailable');
        }
        const [sitesReply, camerasReply] = await Promise.all([
            this.dependencyClient.send('sites.list', { tenantId }),
            this.dependencyClient.send('cameras.registry', { tenantId }),
        ]);
        const sites = extractRecordArray(sitesReply, 'data');
        const cameras = extractRecordArray(camerasReply, 'items');
        if (siteRef !== 'all' &&
            !sites.some((site) => site.id === siteRef && site.tenantId === tenantId)) {
            throw new common_1.NotFoundException('Forensics summary site was not found in this tenant');
        }
        const registered = new Map(cameras
            .filter((camera) => camera.tenantId === tenantId && typeof camera.id === 'string')
            .map((camera) => [camera.id, camera]));
        for (const cameraRef of cameraRefs) {
            const camera = registered.get(cameraRef);
            if (!camera || (siteRef !== 'all' && camera.site !== siteRef)) {
                throw new common_1.NotFoundException('Forensics summary camera was not found in this tenant and site');
            }
        }
    }
    bindVerifiedContext(payload, claims) {
        const tenantId = this.requireTenant(payload);
        if (claims.tenantId?.trim() !== tenantId) {
            throw new common_1.BadRequestException('verified tenant context is invalid');
        }
        const requestedBy = claims.requestedBy;
        if (!requestedBy?.sub?.trim()) {
            throw new common_1.BadRequestException('verified principal context is invalid');
        }
        return {
            tenantId,
            principal: normalizePrincipal(requestedBy),
        };
    }
    rejectPrincipalMismatch(envelope, verified) {
        if (envelope && principalFingerprint(envelope) !== principalFingerprint(verified)) {
            throw new common_1.BadRequestException('principal context does not match verified internal JWT');
        }
    }
    parseLegacyStart(body) {
        if (!allowLegacyPrehydratedStart()) {
            throw new common_1.BadRequestException('legacy pre-hydrated forensics start envelope is disabled');
        }
        const parsed = forensics_types_1.ForensicsSearchStartSchema.parse(body);
        if (parsed.source.type === 'recording')
            parsed.source.recordingInterval = undefined;
        return parsed;
    }
    requireSearchId(payload) {
        const searchId = payload.searchId?.trim() || payload.id?.trim() || payload.body?.searchId?.trim();
        if (!searchId) {
            throw new common_1.BadRequestException('searchId is required');
        }
        return searchId;
    }
    findCallbackTask(tasks, taskId, opId, jobId) {
        return tasks.find((entry) => {
            const processorJobId = entry.processorJobId?.trim();
            return (entry.taskId === taskId ||
                (Boolean(processorJobId) &&
                    (processorJobId === taskId ||
                        (Boolean(jobId) && processorJobId === jobId) ||
                        (Boolean(opId) && processorJobId === opId))));
        });
    }
    assertCallbackCorrelation(body, record, task) {
        const match = (value, expected, field) => {
            if (value !== undefined && value !== expected) {
                throw new common_1.BadRequestException(`Callback ${field} does not match the committed search`);
            }
        };
        const timestamp = (value) => {
            if (value !== undefined && !Number.isFinite(Date.parse(value))) {
                throw new common_1.BadRequestException('Callback capturedAt must be a valid timestamp');
            }
            const interval = record.source.type === 'recording' ? record.source.recordingInterval : undefined;
            if (value !== undefined && interval && (Date.parse(value) < Date.parse(interval.from) || Date.parse(value) >= Date.parse(interval.to))) {
                throw new common_1.BadRequestException('Callback capturedAt is outside the committed recording interval');
            }
        };
        const source = (value) => {
            if (!value)
                return;
            match(value.sourceType, record.source.type, 'source type');
            match(value.type, record.source.type, 'source type');
            match(value.recordingId, record.source.type === 'recording' ? record.source.recordingId : undefined, 'recording');
            match(value.cameraId, record.source.cameraId, 'camera');
            match(value.zoneId, record.source.zoneId, 'zone');
            match(value.siteId, record.source.siteId, 'site');
            timestamp(value.capturedAt);
        };
        const evidence = (refs) => {
            for (const ref of refs ?? []) {
                match(ref.personId, task.personId, 'evidence person');
                match(ref.taskId, task.taskId, 'evidence task');
                timestamp(ref.capturedAt);
            }
        };
        const faces = (refs) => {
            for (const ref of refs ?? [])
                match(ref.personId, task.personId, 'face person');
        };
        match(body.tenantId, record.tenantId, 'tenant');
        match(body.requestSnapshot?.person?.personId, task.personId, 'request person');
        const requestedSource = body.requestSnapshot?.source;
        if (requestedSource) {
            source({ type: requestedSource.type,
                recordingId: requestedSource.type === 'recording' ? requestedSource.recordingId : undefined,
                cameraId: requestedSource.cameraId, zoneId: requestedSource.zoneId, siteId: requestedSource.siteId });
        }
        source(body.sourceSnapshot);
        evidence(body.resultRefs);
        evidence(body.evidenceRefs);
        faces(body.faceRefs);
        for (const result of body.results ?? []) {
            match(result.personId, task.personId, 'person');
            match(result.taskId, task.taskId, 'task');
            source({ cameraId: result.cameraId, zoneId: result.zoneId, siteId: result.siteId, capturedAt: result.capturedAt });
            source(result.sourceSnapshot);
            evidence(result.evidenceRefs);
            faces(result.faceRefs);
        }
    }
    enrichCallbackEvent(event, record, task, callback) {
        const person = record.people.find((entry) => entry.personId === task.personId);
        const sourceSnapshot = {
            sourceType: record.source.type,
            recordingId: record.source.type === 'recording' ? record.source.recordingId : undefined,
            url: record.source.url,
            label: record.source.type === 'approvedUrl' ? record.source.label : undefined,
            cameraId: record.source.cameraId,
            zoneId: record.source.zoneId,
            siteId: record.source.siteId,
            capturedAt: event.receivedAt,
            sourceId: event.eventId,
        };
        return (0, forensics_callback_event_1.normalizeForensicsCallbackEvent)({
            searchId: record.id,
            taskId: event.taskId ?? task.taskId,
            personId: task.personId,
            personName: task.personName,
            callbackEventId: event.eventId,
            receivedAt: event.receivedAt,
            rawPayloadSnapshot: event.payloadSnapshot,
            callback,
            requestSnapshot: {
                source: record.source,
                person: person
                    ? {
                        personId: person.personId,
                        personName: person.personName,
                        faceUrl: person.faceUrl,
                    }
                    : undefined,
                requestId: record.requestId,
            },
            sourceSnapshot,
        });
    }
    wasCallbackAlreadyApplied(task, event) {
        return (task.callbackHistory?.items.some((item) => item.eventId === event.eventId || (item.dedupeKey && item.dedupeKey === event.dedupeKey)) ?? false);
    }
    applyCallbackEvent(current, event) {
        const next = cloneSearchRecord(current);
        const task = this.findCallbackTask(next.tasks, event.taskId ?? event.opId ?? event.job_id ?? event.searchId, event.opId, event.job_id);
        if (!task) {
            return next;
        }
        const nowIso = event.processedAt ?? new Date().toISOString();
        const previousStatus = task.status;
        const previousInternalStatus = (0, forensics_state_machine_1.normalizeInternalTaskStatus)(task);
        const incomingResults = (0, forensics_callback_event_1.normalizeForensicsCallbackResults)(task, event.results, event.text, event.eventId);
        task.updatedAt = nowIso;
        task.processorJobId = task.processorJobId ?? event.opId ?? event.job_id;
        task.results = mergeForensicsResults(task.results ?? [], incomingResults);
        task.errorDetail = mergeTaskErrorDetail(task.errorDetail, event, nowIso, current.id, task.taskId);
        task.error = mergeTaskErrorMessage(task.error, task.errorDetail, event, previousStatus);
        task.callbackHistory = (0, forensics_read_model_1.buildForensicsCallbackHistorySummary)(appendHistoryItem(task.callbackHistory?.items ?? [], event, 'accepted', nowIso), task.taskId, task.processorJobId);
        const nextStatus = resolveMonotonicTaskStatus(previousStatus, event.status, previousInternalStatus);
        const nextInternalStatus = resolveNextInternalTaskStatus(previousInternalStatus, nextStatus);
        task.status = (0, forensics_state_machine_1.mapInternalTaskStatusToPublicStatus)(nextInternalStatus);
        task.internalStatus = nextInternalStatus;
        task.acceptedAt = task.acceptedAt ?? task.submittedAt ?? current.createdAt;
        if (nextInternalStatus === 'running') {
            task.startedAt = task.startedAt ?? nowIso;
        }
        if (previousStatus !== 'done' && previousStatus !== 'error') {
            if (task.status === 'done' || task.status === 'error') {
                task.completedAt = nowIso;
            }
            else if (task.status === 'queued' || task.status === 'running') {
                task.completedAt = undefined;
            }
        }
        else if (event.status === 'error' && !task.errorDetail) {
            task.errorDetail = mergeTaskErrorDetail(task.errorDetail, event, nowIso, current.id, task.taskId);
        }
        next.results = (0, forensics_store_1.flattenForensicsResults)(next.tasks);
        next.errors = collectSearchErrors(next.tasks);
        next.status = (0, forensics_store_1.aggregateForensicsStatus)(next.tasks.map((entry) => entry.status));
        next.callbackHistory = (0, forensics_read_model_1.buildForensicsCallbackHistorySummary)(appendHistoryItem(next.callbackHistory?.items ?? [], event, 'accepted', nowIso), next.id, event.job_id ?? event.opId);
        next.summary = undefined;
        next.publicStatus = undefined;
        next.readStatus = undefined;
        next.taskListVisibility = undefined;
        next.updatedAt = nowIso;
        return (0, forensics_read_model_1.buildForensicsSearchReadModel)(next);
    }
};
exports.ForensicsDomainService = ForensicsDomainService;
exports.ForensicsDomainService = ForensicsDomainService = ForensicsDomainService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(5, (0, common_1.Optional)()),
    __param(6, (0, common_1.Optional)()),
    __param(6, (0, common_1.Inject)(ai_inbox_runtime_1.AiInboxRuntimeAuthority)),
    __param(7, (0, common_1.Optional)()),
    __param(7, (0, common_1.Inject)(exports.FORENSICS_AI_FACE_SEARCH_CONFIGURATION_READER)),
    __param(8, (0, common_1.Optional)()),
    __param(8, (0, common_1.Inject)(forensics_dependency_client_1.ForensicsDependencyClient)),
    __param(9, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [forensics_store_2.ForensicsStore,
        processor_adapter_service_1.ForensicsProcessorAdapterService,
        forensics_outbox_store_1.ForensicsDispatchOutboxStore,
        forensics_owner_facade_1.ForensicsOwnerFacade,
        forensics_tenant_purge_service_1.ForensicsTenantPurgeService,
        forensics_ai_execution_config_service_1.ForensicsAiExecutionConfigService, Object, Object, forensics_dependency_client_1.ForensicsDependencyClient,
        ai_inbox_store_1.AiInboxStore])
], ForensicsDomainService);
function isOwnerStartInput(value) {
    if (!value || typeof value !== 'object') {
        return false;
    }
    const record = value;
    return Boolean(record.request);
}
function extractStartPrincipal(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        return undefined;
    const requestedBy = value.requestedBy;
    return requestedBy && typeof requestedBy === 'object' && !Array.isArray(requestedBy)
        ? requestedBy
        : undefined;
}
function normalizePrincipal(principal) {
    return {
        sub: principal.sub.trim(),
        email: principal.email?.trim() || undefined,
        principalType: principal.principalType,
        principalIds: uniqueStrings(principal.principalIds),
        sid: principal.sid?.trim() || undefined,
        jti: principal.jti?.trim() || undefined,
    };
}
function principalFingerprint(principal) {
    return JSON.stringify({
        sub: principal.sub?.trim() || '',
        email: principal.email?.trim() || '',
        principalType: principal.principalType ?? '',
        principalIds: (uniqueStrings(principal.principalIds) ?? []).sort(),
        sid: principal.sid?.trim() || '',
        jti: principal.jti?.trim() || '',
    });
}
function uniqueStrings(values) {
    if (!Array.isArray(values))
        return undefined;
    return Array.from(new Set(values
        .filter((value) => typeof value === 'string')
        .map((value) => value.trim())
        .filter(Boolean)));
}
function allowLegacyPrehydratedStart() {
    if (process.env.NODE_ENV === 'production')
        return false;
    return process.env.FORENSICS_ALLOW_LEGACY_PREHYDRATED_START?.trim().toLowerCase() === 'true';
}
function appendCallbackHistoryToSearch(record, event, outcome, rejectionReason) {
    const next = cloneSearchRecord(record);
    const items = next.callbackHistory?.items ?? [];
    const updatedItems = appendHistoryItem(items, event, outcome, event.processedAt ?? event.receivedAt, rejectionReason);
    if (updatedItems === items) {
        return (0, forensics_read_model_1.buildForensicsSearchReadModel)(next);
    }
    next.callbackHistory = (0, forensics_read_model_1.buildForensicsCallbackHistorySummary)(updatedItems, next.id, event.job_id ?? event.opId);
    next.updatedAt = event.processedAt ?? event.receivedAt;
    return (0, forensics_read_model_1.buildForensicsSearchReadModel)(next);
}
function appendHistoryItem(items, event, outcome, processedAt, rejectionReason) {
    const historyItem = (0, forensics_callback_event_1.buildForensicsCallbackHistoryItem)(event, {
        outcome,
        processedAt,
        rejectionReason,
    });
    const exists = items.some((item) => item.eventId === historyItem.eventId ||
        (item.dedupeKey && item.dedupeKey === historyItem.dedupeKey));
    if (exists) {
        return items;
    }
    return [...items, historyItem];
}
function resolveMonotonicTaskStatus(current, incoming, currentInternalStatus) {
    if (currentInternalStatus === 'timed_out') {
        if (incoming === 'done' || incoming === 'running' || incoming === 'queued') {
            return incoming;
        }
    }
    const currentRank = rankTaskStatus(current);
    const incomingRank = rankTaskStatus(incoming);
    if (incomingRank > currentRank) {
        return incoming;
    }
    if (incomingRank < currentRank) {
        return current;
    }
    return current;
}
function resolveNextInternalTaskStatus(current, incoming) {
    switch (incoming) {
        case 'queued':
            return current === 'accepted' || current === 'dispatch_pending' ? 'submitted' : current;
        case 'running':
            if (current === 'completed' || current === 'cancelled') {
                return current;
            }
            return 'running';
        case 'done':
            if (current === 'cancelled') {
                return current;
            }
            return 'completed';
        case 'error':
            if (current === 'completed' || current === 'cancelled') {
                return current;
            }
            return 'failed';
        default:
            return current;
    }
}
function rankTaskStatus(status) {
    switch (status) {
        case 'queued':
            return 0;
        case 'running':
            return 1;
        case 'done':
        case 'error':
            return 2;
        default:
            return 0;
    }
}
function cloneSearchRecord(record) {
    return JSON.parse(JSON.stringify(record));
}
function mergeForensicsResults(existing, incoming) {
    return (0, forensics_store_1.flattenForensicsResults)([{ results: existing ?? [] }, { results: incoming ?? [] }]);
}
function mergeTaskErrorDetail(current, event, processedAt, searchId, taskId) {
    const candidate = event.taskError ??
        (event.status === 'error' || event.error || event.text
            ? (0, forensics_callback_event_1.normalizeTaskError)({
                message: event.error ?? event.text ?? 'forensics task failed',
                source: 'callback',
                eventId: event.eventId,
                searchId,
                taskId,
                at: processedAt,
            }, event.eventId, searchId, taskId)
            : undefined);
    return candidate ?? current;
}
function mergeTaskErrorMessage(current, errorDetail, event, previousStatus) {
    const candidate = event.taskError?.message ?? event.error ?? event.text ?? errorDetail?.message;
    if (candidate) {
        return candidate;
    }
    if (previousStatus === 'done' || previousStatus === 'error') {
        return current;
    }
    return undefined;
}
function collectSearchErrors(tasks) {
    const errors = [];
    const seen = new Set();
    for (const task of tasks) {
        const message = task.errorDetail?.message ?? task.error;
        if (!message) {
            continue;
        }
        const entry = {
            taskId: task.taskId,
            personId: task.personId,
            message,
            errorDetail: task.errorDetail,
        };
        const key = `${entry.taskId ?? ''}:${entry.personId ?? ''}:${entry.message}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        errors.push(entry);
    }
    return errors;
}
function configuredForensicsDispatchTarget() {
    const configured = process.env.FORENSICS_DISPATCH_TARGET?.trim();
    const target = configured || 'processor';
    if (target !== 'processor' && target !== 'ai_inbox') {
        throw new common_1.ServiceUnavailableException('FORENSICS_DISPATCH_TARGET is invalid');
    }
    if (target === 'ai_inbox' &&
        !['1', 'true'].includes(process.env.FORENSICS_AI_INBOX_ENABLED ?? '')) {
        throw new common_1.ServiceUnavailableException('Forensics AI Inbox target is disabled');
    }
    return target;
}
function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function extractRecordArray(value, key) {
    if (!isRecord(value) || !Array.isArray(value[key]))
        return [];
    return value[key].filter(isRecord);
}

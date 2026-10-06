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
var ForensicsOwnerFacade_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ForensicsOwnerFacade = void 0;
const common_1 = require("@nestjs/common");
const zod_1 = require("zod");
const forensics_evidence_1 = require("./forensics-evidence");
const forensics_dependency_client_1 = require("../../dependencies/forensics-dependency.client");
const forensics_request_facade_1 = require("./forensics-request.facade");
const TenantForensicsFeatureMapSchema = zod_1.z.record(zod_1.z.string().min(1), zod_1.z
    .object({
    topLevel: zod_1.z.object({ forensics: zod_1.z.boolean().optional() }).passthrough().optional(),
    forensicsFeatures: zod_1.z.object({ search: zod_1.z.boolean().optional() }).passthrough().optional(),
})
    .passthrough());
let ForensicsOwnerFacade = ForensicsOwnerFacade_1 = class ForensicsOwnerFacade {
    constructor(dependencies) {
        this.dependencies = dependencies;
        this.logger = new common_1.Logger(ForensicsOwnerFacade_1.name);
    }
    async hydrateStart(tenantId, input) {
        const principal = this.requirePrincipal(input.principal);
        const allowedCameraIds = await this.resolveAllowedCameraIds(tenantId, principal, 'forensics.searches.execute', input.sourceIp, input.requestId);
        const watchlistPeople = await Promise.all(unique(input.request.personIds).map(async (id) => {
            const response = await this.send('watchlist.get', {
                tenantId,
                id,
            });
            return response.data;
        }));
        let recording;
        if (input.request.source.type === 'recording') {
            const recordingReadCameraIds = await this.resolveAllowedCameraIds(tenantId, principal, 'recording.files.read', input.sourceIp, input.requestId);
            const id = input.request.source.recordingId;
            const [metadata, signed, registry] = await Promise.all([
                this.send('recordings.get', {
                    tenantId,
                    id,
                    allowedCameraIds: recordingReadCameraIds,
                }),
                this.send('recordings.signed_url', {
                    tenantId,
                    id,
                    ttl: 900,
                    allowedCameraIds: recordingReadCameraIds,
                }),
                this.send('cameras.registry', {
                    tenantId,
                    query: {},
                    authContext: this.authContext(principal, 'camera.registry.read', input.sourceIp),
                }).catch(() => ({})),
            ]);
            if (!metadata.data) {
                throw new common_1.NotFoundException(`Recording ${id} not found`);
            }
            recording = {
                recordingId: id,
                cameraId: text(metadata.data.cameraId),
                zoneId: text(metadata.data.zoneId),
                tStart: metadata.data.tStart,
                tEnd: metadata.data.tEnd,
                meta: isObject(metadata.data.meta) ? metadata.data.meta : undefined,
                signedUrl: signed.signedUrl ?? signed.data?.signedUrl,
                cameraRegistry: registry.items ?? registry.data ?? [],
            };
        }
        return (0, forensics_request_facade_1.prepareForensicsSearchRequest)({
            featureEnabled: this.isSearchEnabled(tenantId),
            request: input.request,
            requestedBy: principal,
            allowedCameraIds,
            watchlistPeople: watchlistPeople.filter(isObject),
            recording,
        });
    }
    isSearchEnabled(tenantId) {
        const raw = process.env.VV_TENANT_MENU_CONFIG_JSON?.trim();
        if (!raw) {
            if (process.env.NODE_ENV === 'production') {
                throw new common_1.ServiceUnavailableException('Forensics tenant feature configuration is required');
            }
            return true;
        }
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            throw new common_1.BadRequestException('VV_TENANT_MENU_CONFIG_JSON must contain valid JSON');
        }
        const config = TenantForensicsFeatureMapSchema.safeParse(parsed);
        if (!config.success) {
            throw new common_1.BadRequestException('VV_TENANT_MENU_CONFIG_JSON is invalid');
        }
        const tenant = config.data[tenantId.trim()];
        const defaults = config.data.default;
        if (!tenant && !defaults && process.env.NODE_ENV === 'production') {
            throw new common_1.ServiceUnavailableException('Forensics tenant feature configuration is missing');
        }
        const topLevelEnabled = tenant?.topLevel?.forensics ?? defaults?.topLevel?.forensics ?? true;
        const searchEnabled = tenant?.forensicsFeatures?.search ?? defaults?.forensicsFeatures?.search ?? true;
        return topLevelEnabled && searchEnabled;
    }
    async projectForRead(tenantId, record, context) {
        return this.project(record, await this.authorizeRead(tenantId, record, context));
    }
    async readEvidence(tenantId, record, context, mediaPath) {
        const allowed = await this.authorizeRead(tenantId, record, context);
        return (0, forensics_evidence_1.readForensicsEvidence)(this.projectScoped(record, allowed), mediaPath, tenantId);
    }
    async authorizeRead(tenantId, record, context) {
        const principal = this.requirePrincipal(context.principal);
        if (principal.principalType !== 'user')
            throw new common_1.ForbiddenException('Forensics read requires a human principal');
        const allowedCameraIds = await this.resolveAllowedCameraIds(tenantId, principal, 'forensics.searches.read', context.sourceIp, context.requestId);
        const allowed = new Set(allowedCameraIds.map(comparable).filter((value) => Boolean(value)));
        const sourceCameraId = comparable(record.source.cameraId);
        if (!sourceCameraId || !allowed.has(sourceCameraId)) {
            throw new common_1.NotFoundException(`Forensics search ${record.id} not found`);
        }
        return allowed;
    }
    async authorizeMutation(tenantId, record, context) {
        const principal = this.requirePrincipal(context.principal);
        if (principal.principalType !== 'user')
            throw new common_1.ForbiddenException('Forensics mutation requires a human principal');
        const allowed = await this.resolveAllowedCameraIds(tenantId, principal, 'forensics.searches.execute', context.sourceIp, context.requestId);
        const cameraId = comparable(record.source.cameraId);
        if (!cameraId || !allowed.some((id) => comparable(id) === cameraId)) {
            throw new common_1.NotFoundException(`Forensics search ${record.id} not found`);
        }
    }
    project(record, allowedCameraIds) {
        return (0, forensics_evidence_1.protectForensicsEvidence)(this.projectScoped(record, allowedCameraIds), record.id, record);
    }
    projectScoped(record, allowedCameraIds) {
        const isVisible = (cameraId) => !cameraId || !allowedCameraIds || allowedCameraIds.has(comparable(cameraId) ?? '');
        const items = record.results
            .filter((item) => isVisible(item.cameraId))
            .map((item, index) => ({ ...item, id: item.id ?? `${record.id}:${index + 1}` }));
        const visibleResultIds = new Set(items.map((item) => item.id));
        const evidenceRefs = record.evidenceRefs?.filter((ref) => Boolean(ref.url) && (!ref.resultId || visibleResultIds.has(ref.resultId)));
        const counts = record.tasks.reduce((value, task) => {
            value[task.status] += 1;
            if (task.status === 'done' || task.status === 'error')
                value.completed += 1;
            return value;
        }, { total: record.tasks.length, queued: 0, running: 0, done: 0, error: 0, completed: 0 });
        const source = record.source.type === 'recording' ? { ...record.source, url: undefined } : record.source;
        const cancelled = record.tasks.filter((task) => task.internalStatus === 'cancelled');
        const cancellation = cancelled.length && cancelled[0].cancelledAt && cancelled[0].cancelledBy ? { code: 'user_cancelled',
            cancelledAt: cancelled[0].cancelledAt, cancelledBy: cancelled[0].cancelledBy,
            reason: cancelled[0].cancellationReason, cancelledTaskCount: cancelled.length } : undefined;
        return {
            id: record.id,
            status: record.status,
            submittedAt: record.createdAt,
            createdAt: record.createdAt,
            updatedAt: record.updatedAt,
            completedAt: record.status === 'done' || record.status === 'error' ? record.updatedAt : undefined,
            requestId: record.requestId,
            predecessorSearchId: record.predecessorSearchId,
            source,
            requestedBy: record.requestedBy,
            people: record.people,
            taskCounts: counts,
            partialFailure: counts.error > 0 && counts.error < counts.total,
            cancellation,
            evidenceRefs,
            callbackHistory: record.callbackHistory,
            processor: {
                enabled: true,
                configured: true,
                status: 'enabled',
                submitted: record.tasks.some((task) => Boolean(task.processorJobId || task.acceptedAt)),
                callbackStatus: record.callbackHistory?.latestStatus,
                provenance: 'external_ai_processor',
            },
            tasks: record.tasks.map((task) => {
                const taskResults = task.results
                    ?.filter((item) => isVisible(item.cameraId))
                    .map((item, index) => ({
                    ...item,
                    id: item.id ?? `${task.taskId}:${index + 1}`,
                }));
                const taskResultIds = new Set(taskResults?.map((item) => item.id) ?? []);
                return {
                    ...task,
                    results: taskResults,
                    evidenceRefs: task.evidenceRefs?.filter((ref) => Boolean(ref.url) && (!ref.resultId || taskResultIds.has(ref.resultId))),
                    processor: {
                        jobId: task.processorJobId,
                        submitted: Boolean(task.processorJobId || task.acceptedAt),
                        callbackStatus: task.callbackHistory?.latestStatus,
                        callbackClient: task.callbackHistory?.items.at(-1)?.callbackClient,
                        provenance: 'external_ai_processor',
                    },
                };
            }),
            items,
            errors: record.errors.map((error) => ({
                taskId: error.taskId,
                personId: error.personId,
                message: error.message,
            })),
        };
    }
    assertCallbackIdentity(tenantId, principal) {
        const resolved = this.requirePrincipal(principal);
        if (resolved.principalType !== 'client') {
            throw new common_1.ForbiddenException('forensics callbacks require a client principal');
        }
        const mapped = process.env.FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON?.trim();
        let expected = process.env.FORENSICS_CALLBACK_CLIENT_ID?.trim();
        if (mapped) {
            try {
                const parsed = JSON.parse(mapped);
                expected = text(parsed[tenantId]);
            }
            catch {
                throw new common_1.ForbiddenException('FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON is invalid');
            }
        }
        if (!expected) {
            throw new common_1.ForbiddenException('forensics callback client identity is not configured for tenant');
        }
        const ids = new Set([resolved.sub, ...(resolved.principalIds ?? [])].map(text).filter(Boolean));
        if (!ids.has(expected)) {
            throw new common_1.ForbiddenException('unexpected callback client identity');
        }
        return resolved;
    }
    async recordPolicyAudit(input) {
        await this.send('iam.audit.record', {
            tenantId: input.tenantId,
            requestId: input.requestId,
            sourceIp: input.sourceIp,
            writeSource: 'forensics-service',
            body: {
                actorId: input.principal.sub,
                action: input.action,
                decision: 'allow',
                context: input.context,
            },
        }).catch(() => this.logger.warn(`iam audit record dropped action=${input.action} searchId=${String(input.context?.searchId ?? 'unknown')}`));
    }
    async publishSearch(record, payload) {
        if (!record.requestedBy?.sub && !record.requestedBy?.sid && !record.requestedBy?.jti)
            return;
        await this.send('forensics.realtime.publish', {
            kind: 'forensics.search',
            tenantId: record.tenantId,
            sid: record.requestedBy?.sid ?? null,
            jti: record.requestedBy?.jti ?? null,
            sub: record.requestedBy?.sub ?? null,
            payload,
        });
    }
    async resolveAllowedCameraIds(tenantId, principal, permissionId, sourceIp, requestId) {
        const response = await this.send('iam.allowed_cameras.resolve', {
            tenantId,
            requestId,
            body: {
                principalType: principal.principalType ?? 'user',
                principalIds: unique([principal.sub, ...(principal.principalIds ?? [])]),
                permissionId,
                sourceIp,
            },
        });
        return Array.isArray(response.data)
            ? response.data.filter((value) => typeof value === 'string')
            : [];
    }
    async send(command, payload) {
        return this.dependencies.send(command, payload);
    }
    authContext(principal, permissionId, sourceIp) {
        return {
            principalType: principal.principalType ?? 'user',
            principalIds: unique([principal.sub, ...(principal.principalIds ?? [])]),
            permissionId,
            sourceIp,
        };
    }
    requirePrincipal(principal) {
        if (!text(principal?.sub))
            throw new common_1.ForbiddenException('principal context is required');
        return principal;
    }
};
exports.ForensicsOwnerFacade = ForensicsOwnerFacade;
exports.ForensicsOwnerFacade = ForensicsOwnerFacade = ForensicsOwnerFacade_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [forensics_dependency_client_1.ForensicsDependencyClient])
], ForensicsOwnerFacade);
function text(value) {
    return typeof value === 'string' ? value.trim() || undefined : undefined;
}
function comparable(value) {
    return text(value)?.toLowerCase();
}
function unique(values) {
    return Array.from(new Set(values.map(text).filter((value) => Boolean(value))));
}
function isObject(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

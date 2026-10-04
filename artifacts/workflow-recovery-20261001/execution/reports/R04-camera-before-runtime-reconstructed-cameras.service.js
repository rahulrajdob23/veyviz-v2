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
var CamerasService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.CamerasService = void 0;
const common_1 = require("@nestjs/common");
const mongoose_1 = require("@nestjs/mongoose");
const camera_model_1 = require("../models/camera.model");
const ai_camera_registry_service_1 = require("./ai-camera-registry.service");
const policy_audit_service_1 = require("./policy-audit.service");
const runtime_config_refresh_service_1 = require("./runtime-config-refresh.service");
const topology_sync_outbox_service_1 = require("./topology-sync-outbox.service");
const AI_RULE_INTENTS = [
    'entry_line',
    'exit_line',
    'passage_line',
    'count_zone',
    'queue_zone',
    'dwell_zone',
    'restricted_zone',
    'lpr_gate',
];
const AI_RULE_INTENT_SET = new Set(AI_RULE_INTENTS);
let CamerasService = CamerasService_1 = class CamerasService {
    constructor(cameraModel, aiRegistry, runtimeConfigRefresh, policyAudit, topologySyncOutbox) {
        this.cameraModel = cameraModel;
        this.aiRegistry = aiRegistry;
        this.runtimeConfigRefresh = runtimeConfigRefresh;
        this.policyAudit = policyAudit;
        this.topologySyncOutbox = topologySyncOutbox;
        this.logger = new common_1.Logger(CamerasService_1.name);
    }
    async list(query, tenantId) {
        const page = Math.max(1, Number(query.page ?? 1));
        const limit = Math.min(200, Math.max(1, Number(query.limit ?? 50)));
        const filter = { tenantId };
        if (typeof query.siteId === 'string')
            filter.siteId = query.siteId;
        if (typeof query.agentId === 'string')
            filter.agentId = query.agentId;
        if (typeof query.cameraId === 'string')
            filter.cameraId = query.cameraId;
        if (typeof query.zoneId === 'string')
            filter.zoneId = query.zoneId;
        if (typeof query.q === 'string' && query.q)
            filter.$text = { $search: String(query.q) };
        const skip = (page - 1) * limit;
        const data = await this.cameraModel
            .find(filter)
            .sort({ name: 1, id: 1, _id: 1 })
            .skip(skip)
            .limit(limit)
            .lean()
            .exec();
        return { data, meta: { page, limit } };
    }
    async registry(tenantId) {
        const docs = await this.cameraModel
            .find({ tenantId })
            .sort({ name: 1 })
            .lean()
            .exec();
        return {
            tenantId,
            items: docs.map((camera) => this.toRegistry(camera)),
        };
    }
    async upsert(input, tenantId, actorId = 'system', audit = {}, actorDisplayName) {
        const id = typeof input.id === 'string' && input.id.trim()
            ? input.id.trim()
            : `${String(input.agentId ?? '').trim()}-${String(input.cameraId ?? '').trim()}`.replace(/\s+/g, '');
        const labels = Array.isArray(input.labels)
            ? input.labels.map((label) => String(label).trim()).filter(Boolean)
            : [];
        const existing = await this.cameraModel.findOne({ tenantId, id }).lean().exec();
        const hasLnprEnabled = typeof input.lnprEnabled === 'boolean';
        const hasGateControlEnabled = typeof input.gateControlEnabled === 'boolean';
        const nextLnprEnabled = hasLnprEnabled
            ? Boolean(input.lnprEnabled)
            : (existing?.lnprEnabled ?? false);
        const nextGateControlEnabled = hasGateControlEnabled
            ? Boolean(input.gateControlEnabled)
            : (existing?.gateControlEnabled ?? false);
        const hasLprFlowRole = typeof input.lprFlowRole === 'string' &&
            ['entry', 'exit', 'bidirectional'].includes(input.lprFlowRole.trim());
        const nextLprFlowRole = hasLprFlowRole
            ? String(input.lprFlowRole).trim()
            : (existing?.lprFlowRole ?? 'bidirectional');
        const hasEnabledAiRuleIntents = Object.prototype.hasOwnProperty.call(input, 'enabledAiRuleIntents');
        const previousEnabledAiRuleIntents = this.normalizeAiRuleIntents(existing?.enabledAiRuleIntents);
        const nextEnabledAiRuleIntents = hasEnabledAiRuleIntents
            ? this.normalizeAiRuleIntents(input.enabledAiRuleIntents)
            : previousEnabledAiRuleIntents;
        const now = Date.now();
        const capabilityActorLabel = actorDisplayName?.trim() || actorId;
        const payload = {
            id,
            tenantId,
            agentId: String(input.agentId ?? '').trim(),
            cameraId: String(input.cameraId ?? '').trim(),
            siteId: String(input.siteId ?? '').trim(),
            zoneId: typeof input.zoneId === 'string' ? input.zoneId.trim() : undefined,
            name: String(input.name ?? '').trim(),
            labels,
            permitted: Boolean(input.permitted),
            floorLabel: typeof input.floorLabel === 'string' ? input.floorLabel.trim() : undefined,
            zoneLabel: typeof input.zoneLabel === 'string' ? input.zoneLabel.trim() : undefined,
            rtspUrl: String(input.rtspUrl ?? '').trim(),
            lnprEnabled: nextLnprEnabled,
            gateControlEnabled: nextGateControlEnabled,
            lprFlowRole: nextLprFlowRole,
            enabledAiRuleIntents: nextEnabledAiRuleIntents,
        };
        if (hasLnprEnabled) {
            payload.lnprConfig =
                existing?.lnprEnabled === nextLnprEnabled && existing?.lnprConfig
                    ? existing.lnprConfig
                    : {
                        enabled: nextLnprEnabled,
                        updatedAt: now,
                        updatedBy: capabilityActorLabel,
                        updatedBySubject: actorId,
                    };
        }
        else if (existing?.lnprConfig) {
            payload.lnprConfig = existing.lnprConfig;
        }
        if (hasGateControlEnabled) {
            payload.gateControlConfig =
                existing?.gateControlEnabled === nextGateControlEnabled && existing?.gateControlConfig
                    ? existing.gateControlConfig
                    : {
                        enabled: nextGateControlEnabled,
                        updatedAt: now,
                        updatedBy: capabilityActorLabel,
                        updatedBySubject: actorId,
                    };
        }
        else if (existing?.gateControlConfig) {
            payload.gateControlConfig = existing.gateControlConfig;
        }
        if (hasLprFlowRole) {
            payload.lprFlowRoleConfig =
                existing?.lprFlowRole === nextLprFlowRole && existing?.lprFlowRoleConfig
                    ? existing.lprFlowRoleConfig
                    : {
                        flowRole: nextLprFlowRole,
                        updatedAt: now,
                        updatedBy: capabilityActorLabel,
                        updatedBySubject: actorId,
                    };
        }
        else if (existing?.lprFlowRoleConfig) {
            payload.lprFlowRoleConfig = existing.lprFlowRoleConfig;
        }
        if (hasEnabledAiRuleIntents) {
            payload.aiRuleIntentsConfig =
                this.sameStringArray(previousEnabledAiRuleIntents, nextEnabledAiRuleIntents) &&
                    existing?.aiRuleIntentsConfig
                    ? existing.aiRuleIntentsConfig
                    : {
                        intents: nextEnabledAiRuleIntents,
                        updatedAt: now,
                        updatedBy: capabilityActorLabel,
                        updatedBySubject: actorId,
                    };
        }
        else if (existing?.aiRuleIntentsConfig) {
            payload.aiRuleIntentsConfig = existing.aiRuleIntentsConfig;
        }
        const doc = await this.topologySyncOutbox.withTransaction('camera upsert', async (session) => {
            const updated = await this.cameraModel
                .findOneAndUpdate({ tenantId, id }, payload, {
                upsert: true,
                new: true,
                setDefaultsOnInsert: true,
                session,
            })
                .lean()
                .exec();
            if (updated) {
                await this.topologySyncOutbox.appendCameraUpsert(session, tenantId, updated);
            }
            return updated;
        });
        if (doc) {
            await this.recordCapabilityAudit(doc, tenantId, actorId, audit, [
                this.buildCapabilityChange('lnpr', existing?.lnprEnabled, nextLnprEnabled, hasLnprEnabled),
                this.buildCapabilityChange('gate_control', existing?.gateControlEnabled, nextGateControlEnabled, hasGateControlEnabled),
            ]);
            await this.recordFlowRoleAudit(doc, tenantId, actorId, audit, this.buildFlowRoleChange(existing?.lprFlowRole, nextLprFlowRole, hasLprFlowRole));
            await this.recordAiRuleIntentAudit(doc, tenantId, actorId, audit, this.buildAiRuleIntentChange(previousEnabledAiRuleIntents, nextEnabledAiRuleIntents, hasEnabledAiRuleIntents));
        }
        try {
            await this.aiRegistry.upsert(doc);
        }
        catch (error) {
            this.logger.warn(`Camera ${id} was saved but did not reach the AI registry, so the AI ` +
                `pipeline will not see it until it is saved again: ${error instanceof Error ? error.message : String(error)}`);
        }
        await this.runtimeConfigRefresh.requestRefresh(['processor', 'transcoder'], 'cameras.upsert', tenantId);
        return doc;
    }
    async delete(id, tenantId) {
        const camera = await this.cameraModel
            .findOne({
            tenantId,
            $or: [{ id }, { cameraId: id }],
        })
            .lean()
            .exec();
        if (!camera) {
            return {
                id,
                deleted: false,
            };
        }
        const result = await this.topologySyncOutbox.withTransaction('camera delete', async (session) => {
            const deleted = await this.cameraModel
                .deleteOne({
                tenantId,
                $or: [{ id: camera.id }, { cameraId: camera.cameraId }],
            })
                .session(session)
                .exec();
            if ((deleted.deletedCount ?? 0) > 0) {
                await this.topologySyncOutbox.appendCameraDelete(session, tenantId, camera.id);
            }
            return deleted;
        });
        try {
            await this.aiRegistry.remove(camera);
        }
        catch (error) {
            this.logger.warn(`Camera ${camera.id} was deleted but is still listed in the AI ` +
                `registry: ${error instanceof Error ? error.message : String(error)}`);
        }
        await this.runtimeConfigRefresh.requestRefresh(['processor', 'transcoder'], 'cameras.delete', tenantId);
        return {
            id,
            deleted: (result.deletedCount ?? 0) > 0,
        };
    }
    toRegistry(camera) {
        return {
            tenantId: camera.tenantId,
            id: camera.id,
            name: camera.name,
            agentId: camera.agentId,
            cameraId: camera.cameraId,
            zoneId: camera.zoneId,
            site: camera.siteId,
            streamStatus: 'down',
            permitted: camera.permitted ?? true,
            floorLabel: camera.floorLabel,
            zoneLabel: camera.zoneLabel,
            rtspUrl: camera.rtspUrl,
            lnprEnabled: camera.lnprEnabled ?? false,
            gateControlEnabled: camera.gateControlEnabled ?? false,
            lprFlowRole: camera.lprFlowRole ?? 'bidirectional',
            enabledAiRuleIntents: this.normalizeAiRuleIntents(camera.enabledAiRuleIntents),
            lnprConfig: camera.lnprConfig
                ? {
                    enabled: camera.lnprConfig.enabled,
                    updatedAt: camera.lnprConfig.updatedAt,
                    updatedBy: camera.lnprConfig.updatedBy,
                    updatedBySubject: camera.lnprConfig.updatedBySubject,
                }
                : undefined,
            gateControlConfig: camera.gateControlConfig
                ? {
                    enabled: camera.gateControlConfig.enabled,
                    updatedAt: camera.gateControlConfig.updatedAt,
                    updatedBy: camera.gateControlConfig.updatedBy,
                    updatedBySubject: camera.gateControlConfig.updatedBySubject,
                }
                : undefined,
            lprFlowRoleConfig: camera.lprFlowRoleConfig
                ? {
                    flowRole: camera.lprFlowRoleConfig.flowRole,
                    updatedAt: camera.lprFlowRoleConfig.updatedAt,
                    updatedBy: camera.lprFlowRoleConfig.updatedBy,
                    updatedBySubject: camera.lprFlowRoleConfig.updatedBySubject,
                }
                : undefined,
            streamPolicy: camera.streamPolicy
                ? {
                    sdEnabled: camera.streamPolicy.sdEnabled,
                    sdMode: camera.streamPolicy.sdMode,
                    aiHdEnabled: camera.streamPolicy.aiHdEnabled,
                    version: camera.streamPolicy.version,
                    updatedAt: camera.streamPolicy.updatedAt,
                }
                : undefined,
        };
    }
    buildCapabilityChange(field, previousEnabled, nextEnabled, enabled) {
        if (!enabled) {
            return null;
        }
        if (previousEnabled === nextEnabled) {
            return null;
        }
        return {
            field,
            previousEnabled,
            nextEnabled,
        };
    }
    buildFlowRoleChange(previousFlowRole, nextFlowRole, enabled) {
        if (!enabled) {
            return null;
        }
        if (previousFlowRole === nextFlowRole) {
            return null;
        }
        return {
            previousFlowRole,
            nextFlowRole,
        };
    }
    buildAiRuleIntentChange(previousIntents, nextIntents, enabled) {
        if (!enabled || this.sameStringArray(previousIntents, nextIntents)) {
            return null;
        }
        return {
            previousIntents,
            nextIntents,
        };
    }
    async recordCapabilityAudit(camera, tenantId, actorId, audit, changes) {
        const appliedChanges = changes.filter((change) => Boolean(change));
        for (const change of appliedChanges) {
            await this.policyAudit.record({
                tenantId,
                actorId,
                action: `camera.${change.field}.update`,
                decision: 'allow',
                reason: 'site_topology_camera_update',
                context: {
                    cameraId: camera.id,
                    agentId: camera.agentId,
                    siteId: camera.siteId,
                    zoneId: camera.zoneId,
                    previousEnabled: change.previousEnabled,
                    nextEnabled: change.nextEnabled,
                },
                requestId: audit.requestId,
                sourceIp: audit.sourceIp,
                userAgent: audit.userAgent,
                writeSource: audit.writeSource ?? 'api-gateway',
            });
        }
    }
    async recordFlowRoleAudit(camera, tenantId, actorId, audit, change) {
        if (!change) {
            return;
        }
        await this.policyAudit.record({
            tenantId,
            actorId,
            action: 'camera.lpr_flow_role.update',
            decision: 'allow',
            reason: 'site_topology_camera_update',
            context: {
                cameraId: camera.id,
                agentId: camera.agentId,
                siteId: camera.siteId,
                zoneId: camera.zoneId,
                previousFlowRole: change.previousFlowRole,
                nextFlowRole: change.nextFlowRole,
            },
            requestId: audit.requestId,
            sourceIp: audit.sourceIp,
            userAgent: audit.userAgent,
            writeSource: audit.writeSource ?? 'api-gateway',
        });
    }
    async recordAiRuleIntentAudit(camera, tenantId, actorId, audit, change) {
        if (!change) {
            return;
        }
        await this.policyAudit.record({
            tenantId,
            actorId,
            action: 'camera.ai_rule_intents.update',
            decision: 'allow',
            reason: 'site_topology_camera_update',
            context: {
                cameraId: camera.id,
                agentId: camera.agentId,
                siteId: camera.siteId,
                zoneId: camera.zoneId,
                previousIntents: change.previousIntents,
                nextIntents: change.nextIntents,
            },
            requestId: audit.requestId,
            sourceIp: audit.sourceIp,
            userAgent: audit.userAgent,
            writeSource: audit.writeSource ?? 'api-gateway',
        });
    }
    normalizeAiRuleIntents(value) {
        if (!Array.isArray(value)) {
            return [];
        }
        return Array.from(new Set(value
            .filter((item) => typeof item === 'string')
            .map((item) => item.trim())
            .filter((item) => AI_RULE_INTENT_SET.has(item)))).sort();
    }
    sameStringArray(left, right) {
        return left.length === right.length && left.every((item, index) => item === right[index]);
    }
};
exports.CamerasService = CamerasService;
exports.CamerasService = CamerasService = CamerasService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, mongoose_1.InjectModel)(camera_model_1.CameraEntity.name)),
    __metadata("design:paramtypes", [Function, ai_camera_registry_service_1.AiCameraRegistryService,
        runtime_config_refresh_service_1.RuntimeConfigRefreshService,
        policy_audit_service_1.PolicyAuditService,
        topology_sync_outbox_service_1.TopologySyncOutboxService])
], CamerasService);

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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
var AppService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppService = void 0;
const common_1 = require("@nestjs/common");
const mongoose_1 = require("@nestjs/mongoose");
const ioredis_1 = __importDefault(require("ioredis"));
const mongoose_2 = require("mongoose");
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const rxjs_1 = require("rxjs");
const alert_1 = require("@veyviz/shared/dist/schemas/alert");
const alert_type_1 = require("@veyviz/shared/dist/domain/alert-type");
const secret_env_1 = require("@veyviz/shared/dist/config/secret-env");
const notification_service_1 = require("./notification.service");
const storage_service_1 = require("./services/storage.service");
const alert_types_service_1 = require("./services/alert-types.service");
const camera_model_1 = require("./models/camera.model");
const zone_model_1 = require("./models/zone.model");
const agent_model_1 = require("./models/agent.model");
const alert_model_1 = require("./models/alert.model");
const alert_incident_model_1 = require("./models/alert-incident.model");
const incident_grouping_1 = require("./incident-grouping");
const alerts_log_safety_1 = require("./observability/alerts-log-safety");
const normalize_1 = require("./utils/normalize");
const storage_1 = require("./utils/storage");
const watchlist_events_service_1 = require("./services/watchlist-events.service");
const alert_i18n_1 = require("./i18n/alert-i18n");
const internal_tcp_client_1 = require("./common/internal-tcp-client");
const alerts_outbox_store_1 = require("./workflow/alerts-outbox.store");
const alerts_incident_journal_service_1 = require("./services/alerts-incident-journal.service");
const rule_episode_dto_1 = require("./dto/rule-episode.dto");
const alerts_incident_changes_service_1 = require("./services/alerts-incident-changes.service");
const watchlist_match_projection_event_1 = require("./workflow/watchlist-match-projection.event");
const INCIDENT_QUIET_PERIOD_MS = 120_000;
function normalizedFilterList(value) {
    if (!value)
        return [];
    return Array.from(new Set(value
        .split(',')
        .map((entry) => (0, normalize_1.normalizeId)(entry))
        .filter((entry) => Boolean(entry) && entry !== 'all')));
}
const AI_RULE_ALERT_TYPES = new Set([
    'ai_rule_queue_threshold',
    'ai_rule_dwell_threshold',
    'ai_rule_restricted_presence',
    'crowd_threshold_exceeded',
]);
const BUILT_IN_ALERT_TYPES = new Set(alert_type_1.DEFAULT_ALERT_TYPES.map((entry) => entry.key));
const truncatePayload = (payload, localeInput) => {
    if (!payload) {
        return '';
    }
    const aiRule = objectField(payload.aiRule) ?? objectField(payload.rule);
    const explicitSummary = [
        payload.summary,
        payload.description,
        payload.message,
        payload.text,
        payload.title,
        aiRule?.summary,
        aiRule?.description,
        aiRule?.ruleName,
        aiRule?.name,
    ].find((value) => typeof value === 'string' &&
        Boolean(value.trim()) &&
        !/^[\[{]/.test(value.trim()));
    if (explicitSummary) {
        return explicitSummary.trim().slice(0, 300);
    }
    if (aiRule) {
        const alertType = localeInput &&
            typeof localeInput === 'object' &&
            typeof localeInput.type === 'string'
            ? localeInput.type
            : typeof payload.type === 'string'
                ? payload.type
                : 'Alert';
        return (0, incident_grouping_1.readableAlertSummary)(payload, alertType);
    }
    const summaryParts = [];
    const i18n = (0, alert_i18n_1.createAlertI18n)(localeInput ?? payload);
    if (payload.watchlistPersonId) {
        summaryParts.push(i18n.formatMessage(i18n.strings.summaryWatchlist, {
            id: String(payload.watchlistPersonId),
        }));
    }
    if (payload.score || payload.similarity) {
        summaryParts.push(i18n.formatMessage(i18n.strings.summaryScore, {
            score: String(payload.score ?? payload.similarity),
        }));
    }
    if (payload.snapshotUrl) {
        summaryParts.push(i18n.strings.snapshotAttached);
    }
    if (summaryParts.length) {
        return summaryParts.join(' | ');
    }
    const alertType = localeInput &&
        typeof localeInput === 'object' &&
        typeof localeInput.type === 'string'
        ? localeInput.type
        : typeof payload.type === 'string'
            ? payload.type
            : 'Alert';
    return (0, incident_grouping_1.readableAlertSummary)(payload, alertType);
};
const stringField = (value) => typeof value === 'string' && value.trim() ? value.trim() : undefined;
const objectField = (value) => value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : undefined;
const resolveWatchlistPersonIdFromPayload = (payload) => {
    if (!payload)
        return undefined;
    const watchlist = objectField(payload.watchlist);
    const watchlistPerson = objectField(payload.watchlistPerson);
    const matchedPerson = objectField(payload.matchedPerson);
    return (stringField(payload.watchlistPersonId) ??
        stringField(payload.personId) ??
        stringField(payload.matchedPersonId) ??
        stringField(watchlist?.personId) ??
        stringField(watchlist?.id) ??
        stringField(watchlistPerson?.id) ??
        stringField(matchedPerson?.id));
};
const resolveWatchlistProjectionPersonIdFromPayload = (payload) => {
    const direct = resolveWatchlistPersonIdFromPayload(payload);
    if (direct || !Array.isArray(payload?.tags))
        return direct;
    return payload.tags
        .find((tag) => typeof tag === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tag.trim()))
        ?.trim();
};
const severityToLevel = (severity) => {
    if (severity === 'critical' || severity === 'high')
        return 'critical';
    if (severity === 'medium')
        return 'warning';
    return 'info';
};
const toPlainPayload = (value) => value instanceof Map
    ? Object.fromEntries(value)
    : (value ?? {});
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const resolveAlertsRedisUrl = () => (0, secret_env_1.resolveSecretEnvValue)({
    fileKeys: ['WATCHLIST_REDIS_URL_FILE', 'REDIS_URL_FILE'],
    valueKeys: ['WATCHLIST_REDIS_URL', 'REDIS_URL'],
    readFile: (filePath) => (0, node_fs_1.readFileSync)(filePath, 'utf8'),
});
let AppService = AppService_1 = class AppService {
    constructor(alertModel, cameraModel, zoneModel, agentModel, alertTypes, storage, notifier, watchlistEvents, alertsOutbox, incidentModel, incidentJournal, incidentChanges) {
        this.alertModel = alertModel;
        this.cameraModel = cameraModel;
        this.zoneModel = zoneModel;
        this.agentModel = agentModel;
        this.alertTypes = alertTypes;
        this.storage = storage;
        this.notifier = notifier;
        this.watchlistEvents = watchlistEvents;
        this.alertsOutbox = alertsOutbox;
        this.incidentModel = incidentModel;
        this.incidentJournal = incidentJournal;
        this.incidentChanges = incidentChanges;
        this.logger = new common_1.Logger(AppService_1.name);
        this.redisUrl = resolveAlertsRedisUrl();
        this.alertEventChannel = process.env.ALERTS_EVENT_CHANNEL ?? 'alerts:realtime';
        this.signedUrlCache = new Map();
        this.topologyClient = (0, internal_tcp_client_1.createInternalTcpClient)({
            hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
            portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
            defaultHost: 'topology-service',
        });
        if (!this.redisUrl) {
            this.logger.warn('Redis URL is not configured; alert realtime fanout is disabled.');
            this.redis = null;
            return;
        }
        this.redis = new ioredis_1.default(this.redisUrl, { lazyConnect: true });
    }
    mongoTransactionConnection() {
        const connection = this.alertModel?.db;
        return typeof connection?.transaction === 'function' ||
            typeof connection?.startSession === 'function'
            ? connection
            : undefined;
    }
    async withMongoTransaction(operation) {
        const connection = this.mongoTransactionConnection();
        if (!connection) {
            if (process.env.NODE_ENV === 'production') {
                throw new Error('Mongo transactions are required for alert incident facts');
            }
            return operation();
        }
        if (typeof connection.transaction === 'function') {
            return connection.transaction((session) => operation(session));
        }
        if (!connection.startSession) {
            throw new Error('Mongo transaction connection cannot start a session');
        }
        const session = await connection.startSession();
        try {
            let result;
            await session.withTransaction(async () => {
                result = await operation(session);
            });
            return result;
        }
        finally {
            await session.endSession();
        }
    }
    requireRuleEpisodePersistence() {
        if (!this.mongoTransactionConnection() || !this.incidentModel || !this.incidentJournal || !this.incidentChanges) {
            throw new common_1.ServiceUnavailableException('Canonical rule episode transaction owners are unavailable');
        }
    }
    ruleEpisodeAck(input, operation, incidentId, duplicate) {
        return { data: { status: duplicate ? 'duplicate' : 'accepted', tenantId: input.tenantId,
                ruleId: input.ruleId, episodeId: input.episodeId, operation, incidentId,
                ...(input.sourceEventId ? { sourceEventId: input.sourceEventId } : {}) } };
    }
    async openRuleEpisode(input) {
        this.requireRuleEpisodePersistence();
        const result = await this.create({
            id: (0, rule_episode_dto_1.ruleEpisodeEventId)(input, 'open'), cameraId: input.registryId,
            siteId: input.siteId, ts: Date.parse(input.openedAt), type: input.alertTypeKey,
            alertTypeKey: input.alertTypeKey,
            payload: { aiRule: { ...input, eventId: input.sourceEventId, ruleVersion: input.ruleRevisionId,
                    metrics: input.measuredEvidence } },
        }, input.tenantId, { ruleId: input.ruleId, episodeId: input.episodeId, operation: 'open',
            payloadHash: (0, rule_episode_dto_1.ruleEpisodeHash)(input), sourceEventId: input.sourceEventId,
            severityOverride: input.severityOverride });
        if (!('incidentId' in result) || !result.incidentId)
            throw new common_1.ServiceUnavailableException('Canonical rule episode receipt is unavailable');
        return this.ruleEpisodeAck(input, 'open', result.incidentId, 'duplicate' in result && Boolean(result.duplicate));
    }
    async observeRuleEpisode(input) {
        this.requireRuleEpisodePersistence();
        const opening = await this.alertModel.findOne({ tenantId: input.tenantId,
            id: (0, rule_episode_dto_1.ruleEpisodeEventId)(input, 'open'), ruleEpisodeOperation: 'open' }).lean().exec();
        if (!opening)
            throw new common_1.NotFoundException('Canonical rule episode is not known');
        const openingRule = objectField(toPlainPayload(opening.payload).aiRule) ?? {};
        const result = await this.create({
            id: (0, rule_episode_dto_1.ruleEpisodeEventId)(input, 'observe', input.sourceEventId), cameraId: opening.cameraId,
            siteId: opening.siteId, ts: Date.parse(input.occurredAt), type: opening.type,
            alertTypeKey: opening.type,
            payload: { aiRule: { ...openingRule, sourceEventId: input.sourceEventId,
                    occurredAt: input.occurredAt, measuredEvidence: input.measuredEvidence,
                    metrics: input.measuredEvidence } },
        }, input.tenantId, { ruleId: input.ruleId, episodeId: input.episodeId, operation: 'observe',
            payloadHash: (0, rule_episode_dto_1.ruleEpisodeHash)(input), sourceEventId: input.sourceEventId,
            severityOverride: opening.severity });
        if (!('incidentId' in result) || !result.incidentId)
            throw new common_1.ServiceUnavailableException('Canonical rule episode receipt is unavailable');
        return this.ruleEpisodeAck(input, 'observe', result.incidentId, 'duplicate' in result && Boolean(result.duplicate));
    }
    async closeRuleEpisode(input) {
        this.requireRuleEpisodePersistence();
        const payloadHash = (0, rule_episode_dto_1.ruleEpisodeHash)(input);
        return this.withMongoTransaction(async (session) => {
            if (!session)
                throw new common_1.ServiceUnavailableException('Canonical rule episode transaction is unavailable');
            const incident = await this.incidentModel.findOne({ tenantId: input.tenantId,
                ruleId: input.ruleId, episodeId: input.episodeId, lifecycle: 'rule_episode' })
                .session(session).lean().exec();
            if (!incident)
                throw new common_1.NotFoundException('Canonical rule episode is not known');
            if (incident.ruleEpisodeCloseHash) {
                if (incident.ruleEpisodeCloseHash !== payloadHash)
                    throw new common_1.ConflictException('Canonical rule episode close conflicts');
                return this.ruleEpisodeAck(input, 'close', incident.id, true);
            }
            const closedAt = Date.parse(input.closedAt);
            if (incident.status !== 'active' || closedAt < incident.lastSeenAt || closedAt < incident.firstSeenAt) {
                throw new common_1.ConflictException('Canonical rule episode close time or state is invalid');
            }
            await this.incidentModel.updateOne({ _id: incident._id, status: 'active' }, {
                $set: { status: 'closed', closedAt, closeReason: input.reason, ruleEpisodeCloseHash: payloadHash,
                    ...(input.sourceEventId ? { ruleEpisodeCloseSourceEventId: input.sourceEventId } : {}) },
            }, { session }).exec();
            return this.ruleEpisodeAck(input, 'close', incident.id, false);
        });
    }
    async create(dto, tenantId, canonical) {
        if (canonical) {
            this.requireRuleEpisodePersistence();
            const committed = await this.alertModel.findOne({ tenantId, id: dto.id }).lean().exec();
            if (committed)
                return this.replayRuleEpisodeDetection(committed, canonical);
        }
        const payload = { ...(dto.payload ?? {}) };
        if (dto.snapshotUrl && !payload.snapshotUrl) {
            payload.snapshotUrl = dto.snapshotUrl;
        }
        if (dto.watchlistPersonId) {
            payload.watchlistPersonId ??= dto.watchlistPersonId;
        }
        const normalizedCameraId = (0, normalize_1.normalizeId)(dto.cameraId) ?? dto.cameraId;
        const normalizedAgentId = (0, normalize_1.normalizeId)(dto.agentId) ?? dto.agentId;
        const normalizedSiteId = this.toOptionalString(dto.siteId);
        const normalizedZoneId = (0, normalize_1.normalizeId)(dto.zoneId) ??
            (0, normalize_1.normalizeId)(payload.zoneId);
        const normalizedFloorId = (0, normalize_1.normalizeId)(dto.floorId) ??
            (0, normalize_1.normalizeId)(payload.floorId);
        if (normalizedZoneId) {
            payload.zoneId = normalizedZoneId;
        }
        if (normalizedFloorId) {
            payload.floorId = normalizedFloorId;
        }
        const normalizedWatchlistId = resolveWatchlistPersonIdFromPayload(payload) ??
            stringField(dto.watchlistPersonId) ??
            ((0, normalize_1.normalizeId)(dto.type) === 'watchlist_match' || payload.watchlistHit === true || payload.watchlist_match === true
                ? resolveWatchlistProjectionPersonIdFromPayload(payload)
                : undefined);
        if (normalizedWatchlistId) {
            payload.watchlistPersonId = normalizedWatchlistId;
        }
        let normalizedType = (0, normalize_1.normalizeId)(dto.type) ?? dto.type;
        if (!normalizedWatchlistId && (normalizedType === 'watchlist_match' ||
            payload.watchlistHit === true || payload.watchlist_match === true)) {
            return this.suppressAlert({ tenantId, alertId: dto.id, type: normalizedType,
                cameraId: normalizedCameraId, reason: 'watchlist_person_not_found_or_wrong_tenant' });
        }
        const aiRuleAlertTypeKey = (0, normalize_1.normalizeId)(objectField(payload.aiRule)?.alertTypeKey);
        const requestedAlertTypeKey = (0, normalize_1.normalizeId)(dto.alertTypeKey);
        if (aiRuleAlertTypeKey &&
            requestedAlertTypeKey &&
            aiRuleAlertTypeKey !== requestedAlertTypeKey) {
            throw new common_1.BadRequestException('Alert type does not match the saved AI rule mapping');
        }
        const mappedAlertTypeKey = requestedAlertTypeKey ?? aiRuleAlertTypeKey;
        if (mappedAlertTypeKey && normalizedType !== mappedAlertTypeKey) {
            throw new common_1.BadRequestException('Alert type does not match the saved AI rule mapping');
        }
        const normalizedDto = {
            ...dto,
            cameraId: normalizedCameraId,
            agentId: normalizedAgentId,
            siteId: normalizedSiteId,
            zoneId: normalizedZoneId ?? dto.zoneId,
            floorId: normalizedFloorId ?? dto.floorId,
        };
        const cameraLookup = await this.resolveAlertCameraDoc(tenantId, normalizedDto, payload, Boolean(canonical));
        const cameraDoc = cameraLookup?.camera;
        if (!cameraDoc) {
            throw new common_1.BadRequestException(`Camera "${dto.cameraId}" is not registered`);
        }
        const resolvedCameraId = (0, normalize_1.normalizeId)(this.toOptionalString(cameraDoc.id)) ?? normalizedCameraId;
        const resolvedDto = {
            ...normalizedDto,
            cameraId: resolvedCameraId,
        };
        const context = this.buildContext(resolvedDto, payload, cameraDoc);
        const trustedTopologyCamera = cameraLookup?.source === 'topology';
        const cameraAgentId = (0, normalize_1.normalizeId)(cameraDoc.agentId);
        const cameraSiteId = this.toOptionalString(cameraDoc.siteId);
        if (normalizedAgentId &&
            cameraAgentId &&
            normalizedAgentId !== cameraAgentId) {
            throw new common_1.BadRequestException(`Alert agentId "${dto.agentId}" does not match camera`);
        }
        if (normalizedSiteId && cameraSiteId && normalizedSiteId !== cameraSiteId) {
            throw new common_1.BadRequestException(`Alert siteId "${dto.siteId}" does not match camera`);
        }
        const agentLookupId = normalizedAgentId ?? cameraAgentId;
        const agentDoc = agentLookupId
            ? await this.agentModel.findOne({ id: agentLookupId, tenantId }).lean()
            : null;
        if (normalizedAgentId && !agentDoc && !trustedTopologyCamera) {
            throw new common_1.BadRequestException(`Agent "${dto.agentId}" is not registered`);
        }
        const resolvedZoneId = normalizedZoneId ?? (0, normalize_1.normalizeId)(cameraDoc.zoneId);
        const zoneDoc = resolvedZoneId
            ? await this.zoneModel.findOne({ id: resolvedZoneId, tenantId }).lean()
            : null;
        if (normalizedZoneId && !zoneDoc && !trustedTopologyCamera) {
            throw new common_1.BadRequestException(`Zone "${dto.zoneId}" is not registered`);
        }
        const cameraZoneId = (0, normalize_1.normalizeId)(cameraDoc.zoneId);
        if (normalizedZoneId && cameraZoneId && normalizedZoneId !== cameraZoneId) {
            throw new common_1.BadRequestException(`Zone "${dto.zoneId}" does not match camera`);
        }
        if (zoneDoc && cameraAgentId) {
            const zoneFloorId = (0, normalize_1.normalizeId)(zoneDoc.floorId);
            if (zoneFloorId && zoneFloorId !== cameraAgentId) {
                throw new common_1.BadRequestException(`Zone "${resolvedZoneId}" does not match camera floor`);
            }
        }
        if (normalizedFloorId) {
            const cameraFloorLabel = (0, normalize_1.normalizeId)(cameraDoc.floorLabel);
            const matchesAgent = cameraAgentId && normalizedFloorId === cameraAgentId;
            const matchesLabel = cameraFloorLabel && normalizedFloorId === cameraFloorLabel;
            const matchesAgentDoc = agentDoc?.id && normalizedFloorId === (0, normalize_1.normalizeId)(agentDoc.id);
            if (!matchesAgent && !matchesLabel && !matchesAgentDoc) {
                throw new common_1.BadRequestException(`Alert floorId "${dto.floorId}" does not match camera`);
            }
            if (zoneDoc) {
                const zoneFloorId = (0, normalize_1.normalizeId)(zoneDoc.floorId);
                if (zoneFloorId && normalizedFloorId !== zoneFloorId) {
                    throw new common_1.BadRequestException(`Alert floorId "${dto.floorId}" does not match zone`);
                }
            }
        }
        if (normalizedSiteId && agentDoc?.siteId) {
            const agentSiteId = this.toOptionalString(agentDoc.siteId);
            if (agentSiteId && normalizedSiteId !== agentSiteId) {
                throw new common_1.BadRequestException(`Alert siteId "${dto.siteId}" does not match agent`);
            }
        }
        const watchlistPolicy = normalizedWatchlistId
            ? await this.resolveWatchlistPolicy({
                tenantId,
                personId: normalizedWatchlistId,
                context,
                payload,
                ts: dto.ts,
            })
            : null;
        if (watchlistPolicy?.person) {
            const reason = await this.watchlistMatchSuppressionReason({
                tenantId, personId: watchlistPolicy.person.id, alertId: dto.id,
                cameraId: resolvedCameraId, ts: dto.ts, payload,
            });
            if (reason)
                return this.suppressAlert({
                    tenantId, alertId: dto.id, type: normalizedType,
                    cameraId: resolvedCameraId, reason,
                });
        }
        if (watchlistPolicy?.suppressed) {
            return this.suppressAlert({
                tenantId,
                alertId: dto.id,
                type: normalizedType,
                cameraId: resolvedCameraId,
                reason: watchlistPolicy.reason,
            });
        }
        if (watchlistPolicy?.alertTypeKey) {
            normalizedType =
                (0, normalize_1.normalizeId)(watchlistPolicy.alertTypeKey) ??
                    watchlistPolicy.alertTypeKey;
        }
        const cameraName = dto['cameraName']?.toString() ||
            cameraDoc.name ||
            dto.cameraId;
        const floorName = payload?.['floorName']?.toString() ||
            agentDoc?.name ||
            cameraDoc.floorLabel ||
            normalizedFloorId ||
            cameraDoc.agentId;
        const zoneName = payload?.['zoneName']?.toString() ||
            zoneDoc?.name ||
            cameraDoc.zoneLabel ||
            resolvedZoneId;
        let alertType = await this.resolveAlertType(tenantId, normalizedType, context);
        if (!alertType) {
            if (normalizedWatchlistId && BUILT_IN_ALERT_TYPES.has(normalizedType)) {
                return this.suppressAlert({
                    tenantId,
                    alertId: dto.id,
                    type: normalizedType,
                    cameraId: resolvedCameraId,
                    reason: 'watchlist_alert_type_scope_miss_or_disabled',
                });
            }
            throw new common_1.BadRequestException(`Alert type "${dto.type}" is not configured`);
        }
        const globalWatchlistPolicy = normalizedWatchlistId ? alertType : null;
        if (normalizedWatchlistId &&
            !watchlistPolicy?.alertTypeKey &&
            alertType.alertTypeKey &&
            alertType.alertTypeKey !== normalizedType) {
            normalizedType =
                (0, normalize_1.normalizeId)(alertType.alertTypeKey) ?? alertType.alertTypeKey;
            const targetAlertType = await this.resolveAlertType(tenantId, normalizedType, context);
            if (!targetAlertType) {
                throw new common_1.BadRequestException(`Alert type "${normalizedType}" is not configured`);
            }
            alertType = targetAlertType;
        }
        if (normalizedWatchlistId &&
            globalWatchlistPolicy?.schedule &&
            !this.isScheduleActive(globalWatchlistPolicy.schedule, dto.ts)) {
            return this.suppressAlert({
                tenantId,
                alertId: dto.id,
                type: normalizedType,
                cameraId: resolvedCameraId,
                reason: 'watchlist_global_policy_schedule_inactive',
            });
        }
        const alertTags = this.resolveAlertTags({
            type: normalizedType,
            payload,
            taxonomyTags: alertType.alertTags,
            policyTags: [
                ...(globalWatchlistPolicy?.alertTags ?? []),
                ...(watchlistPolicy?.alertTags ?? []),
            ],
            personTags: watchlistPolicy?.person?.tags,
        });
        if (alertTags.length) {
            payload.alertTags = alertTags;
        }
        const notifications = watchlistPolicy?.notifications ??
            globalWatchlistPolicy?.notifications ??
            alertType.notifications;
        const severity = canonical?.severityOverride ?? this.alertTypes.resolveSeverity(alertType.thresholds, watchlistPolicy?.severity ??
            (normalizedWatchlistId
                ? globalWatchlistPolicy?.defaultSeverity
                : undefined) ??
            (mappedAlertTypeKey ? undefined : dto.severity), payload, alertType.defaultSeverity);
        const inlineSnapshot = payload
            ?.snapshotUrl;
        if (inlineSnapshot?.startsWith('data:')) {
            const bucket = process.env.GCS_ALERTS_BUCKET;
            if (bucket && this.storage.isEnabled()) {
                try {
                    const { url } = await this.storage.uploadDataUrl(bucket, `tenants/${tenantId}/alerts/${dto.id ?? (0, node_crypto_1.randomUUID)()}`, inlineSnapshot);
                    payload.snapshotUrl = url;
                }
                catch (error) {
                    this.logger.warn(`Failed to upload alert snapshot to GCS: ${(0, alerts_log_safety_1.errorMessage)(error)}`);
                }
            }
        }
        const category = alertType.category;
        const watchlistPersonId = resolveWatchlistPersonIdFromPayload(payload);
        const dedupeKey = this.buildDedupeKey({
            tenantId,
            explicitId: dto.id,
            cameraId: resolvedCameraId,
            ts: dto.ts,
            type: normalizedType,
            payload,
        });
        let existing = (await this.alertModel
            .findOne({ tenantId, dedupeKey })
            .lean()
            .exec());
        if (existing) {
            if (canonical)
                return this.replayRuleEpisodeDetection(existing, canonical);
            existing = await this.fillMissingAlertMedia(existing, dto, tenantId, resolvedCameraId, normalizedSiteId ?? context.siteId, normalizedType);
            const existingId = existing.id ?? existing._id?.toString?.();
            let existingIncident;
            if (existingId) {
                existingIncident = await this.linkAlertToIncident(existing, existingId, toPlainPayload(existing.payload));
                await this.handleAlert({
                    tenantId,
                    ...this.withIncidentSummary(await this.toAlertEvent(existing, existingId, toPlainPayload(existing.payload)), existingIncident),
                }, {
                    notify: existingIncident?.shouldNotify ?? true,
                });
            }
            await this.ensureAlertWorkflowEvents(existing);
            return mappedAlertTypeKey
                ? {
                    id: existingId,
                    type: existing.type,
                    category: existing.category,
                    severity: existing.severity,
                    ...(existingIncident?.id
                        ? { incidentId: existingIncident.id }
                        : {}),
                }
                : {
                    id: existingId,
                    ...(existingIncident?.id
                        ? { incidentId: existingIncident.id }
                        : {}),
                };
        }
        let doc = new this.alertModel({
            ...dto,
            tenantId,
            dedupeKey,
            ...context,
            cameraId: resolvedCameraId,
            agentId: normalizedAgentId ?? context.agentId,
            siteId: normalizedSiteId ?? context.siteId,
            zoneId: normalizedZoneId ?? context.zoneId,
            floorId: normalizedFloorId ?? context.floorId,
            cameraName,
            floorName,
            zoneName,
            id: dto.id ?? undefined,
            type: normalizedType,
            severity,
            category,
            payload,
            alertTags,
            snapshotUrl: dto.snapshotUrl ?? payload.snapshotUrl,
            snapshotBucket: dto.snapshotBucket ?? payload.snapshotBucket,
            snapshotObjectKey: dto.snapshotObjectKey ?? payload.snapshotObjectKey,
            watchlistPersonId,
            alertRecordingUrl: dto.alertRecordingUrl ?? payload.alertRecordingUrl,
            alertRecordingBucket: dto.alertRecordingBucket ??
                payload?.['alertRecordingBucket'],
            alertRecordingObjectKey: dto.alertRecordingObjectKey ??
                payload?.['alertRecordingObjectKey'],
            notifications,
            ruleEpisodeOperation: canonical?.operation,
            ruleEpisodePayloadHash: canonical?.payloadHash,
            ruleEpisodeSourceEventId: canonical?.sourceEventId,
        });
        const date = new Date(dto.ts);
        const dayUtc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
        const alertId = dto.id ?? doc._id?.toString?.() ?? `alert-${(0, node_crypto_1.randomUUID)()}`;
        let incident;
        const persistAlertFacts = () => this.withMongoTransaction(async (session) => {
            if (session && this.incidentChanges)
                await this.incidentChanges.beginNewHistoryInSession(tenantId, session);
            await doc.save(session ? { session } : undefined);
            await this.alertModel.db.collection('alerts_daily').updateOne({ tenantId, cameraId: resolvedCameraId, day: dayUtc }, {
                $setOnInsert: {
                    tenantId,
                    cameraId: resolvedCameraId,
                    day: dayUtc,
                },
                $inc: {
                    total: 1,
                    [`byType.${normalizedType}`]: 1,
                    [`byCategory.${category}`]: 1,
                },
            }, { upsert: true, ...(session ? { session } : {}) });
            return this.linkAlertToIncident(doc, alertId, payload, { canonical, suppressNotifications: canonical?.operation === 'observe' }, session);
        });
        try {
            incident = await persistAlertFacts();
        }
        catch (error) {
            const maybeMongo = error;
            if (maybeMongo?.code === 11000) {
                let duplicate = (await this.alertModel
                    .findOne({ tenantId, dedupeKey })
                    .lean()
                    .exec());
                if (!duplicate) {
                    doc = new this.alertModel(doc.toObject());
                    incident = await persistAlertFacts();
                }
                else {
                    if (canonical)
                        return this.replayRuleEpisodeDetection(duplicate, canonical);
                    duplicate = await this.fillMissingAlertMedia(duplicate, dto, tenantId, resolvedCameraId, normalizedSiteId ?? context.siteId, normalizedType);
                    const duplicateId = duplicate.id ?? duplicate._id?.toString?.() ?? alertId;
                    let duplicateIncident;
                    if (duplicateId) {
                        duplicateIncident = await this.linkAlertToIncident(duplicate, duplicateId, toPlainPayload(duplicate.payload));
                        await this.handleAlert({
                            tenantId,
                            ...this.withIncidentSummary(await this.toAlertEvent(duplicate, duplicateId, toPlainPayload(duplicate.payload)), duplicateIncident),
                        }, { notify: duplicateIncident?.shouldNotify ?? true });
                        await this.ensureAlertWorkflowEvents(duplicate, duplicateId);
                    }
                    return mappedAlertTypeKey
                        ? {
                            id: duplicateId,
                            type: duplicate.type,
                            category: duplicate.category,
                            severity: duplicate.severity,
                            ...(duplicateIncident?.id
                                ? { incidentId: duplicateIncident.id }
                                : {}),
                        }
                        : {
                            id: duplicateId,
                            ...(duplicateIncident?.id
                                ? { incidentId: duplicateIncident.id }
                                : {}),
                        };
                }
            }
            if (maybeMongo?.code !== 11000)
                throw error;
        }
        const event = this.withIncidentSummary(await this.toAlertEvent(doc, alertId, payload), incident);
        await this.ensureAlertWorkflowEvents(doc, alertId);
        await this.handleAlert({
            tenantId,
            ...event,
        }, {
            notify: canonical?.operation === 'observe' ? false : incident?.shouldNotify ?? true,
        });
        return mappedAlertTypeKey
            ? {
                id: alertId,
                type: normalizedType,
                category,
                severity,
                ...(incident?.id ? { incidentId: incident.id } : {}),
            }
            : { id: alertId, ...(incident?.id ? { incidentId: incident.id } : {}) };
    }
    async replayRuleEpisodeDetection(alert, canonical) {
        if (alert.ruleEpisodeOperation !== canonical.operation || alert.ruleEpisodePayloadHash !== canonical.payloadHash) {
            throw new common_1.ConflictException('Canonical rule episode operation conflicts');
        }
        const incident = await this.incidentModel.findOne({ tenantId: alert.tenantId,
            id: alert.incidentId, ruleId: canonical.ruleId, episodeId: canonical.episodeId,
            lifecycle: 'rule_episode' }).lean().exec();
        if (!incident)
            throw new common_1.ServiceUnavailableException('Canonical rule episode receipt is unavailable');
        await this.ensureAlertWorkflowEvents(alert, alert.id);
        if (canonical.operation === 'open') {
            await this.handleAlert({ tenantId: alert.tenantId,
                ...await this.toAlertEvent(alert, alert.id, toPlainPayload(alert.payload)) }, { notify: incident.status === 'active' && alert.incidentNotification === true });
        }
        return { id: alert.id, type: alert.type, category: alert.category, severity: alert.severity,
            incidentId: incident.id, duplicate: true };
    }
    async toAlertEvent(alert, alertId, payload) {
        const signedSnapshotUrl = await this.resolveSnapshotUrl(alert).catch((error) => {
            this.logger.warn(`Failed to resolve snapshot for alert ${alertId}: ${(0, alerts_log_safety_1.errorMessage)(error)}`);
            return undefined;
        });
        const alertRecordingUrl = await this.resolveAlertRecordingUrl(alert).catch((error) => {
            this.logger.warn(`Failed to resolve recording for alert ${alertId}: ${(0, alerts_log_safety_1.errorMessage)(error)}`);
            return undefined;
        });
        const snapshotUrl = signedSnapshotUrl || payload.snapshotUrl;
        const locale = typeof payload.locale === 'string' ? payload.locale : undefined;
        const preferredLanguage = typeof payload.preferredLanguage === 'string'
            ? payload.preferredLanguage
            : undefined;
        const language = typeof payload.language === 'string' ? payload.language : undefined;
        const user = payload.user && typeof payload.user === 'object'
            ? payload.user
            : undefined;
        const tenant = payload.tenant && typeof payload.tenant === 'object'
            ? payload.tenant
            : undefined;
        return {
            id: alertId,
            deviceId: alert.cameraId,
            type: alert.type,
            category: alert.category,
            severity: alert.severity,
            level: severityToLevel(alert.severity),
            message: truncatePayload(payload, {
                locale,
                preferredLanguage,
                language,
                user,
                tenant,
            }),
            locale,
            preferredLanguage,
            language,
            user,
            tenant,
            payload: {
                ...payload,
                snapshotUrl,
                alertRecordingUrl,
                cameraName: alert.cameraName,
                zoneName: alert.zoneName,
                floorName: alert.floorName,
            },
            snapshotUrl,
            watchlistPersonId: alert.watchlistPersonId,
            alertTags: alert.alertTags,
            notifications: alert.notifications,
            createdAt: new Date(alert.ts).toISOString(),
        };
    }
    withIncidentSummary(event, incident) {
        if (!incident)
            return event;
        return {
            ...event,
            message: incident.summary,
            payload: {
                ...(event.payload ?? {}),
                incidentId: incident.id,
                incidentStatus: incident.status,
                incidentSeverity: incident.severity,
                incidentSummary: incident.summary,
                incidentFirstSeenAt: incident.firstSeenAt,
                incidentLastSeenAt: incident.lastSeenAt,
                incidentDetectionCount: incident.detectionCount,
                incidentNotificationEventId: incident.notificationEventId,
            },
        };
    }
    async linkAlertToIncident(alert, alertId, payload, options = {}, session) {
        const model = this.incidentModel;
        if (!model) {
            if (process.env.NODE_ENV === 'production') {
                throw new Error('Alerts incident model is required for journal writes');
            }
            return undefined;
        }
        if (!session &&
            (this.mongoTransactionConnection() ||
                process.env.NODE_ENV === 'production')) {
            try {
                return await this.withMongoTransaction((transaction) => this.linkAlertToIncident(alert, alertId, payload, options, transaction));
            }
            catch (error) {
                if (error?.code !== 11000)
                    throw error;
                return this.linkAlertToIncident(alert, alertId, payload, options);
            }
        }
        const eventTs = Number(alert.ts);
        if (!Number.isFinite(eventTs)) {
            if (process.env.NODE_ENV === 'production') {
                throw new Error('Alert event time is required for incident journal writes');
            }
            return undefined;
        }
        const now = Date.now();
        const identity = (0, incident_grouping_1.buildIncidentIdentity)({
            tenantId: alert.tenantId,
            siteId: alert.siteId,
            cameraId: alert.cameraId,
            type: alert.type,
            zoneId: alert.zoneId,
            payload,
            watchlistPersonId: alert.watchlistPersonId,
        });
        if (options.canonical) {
            identity.ruleId = options.canonical.ruleId;
            identity.activeMatchKey = `rule-episode:${(0, rule_episode_dto_1.ruleEpisodeHash)([alert.tenantId, identity.ruleId, options.canonical.episodeId])}`;
        }
        const summary = (0, incident_grouping_1.readableAlertSummary)(payload, alert.type);
        const severityRank = (0, incident_grouping_1.incidentSeverityRank)(alert.severity);
        const hasImage = Boolean(alert.snapshotUrl ||
            alert.snapshotObjectKey ||
            payload.snapshotUrl ||
            payload.snapshotObjectKey);
        const window = options.canonical ? {
            tenantId: alert.tenantId, ruleId: options.canonical.ruleId,
            episodeId: options.canonical.episodeId, lifecycle: 'rule_episode',
        } : {
            tenantId: alert.tenantId,
            activeMatchKey: identity.activeMatchKey,
            lastSeenAt: {
                $gte: eventTs - INCIDENT_QUIET_PERIOD_MS,
                $lte: eventTs + INCIDENT_QUIET_PERIOD_MS,
            },
        };
        await this.closeStaleIncidents(alert.tenantId, now, session);
        const linkedEventQuery = model.findOne({
            tenantId: alert.tenantId,
            sourceEventIds: alertId,
        });
        if (session)
            linkedEventQuery.session(session);
        const linkedEvent = await linkedEventQuery.lean().exec();
        if (linkedEvent) {
            const shouldNotify = !options.suppressNotifications &&
                linkedEvent.status === 'active' &&
                linkedEvent.lastNotificationEventId === alertId;
            await this.storeAlertIncidentLink(alert, alertId, linkedEvent.id, shouldNotify, session);
            return {
                id: linkedEvent.id,
                status: linkedEvent.status,
                severity: linkedEvent.severity,
                summary: linkedEvent.summary ?? summary,
                firstSeenAt: linkedEvent.firstSeenAt,
                lastSeenAt: linkedEvent.lastSeenAt,
                detectionCount: linkedEvent.detectionCount,
                notificationEventId: linkedEvent.lastNotificationEventId,
                shouldNotify,
            };
        }
        const existingQuery = model.findOne(window);
        if (session)
            existingQuery.session(session);
        const existing = await existingQuery
            .sort({ lastSeenAt: -1, _id: -1 })
            .lean()
            .exec();
        if (existing) {
            if (options.canonical && existing.status !== 'active') {
                throw new common_1.ConflictException('Canonical rule episode is already closed');
            }
            if (existing.sourceEventIds?.includes(alertId)) {
                const shouldNotify = !options.suppressNotifications &&
                    existing.status === 'active' &&
                    existing.lastNotificationEventId === alertId;
                await this.storeAlertIncidentLink(alert, alertId, existing.id, shouldNotify, session);
                return {
                    id: existing.id,
                    status: existing.status,
                    severity: existing.severity,
                    summary: existing.summary ?? summary,
                    firstSeenAt: existing.firstSeenAt,
                    lastSeenAt: existing.lastSeenAt,
                    detectionCount: existing.detectionCount,
                    notificationEventId: existing.lastNotificationEventId,
                    shouldNotify,
                };
            }
            const nextLastSeenAt = {
                $max: [{ $ifNull: ['$lastSeenAt', eventTs] }, eventTs],
            };
            const isActive = options.canonical ? true : {
                $gte: [nextLastSeenAt, now - INCIDENT_QUIET_PERIOD_MS],
            };
            const shouldNotify = !options.suppressNotifications
                ? {
                    $and: [
                        isActive,
                        {
                            $or: [
                                { $ne: ['$status', 'active'] },
                                {
                                    $eq: [
                                        { $ifNull: ['$lastNotificationEventId', null] },
                                        null,
                                    ],
                                },
                                {
                                    $gt: [severityRank, { $ifNull: ['$severityRank', 0] }],
                                },
                            ],
                        },
                    ],
                }
                : false;
            const sourceEventIds = {
                $setUnion: [
                    { $ifNull: ['$sourceEventIds', []] },
                    [{ $literal: alertId }],
                ],
            };
            const latestEvent = {
                $gte: [eventTs, { $ifNull: ['$latestEventAt', 0] }],
            };
            const latestImage = {
                $and: [
                    { $literal: hasImage },
                    { $gte: [eventTs, { $ifNull: ['$latestImageAt', 0] }] },
                ],
            };
            const updated = await model
                .findOneAndUpdate({ _id: existing._id, sourceEventIds: { $ne: alertId } }, [
                {
                    $set: {
                        sourceEventIds,
                        detectionCount: { $size: sourceEventIds },
                        firstSeenAt: {
                            $min: [{ $ifNull: ['$firstSeenAt', eventTs] }, eventTs],
                        },
                        lastSeenAt: nextLastSeenAt,
                        severity: {
                            $cond: [
                                { $gt: [severityRank, { $ifNull: ['$severityRank', 0] }] },
                                { $literal: alert.severity },
                                '$severity',
                            ],
                        },
                        severityRank: {
                            $max: [{ $ifNull: ['$severityRank', 0] }, severityRank],
                        },
                        status: { $cond: [isActive, 'active', 'closed'] },
                        closedAt: {
                            $cond: [
                                isActive,
                                '$$REMOVE',
                                { $add: [nextLastSeenAt, INCIDENT_QUIET_PERIOD_MS] },
                            ],
                        },
                        latestEventId: {
                            $cond: [latestEvent, { $literal: alertId }, '$latestEventId'],
                        },
                        latestEventAt: {
                            $max: [{ $ifNull: ['$latestEventAt', 0] }, eventTs],
                        },
                        latestImageEventId: {
                            $cond: [
                                latestImage,
                                { $literal: alertId },
                                '$latestImageEventId',
                            ],
                        },
                        latestImageAt: {
                            $cond: [latestImage, eventTs, '$latestImageAt'],
                        },
                        ruleName: {
                            $ifNull: [
                                '$ruleName',
                                { $literal: identity.ruleName ?? null },
                            ],
                        },
                        summary: { $ifNull: ['$summary', { $literal: summary }] },
                        alertTags: {
                            $setUnion: [
                                { $ifNull: ['$alertTags', []] },
                                { $literal: alert.alertTags ?? [] },
                            ],
                        },
                        lastNotificationEventId: {
                            $cond: [
                                shouldNotify,
                                { $literal: alertId },
                                '$lastNotificationEventId',
                            ],
                        },
                    },
                },
            ], { new: true, ...(session ? { session } : {}) })
                .lean()
                .exec();
            if (updated) {
                const notificationTriggered = updated.lastNotificationEventId === alertId;
                await this.storeAlertIncidentLink(alert, alertId, updated.id, notificationTriggered, session);
                return {
                    id: updated.id,
                    status: updated.status,
                    severity: updated.severity,
                    summary: updated.summary ?? summary,
                    firstSeenAt: updated.firstSeenAt,
                    lastSeenAt: updated.lastSeenAt,
                    detectionCount: updated.detectionCount,
                    notificationEventId: updated.lastNotificationEventId,
                    shouldNotify: notificationTriggered,
                };
            }
            const racedQuery = model.findOne({ ...window, sourceEventIds: alertId });
            if (session)
                racedQuery.session(session);
            const raced = await racedQuery.lean().exec();
            if (raced) {
                const retryNotification = !options.suppressNotifications &&
                    raced.status === 'active' &&
                    raced.lastNotificationEventId === alertId;
                await this.storeAlertIncidentLink(alert, alertId, raced.id, retryNotification, session);
                return {
                    id: raced.id,
                    status: raced.status,
                    severity: raced.severity,
                    summary: raced.summary ?? summary,
                    firstSeenAt: raced.firstSeenAt,
                    lastSeenAt: raced.lastSeenAt,
                    detectionCount: raced.detectionCount,
                    notificationEventId: raced.lastNotificationEventId,
                    shouldNotify: retryNotification,
                };
            }
        }
        if (options.canonical?.operation === 'observe') {
            throw new common_1.NotFoundException('Canonical rule episode is not known');
        }
        const active = Boolean(options.canonical) || eventTs >= now - INCIDENT_QUIET_PERIOD_MS;
        const incident = new model({
            id: (0, node_crypto_1.randomUUID)(),
            tenantId: alert.tenantId,
            activeMatchKey: identity.activeMatchKey,
            status: active ? 'active' : 'closed',
            severity: alert.severity,
            severityRank,
            type: alert.type,
            category: alert.category,
            siteId: alert.siteId,
            cameraId: alert.cameraId,
            cameraName: alert.cameraName,
            floorId: alert.floorId,
            floorName: alert.floorName,
            zoneId: identity.zoneId ?? alert.zoneId,
            zoneName: alert.zoneName,
            ruleId: identity.ruleId,
            ...(options.canonical ? { lifecycle: 'rule_episode', episodeId: options.canonical.episodeId,
                ruleEpisodeOpenHash: options.canonical.payloadHash } : {}),
            ruleVersion: identity.ruleVersion,
            ruleName: identity.ruleName,
            subjectId: identity.subjectId,
            firstSeenAt: eventTs,
            lastSeenAt: eventTs,
            detectionCount: 1,
            summary,
            alertTags: alert.alertTags ?? [],
            latestEventId: alertId,
            latestEventAt: eventTs,
            ...(hasImage
                ? { latestImageEventId: alertId, latestImageAt: eventTs }
                : {}),
            sourceEventIds: [alertId],
            ...(active && !options.suppressNotifications
                ? { lastNotificationEventId: alertId }
                : {}),
            ...(!active ? { closedAt: eventTs + INCIDENT_QUIET_PERIOD_MS } : {}),
        });
        try {
            await incident.save(session ? { session } : undefined);
            await this.storeAlertIncidentLink(alert, alertId, incident.id, active && !options.suppressNotifications, session);
            return {
                id: incident.id,
                status: incident.status,
                severity: incident.severity,
                summary,
                firstSeenAt: incident.firstSeenAt,
                lastSeenAt: incident.lastSeenAt,
                detectionCount: incident.detectionCount,
                notificationEventId: incident.lastNotificationEventId,
                shouldNotify: active && !options.suppressNotifications,
            };
        }
        catch (error) {
            const mongoError = error;
            if (mongoError?.code !== 11000 || session)
                throw error;
            return this.linkAlertToIncident(alert, alertId, payload, options);
        }
    }
    async storeAlertIncidentLink(alert, alertId, incidentId, incidentNotification, session) {
        if (!session && process.env.NODE_ENV === 'production') {
            throw new Error('Incident journal writes require a Mongo transaction');
        }
        const previousIncidentId = typeof alert.incidentId === 'string' && alert.incidentId.trim()
            ? alert.incidentId.trim()
            : undefined;
        let incidentJournalRevision = alert.incidentJournalRevision;
        if (this.incidentJournal) {
            const result = session
                ? await this.incidentJournal.appendInSession({
                    tenantId: alert.tenantId,
                    sourceEventId: alertId,
                    incidentId,
                    occurredAt: Number(alert.ts),
                    cameraId: alert.cameraId,
                    siteId: alert.siteId,
                    floorId: alert.floorId,
                    floorName: alert.floorName,
                    zoneId: alert.zoneId,
                    zoneName: alert.zoneName,
                    type: alert.type,
                    category: alert.category,
                    severity: alert.severity,
                }, session)
                : await this.incidentJournal.append({
                    tenantId: alert.tenantId,
                    sourceEventId: alertId,
                    incidentId,
                    occurredAt: Number(alert.ts),
                    cameraId: alert.cameraId,
                    siteId: alert.siteId,
                    floorId: alert.floorId,
                    floorName: alert.floorName,
                    zoneId: alert.zoneId,
                    zoneName: alert.zoneName,
                    type: alert.type,
                    category: alert.category,
                    severity: alert.severity,
                });
            incidentJournalRevision = result.event.revision;
        }
        else if (process.env.NODE_ENV === 'production') {
            throw new Error('Alerts incident journal is required');
        }
        if (previousIncidentId !== incidentId) {
            if (session && this.incidentChanges) {
                await this.incidentChanges.appendInSession({
                    tenantId: alert.tenantId,
                    sourceEventId: alertId,
                    operation: previousIncidentId ? 'reassign' : 'create',
                    before: previousIncidentId
                        ? (0, alerts_incident_changes_service_1.alertIncidentDetectionFacts)(alert, alertId, previousIncidentId)
                        : null,
                    after: (0, alerts_incident_changes_service_1.alertIncidentDetectionFacts)(alert, alertId, incidentId),
                }, session);
            }
            else if (process.env.NODE_ENV === 'production') {
                throw new Error('Alerts incident change journal and Mongo transaction are required');
            }
        }
        const filter = { tenantId: alert.tenantId, dedupeKey: alert.dedupeKey };
        const update = {
            $set: {
                incidentId,
                incidentNotification,
                ...(incidentJournalRevision !== undefined
                    ? { incidentJournalRevision }
                    : {}),
            },
        };
        const query = session
            ? this.alertModel.updateOne(filter, update, { session })
            : this.alertModel.updateOne(filter, update);
        await query.exec();
    }
    async closeStaleIncidents(tenantId, now, session) {
        if (!this.incidentModel)
            return;
        const filter = {
            tenantId,
            status: 'active',
            lifecycle: { $ne: 'rule_episode' },
            lastSeenAt: { $lt: now - INCIDENT_QUIET_PERIOD_MS },
        };
        const update = { $set: { status: 'closed', closedAt: now } };
        const query = session
            ? this.incidentModel.updateMany(filter, update, { session })
            : this.incidentModel.updateMany(filter, update);
        await query.exec();
    }
    async resolveAlertType(tenantId, normalizedType, context) {
        const resolved = await this.alertTypes.resolve(tenantId, normalizedType, context);
        if (resolved || !BUILT_IN_ALERT_TYPES.has(normalizedType)) {
            return resolved;
        }
        await this.alertTypes.loadDefaults(tenantId, 'all');
        return this.alertTypes.resolve(tenantId, normalizedType, context);
    }
    async resolveWatchlistPolicy(input) {
        const person = await this.watchlistEvents.getPerson(input.tenantId, input.personId);
        if (!person) {
            return {
                suppressed: true,
                reason: 'watchlist_person_not_found_or_wrong_tenant',
            };
        }
        if (person.enabled === false) {
            return { suppressed: true, reason: 'watchlist_person_disabled' };
        }
        const policy = person.alertPolicy;
        if (!policy) {
            return { person };
        }
        if (policy.enabled === false) {
            return { suppressed: true, reason: 'watchlist_person_policy_disabled' };
        }
        if (policy.scope && !this.scopeMatches(policy.scope, input.context)) {
            return {
                suppressed: true,
                reason: 'watchlist_person_policy_scope_miss',
            };
        }
        if (policy.schedule && !this.isScheduleActive(policy.schedule, input.ts)) {
            return {
                suppressed: true,
                reason: 'watchlist_person_policy_schedule_inactive',
            };
        }
        return {
            person,
            alertTypeKey: policy.alertTypeKey,
            severity: policy.severity,
            alertTags: policy.alertTags,
            notifications: policy.notifications,
        };
    }
    async watchlistMatchSuppressionReason(input) {
        const payload = input.payload;
        const suppliedThreshold = finiteNumber(payload.watchlistThresholdApplied);
        const suppliedSource = watchlistThresholdSource(payload.watchlistThresholdSource);
        let decision = 'indeterminate';
        try {
            const ownerThreshold = await this.watchlistEvents.resolveMatchThreshold(input.tenantId, input.personId);
            decision = (0, watchlist_match_projection_event_1.resolveAlertWatchlistMatchDecision)({
                alertId: input.alertId ?? 'watchlist-admission',
                watchlistPersonId: input.personId,
                cameraResourceId: input.cameraId,
                occurredAt: new Date(input.ts).toISOString(),
                matchScore: normalizedWatchlistMatchScore(payload.similarity ?? payload.score),
                eventThreshold: ownerThreshold.resolved
                    ? finiteNumber(ownerThreshold.thresholdApplied)
                    : undefined,
                eventThresholdSource: ownerThreshold.thresholdSource,
                evidenceState: 'none',
            }).decision;
            if (suppliedThreshold === undefined || suppliedSource === 'unknown') {
                payload.watchlistThresholdApplied = ownerThreshold.resolved
                    ? ownerThreshold.thresholdApplied
                    : null;
                payload.watchlistThresholdSource = ownerThreshold.resolved
                    ? ownerThreshold.thresholdSource
                    : 'unknown';
                if (ownerThreshold.profileRevision !== undefined) {
                    payload.profileRevision = ownerThreshold.profileRevision;
                }
                if (!ownerThreshold.resolved) {
                    payload.watchlistReconciliationReason = ownerThreshold.reasonCode;
                }
            }
        }
        catch (error) {
            this.logger.warn(`Watchlist threshold lookup failed for person ${input.personId} in tenant "${input.tenantId}"; suppressing the alert with an unresolved threshold: ${(0, alerts_log_safety_1.errorMessage)(error)}`);
            payload.watchlistThresholdApplied = null;
            payload.watchlistThresholdSource = 'unknown';
            payload.watchlistReconciliationReason =
                'watchlist_historical_threshold_unavailable';
        }
        return decision === 'matched' ? undefined : `watchlist_match_${decision}`;
    }
    suppressAlert(input) {
        this.logger.warn(`Suppressed alert tenant=${input.tenantId} type=${input.type} camera=${input.cameraId} reason=${input.reason ?? 'unknown'}`);
        return {
            id: input.alertId,
            suppressed: true,
            reason: input.reason ?? 'suppressed_by_policy',
        };
    }
    scopeMatches(scope, ctx) {
        const matches = (list, value) => !list?.length || (value !== undefined && list.includes(value));
        return (matches(scope.cameraIds, ctx.cameraId) &&
            matches(scope.zoneIds, ctx.zoneId) &&
            matches(scope.floorIds, ctx.floorId) &&
            matches(scope.agentIds, ctx.agentId) &&
            matches(scope.siteIds, ctx.siteId));
    }
    isScheduleActive(schedule, timestamp) {
        const windows = schedule.windows ?? [];
        if (!windows.length) {
            return true;
        }
        const timezone = schedule.timezone?.trim() || 'UTC';
        const local = this.localWeekdayAndMinute(timestamp, timezone);
        return windows.some((window) => {
            if (window.days?.length && !window.days.includes(local.day)) {
                return false;
            }
            const start = this.parseMinuteOfDay(window.start);
            const end = this.parseMinuteOfDay(window.end);
            if (start === null || end === null) {
                return false;
            }
            if (start <= end) {
                return local.minute >= start && local.minute <= end;
            }
            return local.minute >= start || local.minute <= end;
        });
    }
    localWeekdayAndMinute(timestamp, timezone) {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        }).formatToParts(new Date(timestamp));
        const weekday = parts.find((part) => part.type === 'weekday')?.value ?? 'Sun';
        const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
        const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
        const dayMap = {
            Sun: 0,
            Mon: 1,
            Tue: 2,
            Wed: 3,
            Thu: 4,
            Fri: 5,
            Sat: 6,
        };
        return {
            day: dayMap[weekday] ?? 0,
            minute: hour * 60 + minute,
        };
    }
    parseMinuteOfDay(value) {
        const match = value?.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
        if (!match) {
            return null;
        }
        return Number(match[1]) * 60 + Number(match[2]);
    }
    resolveAlertTags(input) {
        const tags = this.sanitizeTags([
            ...(input.taxonomyTags ?? []),
            ...(input.policyTags ?? []),
            ...(input.personTags ?? []),
            ...this.sanitizeTags(input.payload.alertTags),
        ]);
        if (input.payload.watchlistPersonId) {
            tags.push('Watchlist');
        }
        const lpr = input.payload.lpr;
        const policyMode = typeof lpr?.policyMode === 'string' ? lpr.policyMode : undefined;
        if (input.type === 'lpr_monitored_vehicle' || policyMode === 'monitor') {
            tags.push('Monitored vehicle');
        }
        if (input.type === 'lpr_restricted_vehicle' || policyMode === 'restrict') {
            tags.push('Restricted vehicle');
        }
        if (input.type === 'lpr_authority_flagged') {
            tags.push('Authority flagged');
        }
        return this.sanitizeTags(tags);
    }
    sanitizeTags(value) {
        const raw = Array.isArray(value)
            ? value
            : typeof value === 'string'
                ? value.split(/[;,]/)
                : [];
        return Array.from(new Set(raw
            .map((tag) => (typeof tag === 'string' ? tag.trim() : ''))
            .filter((tag) => tag.length > 0)
            .map((tag) => tag.slice(0, 48)))).slice(0, 12);
    }
    async list(query, tenantId) {
        if (query.view === 'incidents') {
            return this.listIncidents(query, tenantId);
        }
        const filter = { tenantId };
        const andClauses = [];
        if (query.alertId?.trim()) {
            const alertId = query.alertId.trim();
            andClauses.push({
                $or: [
                    { id: alertId },
                    ...((0, mongoose_2.isValidObjectId)(alertId)
                        ? [{ _id: new mongoose_2.Types.ObjectId(alertId) }]
                        : []),
                ],
            });
        }
        if (query.from !== undefined || query.to !== undefined) {
            const tsFilter = {};
            if (query.from !== undefined)
                tsFilter.$gte = query.from;
            if (query.to !== undefined)
                tsFilter.$lte = query.to;
            filter.ts = tsFilter;
        }
        const cameraFilter = (0, normalize_1.normalizeId)(query.cameraId);
        if (cameraFilter && cameraFilter !== 'all') {
            filter.cameraId = cameraFilter;
        }
        else if (Array.isArray(query.cameraIds)) {
            const normalizedCameraIds = query.cameraIds
                .map((cameraId) => (0, normalize_1.normalizeId)(cameraId) ?? cameraId)
                .filter((cameraId) => Boolean(cameraId));
            if (normalizedCameraIds.length > 0) {
                filter.cameraId = { $in: normalizedCameraIds };
            }
            else {
                filter.cameraId = { $in: [] };
            }
        }
        const siteId = this.toOptionalString(query.siteId);
        if (siteId && siteId !== 'all')
            filter.siteId = siteId;
        const typeList = normalizedFilterList(query.type);
        if (typeList.length > 0) {
            filter.type = typeList.length === 1 ? typeList[0] : { $in: typeList };
        }
        const severityList = normalizedFilterList(query.severity);
        if (severityList.length > 0) {
            filter.severity =
                severityList.length === 1 ? severityList[0] : { $in: severityList };
        }
        const statusList = normalizedFilterList(query.status);
        if (statusList.length > 0) {
            filter.status =
                statusList.length === 1 ? statusList[0] : { $in: statusList };
        }
        const categoryList = normalizedFilterList(query.category);
        if (categoryList.length > 0) {
            filter.category =
                categoryList.length === 1 ? categoryList[0] : { $in: categoryList };
        }
        const floorFilter = (0, normalize_1.normalizeId)(query.floorId);
        if (floorFilter && floorFilter !== 'all') {
            filter.floorId = floorFilter;
        }
        const zoneFilter = (0, normalize_1.normalizeId)(query.zoneId);
        if (zoneFilter && zoneFilter !== 'all') {
            filter.zoneId = zoneFilter;
        }
        const tagFilter = typeof query.tag === 'string' ? query.tag.trim() : '';
        if (tagFilter && tagFilter.toLowerCase() !== 'all') {
            andClauses.push({
                $or: [{ alertTags: tagFilter }, { 'payload.alertTags': tagFilter }],
            });
        }
        if (query.query) {
            const q = query.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const regex = new RegExp(q, 'i');
            andClauses.push({
                $or: [
                    { 'payload.summary': regex },
                    { 'payload.message': regex },
                    { 'payload.description': regex },
                    { 'payload.text': regex },
                    { type: regex },
                    { cameraName: regex },
                    { cameraId: regex },
                    { alertTags: regex },
                ],
            });
        }
        if (andClauses.length > 0) {
            filter.$and = andClauses;
        }
        const total = await this.alertModel.countDocuments(filter);
        const direction = query.order === 'occurredAt_asc' ? 1 : -1;
        const data = await this.alertModel
            .find(filter)
            .sort({ ts: direction, _id: direction })
            .skip((query.page - 1) * query.limit)
            .limit(query.limit)
            .lean();
        const items = await Promise.all(data.map(async (alert) => ({
            id: alert.id ?? alert._id?.toString?.(),
            tenantId: alert.tenantId,
            cameraId: alert.cameraId,
            cameraName: alert.cameraName ?? alert.cameraId,
            siteId: alert.siteId,
            agentId: alert.agentId,
            floorId: alert.floorId,
            floorName: alert.floorName,
            zoneId: alert.zoneId,
            zoneName: alert.zoneName,
            ts: alert.ts,
            type: alert.type,
            category: alert.category,
            severity: alert.severity,
            status: alert.status,
            acknowledgement: alert.acknowledgement,
            payloadShort: truncatePayload(alert.payload, alert),
            alertTags: this.sanitizeTags(alert.alertTags ??
                alert.payload
                    ?.alertTags),
            snapshotUrl: this.resolveListMediaPath(alert, 'snapshot'),
            alertRecordingUrl: this.resolveListMediaPath(alert, 'alertRecording'),
            watchlistPersonId: alert.watchlistPersonId ??
                alert.payload
                    ?.watchlistPersonId,
            payload: alert.payload ?? {},
        })));
        return {
            data: items,
            meta: {
                page: query.page,
                limit: query.limit,
                total,
            },
        };
    }
    async listIncidents(query, tenantId) {
        const model = this.incidentModel;
        if (!model)
            return {
                data: [],
                meta: { page: query.page, limit: query.limit, total: 0 },
            };
        const now = Date.now();
        await this.closeStaleIncidents(tenantId, now);
        const filter = { tenantId };
        const cameraId = (0, normalize_1.normalizeId)(query.cameraId);
        if (cameraId && cameraId !== 'all') {
            filter.cameraId = cameraId;
        }
        else if (Array.isArray(query.cameraIds)) {
            const cameraIds = query.cameraIds
                .map((value) => (0, normalize_1.normalizeId)(value) ?? value)
                .filter((value) => Boolean(value));
            filter.cameraId = { $in: cameraIds };
        }
        const siteId = this.toOptionalString(query.siteId);
        if (siteId && siteId !== 'all')
            filter.siteId = siteId;
        const severity = normalizedFilterList(query.severity);
        if (severity.length)
            filter.severity = severity.length === 1 ? severity[0] : { $in: severity };
        const types = normalizedFilterList(query.type);
        if (types.length)
            filter.type = types.length === 1 ? types[0] : { $in: types };
        const categories = normalizedFilterList(query.category);
        if (categories.length) {
            filter.category =
                categories.length === 1 ? categories[0] : { $in: categories };
        }
        const statuses = normalizedFilterList(query.status);
        if (statuses.some((value) => value === 'active' || value === 'closed')) {
            const valid = statuses.filter((value) => value === 'active' || value === 'closed');
            filter.status = valid.length === 1 ? valid[0] : { $in: valid };
        }
        const floorId = (0, normalize_1.normalizeId)(query.floorId);
        if (floorId && floorId !== 'all')
            filter.floorId = floorId;
        const zoneId = (0, normalize_1.normalizeId)(query.zoneId);
        if (zoneId && zoneId !== 'all')
            filter.zoneId = zoneId;
        const tag = query.tag?.trim();
        if (tag && tag.toLowerCase() !== 'all')
            filter.alertTags = tag;
        if (query.timeBasis === 'detection_event_time' &&
            (query.from !== undefined || query.to !== undefined)) {
            const eventRange = {};
            if (query.from !== undefined)
                eventRange.$gte = query.from;
            if (query.to !== undefined)
                eventRange.$lt = query.to;
            const eventMatch = {
                tenantId,
                ts: eventRange,
                incidentId: { $type: 'string', $ne: '' },
            };
            if (siteId && siteId !== 'all')
                eventMatch.siteId = siteId;
            if (filter.cameraId)
                eventMatch.cameraId = filter.cameraId;
            const incidentIds = await this.alertModel
                .distinct('incidentId', eventMatch)
                .exec();
            filter.id = { $in: incidentIds };
        }
        else if (query.from !== undefined || query.to !== undefined) {
            const range = {};
            if (query.from !== undefined)
                range.$gte = query.from;
            if (query.to !== undefined)
                range.$lte = query.to;
            filter.lastSeenAt = range;
        }
        const search = query.query?.trim();
        if (search) {
            const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const matcher = new RegExp(escaped, 'i');
            filter.$or = [
                { summary: matcher },
                { ruleName: matcher },
                { ruleId: matcher },
                { cameraName: matcher },
                { cameraId: matcher },
                { zoneName: matcher },
            ];
        }
        const page = Math.max(1, Math.trunc(query.page || 1));
        const limit = Math.max(1, Math.min(200, Math.trunc(query.limit || 50)));
        const [total, data] = await Promise.all([
            model.countDocuments(filter).exec(),
            model
                .find(filter)
                .sort({ lastSeenAt: -1, _id: -1 })
                .skip((page - 1) * limit)
                .limit(limit)
                .lean()
                .exec(),
        ]);
        const incidentIds = data.map((incident) => incident.id).filter(Boolean);
        const latestRows = incidentIds.length
            ? await this.alertModel
                .aggregate([
                { $match: { tenantId, incidentId: { $in: incidentIds } } },
                { $sort: { ts: -1, _id: -1 } },
                { $group: { _id: '$incidentId', alert: { $first: '$$ROOT' } } },
            ])
                .exec()
            : [];
        const latestByIncident = new Map(latestRows.map((row) => [row._id, row.alert]));
        const imageEventIds = data
            .map((incident) => incident.latestImageEventId)
            .filter((value) => Boolean(value));
        const imageObjectIds = imageEventIds
            .filter((value) => mongoose_2.Types.ObjectId.isValid(value))
            .map((value) => new mongoose_2.Types.ObjectId(value));
        const imageRows = imageEventIds.length
            ? await this.alertModel
                .find({
                tenantId,
                $or: [
                    { id: { $in: imageEventIds } },
                    ...(imageObjectIds.length
                        ? [{ _id: { $in: imageObjectIds } }]
                        : []),
                ],
            })
                .lean()
                .exec()
            : [];
        const imageById = new Map(imageRows.map((alert) => [alert.id ?? alert._id?.toString?.(), alert]));
        return {
            data: data.map((incident) => {
                const latestAlert = latestByIncident.get(incident.id);
                const latestImage = incident.latestImageEventId
                    ? imageById.get(incident.latestImageEventId)
                    : undefined;
                const latestAlertId = latestAlert?.id ??
                    latestAlert?._id?.toString?.() ??
                    incident.latestEventId;
                const imageUrl = latestImage
                    ? this.resolveListMediaPath(latestImage, 'snapshot')
                    : undefined;
                return {
                    id: latestAlertId ?? incident.id,
                    incidentId: incident.id,
                    incidentStatus: incident.status,
                    tenantId: incident.tenantId,
                    cameraId: incident.cameraId,
                    cameraName: incident.cameraName ?? incident.cameraId,
                    siteId: incident.siteId,
                    floorId: incident.floorId,
                    floorName: incident.floorName,
                    zoneId: incident.zoneId,
                    zoneName: incident.zoneName,
                    ts: incident.lastSeenAt,
                    firstSeenAt: incident.firstSeenAt,
                    lastSeenAt: incident.lastSeenAt,
                    type: incident.type,
                    category: incident.category,
                    severity: incident.severity,
                    status: incident.status,
                    ruleId: incident.ruleId,
                    ruleVersion: incident.ruleVersion,
                    ruleName: incident.ruleName,
                    subjectId: incident.subjectId,
                    detectionCount: incident.detectionCount,
                    summary: incident.summary ??
                        (0, incident_grouping_1.readableAlertSummary)(latestAlert?.payload, incident.type),
                    sourceEventIds: incident.sourceEventIds ?? [],
                    notificationEventId: incident.lastNotificationEventId,
                    latestImage: imageUrl
                        ? {
                            sourceEventId: incident.latestImageEventId,
                            capturedAt: incident.latestImageAt,
                            url: imageUrl,
                        }
                        : null,
                    payloadShort: incident.summary ??
                        truncatePayload(latestAlert?.payload, latestAlert),
                    snapshotUrl: imageUrl,
                    alertRecordingUrl: latestAlert
                        ? this.resolveListMediaPath(latestAlert, 'alertRecording')
                        : undefined,
                    watchlistPersonId: latestAlert?.watchlistPersonId,
                    alertTags: incident.alertTags ?? latestAlert?.alertTags ?? [],
                    payload: this.sanitizeRealtimeMediaPayload(toPlainPayload(latestAlert?.payload), latestAlertId ?? incident.id),
                };
            }),
            meta: { page, limit, total },
        };
    }
    async getIncidentDetail(id, tenantId, allowedCameraIds) {
        const model = this.incidentModel;
        if (!model)
            throw new common_1.NotFoundException('Incident not found');
        await this.closeStaleIncidents(tenantId, Date.now());
        const incident = await model.findOne({ tenantId, id }).lean().exec();
        if (!incident)
            throw new common_1.NotFoundException('Incident not found');
        this.ensureCameraAllowed(incident.cameraId, allowedCameraIds);
        const sourceEventIds = incident.sourceEventIds ?? [];
        const sourceObjectIds = sourceEventIds
            .filter((eventId) => mongoose_2.Types.ObjectId.isValid(eventId))
            .map((eventId) => new mongoose_2.Types.ObjectId(eventId));
        const events = await this.alertModel
            .find({
            tenantId,
            $or: [
                { incidentId: id },
                { id: { $in: sourceEventIds } },
                ...(sourceObjectIds.length
                    ? [{ _id: { $in: sourceObjectIds } }]
                    : []),
            ],
        })
            .sort({ ts: 1, _id: 1 })
            .lean()
            .exec();
        return {
            id: incident.id,
            tenantId: incident.tenantId,
            status: incident.status,
            severity: incident.severity,
            type: incident.type,
            category: incident.category,
            ruleId: incident.ruleId,
            ruleVersion: incident.ruleVersion,
            ruleName: incident.ruleName,
            siteId: incident.siteId,
            cameraId: incident.cameraId,
            cameraName: incident.cameraName ?? incident.cameraId,
            floorId: incident.floorId,
            floorName: incident.floorName,
            zoneId: incident.zoneId,
            zoneName: incident.zoneName,
            subjectId: incident.subjectId,
            firstSeenAt: incident.firstSeenAt,
            lastSeenAt: incident.lastSeenAt,
            detectionCount: incident.detectionCount,
            summary: incident.summary,
            sourceEventIds: incident.sourceEventIds ?? [],
            notificationEventId: incident.lastNotificationEventId,
            sourceEvents: await Promise.all(events.map(async (alert) => {
                const eventId = alert.id ?? alert._id?.toString?.() ?? '';
                return {
                    id: eventId,
                    ts: alert.ts,
                    type: alert.type,
                    severity: alert.severity,
                    summary: truncatePayload(alert.payload, alert),
                    snapshotUrl: this.resolveListMediaPath(alert, 'snapshot'),
                    alertRecordingUrl: this.resolveListMediaPath(alert, 'alertRecording'),
                    payload: this.sanitizeRealtimeMediaPayload(toPlainPayload(alert.payload), eventId),
                };
            })),
        };
    }
    async backfillIncidentReadModel(tenantId, options = {}) {
        const scopedTenantId = tenantId.trim();
        if (!scopedTenantId)
            throw new Error('A tenant ID is required');
        const batchSize = Math.max(1, Math.min(1000, Math.trunc(options.batchSize ?? 250)));
        const needsJournalRepairFilter = {
            tenantId: scopedTenantId,
            $or: [
                { incidentId: { $exists: false } },
                { incidentId: null },
                { incidentJournalRevision: { $exists: false } },
                { incidentJournalRevision: null },
            ],
        };
        const total = await this.alertModel
            .countDocuments({ tenantId: scopedTenantId })
            .exec();
        const pending = await this.alertModel
            .countDocuments(needsJournalRepairFilter)
            .exec();
        if (pending > total) {
            throw new Error('Alert count changed during incident backfill preflight');
        }
        const linked = total - pending;
        if (options.dryRun !== false) {
            return {
                tenantId: scopedTenantId,
                dryRun: true,
                total,
                linked,
                pending,
                processed: 0,
            };
        }
        let processed = 0;
        for (;;) {
            const batch = await this.alertModel
                .find(needsJournalRepairFilter)
                .sort({ ts: 1, _id: 1 })
                .limit(batchSize)
                .lean()
                .exec();
            if (!batch.length)
                break;
            for (const alert of batch) {
                const eventId = (typeof alert.id === 'string' && alert.id.trim()) ||
                    alert._id?.toString?.();
                if (!eventId)
                    throw new Error('An alert has no source event ID');
                const alertEntity = alert;
                if (typeof alert.incidentId === 'string' && alert.incidentId.trim()) {
                    if (alert.incidentJournalRevision === undefined ||
                        alert.incidentJournalRevision === null) {
                        const incidentId = alert.incidentId;
                        await this.withMongoTransaction((session) => this.storeAlertIncidentLink(alertEntity, eventId, incidentId, Boolean(alert.incidentNotification), session));
                    }
                }
                else {
                    const incident = await this.linkAlertToIncident(alertEntity, eventId, toPlainPayload(alert.payload), { suppressNotifications: true });
                    if (!incident) {
                        throw new Error(`Could not backfill alert ${eventId}`);
                    }
                }
                processed += 1;
            }
        }
        const remaining = await this.alertModel
            .countDocuments(needsJournalRepairFilter)
            .exec();
        return {
            tenantId: scopedTenantId,
            dryRun: false,
            total,
            linked,
            pending,
            processed,
            remaining,
        };
    }
    async incidentCountsByCamera(tenantId, cameraDays) {
        const model = this.incidentModel;
        const asOf = Date.now();
        if (!model || !cameraDays.length) {
            return { counts: [], asOf, quietPeriodMs: INCIDENT_QUIET_PERIOD_MS };
        }
        await this.closeStaleIncidents(tenantId, asOf);
        const dayStartByCamera = new Map(cameraDays.map(({ cameraId, dayStart }) => [cameraId, dayStart]));
        const rows = await model
            .find({
            tenantId,
            cameraId: { $in: [...dayStartByCamera.keys()] },
            status: 'active',
            $or: [{ lifecycle: 'rule_episode' }, { lastSeenAt: { $gte: asOf - INCIDENT_QUIET_PERIOD_MS } }],
        })
            .select({ cameraId: 1, lastSeenAt: 1 })
            .lean()
            .exec();
        const countsByCamera = new Map([...dayStartByCamera.keys()].map((cameraId) => [cameraId, 0]));
        for (const incident of rows) {
            const dayStart = dayStartByCamera.get(incident.cameraId);
            if (dayStart !== undefined && incident.lastSeenAt >= dayStart) {
                countsByCamera.set(incident.cameraId, (countsByCamera.get(incident.cameraId) ?? 0) + 1);
            }
        }
        return {
            counts: [...countsByCamera].map(([cameraId, count]) => ({
                cameraId,
                count,
            })),
            asOf,
            quietPeriodMs: INCIDENT_QUIET_PERIOD_MS,
        };
    }
    async getAlertDetail(id, tenantId, allowedCameraIds) {
        const alert = await this.findAlert(id, tenantId);
        this.ensureCameraAllowed(alert.cameraId, allowedCameraIds);
        const alertId = alert.id ?? alert._id?.toString?.() ?? id;
        return {
            id: alertId,
            tenantId: alert.tenantId,
            cameraId: alert.cameraId,
            cameraName: alert.cameraName ?? alert.cameraId,
            siteId: alert.siteId,
            agentId: alert.agentId,
            floorId: alert.floorId,
            floorName: alert.floorName,
            zoneId: alert.zoneId,
            zoneName: alert.zoneName,
            ts: alert.ts,
            type: alert.type,
            category: alert.category,
            severity: alert.severity,
            status: alert.status,
            acknowledgement: alert.acknowledgement,
            payloadShort: truncatePayload(alert.payload, alert),
            alertTags: this.sanitizeTags(alert.alertTags ??
                alert.payload
                    ?.alertTags),
            snapshotUrl: this.resolveListMediaPath(alert, 'snapshot'),
            alertRecordingUrl: this.resolveListMediaPath(alert, 'alertRecording'),
            watchlistPersonId: alert.watchlistPersonId ??
                alert.payload
                    ?.watchlistPersonId,
            payload: this.sanitizeRealtimeMediaPayload(alert.payload ?? {}, alertId),
        };
    }
    async acknowledgeAlert(id, tenantId, allowedCameraIds, input) {
        const current = await this.findAlert(id, tenantId);
        this.ensureCameraAllowed(current.cameraId, allowedCameraIds);
        if (current.status === 'ack') {
            return this.acknowledgementReceipt(current, id, input.idempotencyKey, input.actorId);
        }
        if (current.status !== 'new') {
            throw new common_1.ConflictException(`Alert ${id} cannot be acknowledged from status ${current.status}`);
        }
        const acknowledgement = {
            ...input,
            acknowledgedAt: new Date(),
            cameraId: current.cameraId,
        };
        const updated = await this.alertModel
            .findOneAndUpdate({
            ...this.alertIdentityFilter(id, tenantId),
            cameraId: current.cameraId,
            status: 'new',
        }, {
            $set: {
                status: 'ack',
                acknowledgement,
            },
        }, { new: true, lean: true })
            .exec();
        if (updated) {
            return this.acknowledgementReceipt(updated, id, input.idempotencyKey, input.actorId);
        }
        const raced = await this.findAlert(id, tenantId);
        this.ensureCameraAllowed(raced.cameraId, allowedCameraIds);
        if (raced.status === 'ack') {
            return this.acknowledgementReceipt(raced, id, input.idempotencyKey, input.actorId);
        }
        throw new common_1.ConflictException(`Alert ${id} acknowledgement was not stored`);
    }
    async getMediaMetadata(id, tenantId, kind, allowedCameraIds) {
        const normalizedTenantId = tenantId?.trim();
        if (!normalizedTenantId) {
            throw new common_1.BadRequestException('tenantId is required');
        }
        const alert = await this.findAlert(id, normalizedTenantId);
        this.ensureCameraAllowed(alert.cameraId, allowedCameraIds);
        const payloadObj = alert.payload;
        const media = kind === 'alertRecording'
            ? this.resolveAlertRecordingObject(alert, payloadObj)
            : this.resolveAlertSnapshotObject(alert, payloadObj);
        if (!this.isAllowedListMediaBucket(media.bucket)) {
            throw new common_1.NotFoundException('alert media not found');
        }
        const objectKey = this.resolveTenantScopedStorageKey(normalizedTenantId, media.bucket, media.rawKey, kind === 'alertRecording' ? 'alert recording' : 'snapshot', alert.id ?? id);
        if (!objectKey) {
            throw new common_1.BadRequestException('alert media object key is outside tenant scope');
        }
        return {
            id: alert.id ?? alert._id?.toString?.() ?? id,
            tenantId: normalizedTenantId,
            cameraId: alert.cameraId,
            bucket: media.bucket,
            objectKey,
            contentType: this.inferMediaContentType(objectKey, kind),
            fileName: this.fileNameFromObjectKey(objectKey, kind === 'alertRecording'
                ? `${id}-alert-recording.mp4`
                : `${id}-snapshot.jpg`),
        };
    }
    async incidentAnalytics(params) {
        if (!params.tenantId?.trim() ||
            !Array.isArray(params.cameraIds) ||
            !Number.isFinite(params.from) ||
            !Number.isFinite(params.to) ||
            params.from > params.to) {
            throw new common_1.BadRequestException('tenantId, cameraIds and a valid from/to range are required');
        }
        const now = Date.now();
        const cameraIds = params.cameraIds
            .map(normalize_1.normalizeId)
            .filter((id) => Boolean(id));
        const cameraId = (0, normalize_1.normalizeId)(params.cameraId);
        const match = {
            tenantId: params.tenantId,
            cameraId: {
                $in: cameraId && cameraId !== 'all'
                    ? cameraIds.filter((id) => id === cameraId)
                    : cameraIds,
            },
            ts: { $gte: params.from, $lt: params.to },
            incidentId: { $type: 'string', $ne: '' },
        };
        for (const key of ['siteId', 'floorId', 'agentId', 'zoneId']) {
            const value = key === 'siteId'
                ? this.toOptionalString(params[key])
                : (0, normalize_1.normalizeId)(params[key]);
            if (value && value !== 'all')
                match[key] = value;
        }
        for (const key of ['ruleIntent', 'ruleId', 'geometryId']) {
            const value = params[key]?.trim();
            if (value && value !== 'all')
                match[`payload.aiRule.${key === 'ruleIntent' ? 'intent' : key}`] =
                    value;
        }
        const version = params.calibrationVersion?.trim();
        if (version && version !== 'all') {
            const numericVersion = Number(version);
            match['payload.aiRule.calibrationVersion'] = {
                $in: Number.isFinite(numericVersion)
                    ? [version, numericVersion]
                    : [version],
            };
        }
        const types = normalizedFilterList(params.type);
        if (types.length)
            match.type = { $in: types };
        const severities = normalizedFilterList(params.severity);
        const breakdown = (field) => [
            {
                $group: {
                    _id: { $ifNull: [`$${field}Id`, 'unknown'] },
                    [`${field}Name`]: { $first: `$${field}Name` },
                    count: { $sum: 1 },
                },
            },
            { $sort: { count: -1, _id: 1 } },
            {
                $project: {
                    _id: 0,
                    id: '$_id',
                    name: `$${field}Name`,
                    count: 1,
                },
            },
        ];
        const metadataFields = [
            'firstSeenAt',
            'lastSeenAt',
            'cameraName',
            'floorId',
            'floorName',
            'zoneId',
            'zoneName',
            'category',
            'ruleId',
            'ruleName',
            'type',
            'severity',
            'summary',
        ];
        const incidentLookup = [
            {
                $lookup: {
                    from: 'alert_incidents',
                    let: { incidentId: '$incidentId', cameraId: '$cameraId' },
                    pipeline: [
                        {
                            $match: {
                                tenantId: params.tenantId,
                                $expr: {
                                    $and: [
                                        { $eq: ['$id', '$$incidentId'] },
                                        { $eq: ['$cameraId', '$$cameraId'] },
                                    ],
                                },
                            },
                        },
                        {
                            $project: {
                                _id: 0,
                                id: 1,
                                status: 1,
                                lifecycle: 1,
                                ...Object.fromEntries(metadataFields.map((key) => [key, 1])),
                            },
                        },
                        { $limit: 1 },
                    ],
                    as: 'incident',
                },
            },
            { $unwind: { path: '$incident', preserveNullAndEmptyArrays: true } },
        ];
        const incidentGroupingStages = () => [
            { $sort: { ts: -1, _id: -1 } },
            {
                $group: {
                    _id: '$incidentId',
                    cameraId: { $first: '$cameraId' },
                    detectionCountInRange: { $sum: 1 },
                    latestDetectionAt: { $max: '$ts' },
                    latestAlert: { $first: '$$ROOT' },
                    incident: { $first: '$incident' },
                },
            },
            {
                $project: {
                    _id: 0,
                    id: '$_id',
                    cameraId: 1,
                    detectionCountInRange: 1,
                    latestDetectionAt: 1,
                    ts: '$latestAlert.ts',
                    ruleIntent: '$latestAlert.payload.aiRule.intent',
                    geometryId: '$latestAlert.payload.aiRule.geometryId',
                    calibrationVersion: '$latestAlert.payload.aiRule.calibrationVersion',
                    criteriaHash: '$latestAlert.payload.aiRule.criteriaHash',
                    queueDepth: '$latestAlert.payload.aiRule.metrics.queueDepth',
                    directReading: '$latestAlert.payload.aiRule.metrics.occupancy',
                    subjectCount: '$latestAlert.payload.aiRule.metrics.subjectCount',
                    ...Object.fromEntries(metadataFields
                        .filter((key) => key !== 'category' && key !== 'type')
                        .map((key) => [key, `$incident.${key}`])),
                    category: {
                        $ifNull: ['$incident.category', '$latestAlert.category'],
                    },
                    type: { $ifNull: ['$incident.type', '$latestAlert.type'] },
                    status: {
                        $cond: [
                            {
                                $and: [
                                    { $eq: ['$incident.status', 'active'] },
                                    {
                                        $or: [
                                            { $eq: ['$incident.lifecycle', 'rule_episode'] },
                                            { $gte: ['$incident.lastSeenAt', now - INCIDENT_QUIET_PERIOD_MS] },
                                        ],
                                    },
                                ],
                            },
                            'active',
                            'closed',
                        ],
                    },
                    metadataPresent: {
                        $ne: [{ $ifNull: ['$incident.id', null] }, null],
                    },
                },
            },
        ];
        const incidentAggregation = (...stages) => [
            ...incidentGroupingStages(),
            ...stages,
        ];
        const categoryBreakdown = (field) => [
            {
                $group: {
                    _id: {
                        id: { $ifNull: [`$${field}Id`, 'unknown'] },
                        category: { $ifNull: ['$category', 'unknown'] },
                    },
                    name: { $first: `$${field}Name` },
                    count: { $sum: 1 },
                },
            },
            { $sort: { count: -1, '_id.id': 1, '_id.category': 1 } },
            {
                $project: {
                    _id: 0,
                    [`${field}Id`]: '$_id.id',
                    [`${field}Name`]: '$name',
                    category: '$_id.category',
                    count: 1,
                },
            },
        ];
        const facet = {
            totals: incidentAggregation({
                $group: {
                    _id: null,
                    total: { $sum: 1 },
                    detectionTotal: { $sum: '$detectionCountInRange' },
                    newTotal: {
                        $sum: {
                            $cond: [
                                {
                                    $and: [
                                        '$metadataPresent',
                                        { $gte: ['$firstSeenAt', params.from] },
                                        { $lt: ['$firstSeenAt', params.to] },
                                    ],
                                },
                                1,
                                0,
                            ],
                        },
                    },
                    ongoingTotal: {
                        $sum: {
                            $cond: [
                                {
                                    $and: [
                                        '$metadataPresent',
                                        { $lt: ['$firstSeenAt', params.from] },
                                    ],
                                },
                                1,
                                0,
                            ],
                        },
                    },
                    openTotal: {
                        $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] },
                    },
                    missingMetadataTotal: {
                        $sum: { $cond: ['$metadataPresent', 0, 1] },
                    },
                },
            }),
            byFloor: incidentAggregation(...breakdown('floor')),
            byZone: incidentAggregation(...breakdown('zone')),
            byFloorCategory: incidentAggregation(...categoryBreakdown('floor')),
            byZoneCategory: incidentAggregation(...categoryBreakdown('zone')),
            byCamera: incidentAggregation(...breakdown('camera')),
            byRule: incidentAggregation(...breakdown('rule')),
            byCategory: incidentAggregation({
                $group: {
                    _id: { $ifNull: ['$category', 'unknown'] },
                    count: { $sum: 1 },
                },
            }, { $sort: { count: -1, _id: 1 } }, { $project: { _id: 0, category: '$_id', count: 1 } }),
            byType: incidentAggregation({
                $group: {
                    _id: { $ifNull: ['$type', 'unknown'] },
                    count: { $sum: 1 },
                },
            }, { $sort: { count: -1, _id: 1 } }, { $project: { _id: 0, type: '$_id', count: 1 } }),
            items: incidentAggregation({ $sort: { latestDetectionAt: -1, id: 1 } }, { $limit: 50 }, { $project: { metadataPresent: 0 } }),
        };
        if (params.includeBuckets) {
            for (const [key, unit, duration] of [
                ['hourly', 'hour', 3_600_000],
                ['daily', 'day', 86_400_000],
            ]) {
                facet[key] = [
                    {
                        $group: {
                            _id: {
                                bucket: {
                                    $dateTrunc: {
                                        date: { $toDate: '$ts' },
                                        unit,
                                        timezone: 'UTC',
                                    },
                                },
                                incidentId: '$incidentId',
                            },
                            detections: { $sum: 1 },
                        },
                    },
                    {
                        $group: {
                            _id: '$_id.bucket',
                            incidentCount: { $sum: 1 },
                            detectionCount: { $sum: '$detections' },
                        },
                    },
                    { $sort: { _id: 1 } },
                    {
                        $project: {
                            _id: 0,
                            from: { $toLong: '$_id' },
                            to: { $add: [{ $toLong: '$_id' }, duration] },
                            incidentCount: 1,
                            detectionCount: 1,
                        },
                    },
                ];
            }
        }
        const aggregationPipeline = [
            { $match: match },
            ...incidentLookup,
            {
                $facet: {
                    ...Object.fromEntries(Object.entries(facet).map(([key, stages]) => [
                        key,
                        severities.length
                            ? [{ $match: { 'incident.severity': { $in: severities } } }, ...stages]
                            : stages,
                    ])),
                    missingMetadata: [
                        { $match: { 'incident.id': { $exists: false } } },
                        { $limit: 1 },
                        { $project: { _id: 0, missing: { $literal: true } } },
                    ],
                },
            },
        ];
        const [aggregation = {}] = await this.alertModel.aggregate(aggregationPipeline);
        const totals = aggregation.totals?.[0];
        return {
            tenantId: params.tenantId,
            from: params.from,
            to: params.to,
            generatedAt: new Date(now).toISOString(),
            metric: 'grouped_incidents',
            timeBasis: 'detection_event_time',
            completeness: aggregation.missingMetadata?.length || totals?.missingMetadataTotal
                ? 'partial'
                : 'complete',
            total: totals?.total ?? 0,
            detectionTotal: totals?.detectionTotal ?? 0,
            newTotal: totals?.newTotal ?? 0,
            ongoingTotal: totals?.ongoingTotal ?? 0,
            openTotal: totals?.openTotal ?? 0,
            byFloor: aggregation.byFloor ?? [],
            byZone: aggregation.byZone ?? [],
            byFloorCategory: aggregation.byFloorCategory ?? [],
            byZoneCategory: aggregation.byZoneCategory ?? [],
            byCamera: aggregation.byCamera ?? [],
            byRule: aggregation.byRule ?? [],
            byCategory: aggregation.byCategory ?? [],
            byType: aggregation.byType ?? [],
            ...(params.includeBuckets
                ? { hourly: aggregation.hourly ?? [], daily: aggregation.daily ?? [] }
                : {}),
            items: aggregation.items ?? [],
        };
    }
    async readIncidentJournalPage(tenantId, afterRevision = 0, limit = 100, throughRevision) {
        if (!this.incidentJournal) {
            throw new Error('Alerts incident journal is unavailable');
        }
        const scopedTenantId = tenantId.trim();
        const unjournaledAlertCount = afterRevision === 0
            ? await this.alertModel
                .countDocuments({
                tenantId: scopedTenantId,
                $or: [
                    { incidentJournalRevision: { $exists: false } },
                    { incidentJournalRevision: null },
                ],
            })
                .exec()
            : undefined;
        const page = await this.incidentJournal.readPage(scopedTenantId, afterRevision, limit, throughRevision);
        return {
            ...page,
            ...(unjournaledAlertCount === undefined
                ? {}
                : { baselineComplete: unjournaledAlertCount === 0 }),
        };
    }
    async stats(params) {
        const now = Date.now();
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const from = Number.isFinite(params.from)
            ? Number(params.from)
            : startOfToday.getTime();
        const to = Number.isFinite(params.to) ? Number(params.to) : now;
        const severityList = normalizedFilterList(params.severity ?? 'critical,high');
        const match = {
            tenantId: params.tenantId,
            ts: { $gte: from, $lte: to },
        };
        const siteId = this.toOptionalString(params.siteId);
        if (siteId && siteId !== 'all')
            match.siteId = siteId;
        if (Array.isArray(params.cameraIds)) {
            const normalizedCameraIds = params.cameraIds
                .map((cameraId) => (0, normalize_1.normalizeId)(cameraId) ?? cameraId)
                .filter((cameraId) => Boolean(cameraId));
            match.cameraId =
                normalizedCameraIds.length > 0
                    ? { $in: normalizedCameraIds }
                    : { $in: [] };
        }
        if (severityList.length > 0) {
            match.severity = { $in: severityList };
        }
        const statusList = normalizedFilterList(params.status);
        if (statusList.length > 0)
            match.status = { $in: statusList };
        const typeList = normalizedFilterList(params.type);
        if (typeList.length > 0)
            match.type = { $in: typeList };
        const categoryList = normalizedFilterList(params.category);
        if (categoryList.length > 0)
            match.category = { $in: categoryList };
        const normalizedFloorId = (0, normalize_1.normalizeId)(params.floorId) ?? params.floorId;
        if (normalizedFloorId)
            match.floorId = normalizedFloorId;
        const normalizedZoneId = (0, normalize_1.normalizeId)(params.zoneId) ?? params.zoneId;
        if (normalizedZoneId)
            match.zoneId = normalizedZoneId;
        const andClauses = [];
        const normalizedAgentId = (0, normalize_1.normalizeId)(params.agentId) ?? params.agentId;
        if (normalizedAgentId) {
            andClauses.push({
                $or: [{ agentId: normalizedAgentId }, { floorId: normalizedAgentId }],
            });
        }
        if (params.query) {
            const regex = new RegExp(params.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
            andClauses.push({
                $or: [
                    { 'payload.summary': regex },
                    { 'payload.message': regex },
                    { 'payload.description': regex },
                    { 'payload.text': regex },
                    { type: regex },
                    { cameraName: regex },
                    { cameraId: regex },
                    { alertTags: regex },
                ],
            });
        }
        if (andClauses.length > 0)
            match.$and = andClauses;
        const [facet = {}] = await this.alertModel.aggregate([
            { $match: match },
            {
                $facet: {
                    total: [{ $count: 'total' }],
                    byFloor: [
                        {
                            $group: {
                                _id: {
                                    floorId: { $ifNull: ['$floorId', 'unknown'] },
                                    floorName: { $ifNull: ['$floorName', '$floorId'] },
                                },
                                count: { $sum: 1 },
                            },
                        },
                        { $sort: { count: -1 } },
                    ],
                    byCategory: [
                        {
                            $group: {
                                _id: { category: { $ifNull: ['$category', 'operational'] } },
                                count: { $sum: 1 },
                            },
                        },
                        { $sort: { count: -1 } },
                    ],
                    byFloorCategory: [
                        {
                            $group: {
                                _id: {
                                    floorId: { $ifNull: ['$floorId', 'unknown'] },
                                    floorName: { $ifNull: ['$floorName', '$floorId'] },
                                    category: { $ifNull: ['$category', 'operational'] },
                                },
                                count: { $sum: 1 },
                            },
                        },
                        { $sort: { count: -1 } },
                    ],
                    byZoneCategory: [
                        {
                            $group: {
                                _id: {
                                    zoneId: { $ifNull: ['$zoneId', 'unknown'] },
                                    zoneName: { $ifNull: ['$zoneName', '$zoneId'] },
                                    category: { $ifNull: ['$category', 'operational'] },
                                },
                                count: { $sum: 1 },
                            },
                        },
                        { $sort: { count: -1 } },
                    ],
                    byType: [
                        {
                            $group: {
                                _id: { type: { $ifNull: ['$type', 'unknown'] } },
                                count: { $sum: 1 },
                            },
                        },
                        { $sort: { count: -1, '_id.type': 1 } },
                    ],
                    byStatus: [
                        {
                            $group: {
                                _id: { status: { $ifNull: ['$status', 'open'] } },
                                count: { $sum: 1 },
                            },
                        },
                        { $sort: { count: -1, '_id.status': 1 } },
                    ],
                    bySeverity: [
                        {
                            $group: {
                                _id: { severity: { $ifNull: ['$severity', 'unknown'] } },
                                count: { $sum: 1 },
                            },
                        },
                        { $sort: { count: -1, '_id.severity': 1 } },
                    ],
                },
            },
        ]);
        const totalResult = Array.isArray(facet.total) ? facet.total : [];
        const byFloor = Array.isArray(facet.byFloor) ? facet.byFloor : [];
        const byCategory = Array.isArray(facet.byCategory) ? facet.byCategory : [];
        const byFloorCategory = Array.isArray(facet.byFloorCategory)
            ? facet.byFloorCategory
            : [];
        const byZoneCategory = Array.isArray(facet.byZoneCategory)
            ? facet.byZoneCategory
            : [];
        const byType = Array.isArray(facet.byType) ? facet.byType : [];
        const byStatus = Array.isArray(facet.byStatus) ? facet.byStatus : [];
        const bySeverity = Array.isArray(facet.bySeverity) ? facet.bySeverity : [];
        return {
            tenantId: params.tenantId,
            total: totalResult[0]?.total ?? 0,
            byFloor: byFloor.map((row) => ({
                floorId: row?._id?.floorId ?? 'unknown',
                floorName: row?._id?.floorName ?? row?._id?.floorId ?? 'Unknown',
                count: row?.count ?? 0,
            })),
            byCategory: byCategory.map((row) => ({
                category: row?._id?.category ?? 'operational',
                count: row?.count ?? 0,
            })),
            byFloorCategory: byFloorCategory.map((row) => ({
                floorId: row?._id?.floorId ?? 'unknown',
                floorName: row?._id?.floorName ?? row?._id?.floorId ?? 'Unknown',
                category: row?._id?.category ?? 'operational',
                count: row?.count ?? 0,
            })),
            byZoneCategory: byZoneCategory.map((row) => ({
                zoneId: row?._id?.zoneId ?? 'unknown',
                zoneName: row?._id?.zoneName ?? row?._id?.zoneId ?? 'Unknown',
                category: row?._id?.category ?? 'operational',
                count: row?.count ?? 0,
            })),
            byType: byType.map((row) => ({
                type: row?._id?.type ?? 'unknown',
                count: row?.count ?? 0,
            })),
            byStatus: byStatus.map((row) => ({
                status: row?._id?.status ?? 'open',
                count: row?.count ?? 0,
            })),
            bySeverity: bySeverity.map((row) => ({
                severity: row?._id?.severity ?? 'unknown',
                count: row?.count ?? 0,
            })),
            from,
            to,
            severity: severityList,
            generatedAt: new Date(now).toISOString(),
            completeness: 'complete',
        };
    }
    async handleAlert(payload, options = {}) {
        const parsed = this.parseIncomingAlert(payload);
        if (!parsed) {
            this.logger.warn('Invalid alert payload received by alerts microservice');
            return { acknowledged: false, error: 'invalid payload' };
        }
        const { tenantId, event } = parsed;
        const ts = this.parseEventTs(event);
        const watchlistPayload = toPlainPayload(event.payload);
        const isWatchlist = (0, normalize_1.normalizeId)(event.type) === 'watchlist_match' ||
            watchlistPayload.watchlistHit === true || watchlistPayload.watchlist_match === true;
        const personId = stringField(event.watchlistPersonId) ??
            resolveWatchlistPersonIdFromPayload(watchlistPayload) ??
            (isWatchlist ? resolveWatchlistProjectionPersonIdFromPayload(watchlistPayload) : undefined);
        if (personId || isWatchlist) {
            const intake = { cameraId: event.deviceId, type: event.type, ts, payload: watchlistPayload };
            const camera = await this.resolveAlertCameraDoc(tenantId, intake, watchlistPayload);
            const policy = personId && camera?.camera
                ? await this.resolveWatchlistPolicy({ tenantId, personId,
                    context: this.buildContext(intake, watchlistPayload, camera.camera),
                    payload: watchlistPayload, ts })
                : null;
            const reason = !personId ? 'watchlist_person_not_found_or_wrong_tenant'
                : !camera?.camera ? 'watchlist_camera_not_registered'
                    : policy?.suppressed ? policy.reason
                        : await this.watchlistMatchSuppressionReason({ tenantId, personId,
                            alertId: event.id, cameraId: event.deviceId, ts, payload: watchlistPayload });
            if (reason)
                return this.suppressAlert({ tenantId, alertId: event.id,
                    type: event.type, cameraId: event.deviceId, reason });
        }
        const alertEvent = {
            tenantId,
            id: event.id,
            deviceId: event.deviceId,
            type: event.type,
            category: event.category,
            severity: event.severity,
            level: event.level,
            message: event.message,
            locale: event.locale,
            preferredLanguage: event.preferredLanguage,
            language: event.language,
            user: event.user,
            tenant: event.tenant,
            payload: event.payload,
            snapshotUrl: event.snapshotUrl,
            watchlistPersonId: event.watchlistPersonId,
            alertTags: event.alertTags,
            notifications: event.notifications,
            createdAt: event.createdAt,
        };
        this.logger.log(`Received alert ${event.id} (${event.category}/${event.type}/${event.severity}) for tenant ${tenantId}`);
        if (event.snapshotUrl) {
            this.logger.verbose('Snapshot: [redacted media URL]');
        }
        const realtimeSnapshotUrl = event.snapshotUrl
            ? this.alertMediaPath(event.id, 'preview')
            : undefined;
        const eventPayloadRecord = event.payload && typeof event.payload === 'object'
            ? event.payload
            : {};
        const realtimeRecordingUrl = typeof eventPayloadRecord.alertRecordingUrl === 'string'
            ? this.alertMediaPath(event.id, 'clip')
            : undefined;
        const realtimePayload = this.sanitizeRealtimeMediaPayload(eventPayloadRecord, event.id);
        if (options.notify !== false) {
            await this.notifier.notify(alertEvent).catch((error) => {
                this.logger.warn(`Notification dispatch failed for alert ${event.id}: ${(0, alerts_log_safety_1.errorMessage)(error)}`);
            });
        }
        await Promise.all([
            this.publishAlertEvent(tenantId, {
                id: event.id,
                cameraId: event.deviceId,
                ts,
                type: event.type,
                category: event.category,
                severity: event.severity,
                message: event.message,
                payload: realtimePayload,
                snapshotUrl: realtimeSnapshotUrl,
                alertRecordingUrl: realtimeRecordingUrl,
                cameraName: eventPayloadRecord.cameraName,
                zoneName: eventPayloadRecord.zoneName,
                floorName: eventPayloadRecord.floorName,
                incidentId: typeof eventPayloadRecord.incidentId === 'string'
                    ? eventPayloadRecord.incidentId
                    : undefined,
                incidentStatus: eventPayloadRecord.incidentStatus === 'active' ||
                    eventPayloadRecord.incidentStatus === 'closed'
                    ? eventPayloadRecord.incidentStatus
                    : undefined,
                incidentSeverity: typeof eventPayloadRecord.incidentSeverity === 'string'
                    ? eventPayloadRecord.incidentSeverity
                    : undefined,
                incidentSummary: typeof eventPayloadRecord.incidentSummary === 'string'
                    ? eventPayloadRecord.incidentSummary
                    : undefined,
                incidentFirstSeenAt: typeof eventPayloadRecord.incidentFirstSeenAt === 'number'
                    ? eventPayloadRecord.incidentFirstSeenAt
                    : undefined,
                incidentLastSeenAt: typeof eventPayloadRecord.incidentLastSeenAt === 'number'
                    ? eventPayloadRecord.incidentLastSeenAt
                    : undefined,
                incidentDetectionCount: typeof eventPayloadRecord.incidentDetectionCount === 'number'
                    ? eventPayloadRecord.incidentDetectionCount
                    : undefined,
                incidentNotificationEventId: typeof eventPayloadRecord.incidentNotificationEventId === 'string'
                    ? eventPayloadRecord.incidentNotificationEventId
                    : undefined,
                watchlistPersonId: event.watchlistPersonId,
                alertTags: event.alertTags ??
                    event.payload?.alertTags,
            }),
            this.recordWatchlistMatch(tenantId, event),
        ]);
        return { acknowledged: true, alertId: event.id };
    }
    async publishAlertEvent(tenantId, payload) {
        if (!this.redis) {
            return;
        }
        const envelope = {
            kind: 'alert',
            tenantId,
            payload,
        };
        try {
            await this.redis.publish(this.alertEventChannel, JSON.stringify(envelope));
        }
        catch (error) {
            this.logger.warn(`Failed to publish alert realtime event for ${payload.id}: ${(0, alerts_log_safety_1.errorMessage)(error)}`);
        }
    }
    sanitizeRealtimeMediaPayload(payload, alertId) {
        const sanitized = { ...payload };
        if (typeof sanitized.snapshotUrl === 'string') {
            sanitized.snapshotUrl = this.alertMediaPath(alertId, 'preview');
        }
        if (typeof sanitized.alertRecordingUrl === 'string') {
            sanitized.alertRecordingUrl = this.alertMediaPath(alertId, 'clip');
        }
        delete sanitized.signedUrl;
        delete sanitized.signedReadUrl;
        return sanitized;
    }
    alertMediaPath(alertId, kind) {
        return `/web-api/media/alerts/${encodeURIComponent(alertId)}/${kind}`;
    }
    resolveListMediaPath(alert, kind) {
        const alertId = alert.id ?? alert._id?.toString?.();
        if (!alertId) {
            return undefined;
        }
        const payloadObj = alert.payload;
        try {
            const media = kind === 'alertRecording'
                ? this.resolveAlertRecordingObject(alert, payloadObj)
                : this.resolveAlertSnapshotObject(alert, payloadObj);
            if (!this.isAllowedListMediaBucket(media.bucket)) {
                return undefined;
            }
            const objectKey = this.resolveTenantScopedStorageKey(alert.tenantId, media.bucket, media.rawKey, kind === 'alertRecording' ? 'alert recording' : 'snapshot', alertId);
            if (!objectKey) {
                return undefined;
            }
            return this.alertMediaPath(alertId, kind === 'alertRecording' ? 'clip' : 'preview');
        }
        catch {
            return undefined;
        }
    }
    isAllowedListMediaBucket(bucket) {
        const allowedBuckets = this.alertReadAllowedBuckets();
        if (!allowedBuckets.size) {
            return true;
        }
        return allowedBuckets.has(bucket.trim());
    }
    alertReadAllowedBuckets() {
        const values = [
            process.env.GCS_ALERTS_BUCKET,
            ...(process.env.ALERT_MEDIA_READ_ALLOWED_BUCKETS ?? '')
                .split(',')
                .map((value) => value.trim())
                .filter(Boolean),
        ];
        return new Set(values
            .map((value) => value?.trim())
            .filter((value) => Boolean(value)));
    }
    async ensureAlertWorkflowEvents(alert, publicAlertId) {
        if (!this.alertsOutbox) {
            if (process.env.NODE_ENV === 'production')
                throw new Error('alerts workflow outbox is required');
            return;
        }
        const alertId = publicAlertId ??
            alert.id ??
            alert._id?.toString?.();
        if (!alertId)
            return;
        const occurredAt = new Date(alert.ts).toISOString();
        await this.alertsOutbox.ensureEnqueued({
            tenantId: alert.tenantId,
            eventType: 'alerts.alert.created.v1',
            aggregateId: alertId,
            payload: {
                alertId,
                cameraId: alert.cameraId,
                type: alert.type,
                category: alert.category,
                severity: alert.severity,
                occurredAt,
                ts: alert.ts,
                siteId: alert.siteId,
                floorId: alert.floorId,
                zoneId: alert.zoneId,
                hasSnapshot: Boolean(alert.snapshotUrl || alert.snapshotObjectKey),
                hasRecording: Boolean(alert.alertRecordingUrl || alert.alertRecordingObjectKey),
            },
        });
        const payload = toPlainPayload(alert.payload);
        const personId = stringField(alert.watchlistPersonId) ??
            resolveWatchlistProjectionPersonIdFromPayload(payload);
        const isWatchlist = (0, normalize_1.normalizeId)(alert.type) === 'watchlist_match' ||
            payload.watchlistHit === true ||
            payload.watchlist_match === true;
        if (!personId || !isWatchlist)
            return;
        const similarity = normalizedWatchlistMatchScore(payload.similarity ?? payload.score);
        const hasStill = Boolean(alert.snapshotUrl || alert.snapshotObjectKey);
        const hasClip = Boolean(alert.alertRecordingUrl || alert.alertRecordingObjectKey);
        const projection = (0, watchlist_match_projection_event_1.resolveAlertWatchlistMatchDecision)({
            alertId,
            watchlistPersonId: personId,
            cameraResourceId: alert.cameraId,
            occurredAt,
            matchScore: similarity,
            eventThreshold: finiteNumber(payload.watchlistThresholdApplied),
            eventThresholdSource: watchlistThresholdSource(payload.watchlistThresholdSource),
            vendorProfileRevision: nonnegativeInteger(payload.profileRevision),
            matcherVersion: optionalString(payload.matcherVersion),
            evidenceState: hasStill && hasClip
                ? 'still_and_clip'
                : hasStill
                    ? 'still'
                    : hasClip
                        ? 'clip'
                        : 'none',
        });
        await this.alertsOutbox.ensureEnqueued({
            tenantId: alert.tenantId,
            eventType: watchlist_match_projection_event_1.ALERT_WATCHLIST_MATCH_REQUESTED_V2,
            aggregateId: alertId,
            payload: projection,
        });
    }
    async recordWatchlistMatch(tenantId, event) {
        const watchlistPersonId = stringField(event.watchlistPersonId) ??
            resolveWatchlistProjectionPersonIdFromPayload(event.payload);
        const payload = event.payload ?? {};
        const isWatchlistEvent = (0, normalize_1.normalizeId)(event.type) === 'watchlist_match' ||
            payload.watchlistHit === true ||
            payload.watchlist_match === true;
        if (!watchlistPersonId || !isWatchlistEvent)
            return;
        const matchScore = normalizedWatchlistMatchScore(payload.similarity ?? payload.score);
        const hasStill = Boolean(event.snapshotUrl);
        const hasClip = typeof payload.alertRecordingUrl === 'string' &&
            payload.alertRecordingUrl.length > 0;
        try {
            await this.watchlistEvents.ingestAlertMatch(tenantId, (0, watchlist_match_projection_event_1.resolveAlertWatchlistMatchDecision)({
                alertId: event.id,
                watchlistPersonId,
                cameraResourceId: event.deviceId,
                occurredAt: new Date(this.parseEventTs(event)).toISOString(),
                matchScore,
                eventThreshold: finiteNumber(payload.watchlistThresholdApplied),
                eventThresholdSource: watchlistThresholdSource(payload.watchlistThresholdSource),
                vendorProfileRevision: nonnegativeInteger(payload.profileRevision),
                matcherVersion: optionalString(payload.matcherVersion),
                evidenceState: hasStill && hasClip
                    ? 'still_and_clip'
                    : hasStill
                        ? 'still'
                        : hasClip
                            ? 'clip'
                            : 'none',
            }));
        }
        catch (error) {
            this.logger.warn(`Low-latency watchlist projection failed for alert ${event.id}; it is carried by the durable outbox only if this alert was raised through alerts.create: ${(0, alerts_log_safety_1.errorMessage)(error)}`);
        }
    }
    async findAlert(id, tenantId) {
        const alert = await this.alertModel
            .findOne(this.alertIdentityFilter(id, tenantId))
            .lean()
            .exec();
        if (!alert) {
            throw new common_1.NotFoundException(`Alert ${id} not found`);
        }
        return alert;
    }
    alertIdentityFilter(id, tenantId) {
        const filters = [{ id }];
        if ((0, mongoose_2.isValidObjectId)(id)) {
            filters.push({ _id: new mongoose_2.Types.ObjectId(id) });
        }
        const identity = filters.length > 1 ? { $or: filters } : filters[0];
        return { ...identity, tenantId };
    }
    acknowledgementReceipt(alert, requestedId, idempotencyKey, actorId) {
        const acknowledgement = alert.acknowledgement;
        if (!acknowledgement) {
            throw new common_1.ConflictException(`Alert ${requestedId} acknowledgement has no audit record`);
        }
        if (acknowledgement.idempotencyKey !== idempotencyKey ||
            acknowledgement.actorId !== actorId) {
            throw new common_1.ConflictException(`Alert ${requestedId} was acknowledged by another command`);
        }
        return {
            id: alert.id ?? alert._id?.toString?.() ?? requestedId,
            tenantId: alert.tenantId,
            status: alert.status,
            acknowledgement,
        };
    }
    ensureCameraAllowed(cameraId, allowedCameraIds) {
        if (!Array.isArray(allowedCameraIds)) {
            return;
        }
        const normalizedAllowedCameraIds = new Set(allowedCameraIds
            .map((value) => (0, normalize_1.normalizeId)(value) ?? value)
            .filter((value) => Boolean(value)));
        const normalizedCameraId = (0, normalize_1.normalizeId)(cameraId) ?? cameraId;
        if (!normalizedAllowedCameraIds.has(normalizedCameraId)) {
            throw new common_1.NotFoundException(`Alert for camera "${cameraId}" not found`);
        }
    }
    resolveAlertSnapshotObject(alert, payloadObj) {
        const payloadUrl = payloadObj?.snapshotUrl ?? undefined;
        const parsed = (0, storage_1.parseGcsUrl)(alert.snapshotUrl ?? payloadUrl);
        const bucket = alert.snapshotBucket ??
            payloadObj?.snapshotBucket ??
            parsed?.bucket;
        const rawKey = alert.snapshotObjectKey ??
            payloadObj?.snapshotObjectKey ??
            parsed?.key;
        if (!bucket || !rawKey) {
            throw new common_1.BadRequestException('alert snapshot media is not retrievable');
        }
        return { bucket, rawKey };
    }
    resolveAlertRecordingObject(alert, payloadObj) {
        const payloadUrl = payloadObj?.alertRecordingUrl;
        const parsed = (0, storage_1.parseGcsUrl)(alert.alertRecordingUrl ?? payloadUrl);
        const bucket = alert.alertRecordingBucket ??
            payloadObj?.alertRecordingBucket ??
            parsed?.bucket;
        const rawKey = alert.alertRecordingObjectKey ??
            payloadObj?.alertRecordingObjectKey ??
            parsed?.key;
        if (!bucket || !rawKey) {
            throw new common_1.BadRequestException('alert recording media is not retrievable');
        }
        return { bucket, rawKey };
    }
    inferMediaContentType(objectKey, kind) {
        const lower = objectKey.toLowerCase();
        if (lower.endsWith('.png'))
            return 'image/png';
        if (lower.endsWith('.webp'))
            return 'image/webp';
        if (lower.endsWith('.mp4'))
            return 'video/mp4';
        if (kind === 'alertRecording')
            return 'video/mp4';
        return 'image/jpeg';
    }
    fileNameFromObjectKey(objectKey, fallback) {
        return (objectKey
            .split('/')
            .filter(Boolean)
            .pop()
            ?.replace(/[^A-Za-z0-9_.-]+/g, '-') || fallback);
    }
    async fillMissingAlertMedia(existing, dto, tenantId, cameraId, siteId, type) {
        const retained = existing;
        const payload = toPlainPayload(existing.payload);
        const incoming = dto;
        const updates = {};
        const allowedBuckets = new Set([
            process.env.GCS_ALERTS_BUCKET,
            ...(process.env.ALERT_MEDIA_INGEST_ALLOWED_BUCKETS ?? '').split(','),
        ]
            .map((value) => value?.trim())
            .filter(Boolean));
        for (const kind of ['snapshot', 'alertRecording']) {
            const bucketField = kind + 'Bucket';
            const keyField = kind + 'ObjectKey';
            const fields = [bucketField, keyField, kind + 'Url'];
            if (fields.some((field) => retained[field] || payload[field]))
                continue;
            const bucket = this.toOptionalString(incoming[bucketField]);
            const rawKey = this.toOptionalString(incoming[keyField]);
            if (!bucket && !rawKey)
                continue;
            if (!bucket || !rawKey) {
                throw new common_1.BadRequestException('Late alert media requires bucket and object key');
            }
            if (dto.id !== existing.id ||
                existing.tenantId !== tenantId ||
                existing.cameraId !== cameraId ||
                existing.siteId !== siteId ||
                existing.ts !== dto.ts ||
                existing.type !== type) {
                throw new common_1.ConflictException('Late media does not match the retained alert identity');
            }
            const key = this.resolveTenantScopedStorageKey(tenantId, bucket, rawKey, kind, existing.id);
            if (!allowedBuckets.has(bucket) ||
                !key ||
                !existing.id ||
                ![
                    `tenants/${tenantId}/alerts/${existing.id}/`,
                    `${tenantId}/alerts/${existing.id}/`,
                ].some((prefix) => key.startsWith(prefix))) {
                throw new common_1.BadRequestException('Late alert media is outside its owner scope');
            }
            const missing = {
                $and: fields
                    .flatMap((field) => [field, 'payload.' + field])
                    .map((field) => ({
                    $in: [{ $ifNull: ['$' + field, null] }, [null, '']],
                })),
            };
            updates[bucketField] = {
                $cond: [missing, { $literal: bucket }, '$' + bucketField],
            };
            updates[keyField] = {
                $cond: [missing, { $literal: key }, '$' + keyField],
            };
        }
        if (!Object.keys(updates).length)
            return existing;
        const winner = await this.alertModel
            .findOneAndUpdate({
            _id: existing._id,
            tenantId,
            id: existing.id,
            cameraId,
            siteId: siteId ?? null,
            ts: dto.ts,
            type,
        }, [{ $set: updates }], { new: true })
            .lean()
            .exec();
        if (!winner)
            throw new common_1.ConflictException('Retained alert identity changed before media arrival');
        return winner;
    }
    async resolveSnapshotUrl(alert) {
        const payloadObj = alert.payload;
        const payloadUrl = payloadObj?.snapshotUrl ?? undefined;
        const parsed = (0, storage_1.parseGcsUrl)(alert.snapshotUrl ?? payloadUrl);
        const bucket = alert.snapshotBucket ??
            payloadObj?.snapshotBucket ??
            parsed?.bucket;
        const rawKey = alert.snapshotObjectKey ??
            payloadObj?.snapshotObjectKey ??
            parsed?.key;
        if (bucket && rawKey && this.storage.isEnabled()) {
            const scopedKey = this.resolveTenantScopedStorageKey(alert.tenantId, bucket, rawKey, 'snapshot', alert.id);
            if (!scopedKey) {
                return undefined;
            }
            const cacheKey = `${bucket}:${scopedKey}`;
            const cached = this.signedUrlCache.get(cacheKey);
            if (cached && cached.expiresAt > Date.now()) {
                return cached.url;
            }
            const readableKey = await this.storage.resolveReadableObjectKey(bucket, scopedKey);
            if (!readableKey) {
                return undefined;
            }
            try {
                const { url, exp } = await this.storage.signObject(bucket, readableKey);
                this.signedUrlCache.set(cacheKey, {
                    url,
                    expiresAt: exp - 30000,
                });
                return url;
            }
            catch (error) {
                this.logger.warn(`Failed to sign snapshot for alert ${alert.id}: ${(0, alerts_log_safety_1.errorMessage)(error)}`);
            }
        }
        if (bucket && rawKey) {
            return undefined;
        }
        if (alert.snapshotUrl) {
            return alert.snapshotUrl;
        }
        return payloadUrl;
    }
    async resolveAlertRecordingUrl(alert) {
        const payloadObj = alert.payload;
        const payloadUrl = payloadObj?.alertRecordingUrl;
        const parsed = (0, storage_1.parseGcsUrl)(alert.alertRecordingUrl ?? payloadUrl);
        const bucket = alert.alertRecordingBucket ??
            payloadObj?.alertRecordingBucket ??
            parsed?.bucket;
        const rawKey = alert.alertRecordingObjectKey ??
            payloadObj?.alertRecordingObjectKey ??
            parsed?.key;
        if (bucket && rawKey && this.storage.isEnabled()) {
            const scopedKey = this.resolveTenantScopedStorageKey(alert.tenantId, bucket, rawKey, 'alert recording', alert.id);
            if (!scopedKey) {
                return undefined;
            }
            const cacheKey = `${bucket}:${scopedKey}`;
            const cached = this.signedUrlCache.get(cacheKey);
            if (cached && cached.expiresAt > Date.now()) {
                return cached.url;
            }
            const readableKey = await this.storage.resolveReadableObjectKey(bucket, scopedKey);
            if (!readableKey) {
                return undefined;
            }
            try {
                const { url, exp } = await this.storage.signObject(bucket, readableKey);
                this.signedUrlCache.set(cacheKey, {
                    url,
                    expiresAt: exp - 30000,
                });
                return url;
            }
            catch (error) {
                this.logger.warn(`Failed to sign alert recording for alert ${alert.id}: ${(0, alerts_log_safety_1.errorMessage)(error)}`);
            }
        }
        if (bucket && rawKey) {
            return undefined;
        }
        if (alert.alertRecordingUrl) {
            return alert.alertRecordingUrl;
        }
        return payloadUrl;
    }
    resolveTenantScopedStorageKey(tenantId, bucket, rawKey, label, alertId) {
        const normalizedTenantId = tenantId?.trim();
        const sanitized = (0, storage_1.sanitizeObjectKey)(bucket, (0, storage_1.parseGcsUrl)(rawKey)?.key ?? rawKey) ?? '';
        const cleaned = sanitized.replace(/^\/+/, '').replace(/^\.[/\\]+/, '');
        if (!normalizedTenantId || !cleaned) {
            return undefined;
        }
        const allowedPrefixes = [
            `tenants/${normalizedTenantId}/`,
            `${normalizedTenantId}/`,
        ];
        if (!allowedPrefixes.some((prefix) => cleaned.startsWith(prefix))) {
            this.logger.warn(`Skipped ${label} signing for alert ${alertId ?? 'unknown'}: object key is outside tenant scope`);
            return undefined;
        }
        return cleaned;
    }
    buildContext(dto, payload, camera) {
        return {
            cameraId: dto.cameraId,
            agentId: dto.agentId ?? camera?.agentId,
            siteId: dto.siteId ?? camera?.siteId,
            zoneId: dto.zoneId ?? this.toOptionalString(payload.zoneId) ?? camera?.zoneId,
            floorId: dto.floorId ??
                this.toOptionalString(payload.floorId) ??
                camera?.floorLabel ??
                camera?.agentId,
        };
    }
    async resolveAlertCameraDoc(tenantId, dto, payload, canonical = false) {
        if (canonical) {
            const camera = await this.resolveTopologyCameraDoc(tenantId, dto, payload, true);
            return camera ? { source: 'topology', camera } : null;
        }
        const localCamera = await this.findCameraDoc(tenantId, dto.cameraId, dto.agentId);
        if (localCamera) {
            return {
                source: 'local',
                camera: localCamera,
            };
        }
        const topologyCamera = await this.resolveTopologyCameraDoc(tenantId, dto, payload);
        if (topologyCamera) {
            return {
                source: 'topology',
                camera: topologyCamera,
            };
        }
        return null;
    }
    async resolveTopologyCameraDoc(tenantId, dto, payload, canonical = false) {
        const aiRule = canonical ? objectField(payload.aiRule) : this.extractAiRulePayload(dto, payload);
        const registryId = (0, normalize_1.normalizeId)(dto.cameraId) ?? dto.cameraId;
        const sourceCameraId = this.toOptionalString(aiRule?.sourceCameraId) ??
            this.toOptionalString(aiRule?.cameraId) ??
            dto.cameraId;
        const agentId = (0, normalize_1.normalizeId)(dto.agentId) ??
            (0, normalize_1.normalizeId)(dto.floorId) ??
            (0, normalize_1.normalizeId)(payload.agentId) ??
            (0, normalize_1.normalizeId)(payload.floorId);
        const siteId = this.toOptionalString(dto.siteId) ??
            this.toOptionalString(payload.siteId) ??
            this.toOptionalString(payload.site);
        if (!registryId) {
            return null;
        }
        if (aiRule && (!sourceCameraId || (!canonical && !agentId) || !siteId)) {
            return null;
        }
        let result;
        try {
            result = await (0, rxjs_1.firstValueFrom)(this.topologyClient.send({ cmd: 'cameras.registry' }, this.withInternalToken({ tenantId })));
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.logger.warn(`Alert camera topology fallback failed for tenant "${tenantId}": ${message}`);
            return null;
        }
        const items = this.extractTopologyCameraItems(result);
        const identityCandidate = items.find((candidate) => {
            const candidateTenantId = this.toOptionalString(candidate.tenantId);
            if (candidateTenantId !== tenantId || candidate.permitted === false)
                return false;
            return (this.idsEqual(candidate.id, registryId) ||
                (!canonical && this.idsEqual(candidate.cameraId, sourceCameraId)));
        });
        if (identityCandidate) {
            const candidateSiteId = this.toOptionalString(identityCandidate.siteId) ??
                this.toOptionalString(identityCandidate.site);
            if (siteId && candidateSiteId !== siteId) {
                throw new common_1.BadRequestException(`Alert siteId "${siteId}" does not match camera`);
            }
            const candidateAgentId = this.toOptionalString(identityCandidate.agentId);
            if (agentId && !this.idsEqual(candidateAgentId, agentId)) {
                throw new common_1.BadRequestException(`Alert floor/agentId "${agentId}" does not match camera`);
            }
        }
        const matched = items.find((candidate) => {
            const candidateTenantId = this.toOptionalString(candidate.tenantId);
            const candidateBelongsToTenant = candidateTenantId === tenantId;
            const candidateSiteId = this.toOptionalString(candidate.siteId) ??
                this.toOptionalString(candidate.site);
            if (!candidateBelongsToTenant || candidate.permitted === false) {
                return false;
            }
            if (siteId && candidateSiteId !== siteId) {
                return false;
            }
            const candidateIdMatches = this.idsEqual(candidate.id, registryId);
            const candidateCameraIdMatches = this.idsEqual(candidate.cameraId, sourceCameraId);
            const candidateAgentId = this.toOptionalString(candidate.agentId);
            const candidateAgentMatches = this.idsEqual(candidateAgentId, agentId);
            if (canonical)
                return candidateIdMatches && candidateCameraIdMatches;
            if (aiRule) {
                return (candidateIdMatches &&
                    candidateCameraIdMatches &&
                    candidateAgentMatches);
            }
            if (candidateIdMatches) {
                return !agentId || !candidateAgentId || candidateAgentMatches;
            }
            return Boolean(candidateCameraIdMatches && candidateAgentMatches);
        });
        if (!matched) {
            return null;
        }
        const matchedAgentId = this.toOptionalString(matched.agentId);
        const matchedCameraId = this.toOptionalString(matched.cameraId);
        const matchedSiteId = this.toOptionalString(matched.siteId) ??
            this.toOptionalString(matched.site);
        if ((!canonical && !matchedAgentId) || !matchedCameraId || (aiRule && !matchedSiteId)) {
            return null;
        }
        return {
            id: this.toOptionalString(matched.id) ?? registryId,
            tenantId,
            agentId: matchedAgentId,
            cameraId: matchedCameraId,
            siteId: matchedSiteId,
            zoneId: this.toOptionalString(matched.zoneId),
            name: this.toOptionalString(matched.name) ?? dto.cameraName ?? registryId,
            labels: Array.isArray(matched.labels)
                ? matched.labels.filter((label) => typeof label === 'string')
                : [],
            permitted: true,
            floorLabel: this.toOptionalString(matched.floorLabel),
            zoneLabel: this.toOptionalString(matched.zoneLabel),
            rtspUrl: this.toOptionalString(matched.rtspUrl) ??
                'topology://registered-camera',
        };
    }
    extractTopologyCameraItems(result) {
        const response = result;
        const responseTenantId = this.toOptionalString(response.tenantId) ??
            this.toOptionalString(response.data?.tenantId);
        const candidates = [
            response.items,
            response.cameras,
            response.data?.items,
            response.data?.cameras,
        ];
        const items = candidates.find((candidate) => Array.isArray(candidate));
        return (items ?? []).map((item) => item.tenantId || !responseTenantId
            ? item
            : { ...item, tenantId: responseTenantId });
    }
    extractAiRulePayload(dto, payload) {
        const alertType = (0, normalize_1.normalizeId)(dto.type) ?? dto.type;
        const aiRule = payload.aiRule;
        if (!AI_RULE_ALERT_TYPES.has(alertType) ||
            !aiRule ||
            typeof aiRule !== 'object' ||
            Array.isArray(aiRule)) {
            return null;
        }
        const rulePayload = aiRule;
        const eventId = this.toOptionalString(rulePayload.eventId);
        const ruleId = this.toOptionalString(rulePayload.ruleId);
        const geometryId = this.toOptionalString(rulePayload.geometryId);
        if (!eventId || !ruleId || !geometryId) {
            return null;
        }
        return rulePayload;
    }
    withInternalToken(payload) {
        const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
        if (!token) {
            throw new Error('INTERNAL_SERVICE_TOKEN is required for internal service calls.');
        }
        return {
            ...payload,
            internalToken: token,
        };
    }
    idsEqual(left, right) {
        const normalizedLeft = (0, normalize_1.normalizeId)(this.toOptionalString(left));
        const normalizedRight = (0, normalize_1.normalizeId)(this.toOptionalString(right));
        return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight);
    }
    toOptionalString(value) {
        return typeof value === 'string' && value.trim() ? value.trim() : undefined;
    }
    async findCameraDoc(tenantId, cameraId, agentId) {
        const cameraMatcher = this.buildCaseInsensitiveMatcher(cameraId);
        if (!cameraMatcher) {
            return null;
        }
        const clauses = [{ id: cameraMatcher }];
        const agentMatcher = this.buildCaseInsensitiveMatcher(agentId);
        if (agentMatcher) {
            clauses.push({ agentId: agentMatcher, cameraId: cameraMatcher });
            const compositeMatcher = this.buildCaseInsensitiveMatcher(`${agentId}-${cameraId}`);
            if (compositeMatcher) {
                clauses.push({ id: compositeMatcher });
            }
        }
        return this.cameraModel
            .findOne({
            tenantId,
            $or: clauses,
        })
            .lean();
    }
    buildCaseInsensitiveMatcher(value) {
        const trimmed = value?.trim();
        if (!trimmed) {
            return null;
        }
        return new RegExp(`^${escapeRegExp(trimmed)}$`, 'i');
    }
    parseIncomingAlert(payload) {
        if (!payload || typeof payload !== 'object') {
            return null;
        }
        const container = payload;
        const tenantId = typeof container.tenantId === 'string' ? container.tenantId.trim() : '';
        if (!tenantId) {
            return null;
        }
        const eventPayload = container.event && typeof container.event === 'object'
            ? this.sanitizeAlertEventPayload(container.event)
            : this.sanitizeAlertEventPayload(container);
        const asAlertEvent = this.parseAlertEventPayload(eventPayload);
        if (!asAlertEvent) {
            return null;
        }
        return { tenantId, event: asAlertEvent };
    }
    buildDedupeKey(input) {
        const explicitId = typeof input.explicitId === 'string' ? input.explicitId.trim() : '';
        if (explicitId) {
            return `id:${input.tenantId}:${explicitId}`;
        }
        const canonical = JSON.stringify({
            cameraId: input.cameraId,
            ts: input.ts,
            type: input.type,
            payload: input.payload,
        });
        return `sha256:${(0, node_crypto_1.createHash)('sha256').update(canonical).digest('hex')}`;
    }
    parseAlertEventPayload(payload) {
        const parsed = alert_1.alertEventSchema.safeParse(payload);
        if (!parsed.success) {
            return null;
        }
        return parsed.data;
    }
    sanitizeAlertEventPayload(payload) {
        const sanitized = { ...payload };
        delete sanitized.tenantId;
        delete sanitized.event;
        delete sanitized.alertRecordingUrl;
        return sanitized;
    }
    parseEventTs(event) {
        const rawTs = event.ts;
        const directTs = Number(rawTs);
        if (Number.isFinite(directTs)) {
            return directTs;
        }
        const parsedTs = Date.parse(event.createdAt);
        return Number.isFinite(parsedTs) ? parsedTs : Date.now();
    }
};
exports.AppService = AppService;
exports.AppService = AppService = AppService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, mongoose_1.InjectModel)(alert_model_1.AlertEntity.name)),
    __param(1, (0, mongoose_1.InjectModel)(camera_model_1.CameraEntity.name)),
    __param(2, (0, mongoose_1.InjectModel)(zone_model_1.ZoneEntity.name)),
    __param(3, (0, mongoose_1.InjectModel)(agent_model_1.AgentEntity.name)),
    __param(8, (0, common_1.Optional)()),
    __param(9, (0, common_1.Optional)()),
    __param(9, (0, mongoose_1.InjectModel)(alert_incident_model_1.AlertIncidentEntity.name)),
    __param(10, (0, common_1.Optional)()),
    __param(11, (0, common_1.Optional)()),
    __metadata("design:paramtypes", [mongoose_2.Model,
        mongoose_2.Model,
        mongoose_2.Model,
        mongoose_2.Model,
        alert_types_service_1.AlertTypesService,
        storage_service_1.StorageService,
        notification_service_1.NotificationService,
        watchlist_events_service_1.WatchlistEventsService,
        alerts_outbox_store_1.AlertsOutboxStore,
        mongoose_2.Model,
        alerts_incident_journal_service_1.AlertsIncidentJournalService,
        alerts_incident_changes_service_1.AlertsIncidentChangesService])
], AppService);
function finiteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined;
}
function nonnegativeInteger(value) {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0
        ? value
        : undefined;
}
function optionalString(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
function watchlistThresholdSource(value) {
    return value === 'person' ||
        value === 'global' ||
        value === 'vendor' ||
        value === 'unknown'
        ? value
        : undefined;
}
function normalizedWatchlistMatchScore(value) {
    return typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 1
        ? value
        : null;
}

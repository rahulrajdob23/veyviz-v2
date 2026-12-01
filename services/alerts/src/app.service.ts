import {guardUncertifiedObservationEventInSession} from './response-policy/response-policy-v2-generic-completeness.owner';
import type {AlertIngestCameraAdmission} from '@veyviz/contracts/dist/alert-ingest-camera-admission-v1';
import type {GenericHttpAdmissionInput} from './response-policy/response-policy-v2-generic-admission';
import {responsePolicyResultStages} from './response-policy/response-policy-result';
import type {ResponsePolicyResultV1} from '@veyviz/contracts/dist/response-policy-result-v1';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Inject,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { AlertSearchTypeAliasesSchema } from '@veyviz/contracts/dist/alert-search';
import { CatalogRecordingFrameSchema } from '@veyviz/contracts/dist/recording-catalog';
import type { IncidentTaskOpening } from '@veyviz/contracts/dist/incident-task-context-v1';
import { AlertsWorkspaceStore } from './services/alerts-workspace.store';
import type { ManualIncidentTransactionPort } from './manual-incident/manual-incident.service';
import { ClientProxy } from '@nestjs/microservices';
import type { AlertFacetsResponse, AlertFacetBucket } from '@veyviz/contracts/dist/alerts-workspace';
import { workspaceContext, workspaceFilter, cursorFilter, nextWorkspaceCursor, facetBucketStages, type IncidentWorkspaceQuery } from './incident-workspace-query';
import Redis from 'ioredis';
import {
  FilterQuery,
  ClientSession,
  Model,
  PipelineStage,
  Types,
  isValidObjectId,
} from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { clearTimeout, setTimeout } from 'node:timers';
import { firstValueFrom, timeout } from 'rxjs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  alertEventSchema,
  type AlertEvent,
} from '@veyviz/shared/dist/schemas/alert';
import { displayResourceName, isTestReplay, resolveAlertDisplayLabel } from '@veyviz/shared/dist/domain/operator-presentation';
import { selectAlertTypeForScope } from '@veyviz/shared/dist/domain/alert-type-scope';
import type {CatalogCaptureSelection} from './notification-decisions/source-owner/catalog-event-binding';
import {CatalogSelectionContextSchema,eligibleCatalogEvent} from './response-policy/alert-type-catalog-selection';
import {
  DRAWING_PRESENTATION_BATCH_LIMIT, DRAWING_PRESENTATION_LIST,
  DrawingPresentationRequestSchema, DrawingPresentationResponseSchema,
  type DrawingPresentationResponse,
} from '@veyviz/shared/dist/domain/drawing-presentation';
import {
  DEFAULT_ALERT_TYPES,
  type AlertPolicySchedule,
  type AlertTypeNotifications,
  type AlertTypeScope,
} from '@veyviz/shared/dist/domain/alert-type';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
// Type-only, so it is erased at emit and costs nothing at runtime.
import type {
  WatchlistPerson,
  WatchlistPersonAlertPolicy,
} from '@veyviz/shared';
import { NotificationService } from './notification.service';
import { StorageService } from './services/storage.service';
import { AlertMediaUploadGrantService, type AlertUploadPointer, type VerifiedAlertUpload } from './uploads/alert-media-upload-grant.service';
import { isDeepStrictEqual } from 'node:util';
import {
  AlertTypesService,
  AlertTypeContext,
} from './services/alert-types.service';
import { CameraEntity } from './models/camera.model';
import { ZoneEntity } from './models/zone.model';
import { AgentEntity } from './models/agent.model';
import { AlertAcknowledgementAudit, AlertEntity } from './models/alert.model';
import { AlertIncidentEntity } from './models/alert-incident.model';
import { TicketingNativeOpeningProducer } from './response-policy/ticketing-native-opening.producer';
import { assertTicketingFixtureSource, bindTicketingFixtureUpload, ticketingNotificationFixture, ticketingNotificationHeld,
  verifyTicketingFixtureReplay } from './response-policy/ticketing-notification-isolation';
import { assertWorkspaceActive } from './services/alerts-workspace.store';
import { AlertTriageGenerationEntity } from './models/alert-triage.model';
import {
  incidentListEvent,
  incidentListPayload,
  latestIncidentListEvent,
  type IncidentListEvent,
} from './incident-list-projection';
import {
  buildIncidentIdentity,
  incidentSeverityRank,
  readableAlertSummary,
} from './incident-grouping';
import { errorMessage } from './observability/alerts-log-safety';
import { normalizeId } from './utils/normalize';
import { parseGcsUrl, sanitizeObjectKey } from './utils/storage';
import { WatchlistEventsService } from './services/watchlist-events.service';
import { createAlertI18n } from './i18n/alert-i18n';
import { createInternalTcpClient } from './common/internal-tcp-client';
import { queueIncidentDetectionFacts } from './queue-provenance';
import {countScope,verifyMaterializerInput,ownerHash,type CountMaterializer,type VerifiedCountEffect,type CountScope} from './measurement-rule-counts/measurement-rule-counts.contract';
import {sourceControlPolicyId} from './notification-decisions/source-owner/notification-source-owner.contract';
import {RESPONSE_POLICY_MODEL} from './response-policy/response-policy.store';
import { AlertsOutboxStore } from './workflow/alerts-outbox.store';
import { AlertsIncidentJournalService } from './services/alerts-incident-journal.service';
import {
  ruleEpisodeEventId,
  ruleEpisodeHash,
  RuleEpisodeOpenSchema,
  type RuleEpisodeOpen,
  type RuleEpisodeObserve,
  type RuleEpisodeClose,
  type RuleEpisodeAck,
  type RuleEpisodeOperation,
} from './dto/rule-episode.dto';
import {
  AlertsIncidentChangesService,
  alertIncidentDetectionFacts,
} from './services/alerts-incident-changes.service';
import {
  ALERT_WATCHLIST_MATCH_REQUESTED_V2,
  resolveAlertWatchlistMatchDecision,
  type AlertWatchlistMatchRequestedV2,
} from './workflow/watchlist-match-projection.event';

import { WATCHLIST_RECOGNITION_ALERT_PREFIX } from '@veyviz/contracts/dist/watchlist-recognition-v1';

type AlertCreateInput = {
  id?: string;
  cameraId: string;
  cameraName?: string;
  ts: number;
  type: string;
  alertTypeKey?: string;
  category?: string;
  severity?: string;
  agentId?: string;
  siteId?: string;
  zoneId?: string;
  floorId?: string;
  payload?: Record<string, unknown>;
  snapshotUrl?: string;
  snapshotBucket?: string;
  snapshotObjectKey?: string;
  snapshotUpload?: AlertUploadPointer;
  alertRecordingUrl?: string;
  alertRecordingBucket?: string;
  alertRecordingObjectKey?: string;
  alertRecordingUpload?: AlertUploadPointer;
  watchlistPersonId?: string;
};

type AlertListMedia = Pick<
  AlertEntity,
  | 'id'
  | 'tenantId'
  | 'cameraId'
  | 'payload'
  | 'snapshotUrl'
  | 'snapshotBucket'
  | 'snapshotObjectKey'
  | 'snapshotStoredObject'
  | 'snapshotUploadGrantId'
  | 'snapshotContentType'
  | 'snapshotSizeBytes'
  | 'alertRecordingUrl'
  | 'alertRecordingBucket'
  | 'alertRecordingObjectKey'
  | 'alertRecordingStoredObject'
  | 'alertRecordingUploadGrantId'
  | 'alertRecordingContentType'
  | 'alertRecordingSizeBytes'
> & { _id?: Types.ObjectId };

type TrustedRuleEpisode = {
  registryId: string;
  ruleId: string;
  episodeId: string;
  operation: 'open' | 'observe';
  payloadHash: string;
  sourceEventId: string;
  severityOverride?: string;
};

type AlertsListQuery = IncidentWorkspaceQuery & {
  page: number;
  limit: number;
  alertId?: string;
  alertIds?: string[];
  cameraId?: string;
  cameraIds?: string[];
  siteId?: string;
  type?: string;
  severity?: string;
  status?: string;
  category?: string;
  floorId?: string;
  zoneId?: string;
  tag?: string;
  query?: string;
  searchTypeAliases?: string[];
  order?: 'occurredAt_desc' | 'occurredAt_asc';
  from?: number;
  to?: number;
  view?: 'events' | 'incidents';
  projection?: 'summary';
  timeBasis?: 'last_seen' | 'detection_event_time';
};

type AlertIncidentsQuery = IncidentWorkspaceQuery & {
  projection?: 'summary';
  page: number;
  limit: number;
  cameraId?: string;
  cameraIds?: string[];
  siteId?: string;
  severity?: string;
  type?: string;
  category?: string;
  status?: string;
  floorId?: string;
  zoneId?: string;
  query?: string;
  searchTypeAliases?: string[];
  tag?: string;
  from?: number;
  to?: number;
  timeBasis?: 'last_seen' | 'detection_event_time';
};

const INCIDENT_QUIET_PERIOD_MS = 120_000;

export type IncidentAnalyticsQuery = {
  tenantId: string;
  cameraIds: string[];
  from: number;
  to: number;
  severity?: string;
  siteId?: string;
  floorId?: string;
  agentId?: string;
  zoneId?: string;
  cameraId?: string;
  ruleIntent?: string;
  ruleId?: string;
  geometryId?: string;
  calibrationVersion?: string;
  type?: string;
  includeBuckets?: boolean;
};

type IncidentAnalyticsItem = Partial<
  Pick<
    AlertIncidentEntity,
    | 'firstSeenAt'
    | 'lastSeenAt'
    | 'cameraId'
    | 'cameraName'
    | 'floorId'
    | 'floorName'
    | 'zoneId'
    | 'zoneName'
    | 'ruleId'
    | 'ruleName'
    | 'type'
    | 'category'
    | 'severity'
    | 'summary'
    | 'status'
  >
> & {
  id: string;
  detectionCountInRange: number;
  latestDetectionAt: number;
  ts?: number;
  ruleIntent?: string;
  geometryId?: string;
  calibrationVersion?: number | string;
  criteriaHash?: string;
  queueDepth?: number;
  directReading?: number;
  subjectCount?: number;
};

type IncidentAnalyticsFacet = {
  missingMetadata?: Array<{ missing: boolean }>;
  totals?: Array<{
    total: number;
    detectionTotal: number;
    newTotal: number;
    ongoingTotal: number;
    openTotal: number;
    missingMetadataTotal: number;
  }>;
  byFloor?: Array<{ id: string; name?: string; count: number }>;
  byZone?: Array<{ id: string; name?: string; count: number }>;
  byCamera?: Array<{ id: string; name?: string; count: number }>;
  byRule?: Array<{ id: string; name?: string; count: number }>;
  byCategory?: Array<{ category: string; count: number }>;
  byFloorCategory?: Array<{
    floorId: string;
    floorName?: string;
    category: string;
    count: number;
  }>;
  byZoneCategory?: Array<{
    zoneId: string;
    zoneName?: string;
    category: string;
    count: number;
  }>;
  byType?: Array<{ type: string; count: number }>;
  hourly?: Array<{
    from: number;
    to: number;
    incidentCount: number;
    detectionCount: number;
  }>;
  daily?: Array<{
    from: number;
    to: number;
    incidentCount: number;
    detectionCount: number;
  }>;
  items?: IncidentAnalyticsItem[];
};


const RAW_ALERT_SEARCH_FIELDS = ['payload.summary', 'payload.message', 'payload.description', 'payload.text', 'type', 'cameraName', 'cameraId', 'alertTags'] as const;
const INCIDENT_SEARCH_FIELDS = ['summary', 'ruleName', 'ruleId', 'cameraName', 'cameraId', 'zoneName'] as const;

function alertSearchPredicate(query: string | undefined, aliases: unknown, fields: readonly string[]) {
  const parsed = AlertSearchTypeAliasesSchema.optional().safeParse(aliases);
  if (!parsed.success || (parsed.data && !query?.trim())) {
    throw new BadRequestException('Invalid classification search aliases');
  }
  if (!query) return undefined;
  const matcher = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  return { $or: [
    ...fields.map(field => ({ [field]: matcher })),
    ...(parsed.data ? [{ type: { $in: parsed.data } }] : []),
  ] };
}

function normalizedFilterList(value?: string) {
  if (!value) return [];
  return Array.from(
    new Set(
      value
        .split(',')
        .map((entry) => normalizeId(entry))
        .filter((entry): entry is string => Boolean(entry) && entry !== 'all'),
    ),
  );
}

type AlertAcknowledgementInput = Omit<
  AlertAcknowledgementAudit,
  'acknowledgedAt' | 'cameraId'
>;

type TenantAlertEvent = {
  tenantId: string;
  event: AlertEvent;
};

type AlertRealtimePayload = {
  kind: 'alert';
  tenantId: string;
  payload: {
    id: string;
    cameraId: string;
    ts: number;
    type: string;
    presentation?: AlertEvent['presentation'];
    typeLabel?: string;
    testReplay?: boolean;
    category: string;
    severity: string;
    message: string;
    payload: Record<string, unknown>;
    snapshotUrl?: string;
    alertRecordingUrl?: string;
    cameraName?: string;
    zoneName?: string;
    floorName?: string;
    incidentId?: string;
    incidentStatus?: 'active' | 'closed';
    incidentSeverity?: string;
    incidentSummary?: string;
    incidentFirstSeenAt?: number;
    incidentLastSeenAt?: number;
    incidentDetectionCount?: number;
    incidentNotificationEventId?: string;
    watchlistPersonId?: string;
    alertTags?: string[];
  };
};

type CameraLookupResult = {
  source: 'local' | 'topology';
  camera: CameraEntity & Record<string, unknown>;
};

/**
 * The shape the `$facet` in `stats()` actually returns: one document whose keys
 * are the facet names, each holding the rows of its own `$group` stage. Every
 * branch groups into an `_id` object plus a `count`, so this is not guesswork —
 * it is the pipeline written out. The optional markers cover a facet that
 * matched nothing, which Mongo returns as an empty array.
 */
type AlertStatsGroupRow<Id> = { _id?: Id; count?: number };
type AlertStatsFacet = {
  total?: Array<{ total?: number }>;
  byFloor?: Array<AlertStatsGroupRow<{ floorId?: string; floorName?: string }>>;
  byCategory?: Array<AlertStatsGroupRow<{ category?: string }>>;
  byFloorCategory?: Array<
    AlertStatsGroupRow<{
      floorId?: string;
      floorName?: string;
      category?: string;
    }>
  >;
  byZoneCategory?: Array<
    AlertStatsGroupRow<{
      zoneId?: string;
      zoneName?: string;
      category?: string;
    }>
  >;
  byType?: Array<AlertStatsGroupRow<{ type?: string }>>;
  byStatus?: Array<AlertStatsGroupRow<{ status?: string }>>;
  bySeverity?: Array<AlertStatsGroupRow<{ severity?: string }>>;
};

const AI_RULE_ALERT_TYPES = new Set([
  'ai_rule_queue_threshold',
  'ai_rule_dwell_threshold',
  'ai_rule_restricted_presence',
  'crowd_threshold_exceeded',
]);

const BUILT_IN_ALERT_TYPES = new Set(
  DEFAULT_ALERT_TYPES.map((entry) => entry.key),
);

const truncatePayload = (
  payload?: Record<string, unknown>,
  localeInput?: unknown,
) => {
  if (!payload) {
    return '';
  }

  const labelContext = localeInput && typeof localeInput === 'object'
    ? localeInput as { typeLabel?: string; presentation?: { typeLabel?: string } }
    : undefined;
  const configuredLabel = labelContext?.presentation?.typeLabel ?? labelContext?.typeLabel;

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
  ].find(
    (value): value is string =>
      typeof value === 'string' &&
      Boolean(value.trim()) &&
      !/^[\[{]/.test(value.trim()),
  );
  if (explicitSummary) {
    return explicitSummary.trim().slice(0, 300);
  }
  if (aiRule) {
    const alertType =
      localeInput &&
      typeof localeInput === 'object' &&
      typeof (localeInput as { type?: unknown }).type === 'string'
        ? (localeInput as { type: string }).type
        : typeof payload.type === 'string'
          ? payload.type
          : 'Alert';
    return readableAlertSummary(payload, alertType, configuredLabel, localeInput);
  }

  const summaryParts: string[] = [];
  const i18n = createAlertI18n(localeInput ?? payload);
  if (payload.watchlistPersonId) {
    summaryParts.push(
      i18n.formatMessage(i18n.strings.summaryWatchlist, {
        id: String(payload.watchlistPersonId),
      }),
    );
  }
  if (payload.score || payload.similarity) {
    summaryParts.push(
      i18n.formatMessage(i18n.strings.summaryScore, {
        score: String(payload.score ?? payload.similarity),
      }),
    );
  }
  if (payload.snapshotUrl) {
    summaryParts.push(i18n.strings.snapshotAttached);
  }

  if (summaryParts.length) {
    return summaryParts.join(' | ');
  }

  const alertType =
    localeInput &&
    typeof localeInput === 'object' &&
    typeof (localeInput as { type?: unknown }).type === 'string'
      ? (localeInput as { type: string }).type
      : typeof payload.type === 'string'
        ? payload.type
        : 'Alert';
  return readableAlertSummary(payload, alertType, configuredLabel, localeInput);
};

const stringField = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;
const authoritativeName = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value : undefined;

const objectField = (value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const resolveWatchlistPersonIdFromPayload = (
  payload?: Record<string, unknown>,
) => {
  if (!payload) return undefined;
  const watchlist = objectField(payload.watchlist);
  const watchlistPerson = objectField(payload.watchlistPerson);
  const matchedPerson = objectField(payload.matchedPerson);
  return (
    stringField(payload.watchlistPersonId) ??
    stringField(payload.personId) ??
    stringField(payload.matchedPersonId) ??
    stringField(watchlist?.personId) ??
    stringField(watchlist?.id) ??
    stringField(watchlistPerson?.id) ??
    stringField(matchedPerson?.id)
  );
};

const resolveWatchlistProjectionPersonIdFromPayload = (
  payload?: Record<string, unknown>,
) => {
  const direct = resolveWatchlistPersonIdFromPayload(payload);
  if (direct || !Array.isArray(payload?.tags)) return direct;
  return payload.tags
    .find(
      (tag): tag is string =>
        typeof tag === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          tag.trim(),
        ),
    )
    ?.trim();
};
const severityToLevel = (severity: string) => {
  if (severity === 'critical' || severity === 'high') return 'critical';
  if (severity === 'medium') return 'warning';
  return 'info';
};

// The alert payload column is a Mongoose Map. `.lean()` hands back the raw
// driver object today, but normalise anyway so reading fields off a stored row
// can never silently return nothing.
const toPlainPayload = (value: unknown): Record<string, unknown> =>
  value instanceof Map
    ? (Object.fromEntries(value) as Record<string, unknown>)
    : ((value as Record<string, unknown> | undefined) ?? {});

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const resolveAlertsRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['WATCHLIST_REDIS_URL_FILE', 'REDIS_URL_FILE'],
    valueKeys: ['WATCHLIST_REDIS_URL', 'REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  });

@Injectable()
export class AppService {
  private readonly logger = new Logger(AppService.name);
  private readonly redisUrl = resolveAlertsRedisUrl();
  private readonly alertEventChannel =
    process.env.ALERTS_EVENT_CHANNEL ?? 'alerts:realtime';
  private readonly redis: Redis | null;
  private readonly topologyClient: ClientProxy;
  private readonly signedUrlCache = new Map<
    string,
    { url: string; expiresAt: number }
  >();

  constructor(
    @InjectModel(AlertEntity.name)
    private readonly alertModel: Model<AlertEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    private readonly alertTypes: AlertTypesService,
    private readonly storage: StorageService,
    private readonly notifier: NotificationService,
    private readonly watchlistEvents: WatchlistEventsService,
    @Optional()
    private readonly alertsOutbox?: AlertsOutboxStore,
    @Optional()
    @InjectModel(AlertIncidentEntity.name)
    private readonly incidentModel?: Model<AlertIncidentEntity>,
    @Optional()
    private readonly incidentJournal?: AlertsIncidentJournalService,
    @Optional()
    private readonly incidentChanges?: AlertsIncidentChangesService,
    @Optional()
    @InjectModel(AlertTriageGenerationEntity.name)
    private readonly triageGenerationModel?: Model<AlertTriageGenerationEntity>,
    @Optional()
    @Inject('NOTIFICATION_SOURCE_CAPTURE')
    private readonly notificationSourceCapture?: {
      captureInSession(session: ClientSession, input: {
        tenantId: string; eventId: string; incidentId: string; groupOpened: boolean;
      }, catalog?:CatalogCaptureSelection, admission?:GenericHttpAdmissionInput): Promise<{status:'captured';trigger:unknown}|{status:'legacy';admissionEventId?:string}|{status:'held';reason:string}>;
      captureUnlinkedInSession(session:ClientSession,input:{tenantId:string;eventId:string}):Promise<{status:'legacy';admissionEventId:string}>;
      classifyReplay(tenantId:string,eventId:string,registryId:string,admission?:GenericHttpAdmissionInput):Promise<{status:'captured';trigger:unknown}|{status:'legacy'}|{status:'unavailable'}>;
      process(trigger:unknown):Promise<unknown>;
      completeLegacyAdmission(tenantId:string,eventId:string):Promise<unknown>;
    },
    @Optional() private readonly manualWorkspace?: AlertsWorkspaceStore,
    @Optional() private readonly mediaUploads?: AlertMediaUploadGrantService,
    @Optional() private readonly ticketingNativeOpening?: TicketingNativeOpeningProducer,
  ) {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      defaultHost: 'topology-service',
    });

    if (!this.redisUrl) {
      this.logger.warn(
        'Redis URL is not configured; alert realtime fanout is disabled.',
      );
      this.redis = null;
      return;
    }

    this.redis = new Redis(this.redisUrl, { lazyConnect: true });
  }

  private mongoTransactionConnection():
    | {
        transaction?: <T>(
          operation: (session: ClientSession) => Promise<T>,
        ) => Promise<T>;
        startSession?: () => Promise<ClientSession>;
      }
    | undefined {
    const connection = (
      this.alertModel as unknown as
        | {
            db?: {
              transaction?: <T>(
                operation: (session: ClientSession) => Promise<T>,
              ) => Promise<T>;
              startSession?: () => Promise<ClientSession>;
            };
          }
        | undefined
    )?.db;
    return typeof connection?.transaction === 'function' ||
      typeof connection?.startSession === 'function'
      ? connection
      : undefined;
  }

  private async withMongoTransaction<T>(
    operation: (session?: ClientSession) => Promise<T>,
  ): Promise<T> {
    const connection = this.mongoTransactionConnection();
    if (!connection) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error(
          'Mongo transactions are required for alert incident facts',
        );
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
      let result!: T;
      await session.withTransaction(async () => {
        result = await operation(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }

  private requireRuleEpisodePersistence() {
    if (
      !this.mongoTransactionConnection() ||
      !this.incidentModel ||
      !this.incidentJournal ||
      !this.incidentChanges
    ) {
      throw new ServiceUnavailableException(
        'Canonical rule episode transaction owners are unavailable',
      );
    }
  }

  private ruleEpisodeAck(
    input: {
      tenantId: string;
      ruleId: string;
      episodeId: string;
      sourceEventId?: string;
    },
    operation: RuleEpisodeOperation,
    incidentId: string,
    duplicate: boolean,
  ): RuleEpisodeAck {
    return {
      data: {
        status: duplicate ? 'duplicate' : 'accepted',
        tenantId: input.tenantId,
        ruleId: input.ruleId,
        episodeId: input.episodeId,
        operation,
        incidentId,
        ...(input.sourceEventId ? { sourceEventId: input.sourceEventId } : {}),
      },
    };
  }

  async openRuleEpisode(input: RuleEpisodeOpen): Promise<RuleEpisodeAck> {
    this.requireRuleEpisodePersistence();
    const opening = await this.ruleEpisodeOpening(input, false);
    const result = await this.create(
      {
        id: opening?.id ?? ruleEpisodeEventId(input, 'open'),
        cameraId: input.registryId,
        siteId: input.siteId,
        ts: Date.parse(input.openedAt),
        type: input.alertTypeKey,
        alertTypeKey: input.alertTypeKey,
        payload: {
          aiRule: {
            ...input,
            eventId: input.sourceEventId,
            ruleVersion: input.ruleRevisionId,
            metrics: input.measuredEvidence,
          },
        },
      },
      input.tenantId,
      {
        registryId: input.registryId,
        ruleId: input.ruleId,
        episodeId: input.episodeId,
        operation: 'open',
        payloadHash: ruleEpisodeHash(input),
        sourceEventId: input.sourceEventId,
        severityOverride: input.severityOverride,
      },
    );
    if (!('incidentId' in result) || !result.incidentId)
      throw new ServiceUnavailableException(
        'Canonical rule episode receipt is unavailable',
      );
    return this.ruleEpisodeAck(
      input,
      'open',
      result.incidentId,
      'duplicate' in result && Boolean(result.duplicate),
    );
  }

  private async ruleEpisodeOpening(
    input: { tenantId: string; ruleId: string; episodeId: string; registryId?: string },
    required = true,
    session?: ClientSession,
  ) {
    const query = this.alertModel.find({ tenantId: input.tenantId,
      'payload.aiRule.ruleId': input.ruleId, 'payload.aiRule.episodeId': input.episodeId,
      ruleEpisodeOperation: 'open' }).limit(2);
    if (session) query.session(session);
    const openings = await query.lean().exec();
    if (!openings.length) {
      if (!required) return undefined;
      throw new NotFoundException('Canonical rule episode is not known');
    }
    if (openings.length !== 1)
      throw new ConflictException('Canonical rule episode opening is ambiguous');
    const opening = openings[0];
    const { eventId: _eventId, ruleVersion: _ruleVersion, metrics: _metrics, ...facts } =
      objectField(toPlainPayload(opening.payload).aiRule) ?? {};
    const parsed = RuleEpisodeOpenSchema.safeParse(facts);
    if (!parsed.success || parsed.data.tenantId !== input.tenantId ||
      parsed.data.ruleId !== input.ruleId || parsed.data.episodeId !== input.episodeId ||
      parsed.data.registryId !== opening.cameraId ||
      opening.ruleEpisodeSourceEventId !== parsed.data.sourceEventId ||
      _eventId !== parsed.data.sourceEventId || _ruleVersion !== parsed.data.ruleRevisionId ||
      ruleEpisodeHash(_metrics) !== ruleEpisodeHash(parsed.data.measuredEvidence) ||
      opening.siteId !== parsed.data.siteId || opening.ts !== Date.parse(parsed.data.openedAt) ||
      ![ruleEpisodeEventId(parsed.data, 'open'), ruleEpisodeEventId({ tenantId: input.tenantId,
        ruleId: input.ruleId, episodeId: input.episodeId }, 'open')].includes(opening.id!) ||
      (input.registryId !== undefined && input.registryId !== parsed.data.registryId) ||
      ruleEpisodeHash(parsed.data) !== opening.ruleEpisodePayloadHash)
      throw new ConflictException('Canonical rule episode opening provenance conflicts');
    const incidentQuery = this.incidentModel!.findOne({ tenantId: input.tenantId,
      id: opening.incidentId, ruleId: input.ruleId, episodeId: input.episodeId, lifecycle: 'rule_episode' });
    if (session) incidentQuery.session(session);
    const incident = await incidentQuery.lean().exec();
    if (!incident || incident.cameraId !== parsed.data.registryId ||
      (incident.registryId !== undefined && incident.registryId !== parsed.data.registryId) ||
      incident.ruleEpisodeOpenHash !== opening.ruleEpisodePayloadHash)
      throw new ConflictException('Canonical rule episode owner receipt conflicts');
    return opening;
  }

  ruleEpisodeSharesConnection(connection: unknown) {
    return this.alertModel.db === connection && this.incidentModel?.db === connection;
  }

  async verifiedRuleEpisodeForTriage(input: { tenantId: string; ruleId: string; episodeId: string; registryId: string; incidentId: string }, session: ClientSession) {
    this.requireRuleEpisodePersistence();
    const opening = (await this.ruleEpisodeOpening(input, true, session))!;
    if (opening.incidentId !== input.incidentId)
      throw new ConflictException('Canonical rule episode incident does not match');
    return { ruleId: input.ruleId, episodeId: input.episodeId, registryId: opening.cameraId,
      openingAlertId: opening.id, sourceEventId: opening.ruleEpisodeSourceEventId, severity: opening.severity, siteId: opening.siteId };
  }

  async verifiedRuleEpisodeTaskOpening(input: { tenantId: string; ruleId: string; episodeId: string; registryId: string; incidentId: string }, session: ClientSession): Promise<Omit<IncidentTaskOpening, 'workspaceGeneration'>> {
    this.requireRuleEpisodePersistence();
    const opening = (await this.ruleEpisodeOpening(input, true, session))!;
    if (opening.incidentId !== input.incidentId)
      throw new ConflictException('Canonical rule episode incident does not match');
    return { version: 1, tenantId: input.tenantId, incidentId: input.incidentId,
      siteId: opening.siteId!, registryId: opening.cameraId, ruleId: input.ruleId, episodeId: input.episodeId,
      openingAlertId: opening.id!, sourceEventId: opening.ruleEpisodeSourceEventId!,
      openedAt: new Date(opening.ts).toISOString(), openingHash: opening.ruleEpisodePayloadHash! };
  }

  async verifiedRuleEpisodeOpening(input: { tenantId: string; ruleId: string; episodeId: string; registryId: string; sourceEventId: string }) {
    this.requireRuleEpisodePersistence();
    const opening = (await this.ruleEpisodeOpening(input))!;
    if (opening.ruleEpisodeSourceEventId !== input.sourceEventId)
      throw new ConflictException('Canonical rule episode source does not match');
    return { incidentId: opening.incidentId, openingAlertId: opening.id,
      sourceEventId: opening.ruleEpisodeSourceEventId, cameraId: opening.cameraId };
  }

  async observeRuleEpisode(input: RuleEpisodeObserve): Promise<RuleEpisodeAck> {
    this.requireRuleEpisodePersistence();
    const opening = (await this.ruleEpisodeOpening(input))!;
    const openingRule =
      objectField(toPlainPayload(opening.payload).aiRule) ?? {};
    // A legacy opening retains the old logical event namespace on lost-ACK retries.
    const eventIdentity = { tenantId: input.tenantId, ruleId: input.ruleId, episodeId: input.episodeId,
      ...(opening.id === ruleEpisodeEventId({ tenantId: input.tenantId, ruleId: input.ruleId,
        episodeId: input.episodeId }, 'open') ? {} : { registryId: opening.cameraId }) };
    const result = await this.create(
      {
        id: ruleEpisodeEventId(eventIdentity, 'observe', input.sourceEventId),
        cameraId: opening.cameraId,
        siteId: opening.siteId,
        ts: Date.parse(input.occurredAt),
        type: opening.type,
        alertTypeKey: opening.type,
        payload: {
          aiRule: {
            ...openingRule,
            sourceEventId: input.sourceEventId,
            occurredAt: input.occurredAt,
            measuredEvidence: input.measuredEvidence,
            metrics: input.measuredEvidence,
          },
        },
      },
      input.tenantId,
      {
        registryId: opening.cameraId,
        ruleId: input.ruleId,
        episodeId: input.episodeId,
        operation: 'observe',
        payloadHash: ruleEpisodeHash(input),
        sourceEventId: input.sourceEventId,
        severityOverride: opening.severity,
      },
    );
    if (!('incidentId' in result) || !result.incidentId)
      throw new ServiceUnavailableException(
        'Canonical rule episode receipt is unavailable',
      );
    return this.ruleEpisodeAck(
      input,
      'observe',
      result.incidentId,
      'duplicate' in result && Boolean(result.duplicate),
    );
  }

  async closeRuleEpisode(input: RuleEpisodeClose): Promise<RuleEpisodeAck> {
    this.requireRuleEpisodePersistence();
    const payloadHash = ruleEpisodeHash(input);
    return this.withMongoTransaction(async (session) => {
      if (!session)
        throw new ServiceUnavailableException(
          'Canonical rule episode transaction is unavailable',
        );
      const opening = (await this.ruleEpisodeOpening(input, true, session))!;
      const incident = await this.incidentModel!.findOne({
        tenantId: input.tenantId,
        id: opening.incidentId,
        cameraId: opening.cameraId,
        ruleId: input.ruleId,
        episodeId: input.episodeId,
        lifecycle: 'rule_episode',
      })
        .session(session)
        .lean()
        .exec();
      if (!incident)
        throw new NotFoundException('Canonical rule episode is not known');
      if (incident.ruleEpisodeCloseHash) {
        if (incident.ruleEpisodeCloseHash !== payloadHash)
          throw new ConflictException('Canonical rule episode close conflicts');
        return this.ruleEpisodeAck(input, 'close', incident.id, true);
      }
      const closedAt = Date.parse(input.closedAt);
      if (
        incident.status !== 'active' ||
        closedAt < incident.lastSeenAt ||
        closedAt < incident.firstSeenAt
      ) {
        throw new ConflictException(
          'Canonical rule episode close time or state is invalid',
        );
      }
      await this.incidentModel!.updateOne(
        { _id: incident._id, status: 'active' },
        {
          $set: {
            status: 'closed',
            closedAt,
            closeReason: input.reason,
            ruleEpisodeCloseHash: payloadHash,
            ...(input.sourceEventId
              ? { ruleEpisodeCloseSourceEventId: input.sourceEventId }
              : {}),
          },
        },
        { session },
      ).exec();
      await this.commitIncidentStatus(opening, 'closed', session, incident.firstSeenAt);
      return this.ruleEpisodeAck(input, 'close', incident.id, false);
    });
  }

  /** Module-only port: root proves current read compatibility AND original notification cutover; no route/handler here. */
  measurementRuleCountMaterializer(readiness?:{assertInSession(session:ClientSession,scope:CountScope):Promise<boolean>}):CountMaterializer {
    return {applyInSession:async(input,session)=>{
      if(!session.inTransaction())
        throw new ServiceUnavailableException('count_same_owner_transaction_required');
      if(!readiness||!await readiness.assertInSession(session,countScope(input.effect)))
        throw new ServiceUnavailableException('count_association_read_compatibility_unavailable');
      return this.applyMeasurementRuleCountInSession(input,session);
    }};
  }

  private async applyMeasurementRuleCountInSession(raw:VerifiedCountEffect,session:ClientSession) {
    this.requireRuleEpisodePersistence();
    if(!session.inTransaction())
      throw new ServiceUnavailableException('count_same_owner_transaction_required');
    const input=verifyMaterializerInput(raw),effect=input.effect,scope=countScope(effect);
    try {
      // A native operation rejects a session from another MongoClient, including for no_effect.
      await this.alertModel.findOne({tenantId:scope.tenantId,id:effect.detectionId??''})
        .select({_id:1}).session(session).maxTimeMS(3000).lean().exec();
    } catch {
      throw new ServiceUnavailableException('count_same_owner_transaction_required');
    }
    if(effect.operation==='no_effect')return {created:false,effectHash:effect.effectHash};
    const model=this.incidentModel!;
    if(!model.schema.path('sourceAssociationMode'))throw new ServiceUnavailableException('count_association_model_unavailable');
    const workflow=this.alertModel.db.models.AlertsWorkflowOutbox as Model<Record<string,any>>|undefined;
    if(!workflow)throw new ServiceUnavailableException('count_workflow_owner_unavailable');
    const incidentFilter={tenantId:scope.tenantId,cameraId:scope.registryId,ruleId:scope.ruleId,episodeId:scope.episodeId,lifecycle:'rule_episode'};
    let incident=await model.findOne(incidentFilter).session(session).lean<AlertIncidentEntity & {_id:Types.ObjectId}>().exec();
    if(effect.operation==='close'){
      const close=effect.legacyPayload as RuleEpisodeClose;
      if(!incident||(incident as any).sourceAssociationMode!=='canonical_detection_rows_v1')throw new ConflictException('count_close_owner_unavailable');
      const opening=(await this.ruleEpisodeOpening(scope,true,session))!;
      const openingFacts=objectField(toPlainPayload(opening.payload).aiRule);
      if(openingFacts?.ruleRevisionId!==input.checkpoint.ruleRevisionId||openingFacts?.ruleHash!==input.checkpoint.ruleHash)
        throw new ConflictException('count_close_opening_revision_conflict');
      if(incident.ruleEpisodeCloseHash){
        if(incident.ruleEpisodeCloseHash!==effect.legacyPayloadHash)throw new ConflictException('count_close_identity_conflict');
        return {created:false,incidentId:incident.id,effectHash:effect.effectHash};
      }
      const closedAt=Date.parse(close.closedAt);
      if(incident.status!=='active'||closedAt<incident.lastSeenAt)throw new ConflictException('count_close_time_conflict');
      const closed=await model.updateOne({_id:incident._id,status:'active'},{$set:{status:'closed',closedAt,closeReason:close.reason,
        ruleEpisodeCloseHash:effect.legacyPayloadHash,...(close.sourceEventId?{ruleEpisodeCloseSourceEventId:close.sourceEventId}:{})}},{session}).exec();
      if(closed.matchedCount!==1)throw new ConflictException('count_close_commit_conflict');
      await this.commitIncidentStatus(opening,'closed',session,incident.firstSeenAt);
      return {created:true,incidentId:incident.id,effectHash:effect.effectHash};
    }
    const id=effect.detectionId!,existing=await this.alertModel.findOne({tenantId:scope.tenantId,id}).session(session).lean().exec();
    if(existing){
      if(existing.cameraId!==scope.registryId||existing.ruleEpisodeOperation!==effect.operation||existing.ruleEpisodePayloadHash!==effect.legacyPayloadHash||
        existing.ruleEpisodeSourceEventId!==input.sourceEventId||!existing.incidentId||!incident||incident.id!==existing.incidentId)
        throw new ConflictException('count_detection_identity_conflict');
      if(effect.operation!=='open'&&incident.sourceAssociationMode!=='canonical_detection_rows_v1')
        throw new ConflictException('count_legacy_bridge_unavailable');
      if(effect.operation==='open'&&incident.sourceAssociationMode!=='canonical_detection_rows_v1'){
        // Only an exact original opening replay may bridge this one legacy episode. Readiness was
        // fenced above; unrelated incidents, ambiguous associations and incomplete lists remain held.
        const opening=await this.ruleEpisodeOpening(scope,true,session);
        if(!opening||opening.id!==id||opening.incidentId!==incident.id||incident.ruleEpisodeOpenHash!==effect.legacyPayloadHash||
          !Array.isArray(incident.sourceEventIds)||!Number.isSafeInteger(incident.detectionCount)||incident.detectionCount<1||incident.detectionCount>1024)
          throw new ConflictException('count_legacy_bridge_unavailable');
        const associations=await this.alertModel.find({tenantId:scope.tenantId,incidentId:incident.id,cameraId:scope.registryId})
          .select({id:1,ts:1}).sort({ts:1,_id:1}).limit(1025).session(session).lean().exec();
        const ids=associations.map(row=>row.id??row._id.toString()),retained=incident.sourceEventIds;
        if(ids.length!==incident.detectionCount||ids.length!==retained.length||new Set(ids).size!==ids.length||
          ids.some((value,index)=>value!==retained[index])||!ids.includes(id)||associations[0]?.ts!==incident.firstSeenAt||
          associations.at(-1)?.ts!==incident.lastSeenAt)throw new ConflictException('count_legacy_bridge_unavailable');
        const records=this.alertModel.db.models[RESPONSE_POLICY_MODEL] as Model<Record<string,any>>|undefined;
        if(!records)throw new ServiceUnavailableException('count_legacy_bridge_unavailable');
        const bridge={version:1,tenantId:scope.tenantId,registryId:scope.registryId,ruleId:scope.ruleId,episodeId:scope.episodeId,
          incidentId:incident.id,openingId:id,openingHash:effect.legacyPayloadHash,associationHash:ownerHash(ids),detectionCount:ids.length};
        const key={tenantId:scope.tenantId,policyId:sourceControlPolicyId(scope.tenantId),kind:'d4.count-association-bridge',key:ownerHash([scope,incident.id])};
        const prior=await records.findOne(key).session(session).lean().exec();
        if(prior&&ownerHash(prior.data)!==ownerHash(bridge))throw new ConflictException('count_legacy_bridge_conflict');
        if(!prior)await records.create([{...key,data:bridge}],{session});
        const changed=await model.updateOne({_id:incident._id,sourceAssociationMode:{$exists:false},sourceEventIds:retained,
          detectionCount:incident.detectionCount,ruleEpisodeOpenHash:effect.legacyPayloadHash},{$set:{sourceAssociationMode:'canonical_detection_rows_v1'}},{session}).exec();
        if(changed.matchedCount!==1)throw new ConflictException('count_legacy_bridge_conflict');
      }
      // An earlier unknown row is retained verbatim. Exact proof is attached to child progress, never borrowed from a later reading.
      return {created:false,detectionId:id,incidentId:existing.incidentId,effectHash:effect.effectHash};
    }
    let payload:Record<string,unknown>,opening:RuleEpisodeOpen,type:string,category:AlertEntity['category'],severity:string,typeLabel:string|undefined;
    if(effect.operation==='open'){
      if(incident)throw new ConflictException('count_episode_already_exists');
      opening=RuleEpisodeOpenSchema.parse(effect.legacyPayload);
      const configured=await this.alertTypes.resolve(scope.tenantId,opening.alertTypeKey,{cameraId:scope.registryId,siteId:opening.siteId});
      if(!configured)throw new ServiceUnavailableException('count_opening_taxonomy_unavailable');
      type=opening.alertTypeKey;category=configured.category;severity=opening.severityOverride??configured.defaultSeverity;typeLabel=configured.label;
      payload={aiRule:{...opening,eventId:opening.sourceEventId,ruleVersion:opening.ruleRevisionId,metrics:opening.measuredEvidence}};
    }else{
      if(!incident||(incident as any).sourceAssociationMode!=='canonical_detection_rows_v1'||incident.status!=='active')
        throw new ConflictException('count_opening_owner_unavailable');
      const source=(await this.ruleEpisodeOpening(scope,true,session))!,facts=objectField(toPlainPayload(source.payload).aiRule)!;
      const {eventId:_event,ruleVersion:_version,metrics:_metrics,...original}=facts;
      opening=RuleEpisodeOpenSchema.parse(original);
      if(opening.ruleRevisionId!==input.checkpoint.ruleRevisionId||opening.ruleHash!==input.checkpoint.ruleHash||
        opening.geometryRevisionId!==input.checkpoint.geometry.revisionId||opening.calibrationVersion!==input.checkpoint.geometry.calibrationVersion)
        throw new ConflictException('count_observation_opening_revision_conflict');
      const observed=effect.legacyPayload as RuleEpisodeObserve;
      payload={aiRule:{...facts,sourceEventId:observed.sourceEventId,occurredAt:observed.occurredAt,
        measuredEvidence:observed.measuredEvidence,metrics:observed.measuredEvidence}};
      type=source.type;category=source.category;severity=source.severity;typeLabel=source.typeLabel;
    }
    payload.measurementRuleCounts={version:1,decisionId:input.decisionId,decisionHash:input.checkpoint.payloadHash,effectHash:effect.effectHash,
      queueDecisionState:input.queueDecisionState,streamGeneration:scope.streamGeneration};
    const ts=Date.parse(input.checkpoint.occurredAt),dedupeKey=this.buildDedupeKey({tenantId:scope.tenantId,explicitId:id,cameraId:scope.registryId,ts,type,payload});
    const doc=new this.alertModel({id,dedupeKey,tenantId:scope.tenantId,cameraId:scope.registryId,siteId:opening.siteId,ts,type,category,severity,typeLabel,
      payload,alertTags:[],notifications:{},status:'active',receivedAt:Date.now(),originalEventType:type,incidentStatus:'active',
      queueProvenance:input.queueProvenance,ruleEpisodeOperation:effect.operation,ruleEpisodePayloadHash:effect.legacyPayloadHash,ruleEpisodeSourceEventId:input.sourceEventId});
    await this.incidentChanges!.beginNewHistoryInSession(scope.tenantId,session);
    await doc.save({session});
    if(!incident){
      const summary=readableAlertSummary(payload,type,typeLabel),event=incidentListEvent(doc,id,payload);
      const created=new model({id:randomUUID(),...incidentFilter,registryId:scope.registryId,activeMatchKey:`rule-episode:${ruleEpisodeHash([scope.tenantId,scope.registryId,scope.ruleId,scope.episodeId])}`,
        status:'active',severity,severityRank:incidentSeverityRank(severity),type,category,siteId:opening.siteId,ruleVersion:opening.ruleRevisionId,
        firstSeenAt:ts,lastSeenAt:ts,detectionCount:1,summary,alertTags:[],latestEventId:id,latestEventAt:ts,
        ...(event?{listProjection:{latestEvent:event}}:{}),sourceEventIds:[id],sourceAssociationMode:'canonical_detection_rows_v1',
        ruleEpisodeOpenHash:effect.legacyPayloadHash});
      await created.save({session});incident=created.toObject();
    }else{
      const event=incidentListEvent(doc,id,payload);
      const updated=await model.updateOne({_id:incident._id,status:'active',sourceAssociationMode:'canonical_detection_rows_v1'},{$inc:{detectionCount:1},
        $min:{firstSeenAt:ts},$max:{lastSeenAt:ts},...(ts>=(incident.latestEventAt??0)?{$set:{latestEventId:id,latestEventAt:ts,
          ...(event?{'listProjection.latestEvent':event}:{})}}:{})},{session}).exec();
      if(updated.matchedCount!==1)throw new ConflictException('count_detection_commit_conflict');
    }
    const date=new Date(ts),day=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate()));
    await this.alertModel.db.collection('alerts_daily').updateOne({tenantId:scope.tenantId,cameraId:scope.registryId,day},
      {$setOnInsert:{tenantId:scope.tenantId,cameraId:scope.registryId,day},$inc:{total:1,[`byType.${type}`]:1,[`byCategory.${category}`]:1}},{session,upsert:true});
    await this.storeAlertIncidentLink(doc,id,incident.id,false,session,incident.status,Math.min(incident.firstSeenAt,ts));
    if(ts<incident.firstSeenAt){
      const opening=(await this.ruleEpisodeOpening(scope,true,session))!;
      await this.commitIncidentStatus(opening,incident.status,session,ts);
    }
    await workflow.updateOne({tenantId:scope.tenantId,idempotencyKey:`canonical-count:${ownerHash([scope,id])}`},{$setOnInsert:{tenantId:scope.tenantId,
      eventType:'alerts.rule-count.materialized.v1',aggregateId:id,payload:{detectionId:id,incidentId:incident.id,cameraId:scope.registryId,
        decisionId:input.decisionId,decisionHash:input.checkpoint.payloadHash,effectHash:effect.effectHash,bundleHash:input.originalEffects.bundleHash,
        occurredAt:new Date(ts).toISOString(),historicalProjection:true,notificationEligible:false},status:'pending',attemptCount:0,nextAttemptAt:new Date()}},{upsert:true,session}).exec();
    return {created:true,detectionId:id,incidentId:incident.id,effectHash:effect.effectHash};
  }

  /** Root's compatibility call sites use actual rows for new headers; legacy arrays stay untouched. */
  private async measurementRuleCountAssociationIds(tenantId:string,incidentId:string,cameraId:string){
    // shortcut: old unpaged responses still enumerate every ID; bound responses only after negotiated pagination.
    const result:string[]=[];
    const rows=this.alertModel.find({tenantId,incidentId,cameraId}).select({id:1}).sort({ts:1,_id:1}).lean().cursor({batchSize:250});
    for await(const row of rows)result.push(row.id??row._id.toString());
    return result;
  }

  /** Manual user cases are separate from rule detections and never trigger automated delivery. */
  async commitManualIncident(input: Parameters<ManualIncidentTransactionPort['commit']>[0]) {
    if (!this.manualWorkspace || !this.incidentModel || !this.incidentChanges || !this.manualWorkspace.sharesConnection(this.alertModel.db) || this.incidentModel.db !== this.alertModel.db)
      throw new ServiceUnavailableException('Manual incident owner is unavailable');
    const incidentModel = this.incidentModel;
    // Bounded current Topology read before the database transaction; no RPC is held in it.
    const response = await firstValueFrom(this.topologyClient.send<{ data?: unknown }>({ cmd: 'cameras.list' },
      this.withInternalToken({ tenantId: input.tenantId, query: { cameraRef: input.registryId, limit: 2 } })).pipe(timeout(5000)));
    if (!Array.isArray(response?.data) || response.data.length !== 1) throw new ServiceUnavailableException('Manual incident camera unavailable');
    const camera = response.data[0] as Record<string, unknown>;
    if (camera.id !== input.registryId || camera.tenantId !== input.tenantId || typeof camera.siteId !== 'string' || !camera.siteId.trim() || camera.siteArchived === true || camera.permitted === false || !input.allowedCameraIds.includes(input.registryId))
      throw new ServiceUnavailableException('Manual incident camera unavailable');
    const siteId = camera.siteId.trim(); const cameraObservedAt = Date.now();
    const cameraObservationHash = createHash('sha256').update(JSON.stringify([input.tenantId, input.registryId, siteId, cameraObservedAt])).digest('hex');
    const key = `manual:${createHash('sha256').update(JSON.stringify([input.tenantId, input.commandId])).digest('hex')}`;
    return this.manualWorkspace.transaction(input.tenantId, async session => {
      const existing = await this.alertModel.findOne({ tenantId: input.tenantId, dedupeKey: key }).session(session).lean().exec();
      if (existing) {
        if (existing.manualOrigin?.commandHash !== input.digest || existing.manualOrigin.actorId !== input.actorId || existing.cameraId !== input.registryId || !existing.id || !existing.incidentId)
          throw new ConflictException('Manual incident command conflict');
        return { digest: existing.manualOrigin.commandHash, result: { incidentId: existing.incidentId, eventId: existing.id, manual: true as const } };
      }
      const now = Date.now(); const eventId = `manual:${randomUUID()}`; const incidentId = `manual:${randomUUID()}`;
      const payload = { sourceSystem: 'manual', title: input.summary, summary: input.summary };
      const manualOrigin = { actorId: input.actorId, commandHash: input.digest, cameraObservedAt, cameraObservationHash };
      const event = new this.alertModel({ id: eventId, dedupeKey: key, incidentId, tenantId: input.tenantId, cameraId: input.registryId,
        siteId, ts: now, type: 'manual_incident', typeLabel: 'Manual incident', severity: input.severity, status: 'new',
        incidentStatus: 'active', incidentFirstSeenAt: now, receivedAt: now, payload, manualOrigin,
        queueProvenance: { version: 1, classification: 'unknown', reason: 'source_classification_unverified' } });
      await this.incidentChanges!.beginNewHistoryInSession(input.tenantId, session);
      await event.save({ session });
      const projected = incidentListEvent(event as unknown as AlertEntity & { _id: Types.ObjectId }, eventId, payload);
      if (!projected) throw new ServiceUnavailableException('Manual incident projection unavailable');
      const incident = new incidentModel({ id: incidentId, tenantId: input.tenantId, cameraId: input.registryId, siteId,
        activeMatchKey: key, lifecycle: 'manual', manualOrigin: { actorId: input.actorId, cameraObservedAt, cameraObservationHash }, status: 'active', triageStatus: 'new', triageVersion: 0,
        severity: input.severity, severityRank: incidentSeverityRank(input.severity), type: 'manual_incident', firstSeenAt: now, lastSeenAt: now,
        detectionCount: 1, summary: input.summary, alertTags: [], latestEventId: eventId, latestEventAt: now, sourceEventIds: [eventId], listProjection: { latestEvent: projected } });
      await incident.save({ session });
      const facts = alertIncidentDetectionFacts(event as unknown as AlertEntity, eventId, incidentId);
      await this.incidentChanges!.appendInSession({ tenantId: input.tenantId, sourceEventId: eventId, operation: 'create', before: null, after: facts, queueOperation: 'no_queue_change', queueBefore: null, queueAfter: null }, session);
      return { digest: input.digest, result: { incidentId, eventId, manual: true as const } };
    });
  }
  usesNotificationSourceCapture(runtime:unknown):boolean { return runtime!==undefined&&runtime!==null&&this.notificationSourceCapture===runtime; }

  private alertCameraIdentity(tenantId:string,lookup:CameraLookupResult):string {
    const camera=lookup.camera,localId=(camera as {_id?:unknown})._id;
    if(lookup.source==='local'&&!localId)throw new ServiceUnavailableException('alert_ingest_camera_admission_unavailable');
    return ruleEpisodeHash(['alert-ingest-camera-resolution.v1',tenantId,lookup.source,
      camera.id,camera.tenantId,camera.agentId,camera.cameraId,camera.siteId,camera.permitted,lookup.source==='local'?String(localId):null]);
  }

  async preflightAlertIngestCamera(tenantId:string,dto:AlertCreateInput,inputHash:string) {
    const started = performance.now();
    const fixture = ticketingNotificationFixture(dto.id, undefined, tenantId);
    const trace = fixture && Date.now() < fixture.expiresAtMs ? (stage: string) => {
      this.logger.log({ event: 'alert_ingest_camera_owner_stage', stage,
        elapsedMs: Math.round(performance.now() - started) });
    } : undefined;
    trace?.('received');
    const payload:Record<string,unknown>={...(dto.payload??{})};if(dto.snapshotUrl&&!payload.snapshotUrl)payload.snapshotUrl=dto.snapshotUrl;
    if(dto.watchlistPersonId)payload.watchlistPersonId??=dto.watchlistPersonId;
    const normalized={...dto,cameraId:normalizeId(dto.cameraId)??dto.cameraId,agentId:normalizeId(dto.agentId)??dto.agentId,
      siteId:this.toOptionalString(dto.siteId),zoneId:normalizeId(dto.zoneId)??dto.zoneId,floorId:normalizeId(dto.floorId)??dto.floorId};
    const lookup=await this.resolveAlertCameraDoc(tenantId,normalized,payload,false,true,{ started, trace });
    if(!lookup||lookup.camera.permitted===false||!lookup.camera.id)throw new ServiceUnavailableException('alert_ingest_camera_admission_unavailable');
    const canonicalRegistryId=normalizeId(this.toOptionalString(lookup.camera.id))??normalized.cameraId;
    return {version:1 as const,tenantId,inputHash,canonicalRegistryId,resolutionIdentityHash:this.alertCameraIdentity(tenantId,lookup)};
  }

  async createFromWatchlistRecognition(dto: AlertCreateInput, tenantId: string, lookupOnly: boolean) {
    const id = dto.id;
    if (typeof lookupOnly !== 'boolean' || !id ||
        !new RegExp('^' + WATCHLIST_RECOGNITION_ALERT_PREFIX + '[0-9a-f]{64}$').test(id) ||
        dto.type !== 'watchlist_match' || !dto.watchlistPersonId) {
      throw new BadRequestException('Invalid saved Watchlist recognition');
    }
    const result = lookupOnly
      ? { id, suppressed: true, reason: 'watchlist_recognition_historical' }
      : await this.create(dto, tenantId);
    if (!('suppressed' in result) || result.suppressed !== true) return result;
    const committed = await this.alertModel.findOne({ tenantId, id }).lean().exec();
    if (!committed) return result;
    if (committed.cameraId !== dto.cameraId || committed.watchlistPersonId !== dto.watchlistPersonId || committed.ts !== dto.ts)
      throw new ConflictException('Watchlist recognition alert identity conflict');
    return { id };
  }

  async create(
    dto: AlertCreateInput,
    tenantId: string,
    canonical?: TrustedRuleEpisode,
    source?: 'external',
    healthAdmission?: (session: ClientSession, existing?: AlertEntity) => Promise<void>,
    cameraAdmission?: AlertIngestCameraAdmission,
    fixtureEnvelope?: unknown,
  ) {
    if (source === 'external' && dto.id?.toLowerCase().startsWith(WATCHLIST_RECOGNITION_ALERT_PREFIX))
      throw new BadRequestException('Alert ID is reserved for Watchlist');
    const fixture = ticketingNotificationFixture(dto.id, cameraAdmission?.principalId, tenantId);
    if (fixture && (source !== 'external' || !cameraAdmission || canonical || healthAdmission))
      throw new ConflictException('ticketing_notification_fixture_scope_conflict');
    if (healthAdmission && !this.notificationSourceCapture)
      throw new ServiceUnavailableException('health_source_capture_required');
    if (source === 'external' && !dto.snapshotUpload) throw new BadRequestException('external alert media requires an owner upload reference');
    if (canonical) {
      this.requireRuleEpisodePersistence();
      const committed = await this.alertModel
        .findOne({ tenantId, id: dto.id })
        .lean()
        .exec();
      if (committed) {
        verifyTicketingFixtureReplay(committed, undefined, fixture);
        return this.replayRuleEpisodeDetection(committed, canonical);
      }
    }
    const { recordingFrame, ...payload } = dto.payload ?? {};
    if (dto.snapshotUrl && !payload.snapshotUrl) {
      payload.snapshotUrl = dto.snapshotUrl;
    }
    if (dto.watchlistPersonId) {
      payload.watchlistPersonId ??= dto.watchlistPersonId;
    }

    const normalizedCameraId = normalizeId(dto.cameraId) ?? dto.cameraId;
    const normalizedAgentId = normalizeId(dto.agentId) ?? dto.agentId;
    const normalizedSiteId = this.toOptionalString(dto.siteId);
    const normalizedZoneId =
      normalizeId(dto.zoneId) ??
      normalizeId(payload.zoneId as string | undefined);
    const normalizedFloorId =
      normalizeId(dto.floorId) ??
      normalizeId(payload.floorId as string | undefined);
    if (normalizedZoneId) {
      payload.zoneId = normalizedZoneId;
    }
    if (normalizedFloorId) {
      payload.floorId = normalizedFloorId;
    }
    const normalizedWatchlistId =
      resolveWatchlistPersonIdFromPayload(payload) ??
      stringField(dto.watchlistPersonId) ??
      (normalizeId(dto.type) === 'watchlist_match' ||
      payload.watchlistHit === true ||
      payload.watchlist_match === true
        ? resolveWatchlistProjectionPersonIdFromPayload(payload)
        : undefined);
    if (normalizedWatchlistId) {
      payload.watchlistPersonId = normalizedWatchlistId;
    }
    let normalizedType = normalizeId(dto.type) ?? dto.type;
    if (
      !normalizedWatchlistId &&
      (normalizedType === 'watchlist_match' ||
        payload.watchlistHit === true ||
        payload.watchlist_match === true)
    ) {
      return this.suppressAlert({
        tenantId,
        alertId: dto.id,
        type: normalizedType,
        cameraId: normalizedCameraId,
        reason: 'watchlist_person_not_found_or_wrong_tenant',
      });
    }
    const aiRuleAlertTypeKey = normalizeId(
      objectField(payload.aiRule)?.alertTypeKey as string | undefined,
    );
    const requestedAlertTypeKey = normalizeId(dto.alertTypeKey);
    if (
      aiRuleAlertTypeKey &&
      requestedAlertTypeKey &&
      aiRuleAlertTypeKey !== requestedAlertTypeKey
    ) {
      throw new BadRequestException(
        'Alert type does not match the saved AI rule mapping',
      );
    }
    const mappedAlertTypeKey = requestedAlertTypeKey ?? aiRuleAlertTypeKey;
    if (mappedAlertTypeKey && normalizedType !== mappedAlertTypeKey) {
      throw new BadRequestException(
        'Alert type does not match the saved AI rule mapping',
      );
    }

    const normalizedDto = {
      ...dto,
      cameraId: normalizedCameraId,
      agentId: normalizedAgentId,
      siteId: normalizedSiteId,
      zoneId: normalizedZoneId ?? dto.zoneId,
      floorId: normalizedFloorId ?? dto.floorId,
    };

    const cameraLookup = await this.resolveAlertCameraDoc(
      tenantId,
      normalizedDto as AlertCreateInput,
      payload,
      Boolean(canonical),
      Boolean(cameraAdmission),
    );
    const cameraDoc = cameraLookup?.camera;
    if (!cameraDoc) {
      throw new BadRequestException(
        `Camera "${dto.cameraId}" is not registered`,
      );
    }
    const resolvedCameraId =
      normalizeId(this.toOptionalString(cameraDoc.id)) ?? normalizedCameraId;
    if (cameraAdmission && (!cameraLookup || cameraDoc.permitted===false || cameraAdmission.tenantId!==tenantId || cameraAdmission.canonicalRegistryId!==resolvedCameraId || cameraAdmission.resolutionIdentityHash!==this.alertCameraIdentity(tenantId,cameraLookup)))
      throw new ConflictException('alert_ingest_camera_admission_unavailable');
    if (canonical && canonical.registryId !== resolvedCameraId)
      throw new ConflictException('Canonical rule episode camera conflicts');
    const resolvedDto = {
      ...(normalizedDto as AlertCreateInput),
      cameraId: resolvedCameraId,
    };
    const context = this.buildContext(resolvedDto, payload, cameraDoc);
    const trustedTopologyCamera = cameraLookup?.source === 'topology';
    const cameraAgentId = normalizeId(cameraDoc.agentId);
    const cameraSiteId = this.toOptionalString(cameraDoc.siteId);
    if (
      normalizedAgentId &&
      cameraAgentId &&
      normalizedAgentId !== cameraAgentId
    ) {
      throw new BadRequestException(
        `Alert agentId "${dto.agentId}" does not match camera`,
      );
    }
    if (normalizedSiteId && cameraSiteId && normalizedSiteId !== cameraSiteId) {
      throw new BadRequestException(
        `Alert siteId "${dto.siteId}" does not match camera`,
      );
    }

    const agentLookupId = normalizedAgentId ?? cameraAgentId;
    const agentDoc = agentLookupId
      ? await this.agentModel.findOne({ id: agentLookupId, tenantId }).lean()
      : null;
    if (normalizedAgentId && !agentDoc && !trustedTopologyCamera) {
      throw new BadRequestException(`Agent "${dto.agentId}" is not registered`);
    }
    const resolvedZoneId = normalizedZoneId ?? normalizeId(cameraDoc.zoneId);
    const zoneDoc = resolvedZoneId
      ? await this.zoneModel.findOne({ id: resolvedZoneId, tenantId }).lean()
      : null;
    if (normalizedZoneId && !zoneDoc && !trustedTopologyCamera) {
      throw new BadRequestException(`Zone "${dto.zoneId}" is not registered`);
    }
    const cameraZoneId = normalizeId(cameraDoc.zoneId);
    if (normalizedZoneId && cameraZoneId && normalizedZoneId !== cameraZoneId) {
      throw new BadRequestException(
        `Zone "${dto.zoneId}" does not match camera`,
      );
    }
    if (zoneDoc && cameraAgentId) {
      const zoneFloorId = normalizeId(zoneDoc.floorId);
      if (zoneFloorId && zoneFloorId !== cameraAgentId) {
        throw new BadRequestException(
          `Zone "${resolvedZoneId}" does not match camera floor`,
        );
      }
    }
    if (normalizedFloorId) {
      const cameraFloorLabel = normalizeId(cameraDoc.floorLabel);
      const matchesAgent = cameraAgentId && normalizedFloorId === cameraAgentId;
      const matchesLabel =
        cameraFloorLabel && normalizedFloorId === cameraFloorLabel;
      const matchesAgentDoc =
        agentDoc?.id && normalizedFloorId === normalizeId(agentDoc.id);
      if (!matchesAgent && !matchesLabel && !matchesAgentDoc) {
        throw new BadRequestException(
          `Alert floorId "${dto.floorId}" does not match camera`,
        );
      }
      if (zoneDoc) {
        const zoneFloorId = normalizeId(zoneDoc.floorId);
        if (zoneFloorId && normalizedFloorId !== zoneFloorId) {
          throw new BadRequestException(
            `Alert floorId "${dto.floorId}" does not match zone`,
          );
        }
      }
    }
    if (normalizedSiteId && agentDoc?.siteId) {
      const agentSiteId = this.toOptionalString(agentDoc.siteId);
      if (agentSiteId && normalizedSiteId !== agentSiteId) {
        throw new BadRequestException(
          `Alert siteId "${dto.siteId}" does not match agent`,
        );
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
        tenantId,
        personId: watchlistPolicy.person.id,
        alertId: dto.id,
        cameraId: resolvedCameraId,
        ts: dto.ts,
        payload,
      });
      if (reason)
        return this.suppressAlert({
          tenantId,
          alertId: dto.id,
          type: normalizedType,
          cameraId: resolvedCameraId,
          reason,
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
        normalizeId(watchlistPolicy.alertTypeKey) ??
        watchlistPolicy.alertTypeKey;
    }

    const cameraName = authoritativeName(cameraDoc.name);
    const floorName = authoritativeName(agentDoc?.name);
    // AI geometry is a rule reference, never an inventory zone name.
    const zoneName = authoritativeName(zoneDoc?.name);
    let alertType = await this.resolveAlertType(
      tenantId,
      normalizedType,
      context,
    );
    const ordinaryCatalogEvent=eligibleCatalogEvent({source,cameraAdmitted:!!cameraAdmission,canonical:!!canonical,health:!!healthAdmission,
      watchlistId:normalizedWatchlistId,type:normalizedType,payload});
    const genericAdmission:GenericHttpAdmissionInput|undefined=ordinaryCatalogEvent&&cameraAdmission&&dto.id?{
      tenantId,registryId:resolvedCameraId,eventId:dto.id,principalType:cameraAdmission.principalType,
      principalId:cameraAdmission.principalId,inputHash:cameraAdmission.inputHash,cameraIdentityHash:cameraAdmission.resolutionIdentityHash,
      occurredAtMs:dto.ts,receivedAtMs:Date.now(),
    }:undefined;
    let catalogCapture:CatalogCaptureSelection|undefined;
    if(ordinaryCatalogEvent){
      const authoritative={cameraId:resolvedCameraId,siteId:cameraSiteId,agentId:cameraAgentId,
        zoneId:cameraZoneId,floorId:normalizeId(cameraDoc.floorLabel)??cameraAgentId};
      const parsed=CatalogSelectionContextSchema.safeParse(authoritative);
      const matches=parsed.success&&(['cameraId','siteId','agentId','zoneId','floorId'] as const).every(key=>context[key]===parsed.data[key]);
      const selection=matches&&parsed.success?await this.alertTypes.resolveCatalogSelection(tenantId,normalizedType,parsed.data):null;
      catalogCapture={eligible:true,selection};
      if(selection)alertType=selection.definition;
    }
    if (fixture) assertTicketingFixtureSource(fixture, genericAdmission, cameraSiteId, catalogCapture?.selection?.revision);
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
      throw new BadRequestException(
        `Alert type "${dto.type}" is not configured`,
      );
    }
    const globalWatchlistPolicy = normalizedWatchlistId ? alertType : null;
    if (
      normalizedWatchlistId &&
      !watchlistPolicy?.alertTypeKey &&
      alertType.alertTypeKey &&
      alertType.alertTypeKey !== normalizedType
    ) {
      normalizedType =
        normalizeId(alertType.alertTypeKey) ?? alertType.alertTypeKey;
      const targetAlertType = await this.resolveAlertType(
        tenantId,
        normalizedType,
        context,
      );
      if (!targetAlertType) {
        throw new BadRequestException(
          `Alert type "${normalizedType}" is not configured`,
        );
      }
      alertType = targetAlertType;
    }
    if (
      normalizedWatchlistId &&
      globalWatchlistPolicy?.schedule &&
      !this.isScheduleActive(globalWatchlistPolicy.schedule, dto.ts)
    ) {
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
    const notifications =
      watchlistPolicy?.notifications ??
      globalWatchlistPolicy?.notifications ??
      alertType.notifications;

    const severity =
      canonical?.severityOverride ??
      this.alertTypes.resolveSeverity(
        alertType.thresholds,
        watchlistPolicy?.severity ??
          (normalizedWatchlistId
            ? globalWatchlistPolicy?.defaultSeverity
            : undefined) ??
          (mappedAlertTypeKey ? undefined : dto.severity),
        payload,
        alertType.defaultSeverity,
      );

    const inlineSnapshot = (payload as Record<string, unknown> | undefined)
      ?.snapshotUrl as string | undefined;
    if (inlineSnapshot?.startsWith('data:')) {
      const bucket = process.env.GCS_ALERTS_BUCKET;
      if (bucket && this.storage.isEnabled()) {
        try {
          const { url } = await this.storage.uploadDataUrl(
            bucket,
            `tenants/${tenantId}/alerts/${dto.id ?? randomUUID()}`,
            inlineSnapshot,
          );
          payload.snapshotUrl = url;
        } catch (error) {
          this.logger.warn(
            `Failed to upload alert snapshot to GCS: ${errorMessage(error)}`,
          );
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
    const verifiedMedia: Partial<Record<'snapshot' | 'alertRecording', VerifiedAlertUpload>> = {};
    // Camera admission binds the producer claim; the clip grant binds its exact retained bytes.
    const declaredFrame = source === 'external' && cameraAdmission ? CatalogRecordingFrameSchema.safeParse(recordingFrame) : undefined;
    const frame = declaredFrame?.success && declaredFrame.data.atUtc === dto.ts ? declaredFrame.data : undefined;
    for (const kind of ['snapshot', 'alertRecording'] as const) {
      const pointer = kind === 'snapshot' ? dto.snapshotUpload : dto.alertRecordingUpload;
      if (!pointer) continue;
      if (!this.mediaUploads || !dto.id) throw new ServiceUnavailableException('alert media owner upload verification unavailable');
      verifiedMedia[kind] = await this.mediaUploads.verify(tenantId, dto.id, resolvedCameraId, normalizedSiteId ?? context.siteId, kind, pointer,
        [dto.ts, normalizedType, normalizedFloorId ?? context.floorId, normalizedZoneId ?? context.zoneId,
          ...(kind === 'alertRecording' && frame ? [frame] : [])]);
    }
    const boundFixture = fixture && bindTicketingFixtureUpload(fixture, genericAdmission, fixtureEnvelope, verifiedMedia.snapshot);
    const uploadedClip = verifiedMedia.alertRecording;
    const recordingFrameEvidence = frame && uploadedClip?.reference.version
      ? { grantId: uploadedClip.grant.id, objectVersion: uploadedClip.reference.version, frame }
      : undefined;
    const mediaSites = [...new Set(Object.values(verifiedMedia).map(upload => upload.grant.siteId))];
    if (mediaSites.length > 1) throw new ConflictException('alert media site changed during admission');
    const mediaSiteId = mediaSites[0] ?? normalizedSiteId ?? context.siteId;
    let existing = (await this.alertModel
      .findOne({ tenantId, dedupeKey })
      .lean()
      .exec()) as (AlertEntity & { _id?: { toString?: () => string } }) | null;
    if (existing) {
      if (existing.cameraId !== resolvedCameraId) throw new ConflictException('alert_camera_conflict');
      const isolated = verifyTicketingFixtureReplay(existing, genericAdmission, fixture);
      if (isolated) return isolated;
      if (healthAdmission) {
        await this.withMongoTransaction(async session => {
          if (!session) throw new ServiceUnavailableException('health_source_transaction_required');
          await healthAdmission(session, existing!);
        });
        return { id: existing.id, ...(existing.incidentId ? { incidentId: existing.incidentId } : {}) };
      }
      if (canonical)
        return this.replayRuleEpisodeDetection(existing, canonical);
      await this.assertGenericReplayInput(existing,genericAdmission);
      existing = await this.fillMissingAlertMedia(
        existing,
        dto,
        tenantId,
        resolvedCameraId,
        mediaSiteId,
        normalizedType,
        verifiedMedia,
        recordingFrameEvidence,
      );
      const existingId = existing.id ?? existing._id?.toString?.();
      // The row is already stored, but nothing here proves anyone was ever told
      // about it. If the first attempt died between save and notify, no
      // delivery job row was ever written, so the outbox poller has nothing to
      // retry and the alert stays silent forever. Re-drive delivery from the
      // stored row; the outbox dedupes on
      // (tenant, domain, alertId, channel, recipient), so a recipient already
      // served is not served twice. Notification runs first because it is the
      // thing that was missed. alerts_daily is deliberately NOT touched here:
      // that counter belongs to the insert, and re-running it double-counts.
      let existingIncident:
        | Awaited<ReturnType<AppService['linkAlertToIncident']>>
        | undefined;
      if (existingId) {
        const ownership=await this.replaySourceDisposition(existing,existingId,genericAdmission);
        existingIncident = await this.linkAlertToIncident(
          existing,
          existingId,
          toPlainPayload(existing.payload),
        );
        await this.handleAlert(
          {
            tenantId,
            ...this.withIncidentSummary(
              await this.toAlertEvent(
                existing,
                existingId,
                toPlainPayload(existing.payload),
              ),
              existingIncident,
            ),
          } as TenantAlertEvent['event'] & { tenantId: string },
          {
            notify: ownership.status==='legacy'&&(existingIncident?.shouldNotify??true),
          },
        );
        if(ownership.status==='legacy')await this.completeLegacyAfterNotify(tenantId,existingId);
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
      ticketingNotificationIsolation: undefined,
      tenantId,
      dedupeKey,
      ...context,
      cameraId: resolvedCameraId,
      agentId: normalizedAgentId ?? context.agentId,
      siteId: mediaSiteId,
      zoneId: normalizedZoneId ?? context.zoneId,
      floorId: normalizedFloorId ?? context.floorId,
      cameraName,
      floorName,
      zoneName,
      id: dto.id ?? undefined,
      type: normalizedType,
      severity,
      typeLabel: alertType.label,
      testReplay: isTestReplay({ payload, alertTags }),
      category,
      payload,
      alertTags,
      snapshotUrl: verifiedMedia.snapshot ? undefined : dto.snapshotUrl ?? payload.snapshotUrl,
      snapshotBucket: verifiedMedia.snapshot ? verifiedMedia.snapshot.reference.bucketName : dto.snapshotBucket ?? payload.snapshotBucket,
      snapshotObjectKey: verifiedMedia.snapshot ? verifiedMedia.snapshot.reference.objectKey : dto.snapshotObjectKey ?? payload.snapshotObjectKey,
      snapshotStoredObject: verifiedMedia.snapshot?.reference,
      snapshotUploadGrantId: verifiedMedia.snapshot?.grant.id,
      snapshotContentType: verifiedMedia.snapshot?.contentType,
      snapshotSizeBytes: verifiedMedia.snapshot?.sizeBytes,
      watchlistPersonId,
      alertRecordingUrl: verifiedMedia.alertRecording ? undefined : dto.alertRecordingUrl ?? payload.alertRecordingUrl,
      alertRecordingBucket:
        verifiedMedia.alertRecording ? verifiedMedia.alertRecording.reference.bucketName : dto.alertRecordingBucket ??
        (payload as Record<string, unknown> | undefined)?.[
          'alertRecordingBucket'
        ],
      alertRecordingObjectKey:
        verifiedMedia.alertRecording ? verifiedMedia.alertRecording.reference.objectKey : dto.alertRecordingObjectKey ??
        (payload as Record<string, unknown> | undefined)?.[
          'alertRecordingObjectKey'
        ],
      alertRecordingStoredObject: verifiedMedia.alertRecording?.reference,
      alertRecordingUploadGrantId: verifiedMedia.alertRecording?.grant.id,
      alertRecordingContentType: verifiedMedia.alertRecording?.contentType,
      alertRecordingSizeBytes: verifiedMedia.alertRecording?.sizeBytes,
      recordingFrameEvidence,
      notifications,
      ruleEpisodeOperation: canonical?.operation,
      ruleEpisodePayloadHash: canonical?.payloadHash,
      ruleEpisodeSourceEventId: canonical?.sourceEventId,
      receivedAt: Date.now(),
      originalEventType: dto.type,
      incidentStatus: 'active',
      queueProvenance: { version: 1, classification: 'unknown', reason: canonical
        ? 'matched_predicate_unavailable' : source === 'external'
          ? 'external_classification_unverified' : 'source_classification_unverified' },
    });
    const date = new Date(dto.ts);
    const dayUtc = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
    // Keep every downstream contract on the public/vendor alert id. The Mongo
    // id is only the fallback for Product-created alerts without an explicit id.
    const alertId = dto.id ?? doc._id?.toString?.() ?? `alert-${randomUUID()}`;
    doc.id = alertId;
    let incident: Awaited<ReturnType<AppService['linkAlertToIncident']>>;
    let notificationIsolated = false;
    let sourceResult:{status:'captured';trigger:unknown}|{status:'legacy';admissionEventId?:string}|{status:'held';reason:string}|undefined;
    const persistAlertFacts = () =>
      this.withMongoTransaction(async (session) => {
        for (const uploaded of Object.values(verifiedMedia)) {
          if (!session || !this.mediaUploads) throw new ServiceUnavailableException('alert media owner transaction required');
          await this.mediaUploads.consume(uploaded, session);
        }
        if (healthAdmission) {
          if (!session) throw new ServiceUnavailableException('health_source_transaction_required');
          await healthAdmission(session);
        }
        if (this.notificationSourceCapture && !session)
          throw new ServiceUnavailableException('notification_original_source_transaction_required');
        if (session && this.incidentChanges)
          await this.incidentChanges.beginNewHistoryInSession(
            tenantId,
            session,
          );
        await doc.save(session ? { session } : undefined);
        await this.alertModel.db.collection('alerts_daily').updateOne(
          { tenantId, cameraId: resolvedCameraId, day: dayUtc },
          {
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
          },
          { upsert: true, ...(session ? { session } : {}) },
        );
        const linked = await this.linkAlertToIncident(
          doc as unknown as AlertEntity,
          alertId,
          payload,
          {
            canonical,
            suppressNotifications: fixture !== undefined || canonical?.operation === 'observe',
          },
          session,
        );
        const captureInput=linked?{tenantId,eventId:alertId,incidentId:linked.id,groupOpened:linked.groupOpened===true}:undefined;
        // Unlinked or unmounted SOURCE cannot silently cross an active observation frontier.
        if (session && (fixture || !captureInput || !this.notificationSourceCapture)) {
          const connection = this.alertModel.db;
          if (!connection) {
            throw new ServiceUnavailableException('generic_observation_completeness_unavailable');
          }
          await guardUncertifiedObservationEventInSession(connection, session, {
            tenantId,
            registryId: resolvedCameraId,
            sourceId: normalizedType,
          });
        }
        if (fixture) {
          if (!session || !linked?.groupOpened || linked.status !== 'active' || !genericAdmission || !catalogCapture?.selection || !boundFixture)
            throw new ConflictException('ticketing_notification_fixture_opening_required');
          const origin = await this.ticketingNativeOpening?.capture(session, genericAdmission, catalogCapture.selection, linked.id, boundFixture);
          if (!origin || Date.now() >= fixture.expiresAtMs)
            throw new ConflictException('ticketing_notification_fixture_opening_unverified');
          return { linked, source: undefined, isolated: true };
        }
        let source:typeof sourceResult;
        if(this.notificationSourceCapture){
          if(captureInput)source=genericAdmission?
            await this.notificationSourceCapture.captureInSession(session!,captureInput,catalogCapture,genericAdmission):
            await this.notificationSourceCapture.captureInSession(session!,captureInput,catalogCapture);
          else source=await this.notificationSourceCapture.captureUnlinkedInSession(session!,{tenantId,eventId:alertId});
        }
        if (healthAdmission && source?.status !== 'captured')
          throw new ServiceUnavailableException('health_source_capture_unavailable');
        if(source?.status==='held'&&source.reason!=='notification_test_replay'&&source.reason!=='notification_historical_count_projection')
          throw new ServiceUnavailableException('notification_source_cutover_unavailable');
        if (linked?.groupOpened && linked.status === 'active' && genericAdmission && catalogCapture?.selection) {
          await this.ticketingNativeOpening?.capture(session, genericAdmission, catalogCapture.selection, linked.id);
        }
        return {linked,source,isolated:false};
      });
    try {
      ({linked:incident,source:sourceResult,isolated:notificationIsolated}=await persistAlertFacts());
    } catch (error) {
      const maybeMongo = error as { name?: string; code?: number };
      if (maybeMongo?.code === 11000) {
        let duplicate = (await this.alertModel
          .findOne({ tenantId, dedupeKey })
          .lean()
          .exec()) as
          | (AlertEntity & { _id?: { toString?: () => string } })
          | null;
        if (!duplicate) {
          // A concurrent incident opener can win the active-key index after
          // our read. The aborted transaction removed this alert too; retry it
          // from a fresh Mongoose document so the row and counters are restored.
          doc = new this.alertModel(doc.toObject());
          ({linked:incident,source:sourceResult,isolated:notificationIsolated}=await persistAlertFacts());
        } else {
          if (duplicate.cameraId !== resolvedCameraId) throw new ConflictException('alert_camera_conflict');
          const isolated = verifyTicketingFixtureReplay(duplicate, genericAdmission, fixture);
          if (isolated) return isolated;
          if (healthAdmission) {
            await this.withMongoTransaction(async session => {
              if (!session) throw new ServiceUnavailableException('health_source_transaction_required');
              await healthAdmission(session, duplicate!);
            });
            return { id: duplicate.id, ...(duplicate.incidentId ? { incidentId: duplicate.incidentId } : {}) };
          }
          if (canonical)
            return this.replayRuleEpisodeDetection(duplicate, canonical);
          await this.assertGenericReplayInput(duplicate,genericAdmission);
          duplicate = await this.fillMissingAlertMedia(
            duplicate,
            dto,
            tenantId,
            resolvedCameraId,
            mediaSiteId,
            normalizedType,
            verifiedMedia,
            recordingFrameEvidence,
          );
          const duplicateId =
            duplicate.id ?? duplicate._id?.toString?.() ?? alertId;
          // The losing transaction rolls back its source row, daily count, and
          // incident link together; only the winning insert owns those facts.
          let duplicateIncident:
            | Awaited<ReturnType<AppService['linkAlertToIncident']>>
            | undefined;
          if (duplicateId) {
            const ownership=await this.replaySourceDisposition(duplicate,duplicateId,genericAdmission);
            duplicateIncident = await this.linkAlertToIncident(
              duplicate,
              duplicateId,
              toPlainPayload(duplicate.payload),
            );
            await this.handleAlert(
              {
                tenantId,
                ...this.withIncidentSummary(
                  await this.toAlertEvent(
                    duplicate,
                    duplicateId,
                    toPlainPayload(duplicate.payload),
                  ),
                  duplicateIncident,
                ),
              } as TenantAlertEvent['event'] & { tenantId: string },
              { notify: ownership.status==='legacy'&&(duplicateIncident?.shouldNotify??true) },
            );
            if(ownership.status==='legacy')await this.completeLegacyAfterNotify(tenantId,duplicateId);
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
      if (maybeMongo?.code !== 11000) throw error;
    }
    if (verifiedMedia.snapshot) this.prewarmSnapshotThumbnail(doc as unknown as AlertEntity);
    if (notificationIsolated) return { id: alertId, incidentId: incident?.id };
    const event = this.withIncidentSummary(
      await this.toAlertEvent(doc as unknown as AlertEntity, alertId, payload),
      incident,
    );
    await this.ensureAlertWorkflowEvents(
      doc as unknown as AlertEntity,
      alertId,
    );
    await this.handleAlert(
      {
        tenantId,
        ...event,
      } as TenantAlertEvent['event'] & { tenantId: string },
      {
        notify:sourceResult?.status==='captured'||sourceResult?.status==='held'?false:
          canonical?.operation==='observe'?false:(incident?.shouldNotify??true),
      },
    );
    if(sourceResult?.status==='captured')await this.processSourceAfterCommit(sourceResult.trigger);
    if(sourceResult?.status==='legacy'&&sourceResult.admissionEventId)
      await this.completeLegacyAfterNotify(tenantId,sourceResult.admissionEventId);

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

  private async completeLegacyAfterNotify(tenantId:string,eventId:string){
    try{await this.notificationSourceCapture?.completeLegacyAdmission(tenantId,eventId);}catch{this.logger.warn('Legacy notification admission remains pending');}
  }
  private async processSourceAfterCommit(trigger:unknown){
    try{await this.notificationSourceCapture?.process(trigger);}catch{this.logger.warn('Notification source processing deferred');}
  }
  private async assertGenericReplayInput(alert:AlertEntity,admission?:GenericHttpAdmissionInput){
    if(!admission||!this.notificationSourceCapture)return;
    const result=await this.notificationSourceCapture.classifyReplay(alert.tenantId,admission.eventId,alert.cameraId,admission);
    if(result.status==='unavailable')throw new ServiceUnavailableException('generic_event_admission_replay_unavailable');
  }

  private async replaySourceDisposition(alert:AlertEntity,eventId:string,admission?:GenericHttpAdmissionInput){
    if(!this.notificationSourceCapture)return {status:'legacy' as const};
    const result=admission?
      await this.notificationSourceCapture.classifyReplay(alert.tenantId,eventId,alert.cameraId,admission):
      await this.notificationSourceCapture.classifyReplay(alert.tenantId,eventId,alert.cameraId);
    if(result.status==='unavailable')throw new ServiceUnavailableException('notification_source_replay_unavailable');
    if(result.status==='captured')await this.processSourceAfterCommit(result.trigger);
    return result;
  }

  private async replayRuleEpisodeDetection(
    alert: AlertEntity,
    canonical: TrustedRuleEpisode,
  ) {
    if (
      alert.ruleEpisodeOperation !== canonical.operation ||
      alert.ruleEpisodePayloadHash !== canonical.payloadHash ||
      alert.cameraId !== canonical.registryId
    ) {
      throw new ConflictException('Canonical rule episode operation conflicts');
    }
    const incident = await this.incidentModel!.findOne({
      tenantId: alert.tenantId,
      id: alert.incidentId,
      cameraId: canonical.registryId,
      ruleId: canonical.ruleId,
      episodeId: canonical.episodeId,
      lifecycle: 'rule_episode',
    })
      .lean()
      .exec();
    if (!incident)
      throw new ServiceUnavailableException(
        'Canonical rule episode receipt is unavailable',
      );
    await this.ensureAlertWorkflowEvents(alert, alert.id);
    const ownership=await this.replaySourceDisposition(alert,alert.id!);
    if (canonical.operation === 'open') {
      await this.handleAlert(
        {
          tenantId: alert.tenantId,
          ...(await this.toAlertEvent(
            alert,
            alert.id!,
            toPlainPayload(alert.payload),
          )),
        },
        {
          notify:
            ownership.status==='legacy'&&incident.status === 'active' && alert.incidentNotification === true,
        },
      );
      if(ownership.status==='legacy')await this.completeLegacyAfterNotify(alert.tenantId,alert.id!);
    }
    return {
      id: alert.id,
      type: alert.type,
      category: alert.category,
      severity: alert.severity,
      incidentId: incident.id,
      duplicate: true,
    };
  }

  /**
   * Build the notification event from the PERSISTED alert row, so a re-drive
   * replays the routing that was stored with the alert rather than whatever the
   * taxonomy happens to say today. Shared by the fresh-create path and by both
   * duplicate paths.
   */
  private async toAlertEvent(
    alert: AlertEntity,
    alertId: string,
    payload: Record<string, unknown>,
  ): Promise<AlertEvent> {
    // Media signing must never be able to swallow the alert itself: a missing
    // picture is survivable, a permanently silent alert is not. Falling back to
    // undefined here matches what resolveSnapshotUrl already returns when it
    // cannot sign an object it knows about.
    const signedSnapshotUrl = await this.resolveSnapshotUrl(alert).catch(
      (error) => {
        this.logger.warn(
          `Failed to resolve snapshot for alert ${alertId}: ${errorMessage(error)}`,
        );
        return undefined;
      },
    );
    const alertRecordingUrl = await this.resolveAlertRecordingUrl(alert).catch(
      (error) => {
        this.logger.warn(
          `Failed to resolve recording for alert ${alertId}: ${errorMessage(error)}`,
        );
        return undefined;
      },
    );
    const snapshotUrl =
      alert.snapshotStoredObject ? undefined : signedSnapshotUrl || (payload.snapshotUrl as string | undefined);
    const locale =
      typeof payload.locale === 'string' ? payload.locale : undefined;
    const preferredLanguage =
      typeof payload.preferredLanguage === 'string'
        ? payload.preferredLanguage
        : undefined;
    const language =
      typeof payload.language === 'string' ? payload.language : undefined;
    const user =
      payload.user && typeof payload.user === 'object'
        ? (payload.user as AlertEvent['user'])
        : undefined;
    const tenant =
      payload.tenant && typeof payload.tenant === 'object'
        ? (payload.tenant as AlertEvent['tenant'])
        : undefined;

    return {
      id: alertId,
      deviceId: alert.cameraId,
      type: alert.type,
      category: alert.category as AlertEvent['category'],
      severity: alert.severity as AlertEvent['severity'],
      level: severityToLevel(alert.severity),
      message: truncatePayload(payload, {
        type: alert.type,
        typeLabel: alert.typeLabel,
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

  private withIncidentSummary(
    event: AlertEvent,
    incident?: {
      id: string;
      status: 'active' | 'closed';
      severity: string;
      summary: string;
      firstSeenAt: number;
      lastSeenAt: number;
      detectionCount: number;
      shouldNotify: boolean;
      notificationEventId?: string;
    },
  ): AlertEvent {
    if (!incident) return event;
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

  private async linkAlertToIncident(
    alert: AlertEntity,
    alertId: string,
    payload: Record<string, unknown>,
    options: {
      suppressNotifications?: boolean;
      canonical?: TrustedRuleEpisode;
    } = {},
    session?: ClientSession,
  ): Promise<
    | {
        id: string;
        status: 'active' | 'closed';
        severity: string;
        summary: string;
        firstSeenAt: number;
        lastSeenAt: number;
        detectionCount: number;
        notificationEventId?: string;
        shouldNotify: boolean;
        groupOpened?: boolean;
      }
    | undefined
  > {
    const model = this.incidentModel;
    if (!model) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('Alerts incident model is required for journal writes');
      }
      return undefined;
    }
    if (
      !session &&
      (this.mongoTransactionConnection() ||
        process.env.NODE_ENV === 'production')
    ) {
      try {
        return await this.withMongoTransaction((transaction) =>
          this.linkAlertToIncident(
            alert,
            alertId,
            payload,
            options,
            transaction,
          ),
        );
      } catch (error) {
        if ((error as { code?: number } | null)?.code !== 11000) throw error;
        return this.linkAlertToIncident(alert, alertId, payload, options);
      }
    }
    const eventTs = Number(alert.ts);
    if (!Number.isFinite(eventTs)) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error(
          'Alert event time is required for incident journal writes',
        );
      }
      return undefined;
    }

    const now = Date.now();
    const listEvent = incidentListEvent(alert, alertId, payload);
    const identity = buildIncidentIdentity({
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
      identity.activeMatchKey = `rule-episode:${ruleEpisodeHash([alert.tenantId, options.canonical.registryId, identity.ruleId, options.canonical.episodeId])}`;
    }
    const summary = readableAlertSummary(payload, alert.type, alert.typeLabel);
    const severityRank = incidentSeverityRank(alert.severity);
    const hasImage = Boolean(
      alert.snapshotUrl ||
        alert.snapshotObjectKey ||
        payload.snapshotUrl ||
        payload.snapshotObjectKey,
    );
    const window = options.canonical
      ? {
          tenantId: alert.tenantId,
          cameraId: options.canonical.registryId,
          ruleId: options.canonical.ruleId,
          episodeId: options.canonical.episodeId,
          lifecycle: 'rule_episode',
        }
      : {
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
    if (session) linkedEventQuery.session(session);
    const linkedEvent = await linkedEventQuery.lean().exec();
    if (linkedEvent) {
      if (options.canonical && (linkedEvent.cameraId !== options.canonical.registryId ||
        linkedEvent.ruleId !== options.canonical.ruleId || linkedEvent.episodeId !== options.canonical.episodeId))
        throw new ConflictException('Canonical rule episode event link conflicts');
      await this.refreshIncidentListMedia(linkedEvent, listEvent, session);
      const shouldNotify =
        !options.suppressNotifications &&
        linkedEvent.status === 'active' &&
        linkedEvent.lastNotificationEventId === alertId;
      await this.storeAlertIncidentLink(
        alert,
        alertId,
        linkedEvent.id,
        shouldNotify,
        session,
        linkedEvent.status,
        linkedEvent.firstSeenAt,
      );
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
    if (session) existingQuery.session(session);
    const existing = await existingQuery
      .sort({ lastSeenAt: -1, _id: -1 })
      .lean()
      .exec();
    if (existing) {
      if (options.canonical && existing.status !== 'active') {
        throw new ConflictException('Canonical rule episode is already closed');
      }
      if (existing.sourceEventIds?.includes(alertId)) {
        await this.refreshIncidentListMedia(existing, listEvent, session);
        const shouldNotify =
          !options.suppressNotifications &&
          existing.status === 'active' &&
          existing.lastNotificationEventId === alertId;
        await this.storeAlertIncidentLink(
          alert,
          alertId,
          existing.id,
          shouldNotify,
          session,
          existing.status,
          existing.firstSeenAt,
        );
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

      // Derive status from the document's current last-seen value inside the update.
      // The earlier read may be stale if another detection refreshed this incident.
      const nextLastSeenAt = {
        $max: [{ $ifNull: ['$lastSeenAt', eventTs] }, eventTs],
      };
      const isActive = options.canonical
        ? true
        : {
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
        .findOneAndUpdate(
          { _id: existing._id, sourceEventIds: { $ne: alertId } },
          [
            {
              $set: {
                ...(listEvent
                  ? {
                      // Legacy rows remain on the indexed read path until their history is explicitly migrated.
                      listProjection: {
                        $cond: [
                          { $eq: [{ $type: '$listProjection' }, 'object'] },
                          {
                            $mergeObjects: [
                              '$listProjection',
                              {
                                latestEvent: {
                                  $cond: [
                                    latestIncidentListEvent(listEvent),
                                    { $literal: listEvent },
                                    '$listProjection.latestEvent',
                                  ],
                                },
                                latestImage: {
                                  $cond: [
                                    latestImage,
                                    { $literal: listEvent },
                                    {
                                      $ifNull: [
                                        '$listProjection.latestImage',
                                        '$$REMOVE',
                                      ],
                                    },
                                  ],
                                },
                              },
                            ],
                          },
                          '$$REMOVE',
                        ],
                      },
                    }
                  : {}),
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
          ],
          { new: true, ...(session ? { session } : {}) },
        )
        .lean()
        .exec();
      if (updated) {
        const notificationTriggered =
          updated.lastNotificationEventId === alertId;
        await this.storeAlertIncidentLink(
          alert,
          alertId,
          updated.id,
          notificationTriggered,
          session,
          updated.status,
          updated.firstSeenAt,
        );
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

      // The source-event set makes a retry harmless if another delivery won the update.
      const racedQuery = model.findOne({ ...window, sourceEventIds: alertId });
      if (session) racedQuery.session(session);
      const raced = await racedQuery.lean().exec();
      if (raced) {
        const retryNotification =
          !options.suppressNotifications &&
          raced.status === 'active' &&
          raced.lastNotificationEventId === alertId;
        await this.storeAlertIncidentLink(
          alert,
          alertId,
          raced.id,
          retryNotification,
          session,
          raced.status,
          raced.firstSeenAt,
        );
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
      throw new NotFoundException('Canonical rule episode is not known');
    }
    const active =
      Boolean(options.canonical) || eventTs >= now - INCIDENT_QUIET_PERIOD_MS;
    const incident = new model({
      id: randomUUID(),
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
      ...(options.canonical
        ? {
            lifecycle: 'rule_episode',
            registryId: options.canonical.registryId,
            episodeId: options.canonical.episodeId,
            ruleEpisodeOpenHash: options.canonical.payloadHash,
          }
        : {}),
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
      ...(listEvent
        ? {
            listProjection: {
              latestEvent: listEvent,
              ...(hasImage ? { latestImage: listEvent } : {}),
            },
          }
        : {}),
      ...(hasImage
        ? { latestImageEventId: alertId, latestImageAt: eventTs }
        : {}),
      // ponytail: event links stay on the incident for direct audit lookup; move them to a
      // separate link collection if a single uninterrupted incident approaches Mongo's 16 MB limit.
      sourceEventIds: [alertId],
      ...(active && !options.suppressNotifications
        ? { lastNotificationEventId: alertId }
        : {}),
      ...(!active ? { closedAt: eventTs + INCIDENT_QUIET_PERIOD_MS } : {}),
    });
    try {
      await incident.save(session ? { session } : undefined);
      await this.storeAlertIncidentLink(
        alert,
        alertId,
        incident.id,
        active && !options.suppressNotifications,
        session,
        incident.status,
        incident.firstSeenAt,
      );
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
        groupOpened: true,
      };
    } catch (error) {
      const mongoError = error as { code?: number };
      if (mongoError?.code !== 11000 || session) throw error;
      // Only one opener can own the unique active key; retry against the winner.
      return this.linkAlertToIncident(alert, alertId, payload, options);
    }
  }

  private async refreshIncidentListMedia(
    incident: AlertIncidentEntity & { _id?: unknown },
    event: IncidentListEvent | undefined,
    session?: ClientSession,
  ) {
    if (!event || !incident.listProjection) return;
    const fields: Record<string, IncidentListEvent> = {};
    if (incident.listProjection.latestEvent.id === event.id)
      fields['listProjection.latestEvent'] = event;
    if (incident.listProjection.latestImage?.id === event.id)
      fields['listProjection.latestImage'] = event;
    if (!Object.keys(fields).length) return;
    await this.incidentModel!.updateOne(
      {
        tenantId: incident.tenantId,
        id: incident.id,
        'listProjection.latestEvent.mongoId':
          incident.listProjection.latestEvent.mongoId,
        ...(fields['listProjection.latestImage']
          ? {
              'listProjection.latestImage.mongoId':
                incident.listProjection.latestImage?.mongoId,
            }
          : {}),
      },
      { $set: fields },
      { ...(session ? { session } : {}) },
    ).exec();
  }

  private async storeAlertIncidentLink(
    alert: AlertEntity,
    alertId: string,
    incidentId: string,
    incidentNotification: boolean,
    session?: ClientSession,
    incidentStatus?: 'active' | 'closed',
    incidentFirstSeenAt?: number,
  ) {
    if (!session && process.env.NODE_ENV === 'production') {
      throw new Error('Incident journal writes require a Mongo transaction');
    }
    const previousIncidentId =
      typeof alert.incidentId === 'string' && alert.incidentId.trim()
        ? alert.incidentId.trim()
        : undefined;
    let incidentJournalRevision = alert.incidentJournalRevision;
    if (this.incidentJournal) {
      const result = session
        ? await this.incidentJournal.appendInSession(
            {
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
              ...(isTestReplay(alert) ? { testReplay: true } : {}),
            },
            session,
          )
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
            ...(isTestReplay(alert) ? { testReplay: true } : {}),
          });
      incidentJournalRevision = result.event.revision;
    } else if (process.env.NODE_ENV === 'production') {
      throw new Error('Alerts incident journal is required');
    }
    if (previousIncidentId !== incidentId) {
      if (session && this.incidentChanges) {
        await this.incidentChanges.appendInSession(
          {
            tenantId: alert.tenantId,
            sourceEventId: alertId,
            operation: previousIncidentId ? 'reassign' : 'create',
            before: previousIncidentId
              ? alertIncidentDetectionFacts(alert, alertId, previousIncidentId)
              : null,
            after: alertIncidentDetectionFacts(alert, alertId, incidentId),
            queueOperation: 'detection',
            queueBefore: previousIncidentId ? queueIncidentDetectionFacts(alert,
              alertIncidentDetectionFacts(alert, alertId, previousIncidentId)) : null,
            queueAfter: { ...queueIncidentDetectionFacts(alert, alertIncidentDetectionFacts(alert, alertId, incidentId)),
              ...(incidentStatus ? { status: incidentStatus } : {}),
              ...(incidentFirstSeenAt !== undefined ? { incidentFirstSeenAt } : {}) },
          },
          session,
        );
      } else if (process.env.NODE_ENV === 'production') {
        throw new Error(
          'Alerts incident change journal and Mongo transaction are required',
        );
      }
    }
    const filter = { tenantId: alert.tenantId, dedupeKey: alert.dedupeKey };
    const update = {
      $set: {
        incidentId,
        incidentNotification,
        ...(incidentStatus ? { incidentStatus } : {}),
        ...(incidentFirstSeenAt !== undefined ? { incidentFirstSeenAt } : {}),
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

  private async closeStaleIncidents(
    tenantId: string,
    now: number,
    session?: ClientSession,
  ) {
    if (!this.incidentModel) return;
    const filter = {
      tenantId,
      status: 'active',
      lifecycle: { $nin: ['rule_episode', 'manual'] },
      lastSeenAt: { $lt: now - INCIDENT_QUIET_PERIOD_MS },
    };
    if (session && this.incidentChanges) {
      // Bound the work charged to one detection; later owner writes continue the quiet-period sweep.
      const expired = await this.incidentModel.find(filter).sort({ lastSeenAt: 1, _id: 1 })
        .limit(100).session(session).lean().exec();
      for (const incident of expired) {
        const alert = await this.alertModel.findOne({ tenantId, incidentId: incident.id })
          .sort({ ts: 1, _id: 1 }).session(session).lean().exec();
        if (!alert) throw new ServiceUnavailableException('Incident close source detection is unavailable');
        await this.incidentModel.updateOne({ ...filter, _id: incident._id },
          { $set: { status: 'closed', closedAt: now } }, { session }).exec();
        await this.commitIncidentStatus(alert, 'closed', session, incident.firstSeenAt);
      }
      return;
    }
    const update = { $set: { status: 'closed', closedAt: now } };
    const query = session
      ? this.incidentModel.updateMany(filter, update, { session })
      : this.incidentModel.updateMany(filter, update);
    await query.exec();
  }

  /** Module-only health owner port, called after its scoped incident CAS. */
  async commitHealthStatusInSession(alert:AlertEntity,session:ClientSession,incidentFirstSeenAt:number) {
    if(!session.inTransaction()||Reflect.get(session,'client')!==this.alertModel.db.getClient()||!alert.payload||typeof alert.payload!=='object'||
      !Reflect.get(alert.payload,'policyCoverage'))throw new ServiceUnavailableException('health_source_transaction_required');
    await this.commitIncidentStatus(alert,'closed',session,incidentFirstSeenAt);
  }

  private async commitIncidentStatus(alert: AlertEntity, status: 'active' | 'closed', session: ClientSession, incidentFirstSeenAt?: number) {
    const sourceEventId = alert.id ?? (alert as AlertEntity & { _id?: Types.ObjectId })._id?.toString();
    if (!sourceEventId || !alert.incidentId || !this.incidentChanges)
      throw new ServiceUnavailableException('Incident lifecycle source is unavailable');
    const before = alertIncidentDetectionFacts(alert, sourceEventId);
    const queueBefore = queueIncidentDetectionFacts(alert, before);
    await this.alertModel.updateOne({ tenantId: alert.tenantId, incidentId: alert.incidentId,
      ...(alert.id ? { id: alert.id } : { _id: (alert as AlertEntity & { _id?: Types.ObjectId })._id }) },
      { $set: { incidentStatus: status, ...(incidentFirstSeenAt !== undefined ? { incidentFirstSeenAt } : {}) } }, { session }).exec();
    await this.incidentChanges.appendInSession({ tenantId: alert.tenantId, sourceEventId,
      operation: 'correct', before, after: before, ...(alert.manualOrigin
        ? { queueOperation: 'no_queue_change' as const, queueBefore: null, queueAfter: null }
        : { queueOperation: 'incident_status' as const, queueBefore, queueAfter: { ...queueBefore, status, ...(incidentFirstSeenAt !== undefined ? { incidentFirstSeenAt } : {}) } }) }, session);
  }

  private async enrichAlertPresentation<T extends {
    cameraId: string; type: string; tenantId?: string; siteId?: string; floorId?: string;
    agentId?: string; zoneId?: string; ruleId?: string; ruleName?: string; geometryId?: string; payload?: unknown;
  }>(rows: T[], tenantId: string) {
    if (!rows.length) return [];
    const read = async (command: string): Promise<Array<Record<string, unknown>>> => {
      try {
        const response: unknown = await firstValueFrom(this.topologyClient.send(
          { cmd: command }, this.withInternalToken({ tenantId }),
        ).pipe(timeout(4000)));
        const body = objectField(response);
        const data = Array.isArray(response) ? response
          : Array.isArray(body?.items) ? body.items
            : Array.isArray(body?.data) ? body.data : [];
        // Owner facade authenticates this tenant; an explicit foreign tenant is still rejected.
        return data.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object' &&
          (!row.tenantId || row.tenantId === tenantId) && row.permitted !== false));
      } catch {
        this.logger?.warn?.(`Alert presentation ${command} lookup unavailable`);
        return [];
      }
    };
    const [cameras, sites, floors, zones, taxonomy] = await Promise.all([
      read('cameras.registry'), read('sites.list'), read('agents.list'), read('zones.list'),
      Promise.resolve().then(() => this.alertTypes.list(tenantId)).catch(() => []),
    ]);
    const index = (data: Array<Record<string, unknown>>) => new Map(data
      .filter((row) => typeof row.id === 'string').map((row) => [row.id as string, row]));
    const cameraById = index(cameras), siteById = index(sites), floorById = index(floors), zoneById = index(zones);
    const authorizedCamera = (row: T) => {
      const camera = row.tenantId && row.tenantId !== tenantId ? undefined : cameraById.get(row.cameraId);
      const siteId = stringField(camera?.siteId) ?? stringField(camera?.site);
      return row.siteId && siteId !== row.siteId ? undefined : camera;
    };
    const registryIds = [...new Set(rows.filter((row) => authorizedCamera(row)).map((row) => row.cameraId))];
    const drawingById = new Map<string, DrawingPresentationResponse['items'][number]>();
    for (let offset = 0; offset < registryIds.length; offset += DRAWING_PRESENTATION_BATCH_LIMIT) {
      const batch = registryIds.slice(offset, offset + DRAWING_PRESENTATION_BATCH_LIMIT);
      try {
        const request = DrawingPresentationRequestSchema.parse({ tenantId, registryIds: batch });
        const response = DrawingPresentationResponseSchema.parse(await firstValueFrom(this.topologyClient.send(
          { cmd: DRAWING_PRESENTATION_LIST }, this.withInternalToken(request),
        ).pipe(timeout(4000))));
        const returned = new Set<string>();
        if (response.tenantId !== tenantId || response.items.some((item) => {
          const camera = cameraById.get(item.registryId);
          const siteId = stringField(camera?.siteId) ?? stringField(camera?.site);
          const invalid = !batch.includes(item.registryId) || returned.has(item.registryId) ||
            item.siteId !== siteId ||
            new Set(item.rules.map((rule) => rule.ruleId)).size !== item.rules.length ||
            new Set(item.geometries.map((geometry) => geometry.geometryId)).size !== item.geometries.length;
          returned.add(item.registryId);
          return invalid;
        })) throw new Error('Drawing presentation scope mismatch');
        for (const item of response.items) drawingById.set(item.registryId, item);
      } catch {
        this.logger?.warn?.('Current Drawing presentation is unavailable');
      }
    }
    const resolvedAt = new Date().toISOString();
    return rows.map((row) => {
      const camera = authorizedCamera(row);
      const siteId = stringField(camera?.siteId) ?? stringField(camera?.site);
      const floorId = camera ? stringField(camera.agentId) ?? row.floorId ?? row.agentId : undefined;
      const zoneId = camera ? stringField(camera.zoneId) : undefined;
      const floor = floorId ? floorById.get(floorId) : undefined;
      const zone = zoneId ? zoneById.get(zoneId) : undefined;
      const context = { cameraId: row.cameraId, siteId: row.siteId ?? siteId,
        agentId: floorId, floorId: floorId ?? row.floorId, zoneId: zoneId ?? row.zoneId };
      const configured = selectAlertTypeForScope(taxonomy.filter((type) => type.key === row.type), context);
      const payload = toPlainPayload(row.payload);
      const aiRule = objectField(payload.aiRule) ?? objectField(payload.rule);
      const drawing = camera ? drawingById.get(row.cameraId) : undefined;
      const ruleId = row.ruleId ?? stringField(aiRule?.ruleId) ?? stringField(payload.ruleId);
      const rule = drawing?.rules.find((candidate) => candidate.ruleId === ruleId);
      const geometryId = row.geometryId ?? stringField(aiRule?.geometryId) ?? stringField(payload.geometryId) ?? rule?.geometryId;
      const geometry = drawing?.geometries.find((candidate) => candidate.geometryId === geometryId);
      const presentation = {
        typeLabel: resolveAlertDisplayLabel({ key: row.type, configuredLabel: configured?.label }),
        cameraName: authoritativeName(camera?.name),
        siteName: siteId ? authoritativeName(siteById.get(siteId)?.name) : undefined,
        floorName: floor && (!floor.siteId || floor.siteId === siteId) ? authoritativeName(floor.name) : undefined,
        zoneName: zone && (!zone.floorId || zone.floorId === floorId) && (!zone.siteId || zone.siteId === siteId) ? authoritativeName(zone.name) : undefined,
        ruleName: authoritativeName(rule?.name), drawingAreaName: authoritativeName(geometry?.name),
        drawingAreaReferenced: Boolean(geometryId),
        resolvedAt, testReplay: isTestReplay(row),
      };
      return { ...row, cameraName: presentation.cameraName, floorName: presentation.floorName,
        zoneName: presentation.zoneName, ruleName: presentation.ruleName,
        drawingAreaName: presentation.drawingAreaName, presentation };
    });
  }

  private async resolveAlertType(
    tenantId: string,
    normalizedType: string,
    context: AlertTypeContext,
  ) {
    const resolved = await this.alertTypes.resolve(
      tenantId,
      normalizedType,
      context,
    );
    if (resolved || !BUILT_IN_ALERT_TYPES.has(normalizedType)) {
      return resolved;
    }

    await this.alertTypes.loadDefaults(tenantId, 'all');
    return this.alertTypes.resolve(tenantId, normalizedType, context);
  }

  private async resolveWatchlistPolicy(input: {
    tenantId: string;
    personId: string;
    context: AlertTypeContext;
    payload: Record<string, unknown>;
    ts: number;
  }): Promise<{
    suppressed?: boolean;
    reason?: string;
    person?: WatchlistPerson;
    alertTypeKey?: string;
    severity?: string;
    alertTags?: string[];
    notifications?: AlertTypeNotifications;
  } | null> {
    const person = await this.watchlistEvents.getPerson(
      input.tenantId,
      input.personId,
    );
    if (!person) {
      return {
        suppressed: true,
        reason: 'watchlist_person_not_found_or_wrong_tenant',
      };
    }
    if (person.enabled === false) {
      return { suppressed: true, reason: 'watchlist_person_disabled' };
    }

    const policy = person.alertPolicy as WatchlistPersonAlertPolicy | undefined;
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

  private async watchlistMatchSuppressionReason(input: {
    tenantId: string;
    personId: string;
    alertId?: string;
    cameraId: string;
    ts: number;
    payload: Record<string, unknown>;
  }): Promise<string | undefined> {
    const payload = input.payload;
    const suppliedThreshold = finiteNumber(payload.watchlistThresholdApplied);
    const suppliedSource = watchlistThresholdSource(
      payload.watchlistThresholdSource,
    );
    let decision: AlertWatchlistMatchRequestedV2['decision'] = 'indeterminate';
    try {
      const ownerThreshold = await this.watchlistEvents.resolveMatchThreshold(
        input.tenantId,
        input.personId,
      );
      // Current owner policy admits the effect; supplied historical provenance
      // cannot lower the threshold used to admit a new incident.
      decision = resolveAlertWatchlistMatchDecision({
        alertId: input.alertId ?? 'watchlist-admission',
        watchlistPersonId: input.personId,
        cameraResourceId: input.cameraId,
        occurredAt: new Date(input.ts).toISOString(),
        matchScore: normalizedWatchlistMatchScore(
          payload.similarity ?? payload.score,
        ),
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
    } catch (error) {
      this.logger.warn(
        `Watchlist threshold lookup failed for person ${input.personId} in tenant "${input.tenantId}"; suppressing the alert with an unresolved threshold: ${errorMessage(error)}`,
      );
      payload.watchlistThresholdApplied = null;
      payload.watchlistThresholdSource = 'unknown';
      payload.watchlistReconciliationReason =
        'watchlist_historical_threshold_unavailable';
    }
    return decision === 'matched' ? undefined : `watchlist_match_${decision}`;
  }

  private suppressAlert(input: {
    tenantId: string;
    alertId?: string;
    type: string;
    cameraId: string;
    reason?: string;
  }) {
    this.logger.warn(
      `Suppressed alert tenant=${input.tenantId} type=${input.type} camera=${input.cameraId} reason=${input.reason ?? 'unknown'}`,
    );
    return {
      id: input.alertId,
      suppressed: true,
      reason: input.reason ?? 'suppressed_by_policy',
    };
  }

  private scopeMatches(scope: AlertTypeScope, ctx: AlertTypeContext) {
    const matches = (list: string[] | undefined, value?: string) =>
      !list?.length || (value !== undefined && list.includes(value));
    return (
      matches(scope.cameraIds, ctx.cameraId) &&
      matches(scope.zoneIds, ctx.zoneId) &&
      matches(scope.floorIds, ctx.floorId) &&
      matches(scope.agentIds, ctx.agentId) &&
      matches(scope.siteIds, ctx.siteId)
    );
  }

  private isScheduleActive(schedule: AlertPolicySchedule, timestamp: number) {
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

  private localWeekdayAndMinute(timestamp: number, timezone: string) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(timestamp));
    const weekday =
      parts.find((part) => part.type === 'weekday')?.value ?? 'Sun';
    const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
    const minute = Number(
      parts.find((part) => part.type === 'minute')?.value ?? 0,
    );
    const dayMap: Record<string, number> = {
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

  private parseMinuteOfDay(value?: string) {
    const match = value?.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
    if (!match) {
      return null;
    }
    return Number(match[1]) * 60 + Number(match[2]);
  }

  private resolveAlertTags(input: {
    type: string;
    payload: Record<string, unknown>;
    taxonomyTags?: string[];
    policyTags?: string[];
    personTags?: string[];
  }) {
    const tags = this.sanitizeTags([
      ...(input.taxonomyTags ?? []),
      ...(input.policyTags ?? []),
      ...(input.personTags ?? []),
      ...this.sanitizeTags(input.payload.alertTags),
    ]);
    if (input.payload.watchlistPersonId) {
      tags.push('Watchlist');
    }
    const lpr = input.payload.lpr as Record<string, unknown> | undefined;
    const policyMode =
      typeof lpr?.policyMode === 'string' ? lpr.policyMode : undefined;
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

  private sanitizeTags(value: unknown) {
    const raw = Array.isArray(value)
      ? value
      : typeof value === 'string'
        ? value.split(/[;,]/)
        : [];
    return Array.from(
      new Set(
        raw
          .map((tag) => (typeof tag === 'string' ? tag.trim() : ''))
          .filter((tag) => tag.length > 0)
          .map((tag) => tag.slice(0, 48)),
      ),
    ).slice(0, 12);
  }

  async list(query: AlertsListQuery, tenantId: string, requestId?: string) {
    if (query.pagination === 'cursor' && query.view === 'events') throw new BadRequestException('Cursor pagination requires incident view');
    if (query.view === 'incidents' || query.pagination === 'cursor') {
      return this.listIncidents(query, tenantId, requestId);
    }
    const filter: FilterQuery<AlertEntity> = { tenantId };
    const andClauses: FilterQuery<AlertEntity>[] = [];
    if (query.alertId?.trim()) {
      const alertId = query.alertId.trim();
      andClauses.push({
        $or: [
          { id: alertId },
          ...(isValidObjectId(alertId)
            ? [{ _id: new Types.ObjectId(alertId) }]
            : []),
        ],
      });
    }
    if (query.alertIds !== undefined) {
      if (!Array.isArray(query.alertIds) || query.alertIds.length > 100 ||
          query.alertIds.some((id) => typeof id !== 'string' || !id.trim() || id.length > 256)) {
        throw new BadRequestException('At most 100 alert references are supported');
      }
      const ids = [...new Set(query.alertIds.map((id) => id.trim()))];
      andClauses.push({ $or: [
        { id: { $in: ids } },
        { _id: { $in: ids.filter(isValidObjectId).map((id) => new Types.ObjectId(id)) } },
      ] });
    }

    if (query.from !== undefined || query.to !== undefined) {
      const tsFilter: Record<string, number> = {};
      if (query.from !== undefined) tsFilter.$gte = query.from;
      if (query.to !== undefined) tsFilter.$lte = query.to;
      filter.ts = tsFilter;
    }

    const cameraFilter = normalizeId(query.cameraId);
    if (cameraFilter && cameraFilter !== 'all') {
      filter.cameraId = cameraFilter;
    } else if (Array.isArray(query.cameraIds)) {
      const normalizedCameraIds = query.cameraIds
        .map((cameraId) => normalizeId(cameraId) ?? cameraId)
        .filter((cameraId): cameraId is string => Boolean(cameraId));
      if (normalizedCameraIds.length > 0) {
        filter.cameraId = { $in: normalizedCameraIds };
      } else {
        filter.cameraId = { $in: [] };
      }
    }
    const siteId = this.toOptionalString(query.siteId);
    if (siteId && siteId !== 'all') filter.siteId = siteId;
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
    const floorFilter = normalizeId(query.floorId);
    if (floorFilter && floorFilter !== 'all') {
      filter.floorId = floorFilter;
    }
    const zoneFilter = normalizeId(query.zoneId);
    if (zoneFilter && zoneFilter !== 'all') {
      filter.zoneId = zoneFilter;
    }

    const tagFilter = typeof query.tag === 'string' ? query.tag.trim() : '';
    if (tagFilter && tagFilter.toLowerCase() !== 'all') {
      andClauses.push({
        $or: [{ alertTags: tagFilter }, { 'payload.alertTags': tagFilter }],
      });
    }

    const searchPredicate = alertSearchPredicate(query.query, query.searchTypeAliases, RAW_ALERT_SEARCH_FIELDS);
    if (searchPredicate) andClauses.push(searchPredicate);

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

    const presented = await this.enrichAlertPresentation(data, tenantId);
    const items = await Promise.all(
      presented.map(async (alert) => ({
        id: alert.id ?? alert._id?.toString?.(),
        tenantId: alert.tenantId,
        cameraId: alert.cameraId,
        cameraName: displayResourceName(alert.presentation.cameraName, 'camera'),
        presentation: alert.presentation,
        typeLabel: alert.presentation.typeLabel,
        testReplay: alert.presentation.testReplay,
        siteName: alert.presentation.siteName,
        ruleName: alert.presentation.ruleName,
        drawingAreaName: alert.presentation.drawingAreaName,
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
        alertTags: this.sanitizeTags(
          alert.alertTags ??
            ((alert.payload as Record<string, unknown> | undefined)
              ?.alertTags as unknown),
        ),
        snapshotUrl: this.resolveListMediaPath(alert, 'snapshot'),
        alertRecordingUrl: this.resolveListMediaPath(alert, 'alertRecording'),
        watchlistPersonId:
          alert.watchlistPersonId ??
          (alert.payload as Record<string, unknown> | undefined)
            ?.watchlistPersonId,
        payload: this.sanitizeRealtimeMediaPayload(toPlainPayload(alert.payload), alert.id ?? alert._id?.toString?.() ?? ''),
      })),
    );

    return {
      data: items,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
      },
    };
  }

  private incidentStatusAt(
    incident: AlertIncidentEntity,
    now: number,
  ): AlertIncidentEntity['status'] {
    return incident.status === 'active' &&
      incident.lifecycle !== 'rule_episode' && incident.lifecycle !== 'manual' &&
      incident.lastSeenAt < now - INCIDENT_QUIET_PERIOD_MS
      ? 'closed'
      : incident.status;
  }

  /** Post-commit durable outbox dispatch; failure must remain retryable by its owner. */
  async publishIncidentResponseChanged(event:{tenantId:string;incidentId:string;revision:number;ts:number;registryIds:string[]}) {
    try {
      const validId=(value:string)=>typeof value==='string'&&value.trim()===value&&value.length>0&&value.length<=200;
      if(!this.redis || !validId(event.tenantId) || !validId(event.incidentId) ||
        !Number.isSafeInteger(event.revision) || event.revision<1 || !Number.isSafeInteger(event.ts) || event.ts<0 ||
        !Array.isArray(event.registryIds) || !event.registryIds.length || event.registryIds.length>64 ||
        !event.registryIds.every(validId) || new Set(event.registryIds).size!==event.registryIds.length)
        throw new Error('unavailable');
      await this.redis.publish(this.alertEventChannel,JSON.stringify({kind:'incident_response_changed',tenantId:event.tenantId,
        payload:{incidentId:event.incidentId,revision:event.revision,ts:event.ts,registryIds:event.registryIds}}));
    } catch {
      throw new ServiceUnavailableException('Incident response realtime unavailable');
    }
  }

  async listIncidents(
    query: AlertIncidentsQuery,
    tenantId: string,
    requestId?: string,
  ) {
    const responseGeneration=await this.incidentTriageGeneration(tenantId);
    const startedAt = performance.now();
    const stages: Record<string, number> = {
      detectionTimeMs: 0,
      filterMs: 0,
      countMs: 0,
      pageMs: 0,
      latestMs: 0,
      imageMs: 0,
      mapMs: 0,
    };
    const measure = async <T>(
      stage: string,
      operation: () => Promise<T>,
    ): Promise<T> => {
      const stageStarted = performance.now();
      try {
        return await operation();
      } finally {
        stages[stage] = performance.now() - stageStarted;
      }
    };
    const model = this.incidentModel;
    if (!model && query.pagination === 'cursor') throw new ServiceUnavailableException('Incident store unavailable');
    if (!model)
      return {
        data: [],
        meta: { page: query.page, limit: query.limit, total: 0 },
      };
    const now = Date.now();

    let filter: FilterQuery<AlertIncidentEntity> = { tenantId };
    const context = query.pagination === 'cursor' ? workspaceContext(query, tenantId, now,responseGeneration??0) : undefined;
    const cameraId = normalizeId(query.cameraId);
    if (cameraId && cameraId !== 'all') {
      filter.cameraId = cameraId;
    } else if (Array.isArray(query.cameraIds)) {
      const cameraIds = query.cameraIds
        .map((value) => normalizeId(value) ?? value)
        .filter((value): value is string => Boolean(value));
      filter.cameraId = { $in: cameraIds };
    }
    const siteId = this.toOptionalString(query.siteId);
    if (siteId && siteId !== 'all') filter.siteId = siteId;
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
      const valid = statuses.filter(
        (value) => value === 'active' || value === 'closed',
      );
      if (valid.length === 1) {
        const quietBefore = now - INCIDENT_QUIET_PERIOD_MS;
        filter.$and = [
          valid[0] === 'active'
            ? {
                status: 'active',
                $or: [
                  { lifecycle: { $in: ['rule_episode', 'manual'] } },
                  { lastSeenAt: { $gte: quietBefore } },
                ],
              }
            : {
                $or: [
                  { status: 'closed' },
                  {
                    status: 'active',
                    lifecycle: { $nin: ['rule_episode', 'manual'] },
                    lastSeenAt: { $lt: quietBefore },
                  },
                ],
              },
        ];
      } else {
        filter.status = { $in: valid };
      }
    }
    const floorId = normalizeId(query.floorId);
    if (floorId && floorId !== 'all') filter.floorId = floorId;
    const zoneId = normalizeId(query.zoneId);
    if (zoneId && zoneId !== 'all') filter.zoneId = zoneId;
    const tag = query.tag?.trim();
    if (tag && tag.toLowerCase() !== 'all') filter.alertTags = tag;
    if (
      !context && query.timeBasis === 'detection_event_time' &&
      (query.from !== undefined || query.to !== undefined)
    ) {
      const eventRange: Record<string, number> = {};
      if (query.from !== undefined) eventRange.$gte = query.from;
      if (query.to !== undefined) eventRange.$lt = query.to;
      const eventMatch: FilterQuery<AlertEntity> = {
        tenantId,
        ts: eventRange,
        incidentId: { $type: 'string', $ne: '' },
      };
      if (siteId && siteId !== 'all') eventMatch.siteId = siteId;
      if (filter.cameraId) eventMatch.cameraId = filter.cameraId;
      const incidentIds = await measure('detectionTimeMs', () =>
        this.alertModel.distinct('incidentId', eventMatch).exec(),
      );
      filter.id = { $in: incidentIds };
    } else if (query.from !== undefined || query.to !== undefined) {
      const range: Record<string, number> = {};
      if (query.from !== undefined) range.$gte = query.from;
      if (query.to !== undefined) range.$lte = query.to;
      filter.lastSeenAt = range;
    }
    const searchPredicate = alertSearchPredicate(query.query?.trim(), query.searchTypeAliases, INCIDENT_SEARCH_FIELDS);
    if (searchPredicate) filter.$and = [...(filter.$and ?? []), searchPredicate];

    if (context) {
      const membership = await measure('detectionTimeMs', () => this.workspaceDetectionIncidentIds(query, tenantId, context.window));
      filter = workspaceFilter(query, tenantId, context.window, searchPredicate, undefined, now, membership);
    }
    const page = Math.max(1, Math.trunc(query.page || 1));
    const limit = Math.max(1, Math.min(200, Math.trunc(query.limit || 50)));
    const summaryProjection = query.projection === 'summary';
    const responseStages=responsePolicyResultStages(tenantId,query.cameraIds??(cameraId&&cameraId!=='all'?[cameraId]:[]));
    const responseBase:PipelineStage[]=[{$match:{tenantId,...(filter.cameraId?{cameraId:filter.cameraId}:{})}},...responseStages];
    stages.filterMs =
      performance.now() - startedAt - (stages.detectionTimeMs ?? 0);
    const [counts, rows] = await Promise.all([
      measure('countMs', async () => {
        const result = await model.aggregate<{ total: number; detectionCount: number }>([
          ...responseBase,{ $match: filter }, { $group: { _id: null, total: { $sum: 1 }, detectionCount: { $sum: '$detectionCount' } } },
        ]).exec();
        return result[0] ?? { total: 0, detectionCount: 0 };
      }),
      measure('pageMs', () => {
        return model.aggregate<AlertIncidentEntity&{_id:Types.ObjectId;policyResponses?:ResponsePolicyResultV1[];policyResponse?:ResponsePolicyResultV1;originalSeverity?:string}>([
          ...responseBase,{$match:context?cursorFilter(filter,context.cursor):filter},{$sort:{severityRank:-1,lastSeenAt:-1,_id:-1}},
          ...(!context?[{$skip:(page-1)*limit}]:[]),{$limit:context?limit+1:limit},
          {$project:summaryProjection?{sourceEventIds:0}:{listProjection:0}},
        ]).exec();
      }),
    ]);
    const total = counts.total;
    const hasMore = Boolean(context && rows.length > limit);
    const data = context ? rows.slice(0, limit) : rows;
    const enrichmentRows = summaryProjection
      ? data.filter((incident) => !incident.listProjection?.latestEvent)
      : data;
    const incidentIds = enrichmentRows
      .map((incident) => incident.id)
      .filter(Boolean);
    const latestRows = incidentIds.length
      ? await measure('latestMs', () =>
          this.alertModel
            .aggregate<{
              _id: string;
              alert: AlertEntity & { _id?: Types.ObjectId };
            }>([
              { $match: { tenantId, incidentId: { $in: incidentIds } } },
              { $sort: { incidentId: 1, ts: -1, _id: -1 } },
              { $group: { _id: '$incidentId', alert: { $first: '$$ROOT' } } },
            ])
            .exec(),
        )
      : [];
    const latestByIncident = new Map(
      latestRows.map((row) => [row._id, row.alert]),
    );
    const imageEventIds = enrichmentRows
      .map((incident) => incident.latestImageEventId)
      .filter((value): value is string => Boolean(value));
    const imageObjectIds = imageEventIds
      .filter((value) => Types.ObjectId.isValid(value))
      .map((value) => new Types.ObjectId(value));
    const imageRows = imageEventIds.length
      ? await measure('imageMs', () =>
          this.alertModel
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
            .exec(),
        )
      : [];
    const imageById = new Map(
      imageRows.map((alert) => [alert.id ?? alert._id?.toString?.(), alert]),
    );

    const countAssociationIds = new Map<string,string[]>();
    if (!summaryProjection) for (const incident of data) {
      if (incident.sourceAssociationMode === 'canonical_detection_rows_v1')
        countAssociationIds.set(incident.id, await this.measurementRuleCountAssociationIds(tenantId, incident.id, incident.cameraId));
    }
    const presented = await this.enrichAlertPresentation(data.map((incident) => ({
      ...incident, payload: summaryProjection && incident.listProjection?.latestEvent
        ? incident.listProjection.latestEvent.payload : latestByIncident.get(incident.id)?.payload,
    })), tenantId);
    const mappingStarted = performance.now();
    const response = {
      data: presented.map((incident) => {
        const status = this.incidentStatusAt(incident, now);
        const latestAlert:
          | (AlertListMedia &
              Pick<AlertEntity, 'watchlistPersonId' | 'alertTags'>)
          | undefined =
          summaryProjection && incident.listProjection?.latestEvent
            ? incident.listProjection.latestEvent
            : latestByIncident.get(incident.id);
        const latestImage =
          summaryProjection && incident.listProjection?.latestEvent
            ? incident.listProjection.latestImage
            : incident.latestImageEventId
              ? imageById.get(incident.latestImageEventId)
              : undefined;
        const latestAlertId =
          latestAlert?.id ??
          latestAlert?._id?.toString?.() ??
          incident.latestEventId;
        const imageUrl = latestImage
          ? this.resolveListMediaPath(latestImage, 'snapshot')
          : undefined;
        return {
          id: latestAlertId ?? incident.id,
          incidentId: incident.id,
          ...(incident.lifecycle === 'manual' ? { sourceKind: 'manual' as const } : {}),
          incidentStatus: status,
          triageStatus: incident.triageStatus ?? 'new',
          triageVersion: incident.triageVersion ?? 0,
          triageUpdatedAt: incident.triageUpdatedAt,
          triageUpdatedBy: incident.triageUpdatedBy,
          lastTriageTransitionId: incident.lastTriageTransitionId,
          tenantId: incident.tenantId,
          cameraId: incident.cameraId,
          cameraName: displayResourceName(incident.presentation.cameraName, 'camera'),
          presentation: incident.presentation,
          typeLabel: incident.presentation.typeLabel,
          testReplay: incident.presentation.testReplay,
          siteName: incident.presentation.siteName,
          drawingAreaName: incident.presentation.drawingAreaName,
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
          originalSeverity:incident.originalSeverity??incident.severity,policyResponses:incident.policyResponses??[],policyResponse:incident.policyResponse,
          status,
          ruleId: incident.ruleId,
          ruleVersion: incident.ruleVersion,
          ruleName: incident.ruleName,
          subjectId: incident.subjectId,
          detectionCount: incident.detectionCount,
          summary:
            incident.summary ??
            readableAlertSummary(latestAlert?.payload, incident.type, incident.presentation.typeLabel),
          ...(!summaryProjection
            ? { sourceEventIds: countAssociationIds.get(incident.id) ?? incident.sourceEventIds ?? [] }
            : {}),
          notificationEventId: incident.lastNotificationEventId,
          latestImage: imageUrl
            ? {
                sourceEventId: incident.latestImageEventId,
                capturedAt: incident.latestImageAt,
                url: imageUrl,
              }
            : null,
          payloadShort:
            incident.summary ??
            truncatePayload(latestAlert?.payload, latestAlert),
          snapshotUrl: imageUrl,
          alertRecordingUrl: latestAlert
            ? this.resolveListMediaPath(latestAlert, 'alertRecording')
            : undefined,
          watchlistPersonId: latestAlert?.watchlistPersonId,
          alertTags: incident.alertTags ?? latestAlert?.alertTags ?? [],
          payload: this.sanitizeRealtimeMediaPayload(
            summaryProjection
              ? incidentListPayload(
                  toPlainPayload(latestAlert?.payload),
                  incident.type,
                  incident.presentation.typeLabel,
                )
              : toPlainPayload(latestAlert?.payload),
            latestAlertId ?? incident.id,
          ),
        };
      }),
      meta: { page, limit, total, ...(context ? {
        window: context.window, generatedAt: Date.now(), hasMore,
        nextCursor: hasMore && data.length ? nextWorkspaceCursor(context, data[data.length - 1]) : null,
        detectionCount: counts.detectionCount ?? 0,
      } : {}) },
    };
    stages.mapMs = performance.now() - mappingStarted;
    const elapsedMs = performance.now() - startedAt;
    if (elapsedMs >= 700 && this.logger) {
      // Only slow requests pay for this diagnostic serialization. The measured owner
      // duration excludes this pass; these bytes describe JSON, not TCP/HTTP transfer.
      const jsonStarted = performance.now();
      const responseJsonBytes = Buffer.byteLength(JSON.stringify(response));
      const diagnosticJsonMs = performance.now() - jsonStarted;
      const correlationId =
        typeof requestId === 'string' &&
        /^[a-zA-Z0-9._:-]{1,200}$/.test(requestId)
          ? requestId
          : undefined;
      this.logger.warn({
        event: 'alerts.incidents.list.slow',
        requestId: correlationId,
        projection: summaryProjection ? 'summary' : 'full',
        elapsedMs,
        ...stages,
        returnedRows: response.data.length,
        enrichmentRows: enrichmentRows.length,
        responseJsonBytes,
        diagnosticJsonMs,
      });
    }
    await this.incidentTriageGeneration(tenantId);
    return response;
  }

  private async workspaceDetectionIncidentIds(query: IncidentWorkspaceQuery, tenantId: string, window: { from: number; to: number }): Promise<string[] | undefined> {
    if (query.timeBasis !== 'detection_event_time' || query.olderCritical) return undefined;
    return this.alertModel.distinct('incidentId', {
      tenantId, cameraId: { $in: query.cameraIds ?? [] },
      ts: { $gte: window.from, $lt: window.to }, incidentId: { $type: 'string', $ne: '' },
    }).exec();
  }

  private async incidentTriageGeneration(tenantId: string): Promise<number | undefined> {
    if (!this.triageGenerationModel) return undefined;
    const row = await this.triageGenerationModel.findOne({ tenantId }).lean().exec();
    assertWorkspaceActive(row);
    return row?.generation ?? 0;
  }

  private async facetCacheOperation<T>(operation: Promise<T>): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([operation, new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 150); })]);
    } catch {
      return undefined;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async incidentFacets(query: IncidentWorkspaceQuery, tenantId: string): Promise<AlertFacetsResponse> {
    const startedAt = Date.now();
    const generation = await this.incidentTriageGeneration(tenantId);
    const context = workspaceContext({ ...query, cursor: undefined }, tenantId, startedAt,generation??0);
    const search = alertSearchPredicate(query.query?.trim(), query.searchTypeAliases, INCIDENT_SEARCH_FIELDS);
    const cacheKey = generation === undefined ? undefined : `alerts:facets:${context.hash}:${generation}`;
    if (cacheKey && this.redis?.status === 'ready') {
      const cached = await this.facetCacheOperation(this.redis.get(cacheKey));
      if (cached) {
        try {
          const response = JSON.parse(cached) as AlertFacetsResponse;
          if (Number.isSafeInteger(response.generatedAt) && Date.now() - response.generatedAt < 5000
            && await this.incidentTriageGeneration(tenantId) === generation) return response;
        } catch { /* A malformed cache value is recomputed from the owner. */ }
      }
    }
    const membership = await this.workspaceDetectionIncidentIds(query, tenantId, context.window);
    const match = (exclude?: 'severity' | 'category' | 'type' | 'topology' | 'all') =>
      workspaceFilter(query, tenantId, context.window, search, exclude, startedAt, membership);
    const totals: PipelineStage.FacetPipelineStage[] = [
      { $match: match() }, { $group: { _id: null, total: { $sum: 1 }, detectionCount: { $sum: '$detectionCount' } } },
    ];
    const facets: Record<string, PipelineStage.FacetPipelineStage[]> = { totals };
    for (const dimension of ['severity', 'category', 'type'] as const) {
      facets[dimension] = [{ $match: match(dimension) }, ...facetBucketStages(dimension)];
    }
    for (const kind of ['site', 'floor', 'zone', 'camera'] as const) {
      facets[kind] = [{ $match: match('topology') }, ...facetBucketStages(`${kind}Id`, kind)];
    }
    const model = this.incidentModel;
    if (!model) throw new ServiceUnavailableException('Incident store unavailable');
    const [rows, olderCriticalCount] = await Promise.all([
      model.aggregate<{ totals: { total: number; detectionCount: number }[]; severity: AlertFacetBucket[];
        category: AlertFacetBucket[]; type: AlertFacetBucket[]; site: AlertFacetBucket[];
        floor: AlertFacetBucket[]; zone: AlertFacetBucket[]; camera: AlertFacetBucket[] }>([
        {$match:{tenantId,cameraId:{$in:query.cameraIds??[]}}},...responsePolicyResultStages(tenantId,query.cameraIds??[]),{ $match: match('all') }, { $facet: facets },
      ]).exec(),
      model.aggregate<{count:number}>([{$match:{tenantId,cameraId:{$in:query.cameraIds??[]}}},...responsePolicyResultStages(tenantId,query.cameraIds??[]),
        {$match:workspaceFilter({ ...query, olderCritical: true }, tenantId, context.window, search, undefined, startedAt)},{$count:'count'}]).exec().then(rows=>rows[0]?.count??0),
    ]);
    const grouped = rows[0];
    const response: AlertFacetsResponse = {
      window: context.window, generatedAt: startedAt,
      total: grouped?.totals?.[0]?.total ?? 0,
      detectionCount: grouped?.totals?.[0]?.detectionCount ?? 0,
      olderCriticalCount,
      dimensions: {
        severity: grouped?.severity ?? [], category: grouped?.category ?? [], type: grouped?.type ?? [],
        topology: (['site', 'floor', 'zone', 'camera'] as const).flatMap(kind => grouped?.[kind] ?? []),
      },
    };
    const remainingTtl = 5000 - (Date.now() - startedAt);
    const currentGeneration = await this.incidentTriageGeneration(tenantId);
    if (cacheKey && this.redis?.status === 'ready' && remainingTtl > 0 && currentGeneration === generation) {
      await this.facetCacheOperation(this.redis.set(cacheKey, JSON.stringify(response), 'PX', remainingTtl));
    }
    return response;
  }

  async getIncidentDetail(
    id: string,
    tenantId: string,
    allowedCameraIds: string[],
  ) {
    await this.incidentTriageGeneration(tenantId);
    const model = this.incidentModel;
    if (!model) throw new NotFoundException('Incident not found');
    const now = Date.now();
    const incident = (await model.aggregate<AlertIncidentEntity&{policyResponses?:ResponsePolicyResultV1[];policyResponse?:ResponsePolicyResultV1;originalSeverity?:string}>([
      {$match:{tenantId,id,cameraId:{$in:allowedCameraIds}}},...responsePolicyResultStages(tenantId,allowedCameraIds),{$limit:1},
    ]).exec())[0];
    if (!incident) throw new NotFoundException('Incident not found');
    this.ensureCameraAllowed(incident.cameraId, allowedCameraIds);
    const sourceEventIds = incident.sourceEventIds ?? [];
    const sourceObjectIds = sourceEventIds
      .filter((eventId) => Types.ObjectId.isValid(eventId))
      .map((eventId) => new Types.ObjectId(eventId));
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
    const presentedRows = await this.enrichAlertPresentation([
      { ...incident, payload: events[events.length - 1]?.payload }, ...events,
    ], tenantId);
    const presented = presentedRows[0];
    const presentedEvents = events.map((event, index) => ({ ...event, presentation: presentedRows[index + 1].presentation }));
    const detail = {
      id: incident.id,
      ...(incident.lifecycle === 'manual' ? { sourceKind: 'manual' as const } : {}),
      tenantId: incident.tenantId,
      status: this.incidentStatusAt(incident, now),
      triageStatus: incident.triageStatus ?? 'new',
      triageVersion: incident.triageVersion ?? 0,
      triageUpdatedAt: incident.triageUpdatedAt,
      triageUpdatedBy: incident.triageUpdatedBy,
      lastTriageTransitionId: incident.lastTriageTransitionId,
      severity: incident.severity,
      originalSeverity:incident.originalSeverity??incident.severity,policyResponses:incident.policyResponses??[],policyResponse:incident.policyResponse,
      type: incident.type,
      category: incident.category,
      ruleId: incident.ruleId,
      ruleVersion: incident.ruleVersion,
      ruleName: presented.presentation.ruleName,
      siteId: incident.siteId,
      cameraId: incident.cameraId,
      cameraName: displayResourceName(presented.presentation.cameraName, 'camera'),
      presentation: presented.presentation,
      typeLabel: presented.presentation.typeLabel,
      testReplay: presented.presentation.testReplay,
      siteName: presented.presentation.siteName,
      drawingAreaName: presented.presentation.drawingAreaName,
      floorId: incident.floorId,
      floorName: presented.presentation.floorName,
      zoneId: incident.zoneId,
      zoneName: presented.presentation.zoneName,
      subjectId: incident.subjectId,
      firstSeenAt: incident.firstSeenAt,
      lastSeenAt: incident.lastSeenAt,
      detectionCount: incident.detectionCount,
      summary: incident.summary,
      sourceEventIds: incident.sourceAssociationMode === 'canonical_detection_rows_v1'
        ? events.map(event => event.id ?? event._id.toString()) : incident.sourceEventIds ?? [],
      ledgerFacts: typeof this.incidentJournal?.readIncidentLedgerFacts === 'function' ? await this.incidentJournal.readIncidentLedgerFacts(tenantId, incident.id, incident.cameraId) : [],
      notificationEventId: incident.lastNotificationEventId,
      sourceEvents: await Promise.all(
        presentedEvents.map(async (alert) => {
          const eventId = alert.id ?? alert._id?.toString?.() ?? '';
          return {
            id: eventId,
            ts: alert.ts,
            type: alert.type,
            presentation: alert.presentation,
            typeLabel: alert.presentation.typeLabel,
            testReplay: alert.presentation.testReplay,
            severity: alert.severity,
            summary: truncatePayload(alert.payload, alert),
            snapshotUrl: this.resolveListMediaPath(alert, 'snapshot'),
            alertRecordingUrl: this.resolveListMediaPath(
              alert,
              'alertRecording',
            ),
            payload: this.sanitizeRealtimeMediaPayload(
              toPlainPayload(alert.payload),
              eventId,
            ),
          };
        }),
      ),
    };
    await this.incidentTriageGeneration(tenantId);
    return detail;
  }

  async backfillIncidentReadModel(
    tenantId: string,
    options: { dryRun?: boolean; batchSize?: number } = {},
  ) {
    const scopedTenantId = tenantId.trim();
    if (!scopedTenantId) throw new Error('A tenant ID is required');
    const batchSize = Math.max(
      1,
      Math.min(1000, Math.trunc(options.batchSize ?? 250)),
    );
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
      if (!batch.length) break;
      for (const alert of batch) {
        const eventId =
          (typeof alert.id === 'string' && alert.id.trim()) ||
          alert._id?.toString?.();
        if (!eventId) throw new Error('An alert has no source event ID');
        const alertEntity = alert as AlertEntity;
        if (typeof alert.incidentId === 'string' && alert.incidentId.trim()) {
          if (
            alert.incidentJournalRevision === undefined ||
            alert.incidentJournalRevision === null
          ) {
            const incidentId = alert.incidentId;
            await this.withMongoTransaction((session) =>
              this.storeAlertIncidentLink(
                alertEntity,
                eventId,
                incidentId,
                Boolean(alert.incidentNotification),
                session,
              ),
            );
          }
        } else {
          const incident = await this.linkAlertToIncident(
            alertEntity,
            eventId,
            toPlainPayload(alert.payload),
            { suppressNotifications: true },
          );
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

  async incidentCountsByCamera(
    tenantId: string,
    cameraDays: Array<{ cameraId: string; dayStart: number }>,
  ) {
    const model = this.incidentModel;
    const asOf = Date.now();
    if (!model || !cameraDays.length) {
      return { counts: [], asOf, quietPeriodMs: INCIDENT_QUIET_PERIOD_MS };
    }
    const dayStartByCamera = new Map(
      cameraDays.map(({ cameraId, dayStart }) => [cameraId, dayStart]),
    );
    const rows = await model
      .find({
        tenantId,
        cameraId: { $in: [...dayStartByCamera.keys()] },
        status: 'active',
        $or: [
          { lifecycle: { $in: ['rule_episode', 'manual'] } },
          { lastSeenAt: { $gte: asOf - INCIDENT_QUIET_PERIOD_MS } },
        ],
      })
      .select({ cameraId: 1, lastSeenAt: 1 })
      .lean()
      .exec();
    const countsByCamera = new Map(
      [...dayStartByCamera.keys()].map((cameraId) => [cameraId, 0]),
    );
    for (const incident of rows) {
      const dayStart = dayStartByCamera.get(incident.cameraId);
      if (dayStart !== undefined && incident.lastSeenAt >= dayStart) {
        countsByCamera.set(
          incident.cameraId,
          (countsByCamera.get(incident.cameraId) ?? 0) + 1,
        );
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

  async getAlertDetail(
    id: string,
    tenantId: string,
    allowedCameraIds: string[],
  ) {
    const alert = await this.findAlert(id, tenantId);
    this.ensureCameraAllowed(alert.cameraId, allowedCameraIds);
    const alertId = alert.id ?? alert._id?.toString?.() ?? id;
    const [presented] = await this.enrichAlertPresentation([alert], tenantId);
    return {
      id: alertId,
      tenantId: alert.tenantId,
      cameraId: alert.cameraId,
      cameraName: displayResourceName(presented.presentation.cameraName, 'camera'),
      presentation: presented.presentation,
      typeLabel: presented.presentation.typeLabel,
      testReplay: presented.presentation.testReplay,
      siteName: presented.presentation.siteName,
      ruleName: presented.presentation.ruleName,
      drawingAreaName: presented.presentation.drawingAreaName,
      siteId: alert.siteId,
      agentId: alert.agentId,
      floorId: alert.floorId,
      floorName: presented.presentation.floorName,
      zoneId: alert.zoneId,
      zoneName: presented.presentation.zoneName,
      ts: alert.ts,
      type: alert.type,
      category: alert.category,
      severity: alert.severity,
      status: alert.status,
      acknowledgement: alert.acknowledgement,
      payloadShort: truncatePayload(alert.payload, alert),
      alertTags: this.sanitizeTags(
        alert.alertTags ??
          ((alert.payload as Record<string, unknown> | undefined)
            ?.alertTags as unknown),
      ),
      snapshotUrl: this.resolveListMediaPath(alert, 'snapshot'),
      alertRecordingUrl: this.resolveListMediaPath(alert, 'alertRecording'),
      watchlistPersonId:
        alert.watchlistPersonId ??
        (alert.payload as Record<string, unknown> | undefined)
          ?.watchlistPersonId,
      payload: this.sanitizeRealtimeMediaPayload(
        (alert.payload as Record<string, unknown> | undefined) ?? {},
        alertId,
      ),
    };
  }

  async acknowledgeAlert(
    id: string,
    tenantId: string,
    allowedCameraIds: string[],
    input: AlertAcknowledgementInput,
  ) {
    const current = await this.findAlert(id, tenantId);
    this.ensureCameraAllowed(current.cameraId, allowedCameraIds);
    if (current.status === 'ack') {
      return this.acknowledgementReceipt(
        current,
        id,
        input.idempotencyKey,
        input.actorId,
      );
    }
    if (current.status !== 'new') {
      throw new ConflictException(
        `Alert ${id} cannot be acknowledged from status ${current.status}`,
      );
    }

    const acknowledgement: AlertAcknowledgementAudit = {
      ...input,
      acknowledgedAt: new Date(),
      cameraId: current.cameraId,
    };
    const updated = await this.alertModel
      .findOneAndUpdate(
        {
          ...this.alertIdentityFilter(id, tenantId),
          cameraId: current.cameraId,
          status: 'new',
        },
        {
          $set: {
            status: 'ack',
            acknowledgement,
          },
        },
        { new: true, lean: true },
      )
      .exec();
    if (updated) {
      return this.acknowledgementReceipt(
        updated as AlertEntity & { _id?: Types.ObjectId },
        id,
        input.idempotencyKey,
        input.actorId,
      );
    }

    const raced = await this.findAlert(id, tenantId);
    this.ensureCameraAllowed(raced.cameraId, allowedCameraIds);
    if (raced.status === 'ack') {
      return this.acknowledgementReceipt(
        raced,
        id,
        input.idempotencyKey,
        input.actorId,
      );
    }
    throw new ConflictException(`Alert ${id} acknowledgement was not stored`);
  }

  async getMediaMetadata(
    id: string,
    tenantId: string,
    kind: 'snapshot' | 'alertRecording' | 'thumbnail',
    allowedCameraIds?: string[],
  ) {
    const normalizedTenantId = tenantId?.trim();
    if (!normalizedTenantId) {
      throw new BadRequestException('tenantId is required');
    }
    const alert = await this.findAlert(id, normalizedTenantId);
    this.ensureCameraAllowed(alert.cameraId, allowedCameraIds);
    const mediaKind = kind === 'alertRecording' ? 'alertRecording' : 'snapshot';
    const persisted = this.persistedAlertMedia(alert, mediaKind);
    if (persisted) {
      let thumbnailJpegBase64: string | undefined;
      if (kind === 'thumbnail') {
        await this.incidentTriageGeneration(normalizedTenantId);
        thumbnailJpegBase64 = await this.storage.getAlertSnapshotThumbnail(
          persisted.reference, persisted.contentType, persisted.sizeBytes,
        );
      }
      return {
        id: alert.id ?? alert._id?.toString?.() ?? id, tenantId: normalizedTenantId, cameraId: alert.cameraId,
        storedObject: persisted.reference, contentType: persisted.contentType, sizeBytes: persisted.sizeBytes,
        ...(persisted.reference.bucketName ? { bucket: persisted.reference.bucketName } : {}), objectKey: persisted.reference.objectKey,
        fileName: this.fileNameFromObjectKey(persisted.reference.objectKey, mediaKind === 'snapshot' ? `${id}-snapshot.jpg` : `${id}-alert-recording.mp4`),
        ...(thumbnailJpegBase64 ? { thumbnailJpegBase64 } : {}),
      };
    }
    const payloadObj = alert.payload as Record<string, unknown> | undefined;
    const media =
      kind === 'alertRecording'
        ? this.resolveAlertRecordingObject(alert, payloadObj)
        : this.resolveAlertSnapshotObject(alert, payloadObj);
    if (!this.isAllowedListMediaBucket(media.bucket)) {
      throw new NotFoundException('alert media not found');
    }
    const objectKey = this.resolveTenantScopedStorageKey(
      normalizedTenantId,
      media.bucket,
      media.rawKey,
      kind === 'alertRecording' ? 'alert recording' : 'snapshot',
      alert.id ?? id,
    );
    if (!objectKey) {
      throw new BadRequestException(
        'alert media object key is outside tenant scope',
      );
    }
    return {
      id: alert.id ?? alert._id?.toString?.() ?? id,
      tenantId: normalizedTenantId,
      cameraId: alert.cameraId,
      bucket: media.bucket,
      objectKey,
      contentType: this.inferMediaContentType(objectKey, mediaKind),
      fileName: this.fileNameFromObjectKey(
        objectKey,
        kind === 'alertRecording'
          ? `${id}-alert-recording.mp4`
          : `${id}-snapshot.jpg`,
      ),
    };
  }

  async incidentAnalytics(params: IncidentAnalyticsQuery) {
    if (
      !params.tenantId?.trim() ||
      !Array.isArray(params.cameraIds) ||
      !Number.isFinite(params.from) ||
      !Number.isFinite(params.to) ||
      params.from > params.to
    ) {
      throw new BadRequestException(
        'tenantId, cameraIds and a valid from/to range are required',
      );
    }
    const now = Date.now();
    const cameraIds = params.cameraIds
      .map(normalizeId)
      .filter((id): id is string => Boolean(id));
    const cameraId = normalizeId(params.cameraId);
    const match: FilterQuery<AlertEntity> = {
      tenantId: params.tenantId,
      cameraId: {
        $in:
          cameraId && cameraId !== 'all'
            ? cameraIds.filter((id) => id === cameraId)
            : cameraIds,
      },
      ts: { $gte: params.from, $lt: params.to },
      incidentId: { $type: 'string', $ne: '' },
    };
    for (const key of ['siteId', 'floorId', 'agentId', 'zoneId'] as const) {
      const value =
        key === 'siteId'
          ? this.toOptionalString(params[key])
          : normalizeId(params[key]);
      if (value && value !== 'all') match[key] = value;
    }
    for (const key of ['ruleIntent', 'ruleId', 'geometryId'] as const) {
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
    if (types.length) match.type = { $in: types };
    const severities = normalizedFilterList(params.severity);

    const breakdown = (
      field: 'floor' | 'zone' | 'camera' | 'rule',
    ): PipelineStage.FacetPipelineStage[] => [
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
    ] as const;
    const incidentLookup: PipelineStage[] = [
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
    const incidentGroupingStages = (): PipelineStage.FacetPipelineStage[] => [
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
          ...Object.fromEntries(
            metadataFields
              .filter((key) => key !== 'category' && key !== 'type')
              .map((key) => [key, `$incident.${key}`]),
          ),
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
                      { $in: ['$incident.lifecycle', ['rule_episode', 'manual']] },
                      {
                        $gte: [
                          '$incident.lastSeenAt',
                          now - INCIDENT_QUIET_PERIOD_MS,
                        ],
                      },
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
    const incidentAggregation = (
      ...stages: PipelineStage.FacetPipelineStage[]
    ): PipelineStage.FacetPipelineStage[] => [
      ...incidentGroupingStages(),
      ...stages,
    ];
    const categoryBreakdown = (
      field: 'floor' | 'zone',
    ): PipelineStage.FacetPipelineStage[] => [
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
    const facet: Record<string, PipelineStage.FacetPipelineStage[]> = {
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
      byCategory: incidentAggregation(
        {
          $group: {
            _id: { $ifNull: ['$category', 'unknown'] },
            count: { $sum: 1 },
          },
        },
        { $sort: { count: -1, _id: 1 } },
        { $project: { _id: 0, category: '$_id', count: 1 } },
      ),
      byType: incidentAggregation(
        {
          $group: {
            _id: { $ifNull: ['$type', 'unknown'] },
            count: { $sum: 1 },
          },
        },
        { $sort: { count: -1, _id: 1 } },
        { $project: { _id: 0, type: '$_id', count: 1 } },
      ),
      items: incidentAggregation(
        { $sort: { latestDetectionAt: -1, id: 1 } },
        { $limit: 50 },
        { $project: { metadataPresent: 0 } },
      ),
    };
    if (params.includeBuckets) {
      for (const [key, unit, duration] of [
        ['hourly', 'hour', 3_600_000],
        ['daily', 'day', 86_400_000],
      ] as const) {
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
    const aggregationPipeline: PipelineStage[] = [
      { $match: match },
      ...incidentLookup,
      {
        $facet: {
          ...Object.fromEntries(
            Object.entries(facet).map(([key, stages]) => [
              key,
              severities.length
                ? [
                    { $match: { 'incident.severity': { $in: severities } } },
                    ...stages,
                  ]
                : stages,
            ]),
          ),
          // Missing projections make severity membership unknown, even when
          // the filtered counts correctly exclude those groups.
          missingMetadata: [
            { $match: { 'incident.id': { $exists: false } } },
            { $limit: 1 },
            { $project: { _id: 0, missing: { $literal: true } } },
          ],
        },
      },
    ];
    const [aggregation = {}] =
      await this.alertModel.aggregate<IncidentAnalyticsFacet>(
        aggregationPipeline,
      );
    const totals = aggregation.totals?.[0];
    return {
      tenantId: params.tenantId,
      from: params.from,
      to: params.to,
      generatedAt: new Date(now).toISOString(),
      metric: 'grouped_incidents' as const,
      timeBasis: 'detection_event_time' as const,
      completeness:
        aggregation.missingMetadata?.length || totals?.missingMetadataTotal
          ? ('partial' as const)
          : ('complete' as const),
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

  async readIncidentJournalPage(
    tenantId: string,
    afterRevision = 0,
    limit = 100,
    throughRevision?: number,
  ) {
    if (!this.incidentJournal) {
      throw new Error('Alerts incident journal is unavailable');
    }
    const scopedTenantId = tenantId.trim();
    const unjournaledAlertCount =
      afterRevision === 0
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
    const page = await this.incidentJournal.readPage(
      scopedTenantId,
      afterRevision,
      limit,
      throughRevision,
    );
    const legacyIds = page.events.filter((event) => event.testReplay !== true).map((event) => event.sourceEventId);
    const replayIds = new Set<string>();
    if (legacyIds.length) {
      const sources = await this.alertModel.find({ tenantId: scopedTenantId, $or: [
        { id: { $in: legacyIds } },
        { _id: { $in: legacyIds.filter(isValidObjectId).map((id) => new Types.ObjectId(id)) } },
      ] }).select({ id: 1, testReplay: 1, alertTags: 1, 'payload.testReplay': 1, 'payload.isTestReplay': 1,
        'payload.testContext.kind': 1, 'payload.title': 1, 'payload.message': 1, 'payload.summary': 1,
      }).limit(legacyIds.length).lean().exec();
      for (const source of sources) if (isTestReplay(source)) replayIds.add(source.id ?? source._id.toString());
    }
    return {
      ...page,
      events: page.events.map((event) => replayIds.has(event.sourceEventId) ? { ...event, testReplay: true } : event),
      ...(unjournaledAlertCount === undefined
        ? {}
        : { baselineComplete: unjournaledAlertCount === 0 }),
    };
  }

  async stats(params: {
    tenantId: string;
    from?: number;
    to?: number;
    siteId?: string;
    severity?: string;
    status?: string;
    type?: string;
    category?: string;
    floorId?: string;
    zoneId?: string;
    query?: string;
    searchTypeAliases?: string[];
    agentId?: string;
    cameraIds?: string[];
  }) {
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const from = Number.isFinite(params.from as number)
      ? Number(params.from)
      : startOfToday.getTime();
    const to = Number.isFinite(params.to as number) ? Number(params.to) : now;

    const severityList = normalizedFilterList(
      params.severity ?? 'critical,high',
    );

    const match: FilterQuery<AlertEntity> = {
      tenantId: params.tenantId,
      ts: { $gte: from, $lte: to },
    };
    const siteId = this.toOptionalString(params.siteId);
    if (siteId && siteId !== 'all') match.siteId = siteId;
    if (Array.isArray(params.cameraIds)) {
      const normalizedCameraIds = params.cameraIds
        .map((cameraId) => normalizeId(cameraId) ?? cameraId)
        .filter((cameraId): cameraId is string => Boolean(cameraId));
      match.cameraId =
        normalizedCameraIds.length > 0
          ? { $in: normalizedCameraIds }
          : { $in: [] };
    }
    if (severityList.length > 0) {
      match.severity = { $in: severityList };
    }
    const statusList = normalizedFilterList(params.status);
    if (statusList.length > 0) match.status = { $in: statusList };
    const typeList = normalizedFilterList(params.type);
    if (typeList.length > 0) match.type = { $in: typeList };
    const categoryList = normalizedFilterList(params.category);
    if (categoryList.length > 0) match.category = { $in: categoryList };
    const normalizedFloorId = normalizeId(params.floorId) ?? params.floorId;
    if (normalizedFloorId) match.floorId = normalizedFloorId;
    const normalizedZoneId = normalizeId(params.zoneId) ?? params.zoneId;
    if (normalizedZoneId) match.zoneId = normalizedZoneId;
    const andClauses: FilterQuery<AlertEntity>[] = [];
    const normalizedAgentId = normalizeId(params.agentId) ?? params.agentId;
    if (normalizedAgentId) {
      andClauses.push({
        $or: [{ agentId: normalizedAgentId }, { floorId: normalizedAgentId }],
      });
    }
    const searchPredicate = alertSearchPredicate(params.query, params.searchTypeAliases, RAW_ALERT_SEARCH_FIELDS);
    if (searchPredicate) andClauses.push(searchPredicate);
    if (andClauses.length > 0) match.$and = andClauses;

    const [facet = {}] = await this.alertModel.aggregate<AlertStatsFacet>([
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
          // The alert *type* is what an operator recognises ("cold storage door
          // held open"); `category` above is the coarse bucket it belongs to and
          // defaults to 'operational' for everything that never set one.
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
      completeness: 'complete' as const,
    };
  }

  async handleAlert(
    payload: AlertEvent | Record<string, unknown>,
    options: { notify?: boolean; verifyPersistedIsolation?: boolean } = {},
  ) {
    const parsed = this.parseIncomingAlert(payload);
    if (!parsed) {
      this.logger.warn('Invalid alert payload received by alerts microservice');
      return { acknowledged: false, error: 'invalid payload' };
    }

    const { tenantId, event } = parsed;
    if (options.verifyPersistedIsolation && await ticketingNotificationHeld(this.alertModel, tenantId, event.id))
      return { acknowledged: true, alertId: event.id };
    const ts = this.parseEventTs(event);
    const watchlistPayload = toPlainPayload(event.payload);
    const isWatchlist =
      normalizeId(event.type) === 'watchlist_match' ||
      watchlistPayload.watchlistHit === true ||
      watchlistPayload.watchlist_match === true;
    const personId =
      stringField(event.watchlistPersonId) ??
      resolveWatchlistPersonIdFromPayload(watchlistPayload) ??
      (isWatchlist
        ? resolveWatchlistProjectionPersonIdFromPayload(watchlistPayload)
        : undefined);
    if (personId || isWatchlist) {
      const intake = {
        cameraId: event.deviceId,
        type: event.type,
        ts,
        payload: watchlistPayload,
      } as AlertCreateInput;
      const camera = await this.resolveAlertCameraDoc(
        tenantId,
        intake,
        watchlistPayload,
      );
      const policy =
        personId && camera?.camera
          ? await this.resolveWatchlistPolicy({
              tenantId,
              personId,
              context: this.buildContext(
                intake,
                watchlistPayload,
                camera.camera,
              ),
              payload: watchlistPayload,
              ts,
            })
          : null;
      const reason = !personId
        ? 'watchlist_person_not_found_or_wrong_tenant'
        : !camera?.camera
          ? 'watchlist_camera_not_registered'
          : policy?.suppressed
            ? policy.reason
            : await this.watchlistMatchSuppressionReason({
                tenantId,
                personId,
                alertId: event.id,
                cameraId: event.deviceId,
                ts,
                payload: watchlistPayload,
              });
      if (reason)
        return this.suppressAlert({
          tenantId,
          alertId: event.id,
          type: event.type,
          cameraId: event.deviceId,
          reason,
        });
    }
    const alertEvent: AlertEvent & { tenantId: string } = {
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
    const [presented] = await this.enrichAlertPresentation([{
      tenantId, cameraId: event.deviceId, type: event.type,
      siteId: stringField(event.payload?.siteId), floorId: stringField(event.payload?.floorId),
      zoneId: stringField(event.payload?.zoneId), payload: event.payload, message: event.message,
      alertTags: event.alertTags,
    }], tenantId);
    alertEvent.presentation = presented.presentation;

    this.logger.log(
      `Received alert ${event.id} (${event.category}/${event.type}/${event.severity}) for tenant ${tenantId}`,
    );
    if (event.snapshotUrl) {
      this.logger.verbose('Snapshot: [redacted media URL]');
    }

    const realtimeSnapshotUrl = event.snapshotUrl
      ? this.alertMediaPath(event.id, 'preview')
      : undefined;
    const eventPayloadRecord =
      event.payload && typeof event.payload === 'object'
        ? (event.payload as Record<string, unknown>)
        : {};
    const realtimeRecordingUrl =
      typeof eventPayloadRecord.alertRecordingUrl === 'string'
        ? this.alertMediaPath(event.id, 'clip')
        : undefined;
    const realtimePayload = this.sanitizeRealtimeMediaPayload(
      eventPayloadRecord,
      event.id,
    );

    if (options.notify !== false) {
      await this.notifier.notify(alertEvent).catch((error) => {
        this.logger.warn(
          `Notification dispatch failed for alert ${event.id}: ${errorMessage(error)}`,
        );
      });
    }

    await Promise.all([
      this.publishAlertEvent(tenantId, {
        id: event.id,
        cameraId: event.deviceId,
        ts,
        type: event.type,
        presentation: alertEvent.presentation,
        typeLabel: alertEvent.presentation?.typeLabel,
        testReplay: alertEvent.presentation?.testReplay,
        category: event.category,
        severity: event.severity,
        message: event.message,
        payload: realtimePayload,
        snapshotUrl: realtimeSnapshotUrl,
        alertRecordingUrl: realtimeRecordingUrl,
        cameraName: alertEvent.presentation?.cameraName,
        zoneName: alertEvent.presentation?.zoneName,
        floorName: alertEvent.presentation?.floorName,
        incidentId:
          typeof eventPayloadRecord.incidentId === 'string'
            ? eventPayloadRecord.incidentId
            : undefined,
        incidentStatus:
          eventPayloadRecord.incidentStatus === 'active' ||
          eventPayloadRecord.incidentStatus === 'closed'
            ? eventPayloadRecord.incidentStatus
            : undefined,
        incidentSeverity:
          typeof eventPayloadRecord.incidentSeverity === 'string'
            ? eventPayloadRecord.incidentSeverity
            : undefined,
        incidentSummary:
          typeof eventPayloadRecord.incidentSummary === 'string'
            ? eventPayloadRecord.incidentSummary
            : undefined,
        incidentFirstSeenAt:
          typeof eventPayloadRecord.incidentFirstSeenAt === 'number'
            ? eventPayloadRecord.incidentFirstSeenAt
            : undefined,
        incidentLastSeenAt:
          typeof eventPayloadRecord.incidentLastSeenAt === 'number'
            ? eventPayloadRecord.incidentLastSeenAt
            : undefined,
        incidentDetectionCount:
          typeof eventPayloadRecord.incidentDetectionCount === 'number'
            ? eventPayloadRecord.incidentDetectionCount
            : undefined,
        incidentNotificationEventId:
          typeof eventPayloadRecord.incidentNotificationEventId === 'string'
            ? eventPayloadRecord.incidentNotificationEventId
            : undefined,
        watchlistPersonId: event.watchlistPersonId,
        alertTags:
          event.alertTags ??
          ((event.payload as Record<string, unknown> | undefined)?.alertTags as
            | string[]
            | undefined),
      }),
      this.recordWatchlistMatch(tenantId, event),
    ]);

    return { acknowledged: true, alertId: event.id };
  }

  private async publishAlertEvent(
    tenantId: string,
    payload: AlertRealtimePayload['payload'],
  ) {
    if (!this.redis) {
      return;
    }

    const envelope: AlertRealtimePayload = {
      kind: 'alert',
      tenantId,
      payload,
    };

    try {
      await this.redis.publish(
        this.alertEventChannel,
        JSON.stringify(envelope),
      );
    } catch (error) {
      this.logger.warn(
        `Failed to publish alert realtime event for ${payload.id}: ${errorMessage(
          error,
        )}`,
      );
    }
  }

  private sanitizeRealtimeMediaPayload(
    payload: Record<string, unknown>,
    alertId: string,
  ) {
    const sanitized: Record<string, unknown> = { ...payload };
    if (typeof sanitized.snapshotUrl === 'string') {
      sanitized.snapshotUrl = this.alertMediaPath(alertId, 'preview');
    }
    if (typeof sanitized.alertRecordingUrl === 'string') {
      sanitized.alertRecordingUrl = this.alertMediaPath(alertId, 'clip');
    }
    delete sanitized.signedUrl;
    delete sanitized.signedReadUrl;
    for (const kind of ['snapshot', 'alertRecording']) {
      for (const suffix of ['StoredObject', 'UploadGrantId', 'Bucket', 'ObjectKey', 'ContentType', 'SizeBytes']) delete sanitized[kind + suffix];
    }
    for (const key of ['storedObject', 'nativeSession', 'nativeReceipt', 'nativeAbort', 'uploadGrantId', 'uploadUrl', 'sourceUrl']) delete sanitized[key];
    return sanitized;
  }

  private alertMediaPath(
    alertId: string,
    kind: 'preview' | 'clip' | 'download',
  ) {
    return `/web-api/media/alerts/${encodeURIComponent(alertId)}/${kind}`;
  }

  private resolveListMediaPath(
    alert: AlertListMedia,
    kind: 'snapshot' | 'alertRecording',
  ) {
    const alertId = alert.id ?? alert._id?.toString?.();
    if (!alertId) {
      return undefined;
    }
    const payloadObj = alert.payload as Record<string, unknown> | undefined;
    try {
      if (this.persistedAlertMedia(alert, kind)) return this.alertMediaPath(alertId, kind === 'snapshot' ? 'preview' : 'clip');
      const media =
        kind === 'alertRecording'
          ? this.resolveAlertRecordingObject(alert, payloadObj)
          : this.resolveAlertSnapshotObject(alert, payloadObj);
      if (!this.isAllowedListMediaBucket(media.bucket)) {
        return undefined;
      }
      const objectKey = this.resolveTenantScopedStorageKey(
        alert.tenantId,
        media.bucket,
        media.rawKey,
        kind === 'alertRecording' ? 'alert recording' : 'snapshot',
        alertId,
      );
      if (!objectKey) {
        return undefined;
      }
      return this.alertMediaPath(
        alertId,
        kind === 'alertRecording' ? 'clip' : 'preview',
      );
    } catch {
      return undefined;
    }
  }

  private isAllowedListMediaBucket(bucket: string) {
    const allowedBuckets = this.alertReadAllowedBuckets();
    if (!allowedBuckets.size) {
      return true;
    }
    return allowedBuckets.has(bucket.trim());
  }

  private alertReadAllowedBuckets() {
    const values = [
      process.env.GCS_ALERTS_BUCKET,
      ...(process.env.ALERT_MEDIA_READ_ALLOWED_BUCKETS ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean),
    ];
    return new Set(
      values
        .map((value) => value?.trim())
        .filter((value): value is string => Boolean(value)),
    );
  }

  private async ensureAlertWorkflowEvents(
    alert: AlertEntity,
    publicAlertId?: string,
  ) {
    if (!this.alertsOutbox) {
      if (process.env.NODE_ENV === 'production')
        throw new Error('alerts workflow outbox is required');
      return;
    }
    const alertId =
      publicAlertId ??
      alert.id ??
      (
        alert as AlertEntity & { _id?: { toString?: () => string } }
      )._id?.toString?.();
    if (!alertId) return;
    const occurredAt = new Date(alert.ts).toISOString();
    await this.alertsOutbox.ensureEnqueued({
      tenantId: alert.tenantId,
      eventType: 'alerts.alert.created.v1',
      aggregateId: alertId,
      payload: {
        alertId,
        cameraId: alert.cameraId,
        type: alert.type,
        typeLabel: resolveAlertDisplayLabel({ key: alert.type, configuredLabel: alert.typeLabel }),
        testReplay: isTestReplay(alert),
        category: alert.category,
        severity: alert.severity,
        occurredAt,
        ts: alert.ts,
        siteId: alert.siteId,
        floorId: alert.floorId,
        zoneId: alert.zoneId,
        hasSnapshot: Boolean(alert.snapshotUrl || alert.snapshotObjectKey),
        hasRecording: Boolean(
          alert.alertRecordingUrl || alert.alertRecordingObjectKey,
        ),
      },
    });
    const payload = toPlainPayload(alert.payload);
    const personId =
      stringField(alert.watchlistPersonId) ??
      resolveWatchlistProjectionPersonIdFromPayload(payload);
    const isWatchlist =
      normalizeId(alert.type) === 'watchlist_match' ||
      payload.watchlistHit === true ||
      payload.watchlist_match === true;
    if (!personId || !isWatchlist) return;
    const similarity = normalizedWatchlistMatchScore(
      payload.similarity ?? payload.score,
    );
    const hasStill = Boolean(alert.snapshotUrl || alert.snapshotObjectKey);
    const hasClip = Boolean(
      alert.alertRecordingUrl || alert.alertRecordingObjectKey,
    );
    const projection: AlertWatchlistMatchRequestedV2 =
      resolveAlertWatchlistMatchDecision({
        alertId,
        watchlistPersonId: personId,
        cameraResourceId: alert.cameraId,
        occurredAt,
        matchScore: similarity,
        eventThreshold: finiteNumber(payload.watchlistThresholdApplied),
        eventThresholdSource: watchlistThresholdSource(
          payload.watchlistThresholdSource,
        ),
        vendorProfileRevision: nonnegativeInteger(payload.profileRevision),
        matcherVersion: optionalString(payload.matcherVersion),
        evidenceState:
          hasStill && hasClip
            ? 'still_and_clip'
            : hasStill
              ? 'still'
              : hasClip
                ? 'clip'
                : 'none',
      });
    await this.alertsOutbox.ensureEnqueued({
      tenantId: alert.tenantId,
      eventType: ALERT_WATCHLIST_MATCH_REQUESTED_V2,
      aggregateId: alertId,
      payload: projection,
    });
  }
  private async recordWatchlistMatch(tenantId: string, event: AlertEvent) {
    const watchlistPersonId =
      stringField(event.watchlistPersonId) ??
      resolveWatchlistProjectionPersonIdFromPayload(event.payload);
    const payload = event.payload ?? {};
    const isWatchlistEvent =
      normalizeId(event.type) === 'watchlist_match' ||
      payload.watchlistHit === true ||
      payload.watchlist_match === true;
    if (!watchlistPersonId || !isWatchlistEvent) return;
    const matchScore = normalizedWatchlistMatchScore(
      payload.similarity ?? payload.score,
    );
    const hasStill = Boolean(event.snapshotUrl);
    const hasClip =
      typeof payload.alertRecordingUrl === 'string' &&
      payload.alertRecordingUrl.length > 0;
    try {
      await this.watchlistEvents.ingestAlertMatch(
        tenantId,
        resolveAlertWatchlistMatchDecision({
          alertId: event.id,
          watchlistPersonId,
          cameraResourceId: event.deviceId,
          occurredAt: new Date(this.parseEventTs(event)).toISOString(),
          matchScore,
          eventThreshold: finiteNumber(payload.watchlistThresholdApplied),
          eventThresholdSource: watchlistThresholdSource(
            payload.watchlistThresholdSource,
          ),
          vendorProfileRevision: nonnegativeInteger(payload.profileRevision),
          matcherVersion: optionalString(payload.matcherVersion),
          evidenceState:
            hasStill && hasClip
              ? 'still_and_clip'
              : hasStill
                ? 'still'
                : hasClip
                  ? 'clip'
                  : 'none',
        }),
      );
    } catch (error) {
      // The durable outbox row is written by `ensureAlertWorkflowEvents` before
      // this runs, so on the `create` path this really is only a latency loss.
      // But `handleAlert` is reachable on its own as well (`alerts.notify`),
      // and nothing enqueues anything on that path — so the line this replaces
      // stated a fallback that is only sometimes there, and discarded the cause
      // in order to say it. The reassurance is now qualified and the error named.
      this.logger.warn(
        `Low-latency watchlist projection failed for alert ${event.id}; it is carried by the durable outbox only if this alert was raised through alerts.create: ${errorMessage(error)}`,
      );
    }
  }
  private async findAlert(id: string, tenantId: string) {
    const alert = await this.alertModel
      .findOne(this.alertIdentityFilter(id, tenantId))
      .lean()
      .exec();
    if (!alert) {
      throw new NotFoundException('Alert not found');
    }
    return alert as AlertEntity & { _id?: Types.ObjectId };
  }

  private alertIdentityFilter(id: string, tenantId: string) {
    const filters: FilterQuery<AlertEntity>[] = [{ id }];
    if (isValidObjectId(id)) {
      filters.push({ _id: new Types.ObjectId(id) } as FilterQuery<AlertEntity>);
    }
    const identity: FilterQuery<AlertEntity> =
      filters.length > 1 ? { $or: filters } : filters[0];
    return { ...identity, tenantId };
  }

  private acknowledgementReceipt(
    alert: AlertEntity & { _id?: Types.ObjectId },
    requestedId: string,
    idempotencyKey: string,
    actorId: string,
  ) {
    const acknowledgement = alert.acknowledgement;
    if (!acknowledgement) {
      throw new ConflictException(
        `Alert ${requestedId} acknowledgement has no audit record`,
      );
    }
    if (
      acknowledgement.idempotencyKey !== idempotencyKey ||
      acknowledgement.actorId !== actorId
    ) {
      throw new ConflictException(
        `Alert ${requestedId} was acknowledged by another command`,
      );
    }
    return {
      id: alert.id ?? alert._id?.toString?.() ?? requestedId,
      tenantId: alert.tenantId,
      status: alert.status,
      acknowledgement,
    };
  }

  private ensureCameraAllowed(cameraId: string, allowedCameraIds?: string[]) {
    if (!Array.isArray(allowedCameraIds)) {
      return;
    }
    const normalizedAllowedCameraIds = new Set(
      allowedCameraIds
        .map((value) => normalizeId(value) ?? value)
        .filter((value): value is string => Boolean(value)),
    );
    const normalizedCameraId = normalizeId(cameraId) ?? cameraId;
    if (!normalizedAllowedCameraIds.has(normalizedCameraId)) {
      throw new NotFoundException('Alert not found');
    }
  }

  private persistedAlertMedia(alert: AlertListMedia, kind: 'snapshot' | 'alertRecording') {
    const reference = kind === 'snapshot' ? alert.snapshotStoredObject : alert.alertRecordingStoredObject;
    if (!reference) return undefined;
    const contentType = kind === 'snapshot' ? alert.snapshotContentType : alert.alertRecordingContentType;
    const sizeBytes = kind === 'snapshot' ? alert.snapshotSizeBytes : alert.alertRecordingSizeBytes;
    if (!['gcs', 's3'].includes(reference.provider ?? '')) throw new ServiceUnavailableException('alert media provider is unsupported');
    if (reference.owner !== 'alerts' || reference.tenantId !== alert.tenantId || reference.cameraId !== alert.cameraId ||
        typeof reference.version !== 'string' || !reference.version || typeof reference.objectKey !== 'string' || !reference.objectKey.startsWith(`tenants/${alert.tenantId}/alerts/${alert.id}/`) ||
        Boolean(reference.bindingId) !== Boolean(reference.bindingRevision) || !reference.bindingId && !reference.bucketName ||
        reference.provider === 's3' && !reference.bindingId ||
        !Number.isSafeInteger(sizeBytes) || Number(sizeBytes) <= 0 || Number(sizeBytes) > 536870912 ||
        (kind === 'snapshot' ? !['image/jpeg', 'image/png', 'image/webp'].includes(contentType ?? '') : contentType !== 'video/mp4'))
      throw new NotFoundException('alert media owner binding unavailable');
    return { reference, contentType: contentType!, sizeBytes: sizeBytes! };
  }

  private resolveAlertSnapshotObject(
    alert: AlertListMedia,
    payloadObj?: Record<string, unknown>,
  ) {
    const payloadUrl =
      (payloadObj?.snapshotUrl as string | undefined) ?? undefined;
    const parsed = parseGcsUrl(alert.snapshotUrl ?? payloadUrl);
    const bucket =
      alert.snapshotBucket ??
      (payloadObj?.snapshotBucket as string | undefined) ??
      parsed?.bucket;
    const rawKey =
      alert.snapshotObjectKey ??
      (payloadObj?.snapshotObjectKey as string | undefined) ??
      parsed?.key;
    if (!bucket || !rawKey) {
      throw new BadRequestException('alert snapshot media is not retrievable');
    }
    return { bucket, rawKey };
  }

  private resolveAlertRecordingObject(
    alert: AlertListMedia,
    payloadObj?: Record<string, unknown>,
  ) {
    const payloadUrl = payloadObj?.alertRecordingUrl as string | undefined;
    const parsed = parseGcsUrl(alert.alertRecordingUrl ?? payloadUrl);
    const bucket =
      alert.alertRecordingBucket ??
      (payloadObj?.alertRecordingBucket as string | undefined) ??
      parsed?.bucket;
    const rawKey =
      alert.alertRecordingObjectKey ??
      (payloadObj?.alertRecordingObjectKey as string | undefined) ??
      parsed?.key;
    if (!bucket || !rawKey) {
      throw new BadRequestException('alert recording media is not retrievable');
    }
    return { bucket, rawKey };
  }

  private inferMediaContentType(
    objectKey: string,
    kind: 'snapshot' | 'alertRecording',
  ) {
    const lower = objectKey.toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.mp4')) return 'video/mp4';
    if (kind === 'alertRecording') return 'video/mp4';
    return 'image/jpeg';
  }

  private fileNameFromObjectKey(objectKey: string, fallback: string) {
    return (
      objectKey
        .split('/')
        .filter(Boolean)
        .pop()
        ?.replace(/[^A-Za-z0-9_.-]+/g, '-') || fallback
    );
  }

  private async fillMissingAlertMedia(
    existing: AlertEntity & { _id?: { toString?: () => string } },
    dto: AlertCreateInput,
    tenantId: string,
    cameraId: string,
    siteId: string | undefined,
    type: string,
    verified: Partial<Record<'snapshot' | 'alertRecording', VerifiedAlertUpload>> = {},
    recordingFrameEvidence?: AlertEntity['recordingFrameEvidence'],
  ) {
    if (Object.keys(verified).length) {
      const attached = await this.withMongoTransaction(async session => {
        if (!session || !this.mediaUploads) throw new ServiceUnavailableException('alert media owner transaction required');
        const current = await this.alertModel.findOne({ _id: existing._id, tenantId, id: existing.id }).session(session).lean().exec();
        if (!current || dto.id !== current.id || current.cameraId !== cameraId || current.siteId !== siteId || current.ts !== dto.ts || current.type !== type)
          throw new ConflictException('late alert media does not match the retained capture');
        const payload = toPlainPayload(current.payload), set: Record<string, unknown> = {}, unset: Record<string, number> = {};
        for (const kind of ['snapshot', 'alertRecording'] as const) {
          const upload = verified[kind];
          if (!upload) continue;
          const stored = kind === 'snapshot' ? current.snapshotStoredObject : current.alertRecordingStoredObject;
          const grantId = kind === 'snapshot' ? current.snapshotUploadGrantId : current.alertRecordingUploadGrantId;
          const row = current as unknown as Record<string, unknown>;
          if (stored && (!isDeepStrictEqual(stored, upload.reference) || grantId !== upload.grant.id)) throw new ConflictException('retained alert media is immutable');
          if (!stored && [kind + 'Bucket', kind + 'ObjectKey', kind + 'Url'].some(field => row[field] || payload[field]) &&
              ((row[kind + 'Bucket'] ?? payload[kind + 'Bucket']) !== upload.reference.bucketName || (row[kind + 'ObjectKey'] ?? payload[kind + 'ObjectKey']) !== upload.reference.objectKey))
            throw new ConflictException('retained alert media is immutable');
          await this.mediaUploads.consume(upload, session);
          set[kind + 'StoredObject'] = upload.reference;
          set[kind + 'UploadGrantId'] = upload.grant.id;
          set[kind + 'ContentType'] = upload.contentType;
          set[kind + 'SizeBytes'] = upload.sizeBytes;
          set[kind + 'ObjectKey'] = upload.reference.objectKey;
          if (kind === 'alertRecording' && !stored && recordingFrameEvidence) set.recordingFrameEvidence = recordingFrameEvidence;
          if (upload.reference.bucketName) set[kind + 'Bucket'] = upload.reference.bucketName;
          else unset[kind + 'Bucket'] = 1;
          unset[kind + 'Url'] = 1;
          for (const suffix of ['Url', 'Bucket', 'ObjectKey']) unset['payload.' + kind + suffix] = 1;
        }
        const saved = await this.alertModel.updateOne({ _id: current._id, tenantId, id: current.id, cameraId, siteId: siteId ?? null, ts: dto.ts, type },
          { $set: set, $unset: unset }, { session }).exec();
        if (saved.matchedCount !== 1) throw new ConflictException('retained alert media changed');
        const winner = await this.alertModel.findOne({ _id: current._id, tenantId }).session(session).lean().exec();
        if (!winner) throw new ConflictException('retained alert media changed');
        return winner;
      });
      if (verified.snapshot) this.prewarmSnapshotThumbnail(attached);
      return attached;
    }
    // Only missing top-level references are filled; persisted episode facts stay immutable.
    const retained = existing as unknown as Record<string, unknown>;
    const payload = toPlainPayload(existing.payload);
    const incoming = dto as unknown as Record<string, unknown>;
    const updates: Record<string, unknown> = {};
    const allowedBuckets = new Set(
      [
        process.env.GCS_ALERTS_BUCKET,
        ...(process.env.ALERT_MEDIA_INGEST_ALLOWED_BUCKETS ?? '').split(','),
      ]
        .map((value) => value?.trim())
        .filter(Boolean),
    );
    for (const kind of ['snapshot', 'alertRecording'] as const) {
      const bucketField = kind + 'Bucket';
      const keyField = kind + 'ObjectKey';
      const fields = [bucketField, keyField, kind + 'Url'];
      if (fields.some((field) => retained[field] || payload[field])) continue;
      const bucket = this.toOptionalString(incoming[bucketField]);
      const rawKey = this.toOptionalString(incoming[keyField]);
      // URL-only replays cannot attach arbitrary media.
      if (!bucket && !rawKey) continue;
      if (!bucket || !rawKey) {
        throw new BadRequestException(
          'Late alert media requires bucket and object key',
        );
      }
      if (
        dto.id !== existing.id ||
        existing.tenantId !== tenantId ||
        existing.cameraId !== cameraId ||
        existing.siteId !== siteId ||
        existing.ts !== dto.ts ||
        existing.type !== type
      ) {
        throw new ConflictException(
          'Late media does not match the retained alert identity',
        );
      }
      const key = this.resolveTenantScopedStorageKey(
        tenantId,
        bucket,
        rawKey,
        kind,
        existing.id,
      );
      if (
        !allowedBuckets.has(bucket) ||
        !key ||
        !existing.id ||
        ![
          `tenants/${tenantId}/alerts/${existing.id}/`,
          `${tenantId}/alerts/${existing.id}/`,
        ].some((prefix) => key.startsWith(prefix))
      ) {
        throw new BadRequestException(
          'Late alert media is outside its owner scope',
        );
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
    if (!Object.keys(updates).length) return existing;
    const winner = await this.alertModel
      .findOneAndUpdate(
        {
          _id: existing._id,
          tenantId,
          id: existing.id,
          cameraId,
          siteId: siteId ?? null,
          ts: dto.ts,
          type,
        },
        [{ $set: updates }],
        { new: true },
      )
      .lean()
      .exec();
    if (!winner)
      throw new ConflictException(
        'Retained alert identity changed before media arrival',
      );
    return winner as typeof existing;
  }

  evictTenantSnapshotThumbnails(tenantId: string) {
    this.storage.evictTenantSnapshotThumbnails(tenantId);
  }

  private prewarmSnapshotThumbnail(alert: AlertEntity) {
    void (async () => {
      const persisted = this.persistedAlertMedia(alert, 'snapshot');
      if (!persisted) return;
      await this.incidentTriageGeneration(alert.tenantId);
      this.storage.prewarmAlertSnapshotThumbnail(
        persisted.reference, persisted.contentType, persisted.sizeBytes,
      );
    })().catch(() => undefined);
  }

  private async resolveSnapshotUrl(alert: AlertEntity) {
    // Provider-backed media is read through the protected Gateway; never fabricate a legacy public URL.
    if (alert.snapshotStoredObject) return undefined;
    const payloadObj = alert.payload as Record<string, unknown> | undefined;
    const payloadUrl =
      (payloadObj?.snapshotUrl as string | undefined) ?? undefined;
    const parsed = parseGcsUrl(alert.snapshotUrl ?? payloadUrl);
    const bucket =
      alert.snapshotBucket ??
      (payloadObj?.snapshotBucket as string | undefined) ??
      parsed?.bucket;
    const rawKey =
      alert.snapshotObjectKey ??
      (payloadObj?.snapshotObjectKey as string | undefined) ??
      parsed?.key;

    if (bucket && rawKey && this.storage.isEnabled()) {
      const scopedKey = this.resolveTenantScopedStorageKey(
        alert.tenantId,
        bucket,
        rawKey,
        'snapshot',
        alert.id,
      );
      if (!scopedKey) {
        return undefined;
      }
      const cacheKey = `${bucket}:${scopedKey}`;
      const cached = this.signedUrlCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.url;
      }

      const readableKey = await this.storage.resolveReadableObjectKey(
        bucket,
        scopedKey,
      );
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
      } catch (error) {
        this.logger.warn(
          `Failed to sign snapshot for alert ${alert.id}: ${errorMessage(error)}`,
        );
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

  private async resolveAlertRecordingUrl(alert: AlertEntity) {
    if (alert.alertRecordingStoredObject) return undefined;
    const payloadObj = alert.payload as Record<string, unknown> | undefined;
    const payloadUrl = payloadObj?.alertRecordingUrl as string | undefined;
    const parsed = parseGcsUrl(alert.alertRecordingUrl ?? payloadUrl);
    const bucket =
      alert.alertRecordingBucket ??
      (payloadObj?.alertRecordingBucket as string | undefined) ??
      parsed?.bucket;
    const rawKey =
      alert.alertRecordingObjectKey ??
      (payloadObj?.alertRecordingObjectKey as string | undefined) ??
      parsed?.key;

    if (bucket && rawKey && this.storage.isEnabled()) {
      const scopedKey = this.resolveTenantScopedStorageKey(
        alert.tenantId,
        bucket,
        rawKey,
        'alert recording',
        alert.id,
      );
      if (!scopedKey) {
        return undefined;
      }
      const cacheKey = `${bucket}:${scopedKey}`;
      const cached = this.signedUrlCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.url;
      }

      const readableKey = await this.storage.resolveReadableObjectKey(
        bucket,
        scopedKey,
      );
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
      } catch (error) {
        this.logger.warn(
          `Failed to sign alert recording for alert ${alert.id}: ${errorMessage(error)}`,
        );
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

  private resolveTenantScopedStorageKey(
    tenantId: string,
    bucket: string,
    rawKey: string,
    label: string,
    alertId?: string,
  ) {
    const normalizedTenantId = tenantId?.trim();
    const sanitized =
      sanitizeObjectKey(bucket, parseGcsUrl(rawKey)?.key ?? rawKey) ?? '';
    const cleaned = sanitized.replace(/^\/+/, '').replace(/^\.[/\\]+/, '');
    if (!normalizedTenantId || !cleaned) {
      return undefined;
    }
    const allowedPrefixes = [
      `tenants/${normalizedTenantId}/`,
      `${normalizedTenantId}/`,
    ];
    if (!allowedPrefixes.some((prefix) => cleaned.startsWith(prefix))) {
      this.logger.warn(
        `Skipped ${label} signing for alert ${alertId ?? 'unknown'}: object key is outside tenant scope`,
      );
      return undefined;
    }
    return cleaned;
  }

  private buildContext(
    dto: AlertCreateInput,
    payload: Record<string, unknown>,
    camera?: (CameraEntity & Record<string, unknown>) | null,
  ): AlertTypeContext {
    return {
      cameraId: dto.cameraId,
      agentId: dto.agentId ?? camera?.agentId,
      siteId: dto.siteId ?? camera?.siteId,
      zoneId:
        dto.zoneId ?? this.toOptionalString(payload.zoneId) ?? camera?.zoneId,
      floorId:
        dto.floorId ??
        this.toOptionalString(payload.floorId) ??
        camera?.floorLabel ??
        camera?.agentId,
    };
  }

  private async resolveAlertCameraDoc(
    tenantId: string,
    dto: AlertCreateInput,
    payload: Record<string, unknown>,
    canonical = false,
    requireUnique = false,
    preflight?: { started: number; trace?: (stage: string) => void },
  ): Promise<CameraLookupResult | null> {
    if (canonical) {
      const camera = await this.resolveTopologyCameraDoc(
        tenantId,
        dto,
        payload,
        true,
      );
      return camera ? { source: 'topology', camera } : null;
    }
    const localCamera = await this.findCameraDoc(
      tenantId,
      dto.cameraId,
      dto.agentId,
      requireUnique,
    );
    preflight?.trace?.(localCamera ? 'local_found' : 'local_miss');
    if (localCamera) {
      return {
        source: 'local',
        camera: localCamera as CameraEntity & Record<string, unknown>,
      };
    }

    const topologyBudget = preflight ? Math.floor(2500 - (performance.now() - preflight.started)) : undefined;
    if (topologyBudget !== undefined && topologyBudget <= 0) {
      preflight?.trace?.('local_deadline');
      throw new ServiceUnavailableException('alert_ingest_camera_admission_unavailable');
    }
    preflight?.trace?.('topology_started');
    const topologyCamera = await this.resolveTopologyCameraDoc(
      tenantId,
      dto,
      payload,
      false,
      topologyBudget,
    );
    preflight?.trace?.(topologyCamera ? 'topology_found' : 'topology_unavailable');
    if (topologyCamera) {
      return {
        source: 'topology',
        camera: topologyCamera,
      };
    }

    return null;
  }

  private async resolveTopologyCameraDoc(
    tenantId: string,
    dto: AlertCreateInput,
    payload: Record<string, unknown>,
    canonical = false,
    timeoutMs?: number,
  ): Promise<(CameraEntity & Record<string, unknown>) | null> {
    const aiRule = canonical
      ? objectField(payload.aiRule)
      : this.extractAiRulePayload(dto, payload);
    const registryId = normalizeId(dto.cameraId) ?? dto.cameraId;
    const sourceCameraId =
      this.toOptionalString(aiRule?.sourceCameraId) ??
      this.toOptionalString(aiRule?.cameraId) ??
      dto.cameraId;
    const agentId =
      normalizeId(dto.agentId) ??
      normalizeId(dto.floorId) ??
      normalizeId(payload.agentId as string | undefined) ??
      normalizeId(payload.floorId as string | undefined);
    const siteId =
      this.toOptionalString(dto.siteId) ??
      this.toOptionalString(payload.siteId) ??
      this.toOptionalString(payload.site);

    if (!registryId) {
      return null;
    }
    if (aiRule && (!sourceCameraId || (!canonical && !agentId) || !siteId)) {
      return null;
    }

    let result: unknown;
    try {
      const registry = this.topologyClient.send({ cmd: 'cameras.registry' }, this.withInternalToken({ tenantId }));
      result = await firstValueFrom(timeoutMs === undefined ? registry : registry.pipe(timeout({ first: timeoutMs })));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Alert camera topology fallback failed for tenant "${tenantId}": ${message}`,
      );
      return null;
    }

    const items = this.extractTopologyCameraItems(result);
    const identityCandidate = items.find((candidate) => {
      const candidateTenantId = this.toOptionalString(candidate.tenantId);
      if (candidateTenantId !== tenantId || candidate.permitted === false)
        return false;
      return (
        this.idsEqual(candidate.id, registryId) ||
        (!canonical && this.idsEqual(candidate.cameraId, sourceCameraId))
      );
    });
    if (identityCandidate) {
      const candidateSiteId =
        this.toOptionalString(identityCandidate.siteId) ??
        this.toOptionalString(identityCandidate.site);
      if (siteId && candidateSiteId !== siteId) {
        throw new BadRequestException(
          `Alert siteId "${siteId}" does not match camera`,
        );
      }
      const candidateAgentId = this.toOptionalString(identityCandidate.agentId);
      if (agentId && !this.idsEqual(candidateAgentId, agentId)) {
        throw new BadRequestException(
          `Alert floor/agentId "${agentId}" does not match camera`,
        );
      }
    }

    const matching = items.filter((candidate) => {
      const candidateTenantId = this.toOptionalString(candidate.tenantId);
      const candidateBelongsToTenant = candidateTenantId === tenantId;
      const candidateSiteId =
        this.toOptionalString(candidate.siteId) ??
        this.toOptionalString(candidate.site);
      if (!candidateBelongsToTenant || candidate.permitted === false) {
        return false;
      }
      if (siteId && candidateSiteId !== siteId) {
        return false;
      }

      const candidateIdMatches = this.idsEqual(candidate.id, registryId);
      const candidateCameraIdMatches = this.idsEqual(
        candidate.cameraId,
        sourceCameraId,
      );
      const candidateAgentId = this.toOptionalString(candidate.agentId);
      const candidateAgentMatches = this.idsEqual(candidateAgentId, agentId);

      if (canonical) return candidateIdMatches && candidateCameraIdMatches;
      if (aiRule) {
        return (
          candidateIdMatches &&
          candidateCameraIdMatches &&
          candidateAgentMatches
        );
      }
      if (candidateIdMatches) {
        return !agentId || !candidateAgentId || candidateAgentMatches;
      }
      return Boolean(candidateCameraIdMatches && candidateAgentMatches);
    });

    if (matching.length > 1) throw new ConflictException('Registered camera mapping is ambiguous');
    const matched = matching[0];
    if (!matched) {
      return null;
    }

    const matchedAgentId = this.toOptionalString(matched.agentId);
    const matchedCameraId = this.toOptionalString(matched.cameraId);
    const matchedSiteId =
      this.toOptionalString(matched.siteId) ??
      this.toOptionalString(matched.site);
    if (
      (!canonical && !matchedAgentId) ||
      !matchedCameraId ||
      (aiRule && !matchedSiteId)
    ) {
      return null;
    }

    return {
      id: this.toOptionalString(matched.id) ?? registryId,
      tenantId,
      agentId: matchedAgentId,
      cameraId: matchedCameraId,
      siteId: matchedSiteId,
      zoneId: this.toOptionalString(matched.zoneId),
      name: authoritativeName(matched.name),
      labels: Array.isArray(matched.labels)
        ? matched.labels.filter(
            (label): label is string => typeof label === 'string',
          )
        : [],
      permitted: true,
      floorLabel: this.toOptionalString(matched.floorLabel),
      zoneLabel: this.toOptionalString(matched.zoneLabel),
      rtspUrl:
        this.toOptionalString(matched.rtspUrl) ??
        'topology://registered-camera',
    } as CameraEntity & Record<string, unknown>;
  }

  private extractTopologyCameraItems(result: unknown) {
    const response = result as {
      tenantId?: unknown;
      items?: unknown;
      cameras?: unknown;
      data?: { tenantId?: unknown; items?: unknown; cameras?: unknown };
    };
    const responseTenantId =
      this.toOptionalString(response.tenantId) ??
      this.toOptionalString(response.data?.tenantId);
    const candidates = [
      response.items,
      response.cameras,
      response.data?.items,
      response.data?.cameras,
    ];
    const items = candidates.find((candidate) => Array.isArray(candidate));
    return ((items ?? []) as Array<Record<string, unknown>>).map((item) =>
      item.tenantId || !responseTenantId
        ? item
        : { ...item, tenantId: responseTenantId },
    );
  }

  private extractAiRulePayload(
    dto: AlertCreateInput,
    payload: Record<string, unknown>,
  ): Record<string, unknown> | null {
    const alertType = normalizeId(dto.type) ?? dto.type;
    const aiRule = payload.aiRule;
    if (
      !AI_RULE_ALERT_TYPES.has(alertType) ||
      !aiRule ||
      typeof aiRule !== 'object' ||
      Array.isArray(aiRule)
    ) {
      return null;
    }

    const rulePayload = aiRule as Record<string, unknown>;
    const eventId = this.toOptionalString(rulePayload.eventId);
    const ruleId = this.toOptionalString(rulePayload.ruleId);
    const geometryId = this.toOptionalString(rulePayload.geometryId);
    if (!eventId || !ruleId || !geometryId) {
      return null;
    }
    return rulePayload;
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    } as T;
  }

  private idsEqual(left: unknown, right: unknown) {
    const normalizedLeft = normalizeId(this.toOptionalString(left));
    const normalizedRight = normalizeId(this.toOptionalString(right));
    return Boolean(
      normalizedLeft && normalizedRight && normalizedLeft === normalizedRight,
    );
  }

  private toOptionalString(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private async findCameraDoc(
    tenantId: string,
    cameraId?: string,
    agentId?: string,
    requireUnique = false,
  ) {
    const cameraMatcher = this.buildCaseInsensitiveMatcher(cameraId);
    if (!cameraMatcher) {
      return null;
    }
    const clauses: FilterQuery<CameraEntity>[] = [{ id: cameraMatcher }];
    const agentMatcher = this.buildCaseInsensitiveMatcher(agentId);
    if (agentMatcher) {
      clauses.push({ agentId: agentMatcher, cameraId: cameraMatcher });
      const compositeMatcher = this.buildCaseInsensitiveMatcher(
        `${agentId}-${cameraId}`,
      );
      if (compositeMatcher) {
        clauses.push({ id: compositeMatcher });
      }
    }

    if(requireUnique){const matches=await this.cameraModel.find({tenantId,$or:clauses}).limit(2).lean();
      if(matches.length>1)throw new ConflictException('alert_ingest_camera_admission_unavailable');return matches[0]??null;}
    return this.cameraModel
      .findOne({
        tenantId,
        $or: clauses,
      })
      .lean();
  }

  private buildCaseInsensitiveMatcher(value?: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      return null;
    }
    return new RegExp(`^${escapeRegExp(trimmed)}$`, 'i');
  }

  private parseIncomingAlert(
    payload: AlertEvent | Record<string, unknown>,
  ): TenantAlertEvent | null {
    if (!payload || typeof payload !== 'object') {
      return null;
    }
    const container = payload as Record<string, unknown>;
    const tenantId =
      typeof container.tenantId === 'string' ? container.tenantId.trim() : '';
    if (!tenantId) {
      return null;
    }

    const eventPayload =
      container.event && typeof container.event === 'object'
        ? this.sanitizeAlertEventPayload(
            container.event as Record<string, unknown>,
          )
        : this.sanitizeAlertEventPayload(container);

    const asAlertEvent = this.parseAlertEventPayload(eventPayload);
    if (!asAlertEvent) {
      return null;
    }

    return { tenantId, event: asAlertEvent };
  }

  private buildDedupeKey(input: {
    tenantId: string;
    explicitId?: string;
    cameraId: string;
    ts: number;
    type: string;
    payload: Record<string, unknown>;
  }) {
    const explicitId =
      typeof input.explicitId === 'string' ? input.explicitId.trim() : '';
    if (explicitId) {
      return `id:${input.tenantId}:${explicitId}`;
    }
    const canonical = JSON.stringify({
      cameraId: input.cameraId,
      ts: input.ts,
      type: input.type,
      payload: input.payload,
    });
    return `sha256:${createHash('sha256').update(canonical).digest('hex')}`;
  }

  private parseAlertEventPayload(payload: Record<string, unknown>) {
    const parsed = alertEventSchema.safeParse(payload);
    if (!parsed.success) {
      return null;
    }
    return parsed.data;
  }

  private sanitizeAlertEventPayload(payload: Record<string, unknown>) {
    const sanitized: Record<string, unknown> = { ...payload };
    delete sanitized.tenantId;
    delete (sanitized as { event?: unknown }).event;
    delete (sanitized as { alertRecordingUrl?: unknown }).alertRecordingUrl;
    return sanitized;
  }

  private parseEventTs(event: AlertEvent) {
    const rawTs = (event as { ts?: unknown }).ts;
    const directTs = Number(rawTs);
    if (Number.isFinite(directTs)) {
      return directTs;
    }
    const parsedTs = Date.parse(event.createdAt);
    return Number.isFinite(parsedTs) ? parsedTs : Date.now();
  }
}

function finiteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function nonnegativeInteger(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

function optionalString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function watchlistThresholdSource(value: unknown) {
  return value === 'person' ||
    value === 'global' ||
    value === 'vendor' ||
    value === 'unknown'
    ? value
    : undefined;
}

function normalizedWatchlistMatchScore(value: unknown): number | null {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
    ? value
    : null;
}


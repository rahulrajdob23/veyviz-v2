import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { ClientProxy } from '@nestjs/microservices';
import Redis from 'ioredis';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  AiRuleMeasurementEventSchema,
  type AiRuleMeasurementEvent,
} from '@veyviz/shared/dist/domain/ai-rule-measurements';
import { normalizePlateText } from '@veyviz/shared/dist/domain/plate-text';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import type { AiRuleCriteria } from '@veyviz/shared/dist/domain/ai-rule-criteria';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { firstValueFrom } from 'rxjs';
import { RealtimeWsService } from '../ws/realtime-ws.service';
import { PerimeterEntity } from '../models/perimeter.model';
import { PerimeterEventEntity } from '../models/perimeter-event.model';
import { AlertEntity } from '../models/alert.model';
import { CameraEntity } from '../models/camera.model';
import { AgentEntity } from '../models/agent.model';
import { LnprEventEntity } from '../models/lnpr-event.model';
import { LprVisitSessionEntity } from '../models/lpr-visit-session.model';
import { LprVehiclePolicyEntity } from '../models/lpr-vehicle-policy.model';
import { ZoneEntity } from '../models/zone.model';
import { normalizeId } from '../utils/normalize';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { OperationsLedgerService } from './operations-ledger.service';
import type { AlertCreateMessage } from './alert-create-message';
import { formatLprVisitDecisionLabel, type LprVisitDecisionValue } from './lpr-visit-decision';
import { withInternalToken } from './watch-service-support';
import {
  ExactCrossingAdapterError,
  ExactCrossingBridgeAdapter,
  loadExactCrossingAdapterConfig,
  type ExactCrossingAdapterConfig,
} from '../operator-first/exact-crossing-bridge-adapter';
import { ExactCrossingConsumer } from '../operator-first/exact-crossing-consumer';
import { TopologyOperatorFactConfigurationOwner } from '../operator-facts/topology-operator-fact-configuration.owner';
import { LegacyAnalyticsReplayStore, loadLegacyReplayScopes, afterLegacyBoundary,
  type LegacyReplayScope } from './legacy-analytics-replay';

/** Derive category from stream flags — source of truth from AI service.
 *  Priority: store > entry > common
 */
function classifyCategory(
  isStallEntry: boolean, // footfall: line at stall door
  isStall: boolean, // perimeter: polygon inside stall
  isMallEntry: boolean, // footfall: building exterior entry
): 'store' | 'entry' | 'common' {
  if (isStallEntry || isStall) return 'store';
  if (isMallEntry) return 'entry';
  return 'common';
}

type StreamConfig = {
  key: string;
  type: 'perimeter' | 'footfall' | 'lnpr';
};

type RedisStreamSource = {
  sourceStreamName: string;
  sourceMessageId: string;
  /** Set only by the independent exact consumer after it claims this run's publisher tuple. */
  exactCrossingDelivery?: true;
  durableLegacyDelivery?: true;
};

type AnalyticsCorrelationFields = {
  registryId?: string;
  calibrationVersion?: number;
  topologyCursor?: string;
  lineId?: string;
  lineCalibrationId?: string;
  polygonId?: string;
  polygonCalibrationId?: string;
  matchedPolygonCalibrationIds?: string[];
  primaryPolygonCalibrationId?: string;
  ignoreRegionIds?: string[];
  sourceEventId?: string;
  eventId?: string;
};

/**
 * A pending perimeter (occupancy) update — flat count.
 */
type PendingPerimeterUpdate = {
  kind: 'perimeter';
  id: string;
  slug: string;
  label: string;
  count: number;
  type: 'perimeter';
  cameraId: string;
  agentId: string;
  siteId?: string;
  zoneId?: string;
  zoneName?: string;
  tenantId: string;
  ts: number;
  is_mall_entry: boolean;
  is_floor_entry: boolean;
  is_stall: boolean;
  is_stall_entry: boolean;
  is_passage: boolean;
  category: 'store' | 'entry' | 'common';
  correlation: AnalyticsCorrelationFields;
  sourceStreamName?: string;
  sourceMessageId?: string;
};

/**
 * A pending footfall update — nested in/out deltas.
 * Tally and cumulative totals are computed at flush time using the DB state.
 */
type PendingFootfallUpdate = {
  kind: 'footfall';
  id: string;
  slug: string;
  label: string;
  deltaIn: number;
  deltaOut: number;
  type: 'footfall';
  cameraId: string;
  agentId: string;
  siteId?: string;
  zoneId?: string;
  zoneName?: string;
  tenantId: string;
  ts: number;
  is_mall_entry: boolean;
  is_floor_entry: boolean;
  is_stall_entry: boolean;
  is_stall: boolean;
  is_passage: boolean;
  category: 'store' | 'entry' | 'common';
  correlation: AnalyticsCorrelationFields;
  sourceStreamName?: string;
  sourceMessageId?: string;
};

type PendingUpdate = PendingPerimeterUpdate | PendingFootfallUpdate;
type OperationsAnalyticsEvent = Record<string, unknown> & {
  lineId?: string;
  polygonId?: string;
};

type LnprDirection = 'inbound' | 'outbound' | 'unknown';
type LnprWatchlistStatus = 'whitelisted' | 'blacklisted' | 'unknown';
type LprFlowRole = 'entry' | 'exit' | 'bidirectional';

type LnprDetectionInput = {
  plateText: string;
  confidence: number;
  direction: LnprDirection;
  bbox?: number[];
  snapshotUrl?: string;
  recordingUrl?: string;
  recordingDurationSeconds?: number;
  recordingMimeType?: string;
  watchlistStatus: LnprWatchlistStatus;
  watchlistLabel?: string;
  vehicleClass?: string;
};

type LnprDetectionNormalizationResult = {
  detection: LnprDetectionInput | null;
  issues: string[];
};

type PendingLnprUpdate = {
  kind: 'lnpr_update';
  tenantId: string;
  siteId?: string;
  cameraId: string;
  cameraName?: string;
  agentId: string;
  zoneId?: string;
  zoneName?: string;
  ts: number;
  detections: LnprDetectionInput[];
};

type LprPolicyMode = 'unconfigured' | 'log_only' | 'monitor' | 'restrict' | 'auto_allow';
type LnprSessionDecisionAction = 'create' | 'refresh' | 'close';
type LnprSessionPairingReason =
  | 'camera_flow_entry_create'
  | 'camera_flow_entry_refresh'
  | 'camera_flow_exit_close'
  | 'camera_flow_exit_orphan'
  | 'bidirectional_new_visit'
  | 'bidirectional_explicit_inbound_create'
  | 'bidirectional_explicit_inbound_refresh'
  | 'bidirectional_open_session_continuation'
  | 'bidirectional_same_camera_refresh'
  | 'bidirectional_same_camera_follow_up'
  | 'bidirectional_same_camera_cooldown_refresh'
  | 'bidirectional_explicit_outbound_after_cooldown'
  | 'bidirectional_explicit_outbound_paired'
  | 'bidirectional_outbound_without_open_session';

type LnprSessionDecision = {
  action: LnprSessionDecisionAction;
  flowRole: LprFlowRole;
  direction: LnprDirection;
  status: 'inside' | 'exited' | 'open';
  pairingReason: LnprSessionPairingReason;
  snapshotTag: 'entry' | 'exit' | 'pass';
  gapMs?: number;
};

const LPR_BIDIRECTIONAL_CONTINUATION_WINDOW_MS = 2 * 60 * 1000;
const LPR_VISIT_SNAPSHOT_LIMIT = 12;

type AlertTypeDefinitionLike = {
  key?: string;
  category?: string;
  defaultSeverity?: string;
  notifications?: {
    whatsapp?: string[];
    email?: string[];
  };
  enabled?: boolean;
};

type AlertNotifyMessage = {
  tenantId: string;
  internalToken?: string;
  id: string;
  deviceId: string;
  type: string;
  category: 'operational' | 'suspicious';
  severity: 'low' | 'medium' | 'high' | 'critical';
  level?: 'info' | 'warning' | 'critical';
  message: string;
  createdAt: string;
  payload: Record<string, unknown>;
  snapshotUrl?: string;
  notifications?: {
    whatsapp?: string[];
    email?: string[];
  };
};

type AiRuleMeasurementCriteria = Partial<AiRuleCriteria> & {
  severity?: 'low' | 'medium' | 'high' | 'critical';
  contributesToAnalytics?: boolean;
  contributesToOccupancy?: boolean;
  criteriaSummary?: string;
  queueDepthThreshold?: number;
  crowdThreshold?: number;
  dwellThresholdSeconds?: number;
  presenceThreshold?: number;
  ruleName?: string;
};

const resolveAnalyticsRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['REDIS_URL_FILE'],
    valueKeys: ['REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  }) || 'redis://localhost:6379/0';

/**
 * AnalyticsService — Consumes Redis streams for:
 *   • analytics:perimeter — occupancy counts (flat values)
 *   • analytics:footfall  — in/out deltas (nested {in, out} per location)
 *
 * Footfall logic:
 *   Each message for a location like "main_entrance" contains { "in": 10, "out": 5 }.
 *   These are DELTAS since the last message. The service accumulates:
 *     totalIn  += deltaIn
 *     totalOut += deltaOut
 *     tally     = totalIn - totalOut  (net occupancy)
 *   The tally is stored in `latestCount` for consistency with perimeter cards.
 *
 * Writes are batched, unchanged counts are skipped and history is throttled, because a
 * busy tenant emits a stream message per camera per second and one Mongo write each
 * would be the dominant cost of running this service.
 */
@Injectable()
export class AnalyticsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AnalyticsService.name);
  private redis: Redis | null = null;
  private readonly alertsClient: ClientProxy;
  private readonly lprClient: ClientProxy;
  private readonly topologyClient: ClientProxy;
  private running = false;
  /** Set once onModuleDestroy has run, so a late Redis retry cannot restart the service. */
  private destroyed = false;
  private readonly redisUrl = resolveAnalyticsRedisUrl();
  private readonly exactCrossingConfig: ExactCrossingAdapterConfig | null;
  private readonly exactCrossingRequested: boolean;
  private readonly exactCrossingConfigInvalid: boolean;
  private exactCrossingAdapter: ExactCrossingBridgeAdapter | null = null;
  private exactRedis: Redis | null = null;
  private exactConsumer: ExactCrossingConsumer | null = null;
  private exactConsumerState: 'starting' | 'ready' | 'unavailable' | 'stopped' = 'starting';
  private exactStarting = false;
  private exactRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly legacyScopes = loadLegacyReplayScopes(process.env);
  private readonly legacyWorkers: Array<{ redis: Redis; consumer: ExactCrossingConsumer }> = [];
  private legacyStore?: LegacyAnalyticsReplayStore;
  private legacyDrain?: Promise<unknown>;

  /** Bounded process-local transport status; contains no tenant, message or credential details. */
  getExactCrossingStatus() {
    if (!this.exactCrossingRequested)
      return { enabled: false, ready: true, state: 'disabled' as const };
    return {
      enabled: true,
      ready: this.exactConsumerState === 'ready',
      state: this.exactConsumerState,
    };
  }

  private readonly FLUSH_INTERVAL_MS = 500;
  /** How long to wait before retrying a Redis connection that failed at boot. */
  private readonly REDIS_RETRY_MS = 10_000;
  private readonly HISTORY_SAMPLE_INTERVAL_MS = 5000;

  // Unreadable stream messages, counted per stream so a broken producer is visible in the log
  // without a burst of one warning per message.
  private readonly droppedStreamMessages = new Map<string, number>();
  private readonly DROPPED_STREAM_MESSAGE_LOG_EVERY = 100;

  private readonly streams: StreamConfig[] = [
    {
      key: process.env.PERIMETER_STREAM_KEY || 'analytics:perimeter',
      type: 'perimeter',
    },
    {
      key: process.env.FOOTFALL_STREAM_KEY || 'analytics:footfall',
      type: 'footfall',
    },
    // Unified stream: both perimeter_data & footfall_data arrive here.
    // The `kind` field in the JSON determines the type.
    ...(process.env.ANALYTICS_STREAM_KEY
      ? [{ key: process.env.ANALYTICS_STREAM_KEY, type: 'perimeter' as const }]
      : []),
    {
      key: process.env.LNPR_STREAM_KEY || 'analytics:lnpr',
      type: 'lnpr',
    },
  ];

  // ─── In-memory accumulators ──────────────────────────────────
  private pendingUpdates = new Map<string, PendingUpdate>();
  /** For perimeter: last-known count to skip unchanged */
  private lastKnownCounts = new Map<string, number>();
  /** For footfall: accumulated deltas within current flush window */
  private footfallDeltaAccum = new Map<string, { deltaIn: number; deltaOut: number }>();
  private pendingLnprEvents: Array<Partial<LnprEventEntity>> = [];
  private pendingLnprUpdates: PendingLnprUpdate[] = [];
  private lastHistoryTs = new Map<string, number>();
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private registryRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private redisRetryTimer: ReturnType<typeof setTimeout> | null = null;

  // Registry Cache
  private knownCameras = new Set<string>();
  private cameraTenants = new Map<string, string>();
  private ambiguousCameraTenantKeys = new Set<string>();
  private registryKeyToTenantCameraId = new Map<string, Map<string, string>>();
  private registryKeyToCameraName = new Map<string, Map<string, string>>();
  private registryKeyToCameraFlowRole = new Map<string, Map<string, LprFlowRole>>();
  private registryKeyToCameraSiteId = new Map<string, Map<string, string>>();
  private knownAgents = new Set<string>();
  private knownZones = new Set<string>();
  private topologyRegistryHydratedAt = new Map<string, number>();
  private topologyRegistryHydratedEmptyTenants = new Set<string>();
  private topologyRegistryHydrationInFlight = new Map<string, Promise<boolean>>();
  private readonly TOPOLOGY_REGISTRY_HYDRATION_TTL_MS = 30000;

  constructor(
    @InjectModel(PerimeterEntity.name)
    private readonly perimeterModel: Model<PerimeterEntity>,
    @InjectModel(PerimeterEventEntity.name)
    private readonly eventModel: Model<PerimeterEventEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
    @InjectModel(LnprEventEntity.name)
    private readonly lnprEventModel: Model<LnprEventEntity>,
    @InjectModel(LprVisitSessionEntity.name)
    private readonly lprVisitSessionModel: Model<LprVisitSessionEntity>,
    @InjectModel(LprVehiclePolicyEntity.name)
    private readonly lprVehiclePolicyModel: Model<LprVehiclePolicyEntity>,
    private readonly realtimeWs: RealtimeWsService,
    @Optional()
    private readonly operationsLedger?: OperationsLedgerService,
    @Optional()
    @InjectModel(AlertEntity.name)
    private readonly alertModel?: Model<AlertEntity>,
    @Optional()
    @InjectConnection()
    private readonly analyticsConnection?: Connection,
  ) {
    let config: ExactCrossingAdapterConfig | null = null;
    let invalid = false;
    try {
      config = loadExactCrossingAdapterConfig(process.env);
    } catch {
      // A bad optional fixture configuration must not stop normal customer analytics.
      invalid = true;
    }
    this.exactCrossingConfig = config;
    this.exactCrossingRequested = config !== null || invalid;
    this.exactCrossingConfigInvalid = invalid;
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST'],
      portEnvKeys: ['ALERTS_SERVICE_PORT'],
      defaultHost: 'alerts-service',
    });
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
    this.lprClient = createInternalTcpClient({
      hostEnvKeys: ['LPR_SERVICE_HOST', 'LPR_HOST'],
      portEnvKeys: ['LPR_SERVICE_PORT', 'LPR_PORT'],
      defaultHost: 'lpr-service',
      defaultPort: 7001,
      tlsEnabledEnvKeys: ['LPR_SERVICE_TLS_ENABLED', 'LPR_TLS_ENABLED'],
      tlsDefault: false,
    });
  }

  async onModuleInit() {
    if (this.destroyed || this.running) return;
    try {
      this.redis = new Redis(this.redisUrl, { lazyConnect: true });
      await this.redis.connect();
      // A retry scheduled below can land mid-shutdown: onModuleDestroy has
      // already cleared the timers and closed the client by then, so starting
      // the consumers and both intervals here would leave them running after
      // teardown, holding the process open and writing after the final flush.
      if (this.destroyed) {
        this.redis.disconnect();
        this.redis = null;
        return;
      }
      // Resolve canonical ownership before any stream reader can accept a message.
      await this.refreshRegistry();
      if (this.legacyScopes.some(scope => !this.streams.some(stream => stream.key === scope.stream && stream.type !== 'lnpr')))
        throw new Error('Legacy cutover names an unavailable footfall/unified stream alias');
      this.running = true;
      if (this.legacyScopes.length) this.replayStore();

      // The normal readers always own every shared analytics stream. Exact fixture handling uses
      // a separate Redis group and cannot replace or pause these customer-facing readers.
      this.streams.forEach((stream) => void this.consumeStream(stream));
      for (const scope of this.legacyScopes.filter(row => row.state === 'active'))
        void this.consumeDurableLegacy(scope);

      this.flushTimer = setInterval(() => {
        void this.flush();
        if (!this.legacyDrain && this.legacyStore)
          this.legacyDrain = this.drainLegacyEffects().catch(() => {
            this.logger.warn('Legacy durable effect delivery is pending');
          }).finally(() => { this.legacyDrain = undefined; });
      }, this.FLUSH_INTERVAL_MS);

      this.logger.log(
        `Analytics consumers started for streams: ${this.streams.map((s) => s.key).join(', ')} ` +
          `(flush every ${this.FLUSH_INTERVAL_MS}ms)`,
      );

      void this.ensureLprVisitSessionBackfill();
      this.registryRefreshTimer = setInterval(() => {
        void this.refreshRegistry();
      }, 60000);
    } catch (error) {
      // Every camera event this service records arrives on those Redis streams,
      // so a pod that never connects reads nothing for the rest of its life —
      // and it stays Ready while it does, because the health check reports that
      // the process loaded, not that the consumers started. One blip during a
      // rollout used to leave a permanently deaf pod whose dashboards showed
      // zero footfall, zero perimeter crossings and zero plates as fact, until
      // a human happened to restart it.
      //
      // Retrying rather than rethrowing: the RPC read path here answers dashboard queries out of
      // Mongo and keeps working without Redis, so crash-looping the pod would take that away too.
      // Registry hydration runs before `running` is set, so a retry cannot duplicate readers.
      if (this.exactCrossingRequested && !this.destroyed) this.exactConsumerState = 'unavailable';
      this.logger.error(
        `Failed to connect to Redis for Analytics; no camera events will be ` +
          `recorded until this succeeds. Retrying in ${this.REDIS_RETRY_MS}ms`,
        error,
      );
      this.redis?.disconnect();
      this.redis = null;
      this.running = false;
      if (this.flushTimer) clearInterval(this.flushTimer);
      this.flushTimer = null;
      if (this.registryRefreshTimer) clearInterval(this.registryRefreshTimer);
      this.registryRefreshTimer = null;
      if (this.destroyed) {
        return;
      }
      this.redisRetryTimer = setTimeout(() => {
        this.redisRetryTimer = null;
        void this.onModuleInit();
      }, this.REDIS_RETRY_MS);
      this.redisRetryTimer.unref?.();
      return;
    }

    if (this.exactCrossingConfigInvalid) {
      this.exactConsumerState = 'unavailable';
      this.logger.warn(
        'Exact footfall fixture configuration unavailable; normal analytics remains active',
      );
      return;
    }
    await this.startExactCrossing();
  }

  /** Starts and retries the optional fixture reader without touching the normal stream readers. */
  private async startExactCrossing() {
    const config = this.exactCrossingConfig;
    if (!config || this.destroyed || !this.running || this.exactStarting || this.exactConsumer)
      return;
    this.exactStarting = true;
    this.exactConsumerState = 'starting';
    let exactRedis: Redis | null = null;
    let exactConsumer: ExactCrossingConsumer | null = null;
    try {
      if (!this.exactCrossingAdapter) {
        this.exactCrossingAdapter = await ExactCrossingBridgeAdapter.initialize(
          config,
          this.analyticsConnection,
        );
      }
      await this.refreshRegistry(true);
      for (const assignment of config.assignments) {
        if (
          this.resolveCanonicalCameraId(
            assignment.canonicalCameraId,
            undefined,
            assignment.tenantId,
          ) !== assignment.canonicalCameraId
        )
          throw new ExactCrossingAdapterError('unresolved_scope');
      }
      const stream = this.streams.find((item) => item.type === 'footfall');
      if (!stream) throw new ExactCrossingAdapterError('invalid_config');
      exactRedis = new Redis(this.redisUrl, {
        lazyConnect: true,
        commandTimeout: config.consumer.blockMs + 5000,
        maxRetriesPerRequest: 1,
      });
      await exactRedis.connect();
      const adapter = this.exactCrossingAdapter;
      if (!adapter) throw new ExactCrossingAdapterError('activation_unavailable');
      exactConsumer = new ExactCrossingConsumer(
        exactRedis,
        stream.key,
        `exact-${randomUUID()}`,
        config.consumer,
        async (fields, id) => {
          if (!adapter.claimsFootfallDelivery(fields)) return 'ignored';
          await this.accumulate(fields, 'footfall', {
            sourceStreamName: stream.key,
            sourceMessageId: id,
            exactCrossingDelivery: true,
          });
          return 'accepted';
        },
        (id, code) =>
          this.logger.warn(
            `Exact footfall delivery ${id}: ${code}; acceptance/ACK incomplete or retained payload missing`,
          ),
      );
      await exactConsumer.initialize();
      if (this.destroyed || !this.running) {
        exactConsumer.stop();
        exactRedis.disconnect();
        return;
      }
      this.exactRedis = exactRedis;
      this.exactConsumer = exactConsumer;
      void this.consumeExactFootfall();
    } catch {
      exactConsumer?.stop();
      exactRedis?.disconnect();
      if (!this.destroyed) {
        this.exactConsumerState = 'unavailable';
        this.logger.warn('Exact footfall fixture unavailable; normal analytics remains active');
        this.scheduleExactCrossingRetry();
      }
    } finally {
      this.exactStarting = false;
    }
  }

  private scheduleExactCrossingRetry() {
    if (this.exactRetryTimer || !this.exactCrossingConfig || this.destroyed || !this.running)
      return;
    this.exactRetryTimer = setTimeout(() => {
      this.exactRetryTimer = null;
      void this.startExactCrossing();
    }, this.exactCrossingConfig.consumer.retryBackoffMs);
    this.exactRetryTimer.unref?.();
  }

  async onModuleDestroy() {
    this.destroyed = true;
    this.exactConsumerState = 'stopped';
    this.running = false;
    this.exactConsumer?.stop();
    this.exactRedis?.disconnect();
    for (const worker of this.legacyWorkers) { worker.consumer.stop(); worker.redis.disconnect(); }
    await this.legacyDrain;
    if (this.exactRetryTimer) clearTimeout(this.exactRetryTimer);
    if (this.redisRetryTimer) clearTimeout(this.redisRetryTimer);
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.registryRefreshTimer) clearInterval(this.registryRefreshTimer);
    await this.flush();
    await this.redis?.quit();
  }

  // ─── Stream consumer ────────────────────────────────────────
  private async consumeExactFootfall() {
    const consumer = this.exactConsumer;
    if (!consumer || !this.exactCrossingConfig) return;
    while (this.running && !this.destroyed) {
      await this.pollExactFootfallOnce(consumer);
      if (this.running && !this.destroyed) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, this.exactCrossingConfig!.consumer.retryBackoffMs).unref();
        });
      }
    }
  }

  private async pollExactFootfallOnce(consumer: ExactCrossingConsumer) {
    try {
      // Group creation alone does not prove XAUTOCLAIM/XREADGROUP capability.
      const ready = await consumer.pollOnce();
      if (!this.destroyed) this.exactConsumerState = ready ? 'ready' : 'unavailable';
    } catch {
      if (!this.destroyed) this.exactConsumerState = 'unavailable';
      this.logger.warn(
        'Exact footfall transport unavailable; pending deliveries retained for retry',
      );
    }
  }

  private async consumeStream(config: StreamConfig) {
    if (!this.redis) return;
    // Resolve `$` once. Reusing `$` after an empty blocking read skips a first message that
    // lands between polls because Redis moves `$` to the new tail on every call. A concrete
    // cursor keeps startup history out while consuming the first message on an empty stream.
    let lastId: string | null = null;

    while (this.running && this.redis) {
      try {
        if (lastId === null) {
          const latest = await this.redis.xrevrange(config.key, '+', '-', 'COUNT', 1);
          lastId = Array.isArray(latest) && latest.length > 0 ? String(latest[0][0]) : '0-0';
        }
        const response = (await this.redis.xread(
          'BLOCK',
          5000,
          'STREAMS',
          config.key,
          lastId,
        )) as Array<[string, Array<[string, string[]]>]> | null;
        if (!response) continue;

        const [, entries] = response[0];
        for (const [id, fields] of entries) {
          lastId = id;
          await this.accumulate(fields, config.type, {
            sourceStreamName: config.key,
            sourceMessageId: id,
          });
        }
      } catch (error) {
        this.logger.error(`Error reading stream ${config.key}`, error);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }

  private replayStore() {
    if (!this.analyticsConnection) throw new Error('Legacy replay transaction owner unavailable');
    return this.legacyStore ??= new LegacyAnalyticsReplayStore(this.analyticsConnection);
  }

  private async consumeDurableLegacy(scope: LegacyReplayScope) {
    const stream = this.streams.find(row => row.key === scope.stream);
    if (!stream) { this.logger.error('Legacy cutover names an unavailable stream alias'); return; }
    const redis = new Redis(this.redisUrl, { lazyConnect: true, commandTimeout: 6000, maxRetriesPerRequest: 1 });
    const consumer = new ExactCrossingConsumer(redis, scope.stream, `legacy-${randomUUID()}`,
      { group: scope.group, startId: scope.startId, readCount: 100, blockMs: 1000,
        reclaimIdleMs: 30_000, reclaimCount: 100, maxReclaimPages: 2, retryBackoffMs: 2000 },
      async (fields, id) => {
        if (fields.length > 256 || fields.reduce((size, field) => size + Buffer.byteLength(field), 0) > 262_144)
          throw new Error('Legacy crossing frame exceeds bounds');
        const values = this.parseStreamFields(fields), raw = values.meta ?? values.payload ?? values.data ?? values.json;
        if (values.source_stream?.startsWith('tenant:') && !values.source_stream.startsWith(`tenant:${scope.tenantId}:publisher:`))
          return 'ignored';
        const meta = JSON.parse(raw);
        if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new Error('Legacy payload is invalid');
        const tenant = typeof meta.tenant_id === 'string' && meta.tenant_id.trim() ? meta.tenant_id.trim() :
          typeof meta.tenantId === 'string' ? meta.tenantId.trim() : '';
        const kind = meta.kind === 'footfall_data' ? 'footfall' : meta.kind === 'perimeter_data' ? 'perimeter' : stream.type;
        if (tenant !== scope.tenantId || kind !== scope.kind) return 'ignored';
        if (!afterLegacyBoundary(id, scope.startId)) return 'ignored';
        await this.accumulate(fields, stream.type, { sourceStreamName: scope.stream, sourceMessageId: id, durableLegacyDelivery: true });
        return 'accepted';
      }, async (id, code) => {
        if (code === 'retained_message_missing') await this.replayStore().recordGap(scope.tenantId, scope.stream, id);
        this.logger.warn('Legacy stream acceptance/ACK incomplete; delivery retained or source coverage incomplete');
      }, null);
    this.legacyWorkers.push({ redis, consumer });
    try {
      while (this.running && !this.destroyed) {
        try {
          await this.replayStore().verifyReadiness();
          if (redis.status === 'wait' || redis.status === 'end') await redis.connect();
          await consumer.pollOnce();
        } catch { this.logger.warn('Legacy durable stream unavailable; cutover scope remains fenced'); }
        if (this.running && !this.destroyed) await new Promise(resolve => setTimeout(resolve, 2000));
      }
    } catch { this.logger.error('Legacy durable reader unavailable; cutover scope remains fenced'); }
    finally { consumer.stop(); redis.disconnect(); }
  }

  private async drainLegacyEffects() {
    await this.replayStore().drain(async effect => {
      if (effect.ledger.length) {
        if (!this.operationsLedger) throw new Error('Operations Ledger owner unavailable');
        const receipt = await this.operationsLedger.publishAnalyticsEvents(effect.ledger) as {
          published?: number; processed?: number; failed?: number; deadLettered?: number };
        if (receipt?.published !== effect.ledger.length &&
          !(receipt?.processed === effect.ledger.length && receipt.failed === 0 && receipt.deadLettered === 0))
          throw new Error('Operations Ledger durable receipt is unconfirmed');
      }
      this.realtimeWs.broadcast(effect.event, effect.tenantId);
    });
  }

  private noteDroppedStreamMessage(
    streamType: 'perimeter' | 'footfall' | 'lnpr',
    source?: RedisStreamSource,
  ) {
    const streamName = source?.sourceStreamName ?? streamType;
    const dropped = (this.droppedStreamMessages.get(streamName) ?? 0) + 1;
    this.droppedStreamMessages.set(streamName, dropped);
    if (dropped === 1 || dropped % this.DROPPED_STREAM_MESSAGE_LOG_EVERY === 0) {
      this.logger.warn(
        `Unreadable ${streamType} message on stream ${streamName} (id ${source?.sourceMessageId ?? 'unknown'}); ${dropped} dropped so far. Counts from this producer are under-reported.`,
      );
    }
  }

  // Stream accumulation stays in-memory after a tenant's topology identity cache is warm.
  private async accumulate(
    fields: string[],
    streamType: 'perimeter' | 'footfall' | 'lnpr',
    source?: RedisStreamSource,
  ) {
    const exactDelivery = source?.exactCrossingDelivery === true;
    const payload = this.parseStreamFields(fields);

    // ── Extract JSON from whichever Redis field the AI service uses ──
    // Supports: XADD stream * meta '{...}'
    //           XADD stream * payload '{...}'
    //           XADD stream * data '{...}'
    //           XADD stream * json '{...}'
    const raw = payload.meta ?? payload.payload ?? payload.data ?? payload.json;
    let parsed: unknown;
    try {
      parsed = raw ? JSON.parse(raw) : undefined;
    } catch {
      parsed = undefined;
    }

    // Unreadable covers three shapes, not just bad JSON: a message carrying none of those four
    // fields, and a body that parses to a bare `null` or an array — both of which JSON.parse
    // accepts happily and the code below would then read fields off. Every one of them
    // under-reports footfall/perimeter/plate counts, and the dashboard shows the shortfall as
    // fact, so a broken producer must not pass for a quiet day.
    // Never log the payload itself — LNPR bodies carry plate text, which is personal data.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      if (exactDelivery || source?.durableLegacyDelivery) throw new ExactCrossingAdapterError('invalid_item');
      this.noteDroppedStreamMessage(streamType, source);
      return;
    }
    const meta = parsed as Record<string, unknown>;
    const configuredTenant = typeof meta.tenant_id === 'string' && meta.tenant_id.trim() ? meta.tenant_id.trim() :
      typeof meta.tenantId === 'string' ? meta.tenantId.trim() : '';
    const configuredKind = meta.kind === 'footfall_data' ? 'footfall' : meta.kind === 'perimeter_data' ? 'perimeter' : streamType;
    const legacyScope = this.legacyScopes.find(row => row.tenantId === configuredTenant &&
      row.stream === source?.sourceStreamName && row.kind === configuredKind);
    if (!exactDelivery && !source?.durableLegacyDelivery && legacyScope) return;
    if (source?.durableLegacyDelivery && (!legacyScope || legacyScope.state !== 'active'))
      throw new Error('Legacy cutover scope is fenced');
    // Install the exact writer's exclusion on every alias before its optional reader becomes ready.
    const stampValues = new Map<string, string[]>();
    for (let index = 0; index + 1 < fields.length; index += 2)
      stampValues.set(fields[index], [...(stampValues.get(fields[index]) ?? []), fields[index + 1]]);
    const exactClaimed = this.exactCrossingConfig?.assignments.some(row =>
      stampValues.get('publisher_id')?.includes(row.publisherId) &&
      stampValues.get('publisher_generation')?.includes(row.publisherGeneration) &&
      stampValues.get('source_stream')?.includes(row.sourceStream));
    if (!exactDelivery && configuredKind === 'footfall' && exactClaimed) {
      if (source?.durableLegacyDelivery)
        await this.accumulate(fields, 'footfall', { sourceStreamName: source.sourceStreamName,
          sourceMessageId: source.sourceMessageId, exactCrossingDelivery: true });
      return;
    }
    if (exactDelivery && meta.kind !== undefined && meta.kind !== 'footfall_data')
      throw new ExactCrossingAdapterError('invalid_item');

    if (streamType === 'lnpr') {
      if (source?.durableLegacyDelivery) throw new Error('Legacy LNPR cutover is not enabled');
      await this.accumulateLnpr(meta, source);
      return;
    }

    // ── Resolve type from `kind` field (source of truth), stream config as fallback ──
    // AI schema: kind = 'perimeter_data' | 'footfall_data'
    const type: 'perimeter' | 'footfall' =
      meta.kind === 'perimeter_data'
        ? 'perimeter'
        : meta.kind === 'footfall_data'
          ? 'footfall'
          : streamType;

    const exactFootfall = type === 'footfall' && exactDelivery;
    if (exactFootfall && streamType !== 'footfall')
      throw new ExactCrossingAdapterError('unresolved_scope');
    if (!meta.data) {
      if (exactFootfall || source?.durableLegacyDelivery) throw new ExactCrossingAdapterError('invalid_item');
      return;
    }

    const ts = Number(meta.ts) || Date.now();
    const explicitTenantId =
      typeof meta.tenant_id === 'string' && meta.tenant_id.trim()
        ? String(meta.tenant_id).trim()
        : typeof meta.tenantId === 'string' && meta.tenantId.trim()
          ? String(meta.tenantId).trim()
          : '';
    // Canonical external field is camera_id. Legacy aliases remain accepted
    // for backward compatibility across existing analytics and occupancy producers.
    const cameraIdRaw = String(
      meta.camera_id ?? meta.cameraId ?? meta.cam_id ?? meta.cam_index ?? '',
    );
    const cameraId = normalizeId(cameraIdRaw) || cameraIdRaw;
    const agentIdRaw = String(meta.agent_id ?? meta.agentId ?? '');
    const agentId = normalizeId(agentIdRaw) || agentIdRaw;
    const zoneId = meta.zone_id
      ? normalizeId(String(meta.zone_id)) || String(meta.zone_id)
      : undefined;
    const compositeCameraIdRaw = agentIdRaw && cameraIdRaw ? `${agentIdRaw}-${cameraIdRaw}` : '';
    const compositeCameraId = compositeCameraIdRaw
      ? normalizeId(compositeCameraIdRaw) || compositeCameraIdRaw
      : undefined;

    await this.hydrateTopologyRegistryForStreamIdentity({
      tenantId: explicitTenantId,
      cameraId,
      compositeCameraId,
      agentId,
      zoneId,
    });

    // ── Validation ──
    if (
      !this.knownCameras.has(cameraId) &&
      !(compositeCameraId && this.knownCameras.has(compositeCameraId))
    ) {
      if (exactFootfall || source?.durableLegacyDelivery) throw new ExactCrossingAdapterError('unresolved_scope');
      return;
    }
    const zoneName = meta.zone_name ? String(meta.zone_name) : undefined;
    if (!explicitTenantId) {
      if (exactFootfall || source?.durableLegacyDelivery) throw new ExactCrossingAdapterError('unresolved_scope');
      return;
    }
    const tenantId = this.resolveTenantIdForCamera(cameraId, compositeCameraId, explicitTenantId);
    if (!tenantId) {
      if (exactFootfall || source?.durableLegacyDelivery) throw new ExactCrossingAdapterError('unresolved_scope');
      return;
    }
    // An event naming an agent or zone this tenant does not own is dropped whole, rather than
    // recorded with the unknown scope stripped off — a partially attributed measurement would be
    // counted against the wrong site. Tenant scoping is the point of both checks; see
    // resolveTenantIdForCamera above.
    if (agentId && !this.isKnownAgentForTenant(agentId, tenantId)) {
      if (exactFootfall || source?.durableLegacyDelivery) throw new ExactCrossingAdapterError('unresolved_scope');
      return;
    }
    if (zoneId && !this.isKnownZoneForTenant(zoneId, tenantId)) {
      if (exactFootfall || source?.durableLegacyDelivery) throw new ExactCrossingAdapterError('unresolved_scope');
      return;
    }

    const resolvedCameraId =
      this.resolveCanonicalCameraId(cameraId, compositeCameraId, tenantId) ?? cameraId;
    const siteId = this.resolveCameraSiteId(cameraId, compositeCameraId ?? '', tenantId);

    // data is an ARRAY of objects:
    //   perimeter_data: [{ perimeter_id, name, occupancy }, ...]
    //   footfall_data:  [{ line_entrance_id, name, in, out }, ...]
    const items = Array.isArray(meta.data) ? meta.data : [];
    const topLevelCorrelation = this.extractAnalyticsCorrelation(meta);

    if (exactFootfall) {
      if (!this.exactCrossingAdapter) throw new ExactCrossingAdapterError('activation_unavailable');
      if (this.exactCrossingConfig?.contractVersion === 2 && !siteId)
        throw new ExactCrossingAdapterError('unresolved_scope');
      await this.exactCrossingAdapter.acceptFootfallItems(
        fields,
        { tenantId, canonicalCameraId: resolvedCameraId, siteId },
        meta.data,
        meta.ts,
      );
      // Exact deliveries never feed mutable legacy counters, alerts, or realtime. Replays
      // are acknowledged from the immutable ledger only; reader cutover remains separate.
      return;
    }

    if (source?.durableLegacyDelivery) {
      if (!siteId || type !== 'footfall' || !items.length || items.length > 128 ||
        typeof meta.ts !== 'number' || !Number.isSafeInteger(meta.ts) || meta.ts < 0)
        throw new Error('Legacy crossing scope or timestamp is invalid');
      await this.commitLegacyFootfall(fields, meta, items, source, { tenantId, cameraId: resolvedCameraId, agentId, siteId, ts });
      return;
    }

    // Count name occurrences to detect duplicates
    const nameCounts = new Map<string, number>();
    for (const entry of items) {
      if (!entry || typeof entry !== 'object') continue;
      const n = String(entry.name || '');
      nameCounts.set(n, (nameCounts.get(n) ?? 0) + 1);
    }

    for (const entry of items) {
      if (!entry || typeof entry !== 'object') continue;

      const name = String(entry.name || '');
      const baseLabel = name.replace(/_/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase());

      // Append "#<id>" only when there are duplicate names under this camera
      const sourceIdNum = type === 'perimeter' ? entry.perimeter_id : entry.line_entrance_id;
      const hasDuplicates = (nameCounts.get(name) ?? 0) > 1;
      const label =
        hasDuplicates && sourceIdNum != null ? `${baseLabel} #${sourceIdNum}` : baseLabel;

      // Extract truthful flags (default false if missing)
      const is_mall_entry = entry.is_mall_entry === true;
      const is_floor_entry = entry.is_floor_entry === true;
      const is_stall_entry = entry.is_stall_entry === true; // footfall: stall door crossing
      const is_stall = entry.is_stall === true; // perimeter: box inside stall
      const is_passage = entry.is_passage === true; // footfall: corridor checkpoint

      if (type === 'perimeter') {
        const sourceId = entry.perimeter_id != null ? String(entry.perimeter_id) : name;
        const correlation = this.withRedisSourceEventIdFallback(
          this.extractAnalyticsCorrelation(entry, topLevelCorrelation),
          source,
          'perimeter',
          sourceId,
        );
        const perimeterId = `${resolvedCameraId}_p${sourceId}`;
        // Input can be 'value' or 'occupancy'
        const rawCount = entry.value ?? entry.occupancy;
        const count = Number(rawCount);
        if (isNaN(count)) continue;

        const stateKey = this.analyticsStateKey(tenantId, perimeterId);
        const pending = this.pendingUpdates.get(stateKey);
        // Redis replay and reconnect can deliver observations out of order. A flush window is a
        // coalescing boundary, so keep the newest level reading rather than whichever message
        // happened to arrive last.
        if (pending?.kind === 'perimeter' && pending.ts >= ts) continue;

        this.pendingUpdates.set(stateKey, {
          kind: 'perimeter',
          id: perimeterId,
          slug: name,
          label,
          count,
          type: 'perimeter',
          cameraId: resolvedCameraId,
          agentId,
          siteId,
          zoneId,
          zoneName,
          tenantId,
          ts,
          is_mall_entry,
          is_floor_entry,
          is_stall,
          is_stall_entry: false,
          is_passage,
          category: classifyCategory(false, is_stall, false),
          correlation,
          sourceStreamName: source?.sourceStreamName,
          sourceMessageId: source?.sourceMessageId,
        });
      } else {
        // footfall
        const sourceId = entry.line_entrance_id != null ? String(entry.line_entrance_id) : name;
        const correlation = this.withRedisSourceEventIdFallback(
          this.extractAnalyticsCorrelation(entry, topLevelCorrelation),
          source,
          'footfall',
          sourceId,
        );
        const perimeterId = `${resolvedCameraId}_f${sourceId}`;
        const deltaIn = Number(entry.in) || 0;
        const deltaOut = Number(entry.out) || 0;

        // Accumulate deltas within this flush window
        const stateKey = this.analyticsStateKey(tenantId, perimeterId);
        const existing = this.footfallDeltaAccum.get(stateKey);
        if (existing) {
          existing.deltaIn += deltaIn;
          existing.deltaOut += deltaOut;
        } else {
          this.footfallDeltaAccum.set(stateKey, { deltaIn, deltaOut });
        }

        this.pendingUpdates.set(stateKey, {
          kind: 'footfall',
          id: perimeterId,
          slug: name,
          label,
          deltaIn: this.footfallDeltaAccum.get(stateKey)!.deltaIn,
          deltaOut: this.footfallDeltaAccum.get(stateKey)!.deltaOut,
          type: 'footfall',
          cameraId: resolvedCameraId,
          agentId,
          siteId,
          zoneId,
          zoneName,
          tenantId,
          ts,
          is_mall_entry,
          is_floor_entry,
          is_stall_entry,
          is_stall: false,
          is_passage,
          category: classifyCategory(is_stall_entry, false, is_mall_entry),
          correlation,
          sourceStreamName: source?.sourceStreamName,
          sourceMessageId: source?.sourceMessageId,
        });
      }
    }
  }

  private async commitLegacyFootfall(fields: string[], meta: Record<string, unknown>, items: any[],
    source: RedisStreamSource, scope: { tenantId: string; cameraId: string; agentId: string; siteId: string; ts: number }) {
    const metaTenant = typeof meta.tenant_id === 'string' && meta.tenant_id.trim() ? meta.tenant_id.trim() :
      typeof meta.tenantId === 'string' ? meta.tenantId.trim() : '';
    if (metaTenant !== scope.tenantId || (typeof meta.tenant_id === 'string' && typeof meta.tenantId === 'string' &&
      meta.tenant_id.trim() !== meta.tenantId.trim())) throw new Error('Legacy tenant scope conflicts');
    const stamps = new Map<string, string[]>();
    for (let index = 0; index + 1 < fields.length; index += 2)
      stamps.set(fields[index], [...(stamps.get(fields[index]) ?? []), fields[index + 1]]);
    const stampKeys = ['publisher_id', 'publisher_generation', 'source_stream', 'source_message_id'];
    const stamped = stampKeys.some(key => stamps.has(key));
    if (stamped && !stampKeys.every(key => stamps.get(key)?.length === 1 && stamps.get(key)![0].trim() &&
      stamps.get(key)![0].length <= 256 && !/[\u0000-\u001f\u007f]/.test(stamps.get(key)![0])))
      throw new Error('Legacy publisher provenance is ambiguous');
    if (stamped && !/^\d+-\d+$/.test(stamps.get('source_message_id')![0]))
      throw new Error('Legacy source message identity is invalid');
    if (stamped && !stamps.get('source_stream')![0].startsWith(`tenant:${scope.tenantId}:publisher:${stamps.get('publisher_id')![0]}:`))
      throw new Error('Legacy publisher tenant scope conflicts');
    const keys = new Set<string>();
    for (const item of items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid legacy crossing item');
      const rawKey = item.line_entrance_id;
      if (!(typeof rawKey === 'number' && Number.isSafeInteger(rawKey) && rawKey >= 0) &&
        !(typeof rawKey === 'string' && rawKey === rawKey.trim() && !/[\u0000-\u001f\u007f]/.test(rawKey)))
        throw new Error('Invalid legacy crossing identity');
      const key = String(rawKey ?? '');
      if (!key || key.length > 200 || keys.has(key) || !Number.isSafeInteger(item.in) || item.in < 0 ||
        !Number.isSafeInteger(item.out) || item.out < 0 || (item.sourceEventId !== undefined &&
          (typeof item.sourceEventId !== 'string' || !item.sourceEventId.trim() || item.sourceEventId.length > 200)))
        throw new Error('Invalid legacy crossing item');
      keys.add(key);
    }
    const published = await new TopologyOperatorFactConfigurationOwner(this.topologyClient).read(scope);
    for (const item of items) {
      const key = String(item.line_entrance_id), id = `${scope.cameraId}_f${key}`;
      const correlation = this.extractAnalyticsCorrelation(item, this.extractAnalyticsCorrelation(meta));
      if (correlation.sourceEventId && correlation.sourceEventId.length > 200)
        throw new Error('Legacy source event identity exceeds bounds');
      const boundaryId = correlation.lineId ?? key;
      const roles = published.authority.boundarySets.filter(set => set.assignments.some(assignment =>
        assignment.cameraId === scope.cameraId && assignment.boundaryId === boundaryId));
      if (roles.length > 1) throw new Error('Legacy published boundary role is ambiguous');
      const role = roles[0]?.scope;
      if (role?.kind === 'site' && role.id !== scope.siteId) throw new Error('Legacy boundary site role conflicts');
      const sourceIdentity = stamped ? { publisherId: stamps.get('publisher_id')![0],
        generation: stamps.get('publisher_generation')![0], stream: stamps.get('source_stream')![0],
        eventId: item.sourceEventId ?? correlation.sourceEventId ?? stamps.get('source_message_id')![0], kind: 'footfall', itemKey: key }
        : { stream: source.sourceStreamName, messageId: source.sourceMessageId, kind: 'footfall', itemKey: key };
      const slug = String(item.name ?? key), label = slug.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
      await this.replayStore().accept(scope.tenantId, sourceIdentity, { meta, item,
        publisher: stamped ? stampKeys.slice(0, 3).map(k => [k, stamps.get(k)![0]]) : null }, async (session, receiptId) => {
        const previous = await this.perimeterModel.findOne({ tenantId: scope.tenantId, id }).session(session).lean();
        const totalIn = (previous?.totalIn ?? 0) + item.in, totalOut = (previous?.totalOut ?? 0) + item.out;
        if (!Number.isSafeInteger(totalIn) || !Number.isSafeInteger(totalOut) || !Number.isSafeInteger(item.in + item.out))
          throw new Error('Legacy crossing total is unsafe');
        const sourceEventId = `legacy:${receiptId}`;
        const event = { id, slug, label, ...scope, type: 'footfall' as const, count: item.in + item.out,
          latestIn: item.in, latestOut: item.out, totalIn, totalOut,
          is_mall_entry: role?.kind === 'site' && role.id === scope.siteId,
          is_floor_entry: role?.kind === 'floor', is_stall_entry: role?.kind === 'named_area',
          is_stall: false, is_passage: !role,
          category: role?.kind === 'site' ? 'entry' : role?.kind === 'named_area' ? 'store' : 'common',
          ...correlation, sourceEventId, sourceStreamName: source.sourceStreamName, sourceMessageId: source.sourceMessageId,
          ...(stamped ? { upstreamSourceStream: stamps.get('source_stream')![0], upstreamSourceMessageId: stamps.get('source_message_id')![0] } : {}) };
        const latest = !previous || scope.ts > (previous.lastUpdated ?? 0);
        const { totalIn: _totalIn, totalOut: _totalOut, ...latestEvent } = event;
        await this.perimeterModel.updateOne({ tenantId: scope.tenantId, id }, { $inc: { totalIn: item.in, totalOut: item.out },
          ...(latest ? { $set: { ...latestEvent, latestCount: event.count, lastUpdated: scope.ts } } : {}) },
        { session, upsert: true });
        await this.eventModel.create([{ perimeterId: id, slug, ...scope, type: 'footfall', count: event.count,
          countIn: item.in, countOut: item.out, totalIn, totalOut, tsDate: new Date(scope.ts), ...correlation, sourceEventId }], { session });
        return { tenantId: scope.tenantId, event: { kind: 'analytics_update', items: [event] },
          ledger: correlation.lineId ? [{ ...event, registryId: scope.cameraId, eventId: sourceEventId }] : [] };
      });
    }
  }

  // ─── Flush ──────────────────────────────────────────────────
  private async accumulateLnpr(meta: Record<string, unknown>, source?: RedisStreamSource) {
    if (meta.kind && meta.kind !== 'lnpr_data') {
      return;
    }

    const ts = Number(meta.ts) || Date.now();
    const cameraIdRaw = this.toOptionalString(meta.cam_id ?? meta.camera_id ?? meta.cameraId);
    const agentIdRaw = this.toOptionalString(meta.agent_id ?? meta.agentId);
    const zoneIdRaw = this.toOptionalString(meta.zone_id ?? meta.zoneId);
    const zoneName = this.toOptionalString(meta.zone_name ?? meta.zoneName) ?? undefined;

    if (!cameraIdRaw || !agentIdRaw) {
      this.logLnprObservation('warn', 'lnpr_stream_skipped', {
        reason: 'missing_camera_or_agent',
        cameraId: cameraIdRaw ?? undefined,
        agentId: agentIdRaw ?? undefined,
        zoneId: zoneIdRaw ?? undefined,
        ts,
      });
      return;
    }

    const normalizedCameraId = normalizeId(cameraIdRaw) || cameraIdRaw;
    const normalizedAgentId = normalizeId(agentIdRaw) || agentIdRaw;
    const compositeCameraIdRaw = `${agentIdRaw}-${cameraIdRaw}`;
    const compositeCameraId = normalizeId(compositeCameraIdRaw) || compositeCameraIdRaw;
    const explicitTenantId = this.toOptionalString(meta.tenant_id ?? meta.tenantId) ?? undefined;
    if (!explicitTenantId) {
      this.logLnprObservation('warn', 'lnpr_stream_skipped', {
        reason: 'missing_tenant',
        cameraId: cameraIdRaw,
        agentId: agentIdRaw,
        zoneId: zoneIdRaw ?? undefined,
        ts,
      });
      return;
    }

    await this.hydrateTopologyRegistryForStreamIdentity({
      tenantId: explicitTenantId,
      cameraId: normalizedCameraId,
      compositeCameraId,
      agentId: normalizedAgentId,
      zoneId: zoneIdRaw ?? undefined,
    });

    const tenantId = this.resolveTenantIdForCamera(
      cameraIdRaw,
      compositeCameraId,
      explicitTenantId,
    );
    if (!tenantId) {
      this.logLnprObservation('warn', 'lnpr_stream_skipped', {
        reason: 'unresolved_tenant',
        cameraId: cameraIdRaw,
        agentId: agentIdRaw,
        zoneId: zoneIdRaw ?? undefined,
        explicitTenantId,
        ts,
      });
      return;
    }

    if (!this.isKnownAgentForTenant(normalizedAgentId, tenantId)) {
      this.logLnprObservation('warn', 'lnpr_stream_skipped', {
        reason: 'unknown_agent',
        tenantId,
        cameraId: cameraIdRaw,
        agentId: agentIdRaw,
        zoneId: zoneIdRaw ?? undefined,
        ts,
      });
      return;
    }

    if (
      !this.knownCameras.has(compositeCameraId) &&
      !this.knownCameras.has(normalizedCameraId) &&
      !this.knownCameras.has(cameraIdRaw)
    ) {
      this.logLnprObservation('warn', 'lnpr_stream_skipped', {
        reason: 'unknown_camera',
        cameraId: cameraIdRaw,
        agentId: agentIdRaw,
        zoneId: zoneIdRaw ?? undefined,
        ts,
      });
      return;
    }

    const resolvedCameraId =
      this.resolveCanonicalCameraId(cameraIdRaw, compositeCameraId, tenantId) ?? compositeCameraId;
    const cameraName =
      this.resolveCameraName(cameraIdRaw, compositeCameraId, tenantId) ?? resolvedCameraId;
    const siteId = this.resolveCameraSiteId(cameraIdRaw, compositeCameraId, tenantId);

    if (!zoneIdRaw) {
      this.logLnprObservation('debug', 'lnpr_stream_degraded', {
        reason: 'missing_zone',
        tenantId,
        cameraId: resolvedCameraId,
        agentId: normalizedAgentId,
        ts,
      });
    } else if (!this.isKnownZoneForTenant(zoneIdRaw, tenantId)) {
      this.logLnprObservation('debug', 'lnpr_stream_degraded', {
        reason: 'unknown_zone',
        tenantId,
        cameraId: resolvedCameraId,
        agentId: normalizedAgentId,
        zoneId: zoneIdRaw,
        ts,
      });
    }

    const detections = Array.isArray(meta.data) ? meta.data : [];
    const validDetections: LnprDetectionInput[] = [];
    const pendingEvents: Array<Partial<LnprEventEntity>> = [];
    const topLevelCorrelation = this.extractAnalyticsCorrelation(meta);
    let skippedDetections = 0;
    let degradedDetections = 0;

    for (const [index, entry] of detections.entries()) {
      const { detection, issues } = this.normalizeLnprDetection(entry);
      if (!detection) {
        skippedDetections += 1;
        this.logLnprObservation('warn', 'lnpr_detection_skipped', {
          reason: 'invalid_payload',
          tenantId,
          cameraId: resolvedCameraId,
          agentId: normalizedAgentId,
          zoneId: zoneIdRaw ?? undefined,
          issues,
          ts,
        });
        continue;
      }
      if (issues.length > 0) {
        const hasBboxIssue = issues.some(
          (issue) => issue === 'missing_bbox' || issue === 'invalid_bbox',
        );
        if (hasBboxIssue) {
          degradedDetections += 1;
          this.logLnprObservation('debug', 'lnpr_detection_degraded', {
            tenantId,
            cameraId: resolvedCameraId,
            agentId: normalizedAgentId,
            zoneId: zoneIdRaw ?? undefined,
            plateText: detection?.plateText,
            issues,
            ts,
          });
        }
      }

      validDetections.push(detection);
      const entryRecord =
        entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
      const detectionCorrelation = this.withRedisSourceEventIdFallback(
        this.extractAnalyticsCorrelation(entryRecord, topLevelCorrelation),
        source,
        'lnpr',
        `${index}:${detection.plateText}`,
      );
      pendingEvents.push({
        tenantId,
        cameraId: resolvedCameraId,
        cameraName,
        agentId: normalizedAgentId,
        ...(siteId ? { siteId } : {}),
        zoneId: zoneIdRaw ?? undefined,
        zoneName,
        ts,
        plateText: detection.plateText,
        confidence: detection.confidence,
        direction: detection.direction,
        bbox: detection.bbox,
        watchlistStatus: detection.watchlistStatus,
        watchlistLabel: detection.watchlistLabel,
        vehicleClass: detection.vehicleClass,
        snapshotUrl: detection.snapshotUrl,
        recordingUrl: detection.recordingUrl,
        recordingDurationSeconds: detection.recordingDurationSeconds,
        recordingMimeType: detection.recordingMimeType,
        ...(detectionCorrelation.sourceEventId
          ? { sourceEventId: detectionCorrelation.sourceEventId }
          : {}),
      });
    }

    if (validDetections.length === 0) {
      this.logLnprObservation('warn', 'lnpr_stream_skipped', {
        reason: 'no_valid_detections',
        tenantId,
        cameraId: resolvedCameraId,
        agentId: normalizedAgentId,
        zoneId: zoneIdRaw ?? undefined,
        detections: detections.length,
        skippedDetections,
        ts,
      });
      return;
    }

    if (skippedDetections > 0 || degradedDetections > 0 || !zoneIdRaw) {
      this.logLnprObservation('debug', 'lnpr_stream_observed', {
        tenantId,
        cameraId: resolvedCameraId,
        agentId: normalizedAgentId,
        zoneId: zoneIdRaw ?? undefined,
        detections: validDetections.length,
        skippedDetections,
        degradedDetections,
        ts,
      });
    }

    this.pendingLnprEvents.push(...pendingEvents);
    this.pendingLnprUpdates.push({
      kind: 'lnpr_update',
      tenantId,
      cameraId: resolvedCameraId,
      cameraName,
      agentId: normalizedAgentId,
      ...(siteId ? { siteId } : {}),
      zoneId: zoneIdRaw ?? undefined,
      zoneName,
      ts,
      detections: validDetections,
    });
  }

  async ingestAiRuleMeasurement(
    tenantId: string,
    body: Record<string, unknown>,
    criteria: AiRuleMeasurementCriteria = {},
  ) {
    const event = AiRuleMeasurementEventSchema.parse({ ...body, tenantId });
    const camera = await this.resolveAiRuleMeasurementCamera(tenantId, event);
    if (event.intent === 'lpr_gate') {
      return this.ingestAiRuleLprGateMeasurement(event, camera);
    }
    return this.ingestAiRulePolygonMeasurement(event, camera, criteria);
  }

  private async resolveAiRuleMeasurementCamera(
    tenantId: string,
    event: AiRuleMeasurementEvent,
  ): Promise<CameraEntity> {
    const camera = await this.cameraModel
      .findOne({
        tenantId,
        id: event.registryId,
        cameraId: event.cameraId,
        agentId: event.agentId,
        siteId: event.siteId,
      })
      .lean();
    if (camera) {
      return camera as CameraEntity;
    }

    const topologyCamera = await this.resolveAiRuleMeasurementTopologyCamera(tenantId, event);
    if (topologyCamera) {
      this.indexCameraRegistryEntry(topologyCamera as unknown as Record<string, unknown>, tenantId);
      return topologyCamera;
    }

    throw new BadRequestException('AI rule measurement camera is not registered');
  }

  private async resolveAiRuleMeasurementTopologyCamera(
    tenantId: string,
    event: AiRuleMeasurementEvent,
  ): Promise<CameraEntity | null> {
    let camerasResult: unknown;
    try {
      camerasResult = await firstValueFrom(
        this.topologyClient.send({ cmd: 'cameras.registry' }, withInternalToken({ tenantId })),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `AI rule measurement camera fallback failed for tenant "${tenantId}": ${message}`,
      );
      return null;
    }

    const cameras = this.extractTopologyCameraRows(camerasResult);
    const matched = cameras.find((candidate) => {
      const candidateTenantId = this.resolveRegistryTenantId(candidate, tenantId);
      const candidateSiteId =
        this.toOptionalString(candidate.siteId) ?? this.toOptionalString(candidate.site);
      return (
        candidateTenantId === tenantId &&
        this.toOptionalString(candidate.id) === event.registryId &&
        this.toOptionalString(candidate.cameraId) === event.cameraId &&
        this.toOptionalString(candidate.agentId) === event.agentId &&
        candidateSiteId === event.siteId
      );
    });

    if (!matched) {
      return null;
    }

    const agentId = this.toOptionalString(matched.agentId);
    if (!agentId) {
      return null;
    }

    const lprFlowRole =
      matched.lprFlowRole === 'entry' ||
      matched.lprFlowRole === 'exit' ||
      matched.lprFlowRole === 'bidirectional'
        ? matched.lprFlowRole
        : 'bidirectional';

    return {
      id: event.registryId,
      tenantId,
      agentId,
      cameraId: event.cameraId,
      siteId: event.siteId,
      name: this.toOptionalString(matched.name) ?? event.registryId,
      labels: this.toOptionalStringArray(matched.labels) ?? [],
      permitted: matched.permitted !== false,
      rtspUrl: this.toOptionalString(matched.rtspUrl) ?? 'topology://registered-camera',
      lnprEnabled: matched.lnprEnabled === true,
      gateControlEnabled: matched.gateControlEnabled === true,
      lprFlowRole,
      zoneId: this.toOptionalString(matched.zoneId) ?? undefined,
      zoneLabel: this.toOptionalString(matched.zoneLabel) ?? undefined,
      floorLabel: this.toOptionalString(matched.floorLabel) ?? undefined,
    } as CameraEntity;
  }

  private extractTopologyCameraRows(value: unknown): Array<Record<string, unknown>> {
    const root = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    const data =
      root.data && typeof root.data === 'object' ? (root.data as Record<string, unknown>) : {};
    const candidates = [root.items, data.items, root.cameras, data.cameras];
    for (const candidate of candidates) {
      if (Array.isArray(candidate)) {
        return candidate.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === 'object' && !Array.isArray(item),
        );
      }
    }
    return [];
  }

  private async ingestAiRulePolygonMeasurement(
    event: Exclude<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>,
    camera: CameraEntity,
    criteria: AiRuleMeasurementCriteria,
  ) {
    const ts = Date.parse(event.occurredAt);
    if (!Number.isFinite(ts)) {
      throw new BadRequestException('AI rule measurement occurredAt is invalid');
    }
    this.assertAiRuleMeasurementMeasurable(event, criteria);
    const count = this.resolveAiRuleMeasurementCount(event, criteria);
    const perimeterId = `ai:${encodeURIComponent(event.registryId)}:${encodeURIComponent(event.geometryId)}:${event.calibrationVersion}:${event.objectClass}:${event.intent}`;
    const correlation = this.aiRuleMeasurementCorrelation(event);
    const aiRuleProvenance = this.aiRuleMeasurementProvenance(event, criteria);
    const item = {
      id: perimeterId,
      slug: event.ruleId,
      label: this.formatAiRuleMeasurementLabel(event.intent, event.ruleId),
      count,
      type: 'perimeter' as const,
      cameraId: event.registryId,
      agentId: camera.agentId,
      siteId: event.siteId,
      zoneId: camera.zoneId,
      zoneName: camera.zoneLabel,
      tenantId: event.tenantId,
      ts,
      is_mall_entry: false,
      is_floor_entry: false,
      is_stall: false,
      is_stall_entry: false,
      is_passage: event.intent === 'queue_zone' || event.intent === 'dwell_zone',
      category: 'common' as const,
      ...correlation,
      ...aiRuleProvenance,
      objectClass: event.objectClass,
    };
    const observationDigest = createHash('sha256')
      .update(
        JSON.stringify([
          event.registryId,
          event.geometryId,
          event.calibrationVersion,
          event.objectClass,
          event.intent,
          ts,
          count,
          this.aiRuleMeasurements(event),
        ]),
      )
      .digest('hex');
    let matchedExistingEvent = false;
    let persisted = false;

    if (
      event.intent === 'count_zone' ||
      criteria.contributesToAnalytics !== false ||
      criteria.contributesToOccupancy === true
    ) {
      const persistObservation = async (session?: ClientSession) => {
        try {
          const historyResult = await this.eventModel.updateOne(
            { tenantId: event.tenantId, perimeterId, sourceEventId: event.eventId },
            {
              $setOnInsert: {
                perimeterId,
                slug: event.ruleId,
                type: 'perimeter',
                count,
                ts,
                tsDate: new Date(ts),
                cameraId: event.registryId,
                agentId: camera.agentId,
                siteId: event.siteId,
                tenantId: event.tenantId,
                ...correlation,
                ...aiRuleProvenance,
                objectClass: event.objectClass,
                observationDigest,
              },
            },
            { upsert: true, ...(session ? { session } : {}) },
          );
          matchedExistingEvent = this.didMatchExistingEvent(historyResult);
        } catch (error) {
          if (session || !this.isDuplicateKeyError(error)) {
            throw error;
          }
          matchedExistingEvent = true;
        }
        if (matchedExistingEvent) {
          const originalQuery = this.eventModel.findOne({
            tenantId: event.tenantId,
            perimeterId,
            sourceEventId: event.eventId,
          });
          const original = await (session ? originalQuery.session(session) : originalQuery).lean();
          if (!original || original.observationDigest !== observationDigest)
            throw new ConflictException(
              'AI measurement replay conflicts with the original observation',
            );
        }
        // Replays repair interrupted projection writes; older events cannot rewind the latest observation.
        const projection = [
          {
            $replaceWith: {
              $cond: [
                {
                  $or: [
                    { $eq: [{ $type: '$lastUpdated' }, 'missing'] },
                    { $gt: [ts, '$lastUpdated'] },
                  ],
                },
                {
                  $mergeObjects: [
                    '$$ROOT',
                    {
                      $literal: {
                        ...item,
                        latestCount: count,
                        lastUpdated: ts,
                        observationConflict: false,
                      },
                    },
                  ],
                },
                {
                  $cond: [
                    { $and: [{ $eq: [ts, '$lastUpdated'] }, { $ne: [count, '$latestCount'] }] },
                    { $mergeObjects: ['$$ROOT', { observationConflict: true }] },
                    '$$ROOT',
                  ],
                },
              ],
            },
          },
        ];
        let projected;
        try {
          projected = await this.perimeterModel.findOneAndUpdate(
            { tenantId: event.tenantId, id: perimeterId },
            projection,
            { upsert: true, new: true, ...(session ? { session } : {}) },
          );
        } catch (error) {
          if (session || !this.isDuplicateKeyError(error)) throw error;
          projected = await this.perimeterModel.findOneAndUpdate(
            { tenantId: event.tenantId, id: perimeterId },
            projection,
            { new: true, ...(session ? { session } : {}) },
          );
        }
        return projected;
      };
      let projected;
      if (event.intent === 'count_zone' && this.analyticsConnection) {
        const session = await this.analyticsConnection.startSession();
        try {
          await session.withTransaction(async () => {
            projected = await persistObservation(session);
          });
        } finally {
          await session.endSession();
        }
      } else {
        projected = await persistObservation();
      }
      persisted = !matchedExistingEvent;
      if (
        !matchedExistingEvent &&
        projected?.lastUpdated === ts &&
        !projected.observationConflict
      ) {
        this.realtimeWs.broadcast({ kind: 'analytics_update', items: [item] }, event.tenantId);
        await this.publishOperationsLedgerAnalyticsEvents([
          {
            tenantId: event.tenantId,
            siteId: event.siteId,
            cameraId: event.registryId,
            registryId: event.registryId,
            calibrationVersion: event.calibrationVersion,
            topologyCursor: event.topologyCursor,
            polygonId: event.geometryId,
            eventId: event.eventId,
            sourceEventId: event.eventId,
            sourceStreamName: event.sourceStreamName,
            sourceMessageId: event.sourceMessageId,
            type: 'perimeter',
            count,
            ts,
          },
        ]);
      }
    }

    // Replays repair any threshold outcome whose downstream write failed.
    await this.createAiRuleThresholdAlert(event, camera, criteria);
    return {
      data: {
        persisted,
        eventId: event.eventId,
        downstream: ['analytics'],
      },
    };
  }

  private async ingestAiRuleLprGateMeasurement(
    event: Extract<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>,
    camera: CameraEntity,
  ) {
    const ts = Date.parse(event.occurredAt);
    if (!Number.isFinite(ts)) {
      throw new BadRequestException('AI rule measurement occurredAt is invalid');
    }
    const bbox = event.bbox ? this.aiRuleBboxToLnprBbox(event.bbox) : undefined;
    const lnprEvent: Partial<LnprEventEntity> = {
      tenantId: event.tenantId,
      siteId: event.siteId,
      cameraId: event.registryId,
      registryId: event.registryId,
      cameraName: camera.name,
      agentId: camera.agentId,
      zoneId: camera.zoneId,
      zoneName: camera.zoneLabel,
      ts,
      plateText: event.plateText,
      confidence: event.confidence,
      direction: event.direction,
      calibrationVersion: event.calibrationVersion,
      topologyCursor: event.topologyCursor,
      ruleId: event.ruleId,
      lineId: event.geometryId,
      lineCalibrationId: event.geometryId,
      criteriaHash: event.criteriaHash,
      criteriaRevisionId: event.criteriaRevisionId,
      sourceEventId: event.eventId,
      ...(bbox ? { bbox } : {}),
      watchlistStatus: 'unknown',
      vehicleClass: 'vehicle',
    };
    this.indexCameraRegistryEntry(camera as unknown as Record<string, unknown>, event.tenantId);
    const nativeLprAuthoritative = this.isNativeLprAuthorityEnabled();
    if (nativeLprAuthoritative) {
      await this.mirrorLnprEventsToNativeLprService([lnprEvent], { required: true });
    }
    const eventResult = await this.lnprEventModel.updateOne(
      { tenantId: event.tenantId, sourceEventId: event.eventId },
      { $setOnInsert: lnprEvent },
      { upsert: true },
    );
    const matchedExistingEvent = this.didMatchExistingEvent(eventResult);
    if (!matchedExistingEvent) {
      if (!nativeLprAuthoritative) {
        await this.sessionizeLnprEvents([lnprEvent]);
      }
      this.realtimeWs.broadcast(
        {
          kind: 'lnpr_update',
          tenantId: event.tenantId,
          cameraId: event.registryId,
          cameraName: camera.name,
          agentId: camera.agentId,
          zoneId: camera.zoneId,
          zoneName: camera.zoneLabel,
          ts,
          detections: [
            {
              plateText: event.plateText,
              confidence: event.confidence,
              direction: event.direction,
              bbox,
              watchlistStatus: 'unknown',
              vehicleClass: 'vehicle',
            },
          ],
        },
        event.tenantId,
      );
    }
    return {
      data: {
        persisted: !matchedExistingEvent,
        eventId: event.eventId,
        downstream: nativeLprAuthoritative ? ['native-lpr'] : ['lnpr'],
      },
    };
  }

  private aiRuleMeasurementCorrelation(event: AiRuleMeasurementEvent): AnalyticsCorrelationFields {
    return {
      registryId: event.registryId,
      calibrationVersion: event.calibrationVersion,
      topologyCursor: event.topologyCursor,
      polygonId: event.intent === 'lpr_gate' ? undefined : event.geometryId,
      polygonCalibrationId: event.intent === 'lpr_gate' ? undefined : event.geometryId,
      lineId: event.intent === 'lpr_gate' ? event.geometryId : undefined,
      lineCalibrationId: event.intent === 'lpr_gate' ? event.geometryId : undefined,
      sourceEventId: event.eventId,
      eventId: event.eventId,
    };
  }

  private aiRuleMeasurementProvenance(
    event: Exclude<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>,
    criteria: AiRuleMeasurementCriteria,
  ) {
    const measurements = this.aiRuleMeasurements(event);

    const ruleName = this.toOptionalString(criteria.ruleName);
    const criteriaSummary = this.toOptionalString(criteria.criteriaSummary);
    return {
      aiRuleIntent: event.intent,
      aiRuleId: event.ruleId,
      ...(ruleName ? { aiRuleName: ruleName } : {}),
      aiRuleGeometryId: event.geometryId,
      criteriaHash: event.criteriaHash,
      ...(criteriaSummary ? { criteriaSummary } : {}),
      ...measurements,
    };
  }

  private resolveAiRuleMeasurementCount(
    event: Exclude<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>,
    criteria: AiRuleMeasurementCriteria,
  ) {
    if (event.intent === 'queue_zone') {
      return criteria.contributesToOccupancy === true ? event.occupancy : event.queueDepth;
    }
    if (event.intent === 'count_zone') {
      return event.occupancy;
    }
    if (event.intent === 'dwell_zone') {
      return event.subjectCount;
    }
    return event.occupancy;
  }

  private assertAiRuleMeasurementMeasurable(
    event: Exclude<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>,
    criteria: AiRuleMeasurementCriteria,
  ) {
    if (
      event.intent === 'restricted_zone' &&
      typeof criteria.dwellThresholdSeconds === 'number' &&
      typeof event.dwellSeconds !== 'number'
    ) {
      throw new BadRequestException(
        'dwell not measurable: dwellSeconds or stable track timing is required',
      );
    }
  }

  private async createAiRuleThresholdAlert(
    event: Exclude<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>,
    camera: CameraEntity,
    criteria: AiRuleMeasurementCriteria,
  ) {
    if (criteria.enabled === false) return;
    const alertTypes = this.resolveAiRuleAlertTypes(event, criteria);
    await Promise.all(
      alertTypes.map((thresholdType) =>
        this.createAiRuleThresholdOutcome(event, camera, criteria, thresholdType),
      ),
    );
  }

  private async createAiRuleThresholdOutcome(
    event: Exclude<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>,
    camera: CameraEntity,
    criteria: AiRuleMeasurementCriteria,
    thresholdType: string,
  ) {
    // Older releases used one ID per event. Preserve that outcome on replay while
    // still repairing other thresholds or rules from the same observation.
    const legacy = await this.alertModel
      ?.findOne({
        tenantId: event.tenantId,
        id: `ai-rule:${event.eventId}`,
        type: thresholdType,
        'payload.aiRule.ruleId': event.ruleId,
      })
      .lean();
    if (legacy) return;
    const alertType = criteria.alertTypeKey ?? thresholdType;
    const severity = criteria.severity ?? 'medium';
    const alertId = `ai-rule:${encodeURIComponent(event.observationId ?? event.eventId)}:${encodeURIComponent(event.ruleId)}:${thresholdType}`;
    const ts = Date.parse(event.occurredAt);
    const aiRuleContext = this.buildAiRuleAlertContext(event, criteria);
    const alertBody = {
      id: alertId,
      cameraId: event.registryId,
      cameraName: camera.name,
      ts,
      type: alertType,
      ...(criteria.alertTypeKey
        ? { alertTypeKey: criteria.alertTypeKey }
        : { severity, category: 'operational' }),
      agentId: camera.agentId,
      siteId: camera.siteId,
      zoneId: camera.zoneId,
      zoneName: camera.zoneLabel,
      payload: {
        aiRule: { ...aiRuleContext, thresholdType },
      },
    };
    const created = await firstValueFrom(
      this.alertsClient.send<{
        id: string;
        type: string;
        category?: string;
        severity: string;
        incidentId?: string;
      }>(
        { cmd: 'alerts.create' },
        withInternalToken({
          tenantId: event.tenantId,
          body: alertBody,
        }) as AlertCreateMessage,
      ),
    );
    if (criteria.alertTypeKey && (!created?.type || !created?.severity)) {
      throw new Error('Alert owner did not return the persisted taxonomy facts; retry required');
    }
    const incidentId =
      typeof created?.incidentId === 'string' && created.incidentId.trim()
        ? created.incidentId.trim()
        : undefined;
    await this.alertModel?.updateOne(
      { tenantId: event.tenantId, id: alertId },
      {
        $setOnInsert: {
          ...alertBody,
          ...(criteria.alertTypeKey
            ? { type: created.type, category: created.category, severity: created.severity }
            : {}),
          ...(incidentId ? { incidentId } : {}),
          tenantId: event.tenantId,
          status: 'new',
        },
      },
      { upsert: true },
    );
  }

  private buildAiRuleAlertContext(
    event: Exclude<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>,
    criteria: AiRuleMeasurementCriteria,
  ) {
    const metrics = this.aiRuleMeasurements(event);

    const thresholds: Record<string, number> = {};
    this.addFiniteNumber(thresholds, 'queueDepthThreshold', criteria.queueDepthThreshold);
    this.addFiniteNumber(thresholds, 'crowdThreshold', criteria.crowdThreshold);
    this.addFiniteNumber(thresholds, 'dwellThresholdSeconds', criteria.dwellThresholdSeconds);
    this.addFiniteNumber(thresholds, 'presenceThreshold', criteria.presenceThreshold);

    const ruleName = this.toOptionalString(criteria.ruleName);
    const criteriaSummary = this.toOptionalString(criteria.criteriaSummary);
    return {
      eventId: event.eventId,
      ...(event.observationId ? { observationId: event.observationId } : {}),
      ...(criteria.alertTypeKey ? { alertTypeKey: criteria.alertTypeKey } : {}),
      intent: event.intent,
      ruleId: event.ruleId,
      ...(ruleName ? { ruleName } : {}),
      geometryId: event.geometryId,
      sourceCameraId: event.cameraId,
      criteriaHash: event.criteriaHash,
      ...(criteriaSummary ? { criteriaSummary } : {}),
      criteriaRevisionId: event.criteriaRevisionId,
      calibrationVersion: event.calibrationVersion,
      topologyCursor: event.topologyCursor,
      ...(Object.keys(metrics).length ? { metrics } : {}),
      ...(Object.keys(thresholds).length ? { thresholds } : {}),
    };
  }

  /**
   * The measurement fields each non-`lpr_gate` intent actually declares, read
   * off the discriminated union.
   *
   * Both callers used to do `event as unknown as Record<string, unknown>` and
   * then read all four names off it. That cast erased the union, so renaming or
   * dropping a field in `AiRuleMeasurementEventSchema` still compiled here and
   * silently produced an alert with the metric missing - no error, no log, just
   * absent evidence. Reading through `event.intent` makes that a build failure.
   *
   * Insertion order is deliberately queueDepth, occupancy, subjectCount,
   * dwellSeconds, matching what the two casts produced, because this object is
   * serialized into the alert payload.
   *
   * Safe because the event is `AiRuleMeasurementEventSchema.parse`d before it
   * reaches either caller and every member schema is `.strict()`, so no field
   * outside the declared set can survive to be read.
   */
  private aiRuleMeasurements(
    event: Exclude<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>,
  ): Record<string, number> {
    const measurements: Record<string, number> = {};
    if (event.intent === 'queue_zone') {
      this.addFiniteNumber(measurements, 'queueDepth', event.queueDepth);
    }
    if (event.intent !== 'dwell_zone') {
      this.addFiniteNumber(measurements, 'occupancy', event.occupancy);
    }
    this.addFiniteNumber(measurements, 'subjectCount', event.subjectCount);
    if (event.intent === 'dwell_zone' || event.intent === 'restricted_zone') {
      this.addFiniteNumber(measurements, 'dwellSeconds', event.dwellSeconds);
    }
    return measurements;
  }

  private addFiniteNumber(target: Record<string, number>, key: string, value: unknown) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      target[key] = value;
    }
  }

  private resolveAiRuleAlertTypes(
    event: Exclude<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>,
    criteria: AiRuleMeasurementCriteria,
  ) {
    const matches: string[] = [];
    if (
      event.intent === 'queue_zone' &&
      typeof criteria.queueDepthThreshold === 'number' &&
      event.queueDepth >= criteria.queueDepthThreshold
    ) {
      matches.push('ai_rule_queue_threshold');
    }
    if (
      event.intent === 'queue_zone' &&
      typeof criteria.crowdThreshold === 'number' &&
      event.occupancy >= criteria.crowdThreshold
    ) {
      matches.push('crowd_threshold_exceeded');
    }
    if (
      event.intent === 'dwell_zone' &&
      typeof criteria.dwellThresholdSeconds === 'number' &&
      event.dwellSeconds >= criteria.dwellThresholdSeconds
    ) {
      matches.push('ai_rule_dwell_threshold');
    }
    if (
      event.intent === 'restricted_zone' &&
      event.occupancy >= Number(criteria.presenceThreshold ?? 1) &&
      (typeof criteria.dwellThresholdSeconds !== 'number' ||
        (typeof event.dwellSeconds === 'number' &&
          event.dwellSeconds >= criteria.dwellThresholdSeconds))
    ) {
      matches.push('ai_rule_restricted_presence');
    }
    return matches;
  }

  private formatAiRuleMeasurementLabel(intent: AiRuleMeasurementEvent['intent'], ruleId: string) {
    return `${intent.replace(/_/g, ' ')} ${ruleId}`;
  }

  private aiRuleBboxToLnprBbox(
    bbox: NonNullable<Extract<AiRuleMeasurementEvent, { intent: 'lpr_gate' }>['bbox']>,
  ) {
    const x = bbox.topLeft.x;
    const y = bbox.topLeft.y;
    return [x, y, bbox.bottomRight.x - x, bbox.bottomRight.y - y];
  }

  private didMatchExistingEvent(result: unknown) {
    if (!result || typeof result !== 'object') {
      return false;
    }
    const record = result as Record<string, unknown>;
    if (typeof record.matchedCount === 'number') {
      return record.matchedCount > 0;
    }
    if (typeof record.n === 'number' && !record.upserted) {
      return record.n > 0;
    }
    return false;
  }

  private isDuplicateKeyError(error: unknown) {
    return (
      Boolean(error) && typeof error === 'object' && (error as { code?: number }).code === 11000
    );
  }

  private normalizeLnprDetection(entry: unknown): LnprDetectionNormalizationResult {
    if (!entry || typeof entry !== 'object') {
      return { detection: null, issues: ['invalid_detection_record'] };
    }

    const raw = entry as Record<string, unknown>;
    const plate =
      raw.plate && typeof raw.plate === 'object' ? (raw.plate as Record<string, unknown>) : null;
    const plateText = this.toOptionalString(
      raw.plate_text ?? raw.plateText ?? plate?.text ?? plate?.plateText,
    );
    const confidence = Number(raw.confidence ?? plate?.confidence);
    const direction = this.normalizeLnprDirection(raw.direction);
    const bbox = this.normalizeLnprBbox(raw.bbox);
    const snapshot =
      raw.snapshot && typeof raw.snapshot === 'object'
        ? (raw.snapshot as Record<string, unknown>)
        : null;
    const recording =
      raw.recording && typeof raw.recording === 'object'
        ? (raw.recording as Record<string, unknown>)
        : null;
    const watchlistStatus = this.normalizeLnprWatchlistStatus(
      raw.watchlist_status ?? raw.watchlistStatus,
    );
    const snapshotUrl = this.toOptionalString(
      raw.snapshot_url ?? raw.snapshotUrl ?? snapshot?.publicUrl,
    );
    const recordingUrl = this.toOptionalString(
      raw.recording_url ??
        raw.recordingUrl ??
        raw.recording_public_url ??
        raw.recordingPublicUrl ??
        recording?.publicUrl,
    );
    const recordingDurationSeconds = Number(
      raw.recording_duration_seconds ?? raw.recordingDurationSeconds ?? recording?.durationSeconds,
    );
    const recordingMimeType = this.toOptionalString(
      raw.recording_mime_type ?? raw.recordingMimeType ?? recording?.mimeType,
    );
    const watchlistLabel = this.toOptionalString(raw.watchlist_label ?? raw.watchlistLabel);
    const vehicleClass = this.toOptionalString(raw.vehicle_class ?? raw.vehicleClass);
    const issues: string[] = [];

    if (!plateText) {
      issues.push('missing_plate_text');
    }
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      issues.push('invalid_confidence');
    }
    if (raw.bbox == null) {
      issues.push('missing_bbox');
    } else if (!bbox) {
      issues.push('invalid_bbox');
    }

    if (issues.some((issue) => issue === 'missing_plate_text' || issue === 'invalid_confidence')) {
      return { detection: null, issues };
    }

    return {
      detection: {
        plateText: plateText!,
        confidence,
        direction,
        bbox: bbox ?? undefined,
        snapshotUrl: snapshotUrl ?? undefined,
        recordingUrl: recordingUrl ?? undefined,
        recordingDurationSeconds: Number.isFinite(recordingDurationSeconds)
          ? recordingDurationSeconds
          : undefined,
        recordingMimeType: recordingMimeType ?? undefined,
        watchlistStatus,
        watchlistLabel: watchlistLabel ?? undefined,
        vehicleClass: vehicleClass ?? undefined,
      },
      issues,
    };
  }

  private normalizeLnprDirection(value: unknown): LnprDirection {
    const direction = this.toOptionalString(value)?.toLowerCase();
    if (direction === 'inbound' || direction === 'outbound' || direction === 'unknown') {
      return direction;
    }
    return 'unknown';
  }

  private normalizeLnprWatchlistStatus(value: unknown): LnprWatchlistStatus {
    const status = this.toOptionalString(value)?.toLowerCase();
    if (status === 'whitelisted' || status === 'blacklisted' || status === 'unknown') {
      return status;
    }
    return 'unknown';
  }

  private normalizeLnprBbox(value: unknown): number[] | null {
    const items = Array.isArray(value) ? value : null;
    if (!items || items.length !== 4) {
      return null;
    }

    const bbox = items.map((item) => Number(item));
    if (bbox.some((item) => !Number.isFinite(item))) {
      return null;
    }

    const [x, y, w, h] = bbox;
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x > 1 || y > 1 || w > 1 || h > 1) {
      return null;
    }
    if (x + w > 1.000001 || y + h > 1.000001) {
      return null;
    }
    return bbox;
  }

  private logLnprObservation(
    level: 'debug' | 'warn',
    code: string,
    details: Record<string, unknown>,
  ) {
    const suffix = JSON.stringify({ code, ...details });
    if (level === 'warn') {
      this.logger.warn(`LNPR ${suffix}`);
      return;
    }
    this.logger.debug(`LNPR ${suffix}`);
  }

  private toOptionalString(value: unknown): string | null {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      const normalized = String(value).trim();
      return normalized.length > 0 ? normalized : null;
    }
    return null;
  }

  private toOptionalStringArray(value: unknown): string[] | undefined {
    if (Array.isArray(value)) {
      const items = value
        .map((item) => this.toOptionalString(item))
        .filter((item): item is string => Boolean(item));
      return items.length > 0 ? items : undefined;
    }
    const single = this.toOptionalString(value);
    return single ? [single] : undefined;
  }

  private toOptionalFiniteNumber(value: unknown): number | undefined {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  private extractAnalyticsCorrelation(
    source: Record<string, unknown>,
    fallback: AnalyticsCorrelationFields = {},
  ): AnalyticsCorrelationFields {
    const next: AnalyticsCorrelationFields = {};
    const readString = (
      key: keyof AnalyticsCorrelationFields,
      ...aliases: string[]
    ): string | undefined => {
      for (const candidate of [key, ...aliases]) {
        const value = this.toOptionalString(source[candidate]);
        if (value) return value;
      }
      return fallback[key] as string | undefined;
    };
    const readStringArray = (
      key: keyof AnalyticsCorrelationFields,
      ...aliases: string[]
    ): string[] | undefined => {
      for (const candidate of [key, ...aliases]) {
        const value = this.toOptionalStringArray(source[candidate]);
        if (value) return value;
      }
      return fallback[key] as string[] | undefined;
    };

    const calibrationVersion =
      this.toOptionalFiniteNumber(source.calibrationVersion) ?? fallback.calibrationVersion;
    if (calibrationVersion !== undefined) next.calibrationVersion = calibrationVersion;

    const registryId = readString('registryId', 'registry_id');
    if (registryId) next.registryId = registryId;
    const topologyCursor = readString('topologyCursor', 'topology_cursor');
    if (topologyCursor) next.topologyCursor = topologyCursor;
    const lineId = readString('lineId', 'line_id');
    if (lineId) next.lineId = lineId;
    const lineCalibrationId = readString('lineCalibrationId', 'line_calibration_id');
    if (lineCalibrationId) next.lineCalibrationId = lineCalibrationId;
    const polygonId = readString('polygonId', 'polygon_id');
    if (polygonId) next.polygonId = polygonId;
    const polygonCalibrationId = readString('polygonCalibrationId', 'polygon_calibration_id');
    if (polygonCalibrationId) next.polygonCalibrationId = polygonCalibrationId;
    const matchedPolygonCalibrationIds = readStringArray(
      'matchedPolygonCalibrationIds',
      'matched_polygon_calibration_ids',
    );
    if (matchedPolygonCalibrationIds) {
      next.matchedPolygonCalibrationIds = matchedPolygonCalibrationIds;
    }
    const primaryPolygonCalibrationId = readString(
      'primaryPolygonCalibrationId',
      'primary_polygon_calibration_id',
    );
    if (primaryPolygonCalibrationId) next.primaryPolygonCalibrationId = primaryPolygonCalibrationId;
    const ignoreRegionIds = readStringArray('ignoreRegionIds', 'ignore_region_ids');
    if (ignoreRegionIds) next.ignoreRegionIds = ignoreRegionIds;
    const sourceEventId = readString('sourceEventId', 'source_event_id');
    if (sourceEventId) next.sourceEventId = sourceEventId;
    const eventId = readString('eventId', 'event_id');
    if (eventId) next.eventId = eventId;

    return next;
  }

  private withRedisSourceEventIdFallback(
    correlation: AnalyticsCorrelationFields,
    source: RedisStreamSource | undefined,
    kind: 'perimeter' | 'footfall' | 'lnpr',
    itemKey: string,
  ): AnalyticsCorrelationFields {
    if (correlation.sourceEventId || !source?.sourceStreamName || !source.sourceMessageId) {
      return correlation;
    }
    const normalizedItemKey = itemKey.trim();
    return {
      ...correlation,
      sourceEventId: `${source.sourceStreamName}:${source.sourceMessageId}:${kind}${
        normalizedItemKey ? `:${normalizedItemKey}` : ''
      }`,
    };
  }

  private resolveCameraName(
    cameraId: string,
    compositeCameraId: string,
    tenantId: string,
  ): string | null {
    const preferredKeys = [compositeCameraId, cameraId].filter((value): value is string =>
      Boolean(value),
    );
    for (const key of preferredKeys) {
      const tenantMap = this.registryKeyToCameraName.get(key);
      const cameraName = tenantMap?.get(tenantId);
      if (cameraName) {
        return cameraName;
      }
    }
    return null;
  }

  private async flush() {
    if (
      this.pendingUpdates.size === 0 &&
      this.pendingLnprEvents.length === 0 &&
      this.pendingLnprUpdates.length === 0
    ) {
      return;
    }

    const updates = new Map(this.pendingUpdates);
    this.pendingUpdates.clear();
    const lnprEvents = [...this.pendingLnprEvents];
    const lnprUpdates = [...this.pendingLnprUpdates];
    this.pendingLnprEvents = [];
    this.pendingLnprUpdates = [];
    // Clear footfall delta accumulator for next window
    this.footfallDeltaAccum.clear();

    try {
      // Separate perimeter and footfall updates
      const perimeterUpdates: PendingPerimeterUpdate[] = [];
      const footfallUpdates: PendingFootfallUpdate[] = [];

      for (const [, u] of updates) {
        if (u.kind === 'footfall') {
          footfallUpdates.push(u);
        } else {
          perimeterUpdates.push(u);
        }
      }

      // ═══ 1) Perimeter bulk upsert ══════════════════════════
      let acceptedPerimeters: PendingPerimeterUpdate[] = [];
      if (perimeterUpdates.length > 0) {
        const bulkOps = perimeterUpdates.map((u) => {
          const directObservation = {
            id: u.id,
            slug: u.slug,
            label: u.label,
            latestCount: u.count,
            type: u.type,
            cameraId: u.cameraId,
            agentId: u.agentId,
            zoneId: u.zoneId,
            zoneName: u.zoneName,
            tenantId: u.tenantId,
            lastUpdated: u.ts,
            is_mall_entry: u.is_mall_entry,
            is_floor_entry: u.is_floor_entry,
            is_stall: u.is_stall,
            is_stall_entry: u.is_stall_entry,
            is_passage: u.is_passage,
            category: u.category,
            ...u.correlation,
            createdAt: { $ifNull: ['$createdAt', '$$NOW'] },
            updatedAt: '$$NOW',
          };
          return {
            updateOne: {
              filter: { tenantId: u.tenantId, id: u.id },
              // The comparison and field replacement happen in one database operation. This is
              // the durable ordering guard: a delayed/replayed reading cannot overwrite a newer
              // observation after a flush, process restart, or competing service instance.
              update: [
                {
                  $replaceWith: {
                    $cond: [
                      {
                        $or: [
                          { $eq: [{ $type: '$lastUpdated' }, 'missing'] },
                          { $lt: ['$lastUpdated', u.ts] },
                        ],
                      },
                      { $mergeObjects: ['$$ROOT', directObservation] },
                      '$$ROOT',
                    ],
                  },
                },
              ],
              upsert: true,
              // Pipeline writes carry their own conditional timestamps. Letting Mongoose append an
              // unconditional updatedAt stage would make a rejected old observation look accepted.
              timestamps: false,
            },
          };
        });
        await this.perimeterModel.bulkWrite(bulkOps, { ordered: false });

        // Read back the batch once so only the observations actually retained by the atomic guard
        // can drive history, rules, and realtime. A concurrent newer write also wins this check.
        const storedPerimeters = await this.perimeterModel
          .find({
            $or: perimeterUpdates.map((u) => ({ tenantId: u.tenantId, id: u.id })),
          })
          .lean();
        const storedByKey = new Map(
          storedPerimeters.map((row) => [
            this.analyticsStateKey(row.tenantId, row.id),
            { count: row.latestCount, ts: row.lastUpdated },
          ]),
        );
        acceptedPerimeters = perimeterUpdates.filter((u) => {
          const stored = storedByKey.get(this.analyticsStateKey(u.tenantId, u.id));
          return stored?.ts === u.ts && stored.count === u.count;
        });
      }

      // Every accepted direct observation refreshes live state, even when its count is unchanged.
      // Count-change suppression remains only for legacy history/rule evaluation.
      const changedPerimeters: PendingPerimeterUpdate[] = [];
      for (const u of acceptedPerimeters) {
        const stateKey = this.analyticsStateKey(u.tenantId, u.id);
        const prev = this.lastKnownCounts.get(stateKey);
        if (prev !== u.count) {
          changedPerimeters.push(u);
          this.lastKnownCounts.set(stateKey, u.count);
        }
      }

      // ═══ 2) Footfall: $inc totals and compute tally ════════
      const footfallResults: Array<{
        id: string;
        slug: string;
        label: string;
        latestIn: number;
        latestOut: number;
        totalIn: number;
        totalOut: number;
        tally: number;
        type: 'footfall';
        cameraId: string;
        agentId: string;
        siteId?: string;
        zoneId?: string;
        zoneName?: string;
        tenantId: string;
        ts: number;
        is_mall_entry: boolean;
        is_floor_entry: boolean;
        category: 'store' | 'entry' | 'common';
        correlation: AnalyticsCorrelationFields;
      }> = [];

      for (const u of footfallUpdates) {
        // Use $inc to atomically accumulate, then read back
        const doc = await this.perimeterModel.findOneAndUpdate(
          { tenantId: u.tenantId, id: u.id },
          {
            $set: {
              id: u.id,
              slug: u.slug,
              label: u.label,
              type: 'footfall',
              latestCount: u.deltaIn + u.deltaOut,
              latestIn: u.deltaIn,
              latestOut: u.deltaOut,
              cameraId: u.cameraId,
              agentId: u.agentId,
              zoneId: u.zoneId,
              zoneName: u.zoneName,
              tenantId: u.tenantId,
              lastUpdated: u.ts,
              is_mall_entry: u.is_mall_entry,
              is_floor_entry: u.is_floor_entry,
              is_stall: u.is_stall,
              is_stall_entry: u.is_stall_entry,
              is_passage: u.is_passage,
              category: u.category,
              ...u.correlation,
            },
            $inc: {
              totalIn: u.deltaIn,
              totalOut: u.deltaOut,
            },
          },
          { upsert: true, new: true },
        );

        if (doc) {
          const totalIn = doc.totalIn ?? 0;
          const totalOut = doc.totalOut ?? 0;
          const tally = totalIn - totalOut;

          footfallResults.push({
            id: u.id,
            slug: u.slug,
            label: u.label,
            latestIn: u.deltaIn,
            latestOut: u.deltaOut,
            totalIn,
            totalOut,
            tally,
            type: 'footfall',
            cameraId: u.cameraId,
            agentId: u.agentId,
            siteId: u.siteId,
            zoneId: u.zoneId,
            zoneName: u.zoneName,
            tenantId: u.tenantId,
            ts: u.ts,
            is_mall_entry: u.is_mall_entry,
            is_floor_entry: u.is_floor_entry,
            category: u.category,
            correlation: u.correlation,
          });
        }
      }

      // ═══ 3) History events (throttled) ═════════════════════
      const now = Date.now();
      const historyBatch: Array<Record<string, unknown>> = [];

      // Perimeter history
      for (const u of changedPerimeters) {
        const stateKey = this.analyticsStateKey(u.tenantId, u.id);
        const lastWrite = this.lastHistoryTs.get(stateKey) ?? 0;
        if (now - lastWrite >= this.HISTORY_SAMPLE_INTERVAL_MS) {
          historyBatch.push({
            perimeterId: u.id,
            slug: u.slug,
            type: 'perimeter',
            count: u.count,
            ts: u.ts,
            tsDate: new Date(u.ts),
            cameraId: u.cameraId,
            agentId: u.agentId,
            siteId: u.siteId,
            tenantId: u.tenantId,
            ...u.correlation,
          });
          this.lastHistoryTs.set(stateKey, now);
        }
      }

      // Footfall history (with in/out/tally for reports)
      for (const u of footfallResults) {
        const stateKey = this.analyticsStateKey(u.tenantId, u.id);
        const lastWrite = this.lastHistoryTs.get(stateKey) ?? 0;
        if (now - lastWrite >= this.HISTORY_SAMPLE_INTERVAL_MS) {
          historyBatch.push({
            perimeterId: u.id,
            slug: u.slug,
            type: 'footfall',
            count: u.latestIn + u.latestOut,
            countIn: u.latestIn,
            countOut: u.latestOut,
            totalIn: u.totalIn,
            totalOut: u.totalOut,
            ts: u.ts,
            tsDate: new Date(u.ts),
            cameraId: u.cameraId,
            agentId: u.agentId,
            siteId: u.siteId,
            tenantId: u.tenantId,
            ...u.correlation,
          });
          this.lastHistoryTs.set(stateKey, now);
        }
      }

      if (historyBatch.length > 0) {
        await this.eventModel.insertMany(historyBatch, { ordered: false });
      }

      await this.evaluateOperationsLedgerBatch(changedPerimeters, footfallResults);

      // ═══ 4) WebSocket broadcast ════════════════════════════
      const wsItems: Array<Record<string, unknown>> = [];

      for (const u of acceptedPerimeters) {
        wsItems.push({
          id: u.id,
          slug: u.slug,
          label: u.label,
          count: u.count,
          type: 'perimeter',
          cameraId: u.cameraId,
          agentId: u.agentId,
          zoneId: u.zoneId,
          zoneName: u.zoneName,
          tenantId: u.tenantId,
          ts: u.ts,
          is_mall_entry: u.is_mall_entry,
          is_floor_entry: u.is_floor_entry,
          category: u.category,
          ...u.correlation,
        });
      }

      for (const u of footfallResults) {
        wsItems.push({
          id: u.id,
          slug: u.slug,
          label: u.label,
          count: u.latestIn + u.latestOut, // main big number (activity delta for Peak Activity Pattern)
          latestIn: u.latestIn, // delta arrows
          latestOut: u.latestOut,
          totalIn: u.totalIn,
          totalOut: u.totalOut,
          type: 'footfall',
          cameraId: u.cameraId,
          agentId: u.agentId,
          zoneId: u.zoneId,
          zoneName: u.zoneName,
          tenantId: u.tenantId,
          ts: u.ts,
          is_mall_entry: u.is_mall_entry,
          is_floor_entry: u.is_floor_entry,
          category: u.category,
          ...u.correlation,
        });
      }

      if (wsItems.length > 0) {
        this.broadcastAnalyticsUpdatesByTenant(wsItems);
      }

      if (lnprEvents.length > 0) {
        await this.lnprEventModel.insertMany(lnprEvents as Partial<LnprEventEntity>[], {
          ordered: false,
        });
        await this.sessionizeLnprEvents(lnprEvents as Partial<LnprEventEntity>[]);
        await this.mirrorLnprEventsToNativeLprService(lnprEvents as Partial<LnprEventEntity>[]);
      }

      for (const update of lnprUpdates) {
        this.realtimeWs.broadcast(update as Record<string, unknown>, update.tenantId);
      }
    } catch (error) {
      // The three buffers were drained into locals before this try, so whatever
      // had not been written when this threw is gone — and every count the
      // dashboard shows for that window is short by exactly that much, silently.
      // "Analytics flush error" on its own said none of that, which is the same
      // shape as `noteDroppedStreamMessage` above and deserves the same wording:
      // say what was lost, so a shortfall is never read as a quiet day.
      //
      // Deliberately not re-queued: footfall totals are accumulated with `$inc`,
      // so replaying a batch that partially succeeded double-counts people, and
      // an over-report is worse than a stated under-report. Making this window
      // recoverable needs the writes to be idempotent first, not a retry here.
      this.logger.error(
        `Analytics flush failed; ${updates.size} perimeter/footfall update(s), ` +
          `${lnprEvents.length} plate event(s) and ${lnprUpdates.length} live ` +
          `update(s) were dropped and those counts are now under-reported`,
        error,
      );
    }
  }

  // ─── Operations Ledger handoff ───────────────────────────────
  private async evaluateOperationsLedgerBatch(
    changedPerimeters: PendingPerimeterUpdate[],
    footfallResults: Array<{
      id: string;
      latestIn: number;
      latestOut: number;
      type: 'footfall';
      cameraId: string;
      agentId: string;
      siteId?: string;
      tenantId: string;
      ts: number;
      correlation: AnalyticsCorrelationFields;
      sourceStreamName?: string;
      sourceMessageId?: string;
    }>,
  ) {
    if (!this.operationsLedger) return;
    const events: OperationsAnalyticsEvent[] = [
      ...changedPerimeters.map((u) => ({
        tenantId: u.tenantId,
        siteId: u.siteId,
        cameraId: u.cameraId,
        registryId: u.correlation?.registryId,
        calibrationVersion: u.correlation?.calibrationVersion,
        topologyCursor: u.correlation?.topologyCursor,
        polygonId: u.correlation?.polygonId,
        eventId: this.operationsEventId(u.id, u.ts, u.correlation),
        sourceEventId: u.correlation?.sourceEventId,
        sourceStreamName: u.sourceStreamName,
        sourceMessageId: u.sourceMessageId,
        type: 'perimeter',
        count: u.count,
        ts: u.ts,
      })),
      ...footfallResults.map((u) => ({
        tenantId: u.tenantId,
        siteId: u.siteId,
        cameraId: u.cameraId,
        registryId: u.correlation?.registryId,
        calibrationVersion: u.correlation?.calibrationVersion,
        topologyCursor: u.correlation?.topologyCursor,
        lineId: u.correlation?.lineId,
        eventId: this.operationsEventId(u.id, u.ts, u.correlation),
        sourceEventId: u.correlation?.sourceEventId,
        sourceStreamName: u.sourceStreamName,
        sourceMessageId: u.sourceMessageId,
        type: 'footfall',
        count: u.latestIn + u.latestOut,
        countIn: u.latestIn,
        countOut: u.latestOut,
        ts: u.ts,
      })),
    ];
    const evaluableEvents = events.filter((event) => event.lineId || event.polygonId);
    if (evaluableEvents.length === 0) return;
    await this.publishOperationsLedgerAnalyticsEvents(evaluableEvents);
  }

  // Operations Ledger is a downstream consumer of analytics, never its authority.
  // The batch caller already swallowed its failures; the AI-rule caller did not,
  // so an absent or failing ledger turned a successful measurement ingest into a
  // 500. Swallowing here covers both callers instead of one.
  private async publishOperationsLedgerAnalyticsEvents(events: OperationsAnalyticsEvent[]) {
    if (!this.operationsLedger) return;
    const ledger = this.operationsLedger as OperationsLedgerService & {
      publishAnalyticsEvents?: (events: Array<Record<string, unknown>>) => Promise<unknown>;
    };
    try {
      if (typeof ledger.publishAnalyticsEvents === 'function') {
        await ledger.publishAnalyticsEvents(events);
        return;
      }
      await ledger.evaluateAnalyticsEvents(events);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Operations Ledger evaluation skipped for analytics batch: ${message}`);
    }
  }

  private operationsEventId(id: string, ts: number, correlation?: AnalyticsCorrelationFields) {
    return String(correlation?.eventId ?? correlation?.sourceEventId ?? `${id}:${ts}`);
  }

  // ─── Public: delete a perimeter entry ────────────────────────
  async deletePerimeter(id: string, tenantId: string): Promise<boolean> {
    const result = await this.perimeterModel.deleteOne({ id, tenantId });
    if (result.deletedCount > 0) {
      try {
        await this.eventModel.deleteMany({ perimeterId: id, tenantId });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Perimeter "${id}" removed for tenant "${tenantId}" but history cleanup failed: ${message}`,
        );
      }
      const stateKey = this.analyticsStateKey(tenantId, id);
      this.lastKnownCounts.delete(stateKey);
      this.lastHistoryTs.delete(stateKey);
      this.pendingUpdates.delete(stateKey);
      return true;
    }
    return false;
  }

  // ─── Reset Logic ─────────────────────────────────────────────

  /**
   * Non-destructive recovery refresh for one camera. Facts change only on observation.
   */
  async resetCamera(cameraId: string, tenantId: string): Promise<void> {
    const items = await this.perimeterModel.find({ cameraId, tenantId }).lean();

    // Observation/history memo caches can be rebuilt. Buffered observations and
    // unflushed deltas are facts awaiting persistence, so recovery must retain them.
    for (const item of items) {
      const id = typeof item.id === 'string' ? item.id : '';
      if (!id) continue;
      const stateKey = this.analyticsStateKey(tenantId, id);
      this.lastKnownCounts.delete(stateKey);
      this.lastHistoryTs.delete(stateKey);
    }

    this.realtimeWs.broadcast(
      {
        kind: 'analytics_update',
        items: items.map((u) => ({
          id: u.id,
          slug: u.slug,
          label: u.label,
          count: u.latestCount,
          latestIn: u.latestIn,
          latestOut: u.latestOut,
          totalIn: u.totalIn,
          totalOut: u.totalOut,
          type: u.type,
          cameraId: u.cameraId,
          agentId: u.agentId,
          zoneId: u.zoneId,
          zoneName: u.zoneName,
          tenantId: u.tenantId,
          ts: u.lastUpdated,
        })),
      },
      tenantId,
    );

    this.logger.log(`Refreshed retained analytics for camera: ${cameraId}`);
  }

  // ─── Helpers ─────────────────────────────────────────────────
  private analyticsStateKey(tenantId: string, id: string) {
    return `${tenantId}:${id}`;
  }

  private registryTenantKey(tenantId: string, id: string) {
    return `${tenantId}:${id}`;
  }

  private isKnownAgentForTenant(agentId: string, tenantId: string) {
    if (!agentId || !tenantId) {
      return false;
    }
    if (this.knownAgents.has(this.registryTenantKey(tenantId, agentId))) {
      return true;
    }
    const normalized = normalizeId(agentId);
    return Boolean(
      normalized && this.knownAgents.has(this.registryTenantKey(tenantId, normalized)),
    );
  }

  private isKnownZoneForTenant(zoneId: string, tenantId: string) {
    if (!zoneId || !tenantId) {
      return false;
    }
    if (this.knownZones.has(this.registryTenantKey(tenantId, zoneId))) {
      return true;
    }
    const normalized = normalizeId(zoneId);
    return Boolean(normalized && this.knownZones.has(this.registryTenantKey(tenantId, normalized)));
  }

  private streamIdentityNeedsTopologyHydration(input: {
    tenantId: string;
    cameraId: string;
    compositeCameraId?: string;
    agentId?: string;
    zoneId?: string;
  }) {
    if (!input.tenantId) {
      return false;
    }
    if (!this.resolveTenantIdForCamera(input.cameraId, input.compositeCameraId, input.tenantId)) {
      return true;
    }
    if (input.agentId && !this.isKnownAgentForTenant(input.agentId, input.tenantId)) {
      return true;
    }
    if (input.zoneId && !this.isKnownZoneForTenant(input.zoneId, input.tenantId)) {
      return true;
    }
    return false;
  }

  private hasCameraIdentityForTenant(tenantId: string) {
    for (const tenantMap of this.registryKeyToTenantCameraId.values()) {
      if (tenantMap.has(tenantId)) {
        return true;
      }
    }
    return false;
  }

  private async hydrateTopologyRegistryForStreamIdentity(input: {
    tenantId: string;
    cameraId: string;
    compositeCameraId?: string;
    agentId?: string;
    zoneId?: string;
  }) {
    const tenantId = input.tenantId.trim();
    if (!tenantId) {
      return;
    }

    const identity = { ...input, tenantId };
    if (!this.streamIdentityNeedsTopologyHydration(identity)) {
      return;
    }

    const now = Date.now();
    const lastHydratedAt = this.topologyRegistryHydratedAt.get(tenantId) ?? 0;
    if (
      lastHydratedAt &&
      now - lastHydratedAt < this.TOPOLOGY_REGISTRY_HYDRATION_TTL_MS &&
      (this.hasCameraIdentityForTenant(tenantId) ||
        this.topologyRegistryHydratedEmptyTenants.has(tenantId))
    ) {
      return;
    }

    const existing = this.topologyRegistryHydrationInFlight.get(tenantId);
    if (existing) {
      await existing;
      return;
    }

    await this.refreshRegistry();
    if (!this.streamIdentityNeedsTopologyHydration(identity)) {
      return;
    }

    const hydration = this.refreshTopologyRegistryForTenant(tenantId, {
      seedIdentityFromCameraRows: true,
    });
    this.topologyRegistryHydrationInFlight.set(tenantId, hydration);
    try {
      const hydrated = await hydration;
      if (hydrated) {
        this.topologyRegistryHydratedAt.set(tenantId, Date.now());
        if (this.hasCameraIdentityForTenant(tenantId)) {
          this.topologyRegistryHydratedEmptyTenants.delete(tenantId);
        } else {
          this.topologyRegistryHydratedEmptyTenants.add(tenantId);
        }
      }
    } finally {
      this.topologyRegistryHydrationInFlight.delete(tenantId);
    }
  }

  private broadcastAnalyticsUpdatesByTenant(items: Array<Record<string, unknown>>) {
    const itemsByTenant = new Map<string, Array<Record<string, unknown>>>();
    for (const item of items) {
      const tenantId = typeof item.tenantId === 'string' ? item.tenantId.trim() : '';
      if (!tenantId) {
        continue;
      }
      const tenantItems = itemsByTenant.get(tenantId) ?? [];
      tenantItems.push(item);
      itemsByTenant.set(tenantId, tenantItems);
    }

    for (const [tenantId, tenantItems] of itemsByTenant) {
      this.realtimeWs.broadcast(
        {
          kind: 'analytics_update',
          items: tenantItems,
        },
        tenantId,
      );
    }
  }

  private isNativeLprAuthorityEnabled() {
    return process.env.LPR_SERVICE_AUTHORITY_ENABLED?.trim().toLowerCase() === 'true';
  }

  private async mirrorLnprEventsToNativeLprService(
    events: Array<Partial<LnprEventEntity>>,
    options: { required?: boolean } = {},
  ) {
    const payloads = events
      .map((event) => this.toNativeLprRecognitionPayload(event))
      .filter((payload): payload is Record<string, unknown> => payload !== undefined);
    if (payloads.length === 0) {
      if (options.required) {
        throw new Error('Native LPR authority payload is missing required recognition fields');
      }
      return [];
    }

    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      if (options.required) {
        throw new Error('INTERNAL_SERVICE_TOKEN is required for native LPR authority');
      }
      this.logger.warn(
        'Skipped non-authoritative native LPR read-model mirror because INTERNAL_SERVICE_TOKEN is not configured',
      );
      return [];
    }

    const results = await Promise.allSettled(
      payloads.map((payload) => {
        try {
          return firstValueFrom(
            this.lprClient.send({ cmd: 'lpr.recognitions.ingest' }, { ...payload, internalToken }),
          );
        } catch (error) {
          return Promise.reject(error);
        }
      }),
    );
    const failed = results.filter((result) => result.status === 'rejected');
    if (failed.length > 0) {
      if (options.required) {
        throw new Error(
          `Native LPR authority rejected ${failed.length}/${payloads.length} recognition event(s)`,
        );
      }
      this.logger.warn(
        `Failed to mirror ${failed.length}/${payloads.length} LNPR event(s) into the non-authoritative native LPR read model`,
      );
    }
    const accepted = results
      .filter(
        (result): result is PromiseFulfilledResult<Record<string, unknown>> =>
          result.status === 'fulfilled' &&
          Boolean(result.value) &&
          typeof result.value === 'object',
      )
      .map((result) => result.value);
    if (options.required) {
      const notMaterialized = accepted.filter((result) => {
        const materialized = result.materialized;
        return (
          result.accepted !== true ||
          !materialized ||
          typeof materialized !== 'object' ||
          (materialized as Record<string, unknown>).materialized !== true
        );
      });
      if (accepted.length !== payloads.length || notMaterialized.length > 0) {
        throw new Error('Native LPR authority did not durably materialize every recognition event');
      }
    }
    return accepted;
  }

  private toNativeLprRecognitionPayload(
    event: Partial<LnprEventEntity>,
  ): Record<string, unknown> | undefined {
    const tenantId = this.toOptionalString(event.tenantId);
    const cameraId = this.toOptionalString(event.cameraId);
    const plateText = this.toOptionalString(event.plateText);
    const sourceEventId = this.toOptionalString(event.sourceEventId);
    const ts = Number(event.ts);
    if (!tenantId || !cameraId || !plateText || !sourceEventId || !Number.isFinite(ts)) {
      return undefined;
    }

    return {
      tenantId,
      sourceEventId,
      eventId: sourceEventId,
      cameraId,
      registryId: this.toOptionalString(event.registryId) ?? cameraId,
      cameraName: this.toOptionalString(event.cameraName),
      agentId: this.toOptionalString(event.agentId),
      siteId: this.toOptionalString(event.siteId),
      zoneId: this.toOptionalString(event.zoneId),
      zoneName: this.toOptionalString(event.zoneName),
      plateText,
      confidence: Number(event.confidence) || 0,
      direction: this.toOptionalString(event.direction) ?? 'unknown',
      bbox: event.bbox,
      watchlistStatus: this.toOptionalString(event.watchlistStatus) ?? 'unknown',
      watchlistLabel: this.toOptionalString(event.watchlistLabel),
      vehicleClass: this.toOptionalString(event.vehicleClass) ?? 'vehicle',
      ruleId: this.toOptionalString(event.ruleId),
      geometryId:
        this.toOptionalString(event.lineCalibrationId) ?? this.toOptionalString(event.lineId),
      lineId: this.toOptionalString(event.lineId),
      lineCalibrationId: this.toOptionalString(event.lineCalibrationId),
      criteriaHash: this.toOptionalString(event.criteriaHash),
      criteriaRevisionId: this.toOptionalString(event.criteriaRevisionId),
      calibrationVersion: event.calibrationVersion,
      topologyCursor: this.toOptionalString(event.topologyCursor),
      ts,
      occurredAt: new Date(ts).toISOString(),
    };
  }

  private computeDurationSeconds(entryAt: number, exitAt?: number) {
    if (!exitAt || exitAt < entryAt) {
      return undefined;
    }
    return Math.max(0, Math.round((exitAt - entryAt) / 1000));
  }

  private derivePolicyModeFromRecord(
    policy: Partial<LprVehiclePolicyEntity> | null | undefined,
  ): LprPolicyMode {
    if (!policy || policy.enabled === false) {
      return 'unconfigured';
    }
    if (policy.restrictEntry === true || policy.mode === 'restrict') {
      return 'restrict';
    }
    if (policy.automateGateAccess === true || policy.mode === 'auto_allow') {
      return 'auto_allow';
    }
    if (policy.alertOnDetection === true || policy.mode === 'monitor') {
      return 'monitor';
    }
    if (policy.mode === 'log_only') {
      return 'log_only';
    }
    return 'log_only';
  }

  private resolveCameraFlowRole(
    cameraId: string,
    compositeCameraId: string,
    tenantId: string,
  ): LprFlowRole {
    const preferredKeys = [compositeCameraId, cameraId].filter((value): value is string =>
      Boolean(value),
    );
    for (const key of preferredKeys) {
      const tenantMap = this.registryKeyToCameraFlowRole.get(key);
      const flowRole = tenantMap?.get(tenantId);
      if (flowRole) {
        return flowRole;
      }
    }
    return 'bidirectional';
  }

  private resolveCameraSiteId(
    cameraId: string,
    compositeCameraId: string,
    tenantId: string,
  ): string | undefined {
    const preferredKeys = [compositeCameraId, cameraId].filter((value): value is string =>
      Boolean(value),
    );
    for (const key of preferredKeys) {
      const tenantMap = this.registryKeyToCameraSiteId.get(key);
      const siteId = tenantMap?.get(tenantId);
      if (siteId) {
        return siteId;
      }
    }
    return undefined;
  }

  private resolveDerivedLnprDirection(input: {
    cameraId: string;
    compositeCameraId: string;
    tenantId: string;
    fallbackDirection?: string;
    activeSessionDirection?: string;
  }): LnprDirection {
    const flowRole = this.resolveCameraFlowRole(
      input.cameraId,
      input.compositeCameraId,
      input.tenantId,
    );
    if (flowRole === 'entry') {
      return 'inbound';
    }
    if (flowRole === 'exit') {
      return 'outbound';
    }
    const fallbackDirection = this.normalizeLnprDirection(input.fallbackDirection);
    if (fallbackDirection !== 'unknown') {
      return fallbackDirection;
    }
    const activeSessionDirection = this.normalizeLnprDirection(input.activeSessionDirection);
    if (activeSessionDirection !== 'unknown') {
      return activeSessionDirection;
    }
    return 'inbound';
  }

  private resolveLnprSessionFirstDetectionAt(session?: Partial<LprVisitSessionEntity> | null) {
    const candidates = [session?.firstDetectionAt, session?.entryAt, session?.latestDetectionAt];
    for (const value of candidates) {
      const normalized = Number(value);
      if (Number.isFinite(normalized)) {
        return normalized;
      }
    }
    return null;
  }

  private resolveLnprSessionLatestDetectionAt(session?: Partial<LprVisitSessionEntity> | null) {
    const candidates = [session?.latestDetectionAt, session?.exitAt, session?.entryAt];
    for (const value of candidates) {
      const normalized = Number(value);
      if (Number.isFinite(normalized)) {
        return normalized;
      }
    }
    return null;
  }

  private resolveLnprSessionDetectionCount(session?: Partial<LprVisitSessionEntity> | null) {
    const detectionCount = Number(session?.detectionCount);
    if (Number.isFinite(detectionCount) && detectionCount > 0) {
      return Math.round(detectionCount);
    }
    if (Array.isArray(session?.snapshots) && session.snapshots.length > 0) {
      return session.snapshots.length;
    }
    return session ? 1 : 0;
  }

  private resolveLnprSessionLastSeenCameraId(session?: Partial<LprVisitSessionEntity> | null) {
    return (
      this.toOptionalString(session?.lastSeenCameraId) ??
      this.toOptionalString(session?.cameraId) ??
      null
    );
  }

  private mergeLnprSnapshots(
    existingSnapshots: unknown,
    snapshot?: { tag: 'entry' | 'exit' | 'pass'; ts: number; imageUrl: string } | null,
  ) {
    const merged = Array.isArray(existingSnapshots)
      ? existingSnapshots.filter((item) => {
          if (!item || typeof item !== 'object') {
            return false;
          }
          const value = item as Record<string, unknown>;
          return (
            typeof value.tag === 'string' &&
            Number.isFinite(Number(value.ts)) &&
            typeof value.imageUrl === 'string' &&
            value.imageUrl.trim().length > 0
          );
        })
      : [];
    if (snapshot) {
      merged.push(snapshot);
    }
    return merged.slice(-LPR_VISIT_SNAPSHOT_LIMIT) as Array<{
      tag: 'entry' | 'exit' | 'pass';
      ts: number;
      imageUrl: string;
    }>;
  }

  private resolveLnprSessionDecision(input: {
    cameraId: string;
    compositeCameraId: string;
    tenantId: string;
    ts: number;
    eventDirection?: string;
    activeSession?: Partial<LprVisitSessionEntity> | null;
  }): LnprSessionDecision {
    const flowRole = this.resolveCameraFlowRole(
      input.cameraId,
      input.compositeCameraId,
      input.tenantId,
    );
    const explicitDirection = this.normalizeLnprDirection(input.eventDirection);
    const activeDirection = this.normalizeLnprDirection(input.activeSession?.direction);
    const activeSessionRecord =
      input.activeSession && typeof input.activeSession === 'object'
        ? (input.activeSession as Record<string, unknown>)
        : null;
    const hasActiveSession = Boolean(
      input.activeSession &&
        (activeSessionRecord?._id ?? activeSessionRecord?.id ?? input.activeSession.entryAt),
    );
    const lastSeenAt = this.resolveLnprSessionLatestDetectionAt(input.activeSession);
    const lastSeenCameraId = this.resolveLnprSessionLastSeenCameraId(input.activeSession);
    const gapMs =
      typeof lastSeenAt === 'number' && Number.isFinite(lastSeenAt)
        ? input.ts - lastSeenAt
        : undefined;
    const withinCooldown =
      typeof gapMs === 'number' && gapMs >= 0 && gapMs <= LPR_BIDIRECTIONAL_CONTINUATION_WINDOW_MS;
    const sameCameraAsLastSeen = Boolean(lastSeenCameraId && lastSeenCameraId === input.cameraId);

    if (flowRole === 'entry') {
      return {
        action: hasActiveSession ? 'refresh' : 'create',
        flowRole,
        direction: 'inbound',
        status: 'inside',
        pairingReason: hasActiveSession ? 'camera_flow_entry_refresh' : 'camera_flow_entry_create',
        snapshotTag: hasActiveSession ? 'pass' : 'entry',
        gapMs,
      };
    }

    if (flowRole === 'exit') {
      return {
        action: hasActiveSession ? 'close' : 'create',
        flowRole,
        direction: 'outbound',
        status: 'exited',
        pairingReason: hasActiveSession ? 'camera_flow_exit_close' : 'camera_flow_exit_orphan',
        snapshotTag: 'exit',
        gapMs,
      };
    }

    if (!hasActiveSession) {
      if (explicitDirection === 'outbound') {
        return {
          action: 'create',
          flowRole,
          direction: 'outbound',
          status: 'exited',
          pairingReason: 'bidirectional_outbound_without_open_session',
          snapshotTag: 'exit',
        };
      }

      return {
        action: 'create',
        flowRole,
        direction: 'inbound',
        status: 'inside',
        pairingReason:
          explicitDirection === 'inbound'
            ? 'bidirectional_explicit_inbound_create'
            : 'bidirectional_new_visit',
        snapshotTag: 'entry',
      };
    }

    if (explicitDirection === 'outbound') {
      if (sameCameraAsLastSeen && withinCooldown) {
        return {
          action: 'refresh',
          flowRole,
          direction: activeDirection !== 'unknown' ? activeDirection : 'inbound',
          status: 'inside',
          pairingReason: 'bidirectional_same_camera_cooldown_refresh',
          snapshotTag: 'pass',
          gapMs,
        };
      }

      return {
        action: 'close',
        flowRole,
        direction: 'outbound',
        status: 'exited',
        pairingReason: sameCameraAsLastSeen
          ? 'bidirectional_explicit_outbound_after_cooldown'
          : 'bidirectional_explicit_outbound_paired',
        snapshotTag: 'exit',
        gapMs,
      };
    }

    return {
      action: 'refresh',
      flowRole,
      direction:
        explicitDirection === 'inbound'
          ? 'inbound'
          : activeDirection !== 'unknown'
            ? activeDirection
            : 'inbound',
      status: 'inside',
      pairingReason: sameCameraAsLastSeen
        ? withinCooldown
          ? 'bidirectional_same_camera_refresh'
          : 'bidirectional_same_camera_follow_up'
        : explicitDirection === 'inbound'
          ? 'bidirectional_explicit_inbound_refresh'
          : 'bidirectional_open_session_continuation',
      snapshotTag: 'pass',
      gapMs,
    };
  }

  private buildLnprVisitSessionRangeQuery(fromTs?: number, toTs?: number) {
    if (!Number.isFinite(fromTs) && !Number.isFinite(toTs)) {
      return {};
    }

    const clauses: Record<string, unknown>[] = [];
    if (Number.isFinite(fromTs)) {
      clauses.push({
        $or: [
          { latestDetectionAt: { $gte: fromTs } },
          { latestDetectionAt: { $exists: false }, exitAt: { $gte: fromTs } },
          {
            latestDetectionAt: { $exists: false },
            exitAt: { $exists: false },
            entryAt: { $gte: fromTs },
          },
        ],
      });
    }
    if (Number.isFinite(toTs)) {
      clauses.push({
        $or: [
          { firstDetectionAt: { $lte: toTs } },
          { firstDetectionAt: { $exists: false }, entryAt: { $lte: toTs } },
        ],
      });
    }

    if (clauses.length === 0) {
      return {};
    }
    if (clauses.length === 1) {
      return clauses[0];
    }
    return { $and: clauses };
  }

  private async sessionizeLnprEvents(
    events: Partial<LnprEventEntity>[],
    options?: { createDerivedAlerts?: boolean },
  ) {
    const shouldCreateDerivedAlerts = options?.createDerivedAlerts !== false;
    for (const event of events) {
      const tenantId = String(event.tenantId || '').trim();
      const plateText = String(event.plateText || '').trim();
      const cameraId = String(event.cameraId || '').trim();
      const agentId = String(event.agentId || '').trim();
      const ts = Number(event.ts);
      if (!tenantId || !plateText || !cameraId || !agentId || !Number.isFinite(ts)) {
        this.logLnprObservation('warn', 'lnpr_session_skipped', {
          reason: 'invalid_event_shape',
          tenantId: tenantId || undefined,
          plateText: plateText || undefined,
          cameraId: cameraId || undefined,
          agentId: agentId || undefined,
          ts: Number.isFinite(ts) ? ts : undefined,
        });
        continue;
      }

      const normalizedPlateText = normalizePlateText(plateText);
      if (!normalizedPlateText) {
        this.logLnprObservation('warn', 'lnpr_session_skipped', {
          reason: 'unusable_plate_text',
          tenantId,
          plateText,
          cameraId,
          agentId,
          ts,
        });
        continue;
      }

      const compositeCameraId = `${agentId}-${cameraId}`;
      const siteId = this.resolveCameraSiteId(cameraId, compositeCameraId, tenantId);

      const policy = await this.lprVehiclePolicyModel
        .findOne({
          tenantId,
          normalizedPlateText,
          enabled: { $ne: false },
          $or: [
            { expiresAt: { $exists: false } },
            { expiresAt: null },
            { expiresAt: { $gte: ts } },
          ],
        })
        .lean();

      const activeSession = await this.lprVisitSessionModel
        .findOne({
          tenantId,
          normalizedPlateText,
          ...(siteId ? { siteId } : { cameraId }),
          status: { $in: ['inside', 'open'] },
        })
        .sort({ latestDetectionAt: -1, updatedAt: -1 })
        .lean();
      const sessionDecision = this.resolveLnprSessionDecision({
        cameraId,
        compositeCameraId,
        tenantId,
        ts,
        eventDirection: typeof event.direction === 'string' ? event.direction : undefined,
        activeSession,
      });
      const snapshot =
        typeof event.snapshotUrl === 'string' && event.snapshotUrl.trim()
          ? {
              tag: sessionDecision.snapshotTag,
              ts,
              imageUrl: event.snapshotUrl.trim(),
            }
          : null;
      const recording =
        typeof event.recordingUrl === 'string' && event.recordingUrl.trim()
          ? {
              source: 'ai-service',
              url: event.recordingUrl.trim(),
              playable: true,
              downloadable: true,
              mimeType:
                typeof event.recordingMimeType === 'string' ? event.recordingMimeType : undefined,
              durationSeconds:
                typeof event.recordingDurationSeconds === 'number'
                  ? event.recordingDurationSeconds
                  : undefined,
            }
          : undefined;
      const existingFirstDetectionAt = this.resolveLnprSessionFirstDetectionAt(activeSession);
      const activeEntryAt = Number(activeSession?.entryAt);
      const firstDetectionAt =
        typeof existingFirstDetectionAt === 'number' && Number.isFinite(existingFirstDetectionAt)
          ? existingFirstDetectionAt
          : ts;
      const detectionCount = this.resolveLnprSessionDetectionCount(activeSession);
      const nextEntryAt =
        sessionDecision.action === 'create'
          ? ts
          : Number.isFinite(activeEntryAt)
            ? activeEntryAt
            : firstDetectionAt;
      const nextExitAt = sessionDecision.status === 'exited' ? ts : undefined;
      const snapshots = this.mergeLnprSnapshots(activeSession?.snapshots, snapshot);
      const entrySnapshot =
        sessionDecision.snapshotTag === 'entry' && snapshot
          ? snapshot
          : activeSession?.entrySnapshot;
      const exitSnapshot =
        sessionDecision.snapshotTag === 'exit' && snapshot ? snapshot : activeSession?.exitSnapshot;

      const baseUpdate = {
        tenantId,
        ...(siteId ? { siteId } : {}),
        plateText,
        normalizedPlateText,
        cameraId,
        cameraName: typeof event.cameraName === 'string' ? event.cameraName : undefined,
        agentId,
        zoneId: typeof event.zoneId === 'string' ? event.zoneId : undefined,
        zoneName: typeof event.zoneName === 'string' ? event.zoneName : undefined,
        entryAt: nextEntryAt,
        exitAt: nextExitAt,
        durationSeconds: this.computeDurationSeconds(nextEntryAt, nextExitAt),
        status: sessionDecision.status,
        policyStatus: this.derivePolicyModeFromRecord(policy),
        policyId: policy?._id?.toString?.(),
        alertOnDetection: policy?.alertOnDetection === true || policy?.mode === 'monitor',
        automateGateAccess: policy?.automateGateAccess === true || policy?.mode === 'auto_allow',
        restrictEntry: policy?.restrictEntry === true || policy?.mode === 'restrict',
        alertTypeKey: typeof policy?.alertTypeKey === 'string' ? policy.alertTypeKey : undefined,
        severity: typeof policy?.severity === 'string' ? policy.severity : undefined,
        policyNotes: typeof policy?.notes === 'string' ? policy.notes : undefined,
        policyExpiresAt:
          typeof policy?.expiresAt === 'number' && Number.isFinite(policy.expiresAt)
            ? policy.expiresAt
            : undefined,
        confidence: Number(event.confidence) || 0,
        direction: sessionDecision.direction,
        watchlistStatus:
          typeof event.watchlistStatus === 'string' ? event.watchlistStatus : 'unknown',
        watchlistLabel: typeof event.watchlistLabel === 'string' ? event.watchlistLabel : undefined,
        vehicleClass: typeof event.vehicleClass === 'string' ? event.vehicleClass : undefined,
        ...this.buildLnprAiRuleSessionContext(event),
        snapshots,
        firstDetectionAt,
        latestDetectionAt: ts,
        detectionCount: sessionDecision.action === 'create' ? 1 : detectionCount + 1,
        lastSeenCameraId: cameraId,
        pairingReason: sessionDecision.pairingReason,
      };

      this.logLnprObservation('debug', 'lnpr_session_pairing', {
        tenantId,
        siteId,
        cameraId,
        agentId,
        plateText,
        normalizedPlateText,
        flowRole: sessionDecision.flowRole,
        action: sessionDecision.action,
        pairingReason: sessionDecision.pairingReason,
        direction: sessionDecision.direction,
        status: sessionDecision.status,
        gapMs: sessionDecision.gapMs,
        activeSessionId: activeSession?._id?.toString?.(),
      });

      let sessionId = activeSession?._id?.toString?.() || '';
      if (activeSession) {
        await this.lprVisitSessionModel.updateOne(
          { _id: activeSession._id, tenantId },
          {
            $set: {
              ...baseUpdate,
              ...(entrySnapshot ? { entrySnapshot } : {}),
              ...(exitSnapshot ? { exitSnapshot } : {}),
              ...(recording ? { recording } : {}),
            },
          },
        );
      } else {
        const created = await this.lprVisitSessionModel.create({
          ...baseUpdate,
          visitorLog: [],
          ...(entrySnapshot ? { entrySnapshot } : {}),
          ...(exitSnapshot ? { exitSnapshot } : {}),
          ...(recording ? { recording } : {}),
        });
        sessionId = created._id?.toString?.() || '';
      }

      const shouldCreatePolicyAlert =
        policy &&
        policy.enabled !== false &&
        (policy.restrictEntry === true ||
          policy.mode === 'restrict' ||
          policy.alertOnDetection === true ||
          policy.mode === 'monitor');

      if (shouldCreateDerivedAlerts && sessionId && shouldCreatePolicyAlert) {
        await this.createDerivedVehicleAlert({
          sessionId,
          tenantId,
          cameraId,
          cameraName: typeof event.cameraName === 'string' ? event.cameraName : undefined,
          agentId,
          zoneId: typeof event.zoneId === 'string' ? event.zoneId : undefined,
          ts,
          plateText,
          confidence: Number(event.confidence) || 0,
          direction: sessionDecision.direction,
          watchlistStatus:
            typeof event.watchlistStatus === 'string' ? event.watchlistStatus : 'unknown',
          watchlistLabel:
            typeof event.watchlistLabel === 'string' ? event.watchlistLabel : undefined,
          vehicleClass: typeof event.vehicleClass === 'string' ? event.vehicleClass : undefined,
          snapshotUrl: typeof event.snapshotUrl === 'string' ? event.snapshotUrl : undefined,
          recordingUrl: typeof event.recordingUrl === 'string' ? event.recordingUrl : undefined,
          policyMode:
            policy?.restrictEntry === true || policy?.mode === 'restrict' ? 'restrict' : 'monitor',
          severity: typeof policy.severity === 'string' ? policy.severity : undefined,
          alertTypeKey:
            typeof policy.alertTypeKey === 'string' && policy.alertTypeKey.trim()
              ? policy.alertTypeKey.trim()
              : undefined,
        });
      }
    }
  }

  private buildLnprAiRuleSessionContext(event: Partial<LnprEventEntity>) {
    const ruleId = this.toOptionalString(event.ruleId);
    const lineId = this.toOptionalString(event.lineId);
    const lineCalibrationId = this.toOptionalString(event.lineCalibrationId);
    const criteriaHash = this.toOptionalString(event.criteriaHash);
    const criteriaRevisionId = this.toOptionalString(event.criteriaRevisionId);
    const sourceEventId = this.toOptionalString(event.sourceEventId);
    const topologyCursor = this.toOptionalString(event.topologyCursor);
    const calibrationVersion = Number(event.calibrationVersion);
    return {
      ...(ruleId ? { aiRuleId: ruleId } : {}),
      ...(lineCalibrationId || lineId ? { aiRuleGeometryId: lineCalibrationId || lineId } : {}),
      ...(lineId ? { aiRuleLineId: lineId } : {}),
      ...(criteriaHash ? { criteriaHash } : {}),
      ...(criteriaRevisionId ? { criteriaRevisionId } : {}),
      ...(sourceEventId ? { sourceEventId } : {}),
      ...(Number.isFinite(calibrationVersion) ? { calibrationVersion } : {}),
      ...(topologyCursor ? { topologyCursor } : {}),
    };
  }

  async rebuildLprVisitSessions(options?: {
    tenantId?: string;
    siteId?: string;
    cameraId?: string;
    fromTs?: number;
    toTs?: number;
    clearExisting?: boolean;
    batchSize?: number;
    createDerivedAlerts?: boolean;
  }) {
    const tenantId = this.toOptionalString(options?.tenantId) ?? undefined;
    const siteId = this.toOptionalString(options?.siteId) ?? undefined;
    const cameraId = this.toOptionalString(options?.cameraId) ?? undefined;
    const fromTs = Number(options?.fromTs);
    const toTs = Number(options?.toTs);
    const hasFromTs = Number.isFinite(fromTs);
    const hasToTs = Number.isFinite(toTs);
    if (hasFromTs && hasToTs && fromTs > toTs) {
      throw new BadRequestException('fromTs must be less than or equal to toTs');
    }
    if (options?.clearExisting && !tenantId) {
      throw new BadRequestException('clearExisting rebuild requires tenantId');
    }
    if (options?.clearExisting && !siteId && !cameraId && !hasFromTs && !hasToTs) {
      throw new BadRequestException(
        'clearExisting rebuild requires siteId, cameraId, or a time window scope',
      );
    }
    const shouldCreateDerivedAlerts = options?.createDerivedAlerts === true;
    const eventQuery: Record<string, unknown> = {};
    const sessionQuery: Record<string, unknown> = {};
    if (tenantId) {
      eventQuery.tenantId = tenantId;
      sessionQuery.tenantId = tenantId;
    }
    if (siteId) {
      eventQuery.siteId = siteId;
      sessionQuery.siteId = siteId;
    }
    if (cameraId) {
      eventQuery.cameraId = cameraId;
      sessionQuery.cameraId = cameraId;
    }
    if (hasFromTs || hasToTs) {
      eventQuery.ts = {
        ...(hasFromTs ? { $gte: fromTs } : {}),
        ...(hasToTs ? { $lte: toTs } : {}),
      };
      Object.assign(sessionQuery, this.buildLnprVisitSessionRangeQuery(fromTs, toTs));
    }

    const [existingSessionCount, eventCount] = await Promise.all([
      this.lprVisitSessionModel.countDocuments(sessionQuery),
      this.lnprEventModel.countDocuments(eventQuery),
    ]);

    if (eventCount === 0) {
      return {
        existingSessionCount,
        eventCount,
        processed: 0,
        deletedSessionCount: 0,
        skipped: false,
        requiresClearExisting: false,
      };
    }

    let deletedSessionCount = 0;
    if (existingSessionCount > 0 && options?.clearExisting !== true) {
      this.logLnprObservation('warn', 'lnpr_visit_session_rebuild_skipped', {
        reason: 'existing_sessions_require_clear_existing',
        tenantId,
        siteId,
        cameraId,
        fromTs: hasFromTs ? fromTs : undefined,
        toTs: hasToTs ? toTs : undefined,
        existingSessionCount,
        eventCount,
      });
      return {
        existingSessionCount,
        eventCount,
        processed: 0,
        deletedSessionCount: 0,
        skipped: true,
        requiresClearExisting: true,
      };
    }

    if (options?.clearExisting) {
      const deleteResult = await this.lprVisitSessionModel.deleteMany(sessionQuery);
      deletedSessionCount = deleteResult.deletedCount ?? 0;
      this.logLnprObservation('warn', 'lnpr_visit_session_rebuild_reset', {
        tenantId,
        siteId,
        cameraId,
        fromTs: hasFromTs ? fromTs : undefined,
        toTs: hasToTs ? toTs : undefined,
        existingSessionCount,
        deletedSessionCount,
      });
    }

    const batchSize = Math.max(1, options?.batchSize ?? 200);
    const cursor = this.lnprEventModel.find(eventQuery).sort({ ts: 1, _id: 1 }).lean().cursor();
    const batch: Partial<LnprEventEntity>[] = [];
    let processed = 0;

    for await (const event of cursor) {
      batch.push(event as Partial<LnprEventEntity>);
      if (batch.length >= batchSize) {
        const chunk = batch.splice(0, batch.length);
        processed += chunk.length;
        await this.sessionizeLnprEvents(chunk, {
          createDerivedAlerts: shouldCreateDerivedAlerts,
        });
      }
    }

    if (batch.length > 0) {
      const chunk = batch.splice(0, batch.length);
      processed += chunk.length;
      await this.sessionizeLnprEvents(chunk, {
        createDerivedAlerts: shouldCreateDerivedAlerts,
      });
    }

    this.logger.log(
      `LNPR visit session rebuild complete: processed ${processed} events ` +
        `(existing sessions: ${existingSessionCount}, deleted sessions: ${deletedSessionCount}, ` +
        `scope: tenant=${tenantId ?? '*'} site=${siteId ?? '*'} camera=${cameraId ?? '*'} ` +
        `from=${hasFromTs ? fromTs : '*'} to=${hasToTs ? toTs : '*'})`,
    );

    return {
      existingSessionCount,
      eventCount,
      processed,
      deletedSessionCount,
      skipped: false,
      requiresClearExisting: false,
    };
  }

  private async ensureLprVisitSessionBackfill() {
    try {
      const [existingSessionCount, existingEventCount] = await Promise.all([
        this.lprVisitSessionModel.countDocuments({}),
        this.lnprEventModel.countDocuments({}),
      ]);
      if (existingSessionCount > 0 || existingEventCount === 0) {
        return;
      }

      this.logger.log(
        `Backfilling ${existingEventCount} historical LNPR events into lpr_visit_sessions`,
      );
      await this.rebuildLprVisitSessions({ createDerivedAlerts: false });
    } catch (error) {
      this.logger.error('Failed to backfill lpr_visit_sessions from historical lnpr_events', error);
    }
  }

  private async createDerivedVehicleAlert(input: {
    sessionId: string;
    tenantId: string;
    cameraId: string;
    cameraName?: string;
    agentId: string;
    zoneId?: string;
    ts: number;
    plateText: string;
    confidence: number;
    direction: string;
    watchlistStatus: string;
    watchlistLabel?: string;
    vehicleClass?: string;
    snapshotUrl?: string;
    recordingUrl?: string;
    policyMode: string;
    severity?: string;
    alertTypeKey?: string;
  }) {
    const fallbackType =
      input.policyMode === 'restrict' ? 'lpr_restricted_vehicle' : 'lpr_monitored_vehicle';
    const normalizedAlertType = input.alertTypeKey?.trim().toLowerCase();
    const type =
      normalizedAlertType && /^[a-z0-9_\-:.]{1,64}$/.test(normalizedAlertType)
        ? normalizedAlertType
        : fallbackType;
    const severity =
      input.severity && ['low', 'medium', 'high', 'critical'].includes(input.severity)
        ? input.severity
        : undefined;
    const alertTags =
      input.policyMode === 'restrict' ? ['Restricted vehicle'] : ['Monitored vehicle'];

    try {
      await firstValueFrom(
        this.alertsClient.send(
          { cmd: 'alerts.create' },
          withInternalToken({
            tenantId: input.tenantId,
            body: {
              id: `lpr:${input.sessionId}:${type}`,
              cameraId: input.cameraId,
              cameraName: input.cameraName,
              ts: input.ts,
              type,
              ...(severity ? { severity } : {}),
              agentId: input.agentId,
              zoneId: input.zoneId,
              snapshotUrl: input.snapshotUrl,
              alertRecordingUrl: input.recordingUrl,
              payload: {
                lpr: {
                  sessionId: input.sessionId,
                  plateText: input.plateText,
                  confidence: input.confidence,
                  direction: input.direction,
                  watchlistStatus: input.watchlistStatus,
                  watchlistLabel: input.watchlistLabel,
                  vehicleClass: input.vehicleClass,
                  policyMode: input.policyMode,
                },
                alertTags,
              },
            },
          }) as AlertCreateMessage,
        ),
      );
    } catch (error) {
      this.logger.warn(
        `Failed to create derived ${type} alert for ${input.plateText}: ${(error as Error).message}`,
      );
    }
  }

  async ingestLprRecognition(tenantId: string, body: Record<string, unknown>) {
    const timestamp = Number(body.timestamp);
    if (!tenantId?.trim() || !Number.isFinite(timestamp)) {
      this.logLnprObservation('warn', 'lnpr_http_skipped', {
        reason: 'invalid_payload',
        tenantId: tenantId?.trim() || undefined,
        ts: Number.isFinite(timestamp) ? timestamp : undefined,
      });
      throw new BadRequestException('tenantId and timestamp are required');
    }

    const camera =
      body.camera && typeof body.camera === 'object'
        ? (body.camera as Record<string, unknown>)
        : null;
    const agent =
      body.agent && typeof body.agent === 'object' ? (body.agent as Record<string, unknown>) : null;
    const zone =
      body.zone && typeof body.zone === 'object' ? (body.zone as Record<string, unknown>) : null;

    const rawCameraId = typeof camera?.id === 'string' ? camera.id.trim() : '';
    const rawAgentId = typeof agent?.id === 'string' ? agent.id.trim() : '';
    const compositeCameraIdRaw = rawAgentId && rawCameraId ? `${rawAgentId}-${rawCameraId}` : '';
    const compositeCameraId = compositeCameraIdRaw
      ? normalizeId(compositeCameraIdRaw) || compositeCameraIdRaw
      : '';
    const normalizedCameraId = normalizeId(rawCameraId) || rawCameraId;
    const normalizedAgentId = normalizeId(rawAgentId) || rawAgentId;

    if (!rawCameraId || !rawAgentId) {
      this.logLnprObservation('warn', 'lnpr_http_skipped', {
        reason: 'invalid_payload',
        tenantId: tenantId.trim(),
        cameraId: rawCameraId || undefined,
        agentId: rawAgentId || undefined,
        ts: timestamp,
      });
      throw new BadRequestException('camera.id and agent.id are required');
    }

    if (
      !this.isKnownLnprAgent(normalizedAgentId, tenantId.trim()) ||
      !this.isKnownLnprCamera(compositeCameraId, normalizedCameraId, rawCameraId)
    ) {
      await this.refreshRegistry();
      if (
        !this.isKnownLnprAgent(normalizedAgentId, tenantId.trim()) ||
        !this.isKnownLnprCamera(compositeCameraId, normalizedCameraId, rawCameraId)
      ) {
        await this.refreshTopologyRegistryForTenant(tenantId.trim());
      }
    }

    if (!this.isKnownLnprAgent(normalizedAgentId, tenantId.trim())) {
      this.logLnprObservation('warn', 'lnpr_http_skipped', {
        reason: 'unknown_agent',
        tenantId: tenantId.trim(),
        cameraId: rawCameraId,
        agentId: rawAgentId,
        ts: timestamp,
      });
      throw new BadRequestException('unknown agent identity');
    }

    if (!this.isKnownLnprCamera(compositeCameraId, normalizedCameraId, rawCameraId)) {
      this.logLnprObservation('warn', 'lnpr_http_skipped', {
        reason: 'unknown_camera',
        tenantId: tenantId.trim(),
        cameraId: rawCameraId,
        agentId: rawAgentId,
        ts: timestamp,
      });
      throw new BadRequestException('unknown camera identity');
    }

    const resolvedTenantId = this.resolveTenantIdForCamera(
      rawCameraId,
      compositeCameraId,
      tenantId,
    );
    if (!resolvedTenantId) {
      this.logLnprObservation('warn', 'lnpr_http_skipped', {
        reason: 'unresolved_tenant',
        tenantId: tenantId.trim(),
        cameraId: rawCameraId,
        agentId: rawAgentId,
        ts: timestamp,
      });
      throw new BadRequestException('unable to resolve tenant for LPR recognition');
    }

    const detectionResult = this.normalizeLnprDetection(body);
    if (!detectionResult.detection) {
      this.logLnprObservation('warn', 'lnpr_http_skipped', {
        reason: 'invalid_payload',
        tenantId: resolvedTenantId,
        cameraId: rawCameraId,
        agentId: rawAgentId,
        issues: detectionResult.issues,
        ts: timestamp,
      });
      throw new BadRequestException('plate.text and plate.confidence are required');
    }
    if (
      detectionResult.issues.some((issue) => issue === 'missing_bbox' || issue === 'invalid_bbox')
    ) {
      this.logLnprObservation('debug', 'lnpr_http_degraded', {
        reason: detectionResult.issues.includes('missing_bbox')
          ? 'missing_bbox'
          : 'invalid_bbox_format',
        tenantId: resolvedTenantId,
        cameraId: rawCameraId,
        agentId: rawAgentId,
        ts: timestamp,
      });
    }
    const detection = detectionResult.detection;

    const canonicalCameraId =
      this.resolveCanonicalCameraId(rawCameraId, compositeCameraId, resolvedTenantId) ??
      rawCameraId;
    const cameraName =
      (typeof camera?.name === 'string' && camera.name.trim()) ||
      this.registryKeyToCameraName.get(canonicalCameraId)?.get(resolvedTenantId) ||
      this.registryKeyToCameraName.get(rawCameraId)?.get(resolvedTenantId) ||
      canonicalCameraId;
    const siteId = this.resolveCameraSiteId(canonicalCameraId, compositeCameraId, resolvedTenantId);
    const zoneId = typeof zone?.id === 'string' && zone.id.trim() ? zone.id.trim() : undefined;
    const zoneName =
      typeof zone?.name === 'string' && zone.name.trim() ? zone.name.trim() : undefined;
    const normalizedPlateText = normalizePlateText(detection.plateText);
    const sourceEventId = this.resolveHttpLprSourceEventId(body, {
      tenantId: resolvedTenantId,
      cameraId: canonicalCameraId,
      agentId: normalizedAgentId,
      timestamp,
      normalizedPlateText,
    });
    const openSession = await this.lprVisitSessionModel
      .findOne({
        tenantId: resolvedTenantId,
        normalizedPlateText,
        ...(siteId ? { siteId } : { cameraId: canonicalCameraId }),
        status: { $in: ['inside', 'open'] },
      })
      .sort({ latestDetectionAt: -1, updatedAt: -1 })
      .lean();
    const derivedDirection = this.resolveDerivedLnprDirection({
      cameraId: canonicalCameraId,
      compositeCameraId,
      tenantId: resolvedTenantId,
      activeSessionDirection:
        typeof openSession?.direction === 'string' ? openSession.direction : undefined,
    });
    if (!zoneId) {
      this.logLnprObservation('debug', 'lnpr_http_degraded', {
        reason: 'missing_zone',
        tenantId: resolvedTenantId,
        cameraId: canonicalCameraId,
        agentId: normalizedAgentId,
        ts: timestamp,
      });
    } else if (!this.isKnownZoneForTenant(zoneId, resolvedTenantId)) {
      this.logLnprObservation('debug', 'lnpr_http_degraded', {
        reason: 'unknown_zone',
        tenantId: resolvedTenantId,
        cameraId: canonicalCameraId,
        agentId: normalizedAgentId,
        zoneId,
        ts: timestamp,
      });
    }
    const event = {
      tenantId: resolvedTenantId,
      ...(siteId ? { siteId } : {}),
      cameraId: canonicalCameraId,
      cameraName,
      agentId: normalizedAgentId,
      zoneId,
      zoneName,
      ts: timestamp,
      sourceEventId,
      plateText: detection.plateText,
      confidence: detection.confidence,
      direction: derivedDirection,
      ...(detection.bbox ? { bbox: detection.bbox } : {}),
      watchlistStatus: detection.watchlistStatus,
      ...(detection.watchlistLabel ? { watchlistLabel: detection.watchlistLabel } : {}),
      ...(detection.vehicleClass ? { vehicleClass: detection.vehicleClass } : {}),
      ...(detection.snapshotUrl ? { snapshotUrl: detection.snapshotUrl } : {}),
      ...(detection.recordingUrl ? { recordingUrl: detection.recordingUrl } : {}),
      ...(detection.recordingDurationSeconds !== undefined
        ? { recordingDurationSeconds: detection.recordingDurationSeconds }
        : {}),
      ...(detection.recordingMimeType ? { recordingMimeType: detection.recordingMimeType } : {}),
    } satisfies Partial<LnprEventEntity> & {
      recordingDurationSeconds?: number;
      recordingMimeType?: string;
    };

    let replayed = false;
    try {
      await this.lnprEventModel.insertMany([event], { ordered: false });
    } catch (error) {
      if (!this.isDuplicateKeyError(error)) {
        throw error;
      }
      replayed = true;
    }

    if (!replayed) {
      await this.sessionizeLnprEvents([event]);
      this.realtimeWs.broadcast(
        {
          kind: 'lnpr_update',
          tenantId: resolvedTenantId,
          cameraId: canonicalCameraId,
          cameraName,
          agentId: normalizedAgentId,
          zoneId: event.zoneId,
          zoneName: event.zoneName,
          ts: timestamp,
          detections: [
            {
              plateText: detection.plateText,
              confidence: detection.confidence,
              direction: derivedDirection,
              ...(detection.bbox ? { bbox: detection.bbox } : {}),
              ...(detection.snapshotUrl ? { snapshotUrl: detection.snapshotUrl } : {}),
              ...(detection.recordingUrl ? { recordingUrl: detection.recordingUrl } : {}),
              ...(detection.recordingDurationSeconds !== undefined
                ? { recordingDurationSeconds: detection.recordingDurationSeconds }
                : {}),
              ...(detection.recordingMimeType
                ? { recordingMimeType: detection.recordingMimeType }
                : {}),
              watchlistStatus: detection.watchlistStatus,
              ...(detection.watchlistLabel ? { watchlistLabel: detection.watchlistLabel } : {}),
              ...(detection.vehicleClass ? { vehicleClass: detection.vehicleClass } : {}),
            },
          ],
        },
        resolvedTenantId,
      );
    }
    await this.mirrorLnprEventsToNativeLprService([event]);

    return {
      acknowledged: true,
      replayed,
      cameraId: canonicalCameraId,
      siteId,
      direction: derivedDirection,
      timestamp,
    };
  }

  private isKnownLnprAgent(agentId: string, tenantId: string) {
    return this.isKnownAgentForTenant(agentId, tenantId);
  }

  private isKnownLnprCamera(...cameraIds: string[]) {
    return cameraIds.some((cameraId) => cameraId && this.knownCameras.has(cameraId));
  }

  private resolveHttpLprSourceEventId(
    body: Record<string, unknown>,
    fallback: {
      tenantId: string;
      cameraId: string;
      agentId: string;
      timestamp: number;
      normalizedPlateText: string;
    },
  ) {
    const explicit = this.toOptionalString(
      body.sourceEventId ?? body.source_event_id ?? body.eventId ?? body.event_id ?? body.id,
    );
    if (explicit) {
      return explicit;
    }

    const digest = createHash('sha256')
      .update(
        JSON.stringify([
          fallback.tenantId,
          fallback.cameraId,
          fallback.agentId,
          fallback.timestamp,
          fallback.normalizedPlateText,
        ]),
      )
      .digest('hex');

    return `http-lpr:${digest}`;
  }

  async notifyLprAuthorityFlag(input: {
    tenantId: string;
    session: Partial<LprVisitSessionEntity> & {
      _id?: { toString?: () => string } | string;
      id?: string;
    };
    reason?: string;
    notes?: string;
    actorId?: string;
    actorDisplayName?: string;
  }) {
    const tenantId = input.tenantId?.trim();
    const rawSessionId =
      typeof input.session._id === 'string' ? input.session._id : input.session._id?.toString?.();
    const sessionId = rawSessionId ?? input.session.id ?? '';
    const cameraId =
      typeof input.session.cameraId === 'string' ? input.session.cameraId.trim() : '';
    const plateText =
      typeof input.session.plateText === 'string' ? input.session.plateText.trim() : '';
    if (!tenantId || !sessionId || !cameraId || !plateText) {
      throw new BadRequestException('tenantId, session, cameraId, and plateText are required');
    }

    const alertTypes = await firstValueFrom(
      this.alertsClient.send({ cmd: 'alert-types.list' }, withInternalToken({ tenantId })),
    );
    const authorityType = Array.isArray(alertTypes)
      ? (alertTypes as AlertTypeDefinitionLike[]).find(
          (entry) => entry?.key === 'lpr_authority_flagged',
        )
      : undefined;
    const notifications =
      authorityType?.notifications &&
      (Array.isArray(authorityType.notifications.email) ||
        Array.isArray(authorityType.notifications.whatsapp))
        ? authorityType.notifications
        : undefined;

    const createdAt = new Date().toISOString();
    const severity =
      authorityType?.defaultSeverity === 'low' ||
      authorityType?.defaultSeverity === 'medium' ||
      authorityType?.defaultSeverity === 'critical'
        ? authorityType.defaultSeverity
        : 'high';
    const payload = {
      lpr: {
        sessionId,
        plateText,
        reason: input.reason,
        notes: input.notes,
        actorId: input.actorId,
        actorDisplayName: input.actorDisplayName,
        cameraId,
        cameraName:
          typeof input.session.cameraName === 'string' ? input.session.cameraName : undefined,
        zoneId: typeof input.session.zoneId === 'string' ? input.session.zoneId : undefined,
        zoneName: typeof input.session.zoneName === 'string' ? input.session.zoneName : undefined,
        entryAt:
          typeof input.session.entryAt === 'number' && Number.isFinite(input.session.entryAt)
            ? new Date(input.session.entryAt).toISOString()
            : undefined,
        exitAt:
          typeof input.session.exitAt === 'number' && Number.isFinite(input.session.exitAt)
            ? new Date(input.session.exitAt).toISOString()
            : undefined,
      },
      alertTags: ['Authority flagged'],
    };

    await firstValueFrom(
      this.alertsClient.send(
        { cmd: 'alerts.notify' },
        withInternalToken({
          tenantId,
          id: `lpr-authority:${sessionId}:${Date.now()}`,
          deviceId: cameraId,
          type: 'lpr_authority_flagged',
          category: authorityType?.category === 'operational' ? 'operational' : 'suspicious',
          severity,
          level: 'warning',
          message: `Vehicle ${plateText} flagged to authorities`,
          createdAt,
          payload,
          snapshotUrl:
            typeof input.session.exitSnapshot?.imageUrl === 'string'
              ? input.session.exitSnapshot.imageUrl
              : typeof input.session.entrySnapshot?.imageUrl === 'string'
                ? input.session.entrySnapshot.imageUrl
                : undefined,
          notifications,
        }) as AlertNotifyMessage,
      ),
    );
  }

  async notifyLprVisitDecision(input: {
    tenantId: string;
    session: Partial<LprVisitSessionEntity> & {
      _id?: { toString?: () => string } | string;
      id?: string;
    };
    decision: LprVisitDecisionValue;
    decisionLabel?: string;
    actionId: string;
    createdAt?: number;
    approvedByName?: string;
    approvedByRole?: string;
    approvalNote?: string;
    notes?: string;
    actorId?: string;
    actorDisplayName?: string;
  }) {
    const tenantId = input.tenantId?.trim();
    const rawSessionId =
      typeof input.session._id === 'string' ? input.session._id : input.session._id?.toString?.();
    const visitId = rawSessionId ?? input.session.id ?? '';
    const cameraId =
      typeof input.session.cameraId === 'string' ? input.session.cameraId.trim() : '';
    const plateText =
      typeof input.session.plateText === 'string' ? input.session.plateText.trim() : '';
    if (!tenantId || !visitId || !cameraId || !plateText || !input.actionId?.trim()) {
      throw new BadRequestException(
        'tenantId, visit, cameraId, plateText, and actionId are required',
      );
    }

    const snapshot =
      input.session.exitSnapshot ??
      input.session.entrySnapshot ??
      (Array.isArray(input.session.snapshots) ? input.session.snapshots[0] : undefined);
    const evidenceRefs = {
      snapshotObjectId:
        typeof snapshot?.imageUrl === 'string' && snapshot.imageUrl.trim()
          ? snapshot.imageUrl.trim()
          : undefined,
      recordingId:
        typeof input.session.recording?.url === 'string' && input.session.recording.url.trim()
          ? input.session.recording.url.trim()
          : undefined,
    };
    const reason = input.notes?.trim() || input.approvalNote?.trim() || undefined;

    const decision = {
      tenantId,
      siteId: typeof input.session.siteId === 'string' ? input.session.siteId : undefined,
      zoneId: typeof input.session.zoneId === 'string' ? input.session.zoneId : undefined,
      zoneName: typeof input.session.zoneName === 'string' ? input.session.zoneName : undefined,
      visitId,
      actionId: input.actionId,
      decision: input.decision,
      decisionLabel: input.decisionLabel ?? formatLprVisitDecisionLabel(input.decision),
      reason,
      plateText,
      cameraId,
      cameraName:
        typeof input.session.cameraName === 'string' ? input.session.cameraName : undefined,
      actorId: input.actorId,
      actorDisplayName: input.actorDisplayName,
      occurredAt: new Date(
        typeof input.createdAt === 'number' && Number.isFinite(input.createdAt)
          ? input.createdAt
          : Date.now(),
      ),
      confidence:
        typeof input.session.confidence === 'number' ? input.session.confidence : undefined,
      evidenceRefs,
      approval: {
        approvedByName: input.approvedByName,
        approvedByRole: input.approvedByRole,
        approvalNote: input.approvalNote,
      },
    };

    const ledger = this.operationsLedger as OperationsLedgerService & {
      publishLprVisitDecision?: (input: typeof decision) => Promise<unknown>;
    };
    if (process.env.LPR_OPERATIONS_LEDGER_ENABLED?.trim().toLowerCase() !== 'true') {
      return { skipped: 'operations_ledger_disabled' };
    }
    if (typeof ledger?.publishLprVisitDecision === 'function') {
      return ledger.publishLprVisitDecision(decision);
    }
    return ledger?.recordLprVisitDecision(decision);
  }

  private parseStreamFields(fields: string[]) {
    const payload: Record<string, string> = {};
    for (let i = 0; i < fields.length; i += 2) {
      payload[fields[i]] = fields[i + 1];
    }
    return payload;
  }

  private async refreshRegistry(required = false) {
    try {
      const cameras = await this.cameraModel
        .find({}, { id: 1, cameraId: 1, tenantId: 1, siteId: 1, name: 1, lprFlowRole: 1 })
        .lean();
      this.knownCameras.clear();
      this.cameraTenants.clear();
      this.ambiguousCameraTenantKeys.clear();
      this.registryKeyToTenantCameraId.clear();
      this.registryKeyToCameraName.clear();
      this.registryKeyToCameraFlowRole.clear();
      this.registryKeyToCameraSiteId.clear();
      for (const cam of cameras) {
        this.indexCameraRegistryEntry(cam);
      }

      const agents = await this.agentModel.find({}, { id: 1, tenantId: 1 }).lean();
      this.knownAgents.clear();
      for (const agent of agents) {
        this.indexAgentRegistryEntry(agent as Record<string, unknown>);
      }

      const zones = await this.zoneModel.find({}, { id: 1, tenantId: 1 }).lean();
      this.knownZones.clear();
      for (const zone of zones) {
        this.indexZoneRegistryEntry(zone as Record<string, unknown>);
      }
    } catch (error) {
      this.logger.error('Failed to refresh registry', error);
      if (required) throw new ExactCrossingAdapterError('activation_unavailable');
    }
  }

  private async refreshTopologyRegistryForTenant(
    tenantId: string,
    options: {
      seedIdentityFromCameraRows?: boolean;
    } = {},
  ) {
    if (!tenantId) {
      return false;
    }
    const seedIdentityFromCameraRows = options.seedIdentityFromCameraRows === true;
    try {
      const [agentsResult, camerasResult, zonesResult] = await Promise.all([
        firstValueFrom(
          this.topologyClient.send(
            { cmd: 'agents.list' },
            withInternalToken({ tenantId, query: { limit: 200 } }),
          ),
        ),
        firstValueFrom(
          this.topologyClient.send({ cmd: 'cameras.registry' }, withInternalToken({ tenantId })),
        ),
        firstValueFrom(
          this.topologyClient.send({ cmd: 'zones.list' }, withInternalToken({ tenantId })),
        ),
      ]);

      const agents = this.extractTopologyRows(agentsResult, 'data');
      for (const agent of agents) {
        this.indexAgentRegistryEntry(agent, tenantId);
      }

      const cameras = this.extractTopologyRows(camerasResult, 'items');
      for (const camera of cameras) {
        this.indexCameraRegistryEntry(camera, tenantId);
        if (seedIdentityFromCameraRows) {
          const agentId = this.toOptionalString(camera.agentId);
          if (agentId) {
            this.indexAgentRegistryEntry({ id: agentId, tenantId }, tenantId);
          }
          const zoneId = this.toOptionalString(camera.zoneId);
          if (zoneId) {
            this.indexZoneRegistryEntry({ id: zoneId, tenantId }, tenantId);
          }
        }
      }

      const zones = this.extractTopologyRows(zonesResult, 'data');
      for (const zone of zones) {
        this.indexZoneRegistryEntry(zone, tenantId);
      }
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to hydrate LNPR topology registry for tenant "${tenantId}": ${message}`,
      );
      return false;
    }
  }

  private extractTopologyRows(result: unknown, primaryKey: 'data' | 'items') {
    if (Array.isArray(result)) {
      return this.toRecordRows(result);
    }
    if (!result || typeof result !== 'object') {
      return [];
    }
    const record = result as Record<string, unknown>;
    const primary = record[primaryKey];
    if (Array.isArray(primary)) {
      return this.toRecordRows(primary);
    }
    const fallback = record[primaryKey === 'data' ? 'items' : 'data'];
    return Array.isArray(fallback) ? this.toRecordRows(fallback) : [];
  }

  private toRecordRows(rows: unknown[]) {
    return rows.filter(
      (row): row is Record<string, unknown> =>
        Boolean(row) && typeof row === 'object' && !Array.isArray(row),
    );
  }

  private indexAgentRegistryEntry(agent: Record<string, unknown>, fallbackTenantId = '') {
    const tenantId = this.resolveRegistryTenantId(agent, fallbackTenantId);
    if (!tenantId) {
      return;
    }
    if (typeof agent.id !== 'string' || !agent.id.trim()) {
      return;
    }
    const id = agent.id.trim();
    this.knownAgents.add(this.registryTenantKey(tenantId, id));
    const normalized = normalizeId(id);
    if (normalized) this.knownAgents.add(this.registryTenantKey(tenantId, normalized));
  }

  private indexZoneRegistryEntry(zone: Record<string, unknown>, fallbackTenantId = '') {
    const tenantId = this.resolveRegistryTenantId(zone, fallbackTenantId);
    if (!tenantId) {
      return;
    }
    if (typeof zone.id !== 'string' || !zone.id.trim()) {
      return;
    }
    const id = zone.id.trim();
    this.knownZones.add(this.registryTenantKey(tenantId, id));
    const normalized = normalizeId(id);
    if (normalized) this.knownZones.add(this.registryTenantKey(tenantId, normalized));
  }

  private indexCameraRegistryEntry(cam: Record<string, unknown>, fallbackTenantId = '') {
    const tenantId = this.resolveRegistryTenantId(cam, fallbackTenantId);
    if (!tenantId) {
      return;
    }
    const canonicalId = String(cam.id || cam.cameraId || '').trim();
    if (!canonicalId) {
      return;
    }
    const cameraName = String(cam.name || canonicalId).trim() || canonicalId;
    const flowRole =
      cam.lprFlowRole === 'entry' || cam.lprFlowRole === 'exit' ? cam.lprFlowRole : 'bidirectional';
    const siteId =
      typeof cam.siteId === 'string' && cam.siteId.trim()
        ? cam.siteId.trim()
        : typeof cam.site === 'string' && cam.site.trim()
          ? cam.site.trim()
          : '';
    const identities = [cam.id, cam.cameraId]
      .map((value) => (typeof value === 'string' ? value.trim() : ''))
      .filter(Boolean);

    for (const identity of identities) {
      this.indexCameraIdentity({ identity, tenantId, canonicalId, cameraName, flowRole, siteId });
      const normalized = normalizeId(identity);
      if (normalized) {
        this.indexCameraIdentity({
          identity: normalized,
          tenantId,
          canonicalId,
          cameraName,
          flowRole,
          siteId,
        });
      }
    }
  }

  private resolveRegistryTenantId(record: Record<string, unknown>, expectedTenantId = '') {
    const recordTenantId =
      typeof record.tenantId === 'string' && record.tenantId.trim() ? record.tenantId.trim() : '';
    const expected = expectedTenantId.trim();
    if (!recordTenantId) {
      return '';
    }
    if (expected && recordTenantId !== expected) {
      return '';
    }
    return recordTenantId;
  }

  private indexCameraIdentity(input: {
    identity: string;
    tenantId: string;
    canonicalId: string;
    cameraName: string;
    flowRole: LprFlowRole;
    siteId: string;
  }) {
    this.knownCameras.add(input.identity);
    const currentTenant = this.cameraTenants.get(input.identity);
    if (currentTenant && currentTenant !== input.tenantId) {
      this.cameraTenants.delete(input.identity);
      this.ambiguousCameraTenantKeys.add(input.identity);
    } else if (!this.ambiguousCameraTenantKeys.has(input.identity)) {
      this.cameraTenants.set(input.identity, input.tenantId);
    }

    let tenantMap = this.registryKeyToTenantCameraId.get(input.identity);
    if (!tenantMap) {
      tenantMap = new Map<string, string>();
      this.registryKeyToTenantCameraId.set(input.identity, tenantMap);
    }
    tenantMap.set(input.tenantId, input.canonicalId);

    let nameMap = this.registryKeyToCameraName.get(input.identity);
    if (!nameMap) {
      nameMap = new Map<string, string>();
      this.registryKeyToCameraName.set(input.identity, nameMap);
    }
    nameMap.set(input.tenantId, input.cameraName);

    let flowRoleMap = this.registryKeyToCameraFlowRole.get(input.identity);
    if (!flowRoleMap) {
      flowRoleMap = new Map<string, LprFlowRole>();
      this.registryKeyToCameraFlowRole.set(input.identity, flowRoleMap);
    }
    flowRoleMap.set(input.tenantId, input.flowRole);

    if (input.siteId) {
      let siteMap = this.registryKeyToCameraSiteId.get(input.identity);
      if (!siteMap) {
        siteMap = new Map<string, string>();
        this.registryKeyToCameraSiteId.set(input.identity, siteMap);
      }
      siteMap.set(input.tenantId, input.siteId);
    }
  }

  private resolveCanonicalCameraId(
    cameraId: string,
    compositeCameraId?: string,
    tenantId?: string,
  ): string | null {
    if (tenantId) {
      const preferredKeys = [compositeCameraId, cameraId].filter((value): value is string =>
        Boolean(value),
      );
      for (const key of preferredKeys) {
        const tenantMap = this.registryKeyToTenantCameraId.get(key);
        const canonicalId = tenantMap?.get(tenantId);
        if (canonicalId) {
          return canonicalId;
        }
      }
    }
    if (
      compositeCameraId &&
      this.knownCameras.has(compositeCameraId) &&
      !this.ambiguousCameraTenantKeys.has(compositeCameraId)
    ) {
      return compositeCameraId;
    }
    if (this.knownCameras.has(cameraId) && !this.ambiguousCameraTenantKeys.has(cameraId)) {
      return cameraId;
    }
    if (compositeCameraId && this.knownCameras.has(compositeCameraId)) {
      return compositeCameraId;
    }
    if (this.knownCameras.has(cameraId)) {
      return cameraId;
    }
    return null;
  }

  private resolveTenantIdForCamera(
    cameraId: string,
    compositeCameraId?: string,
    explicitTenantId?: string,
  ): string | null {
    const preferredKeys = [compositeCameraId, cameraId].filter((value): value is string =>
      Boolean(value),
    );
    if (explicitTenantId) {
      for (const key of preferredKeys) {
        const tenantMap = this.registryKeyToTenantCameraId.get(key);
        if (tenantMap?.has(explicitTenantId)) {
          return explicitTenantId;
        }
      }
      return null;
    }
    for (const key of preferredKeys) {
      if (this.ambiguousCameraTenantKeys.has(key)) {
        continue;
      }
      const tenantId = this.cameraTenants.get(key);
      if (tenantId) {
        return tenantId;
      }
    }
    return null;
  }
}

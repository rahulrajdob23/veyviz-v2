import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type {
  CameraOccupancy,
  CameraSample,
  MallOccupancySnapshot,
  ZoneBounds,
} from '@veyviz/shared';
import { resolveSecretEnvValue, resolveTenantWorkspaceName, timelineConfig } from '@veyviz/shared';
import { dashboardConfig } from '../config/dashboard.config';
import type { Model } from 'mongoose';
import Redis from 'ioredis';
import { readFileSync } from 'node:fs';
import { ReplaySubject } from 'rxjs';
import { CameraEntity } from '../models/camera.model';
import { ZoneEntity } from '../models/zone.model';
import { OccupancyEventEntity } from '../models/occupancy-event.model';
import { OccupancyCameraRollupEntity } from '../models/occupancy-camera-rollup.model';
import { RealtimeWsService } from '../ws/realtime-ws.service';
import { AgentEntity } from '../models/agent.model';
import { LiveStateEntity } from '../models/livestate.model';
import { isAlertsDomainEnabled } from '../domains/runtime-domain';
import {
  appendBucketedSample,
  bucketTimestamp,
  buildDashboardHistory,
} from './occupancy-history.util';

type CameraState = {
  cameraId: string;
  floorId: string;
  zoneId?: string;
  zoneName?: string;
  peopleCount: number;
  overcrowd?: boolean;
  series: CameraSample[];
  updatedAt: number;
};

type RegistryCamera = CameraEntity & { permitted?: boolean };

type TenantOccupancyState = {
  snapshot: MallOccupancySnapshot;
  snapshot$: ReplaySubject<MallOccupancySnapshot>;
  registryById: Map<string, RegistryCamera>;
  zonesById: Map<string, ZoneEntity>;
  agentCapacityById: Map<string, number>;
  cameraStates: Map<string, CameraState>;
  mallHistory: CameraSample[];
  floorHistory: Map<string, CameraSample[]>;
  zoneHistory: Map<string, CameraSample[]>;
  onlineCameraIds: Set<string>;
  registryKeyToId: Map<string, string>;
};

type PendingCameraState = {
  tenantId: string;
  cameraId: string;
  floorId: string;
  peopleCount: number;
  ts: number;
  zoneId?: string;
  zoneName?: string;
  overcrowd?: boolean;
};

type RollupWrite = PendingCameraState & {
  bucketTs: number;
};

type RollupHistoryEvent = {
  tenantId?: string;
  cameraId?: string;
  floorId: string;
  zoneId?: string | null;
  zoneName?: string;
  peopleCount: number;
  bucketTs: number;
  sampleTs?: number;
};

type RefreshOptions = {
  publish?: boolean;
};

type SnapshotRebuildTarget = {
  tenantId: string;
  eventTs: number;
};

type FlushCounters = {
  eventsReceived: number;
  sameCameraCoalesces: number;
  ignoredOlderUpdates: number;
};

const DEFAULT_OCCUPANCY_BOOTSTRAP_HISTORY_WINDOW_MS = 15 * 60 * 1000;

function readNonNegativeNumberEnv(name: string, fallback: number) {
  const parsed = Number(process.env[name] ?? fallback);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

const resolveTopologyRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['REDIS_URL_FILE'],
    valueKeys: ['REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  }) || 'redis://localhost:6379/0';

@Injectable()
export class OccupancyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OccupancyService.name);
  private readonly config = dashboardConfig;
  private redis: Redis | null = null;
  private running = false;
  private tenantStates = new Map<string, TenantOccupancyState>();
  private registryKeyToTenantCameraId = new Map<string, Map<string, string>>();
  private pendingCameraStates = new Map<string, PendingCameraState>();
  private pendingRawEvents: PendingCameraState[] = [];
  private pendingRawEventRetries: PendingCameraState[] = [];
  private pendingRollupRetries = new Map<string, RollupWrite>();
  private flushPromise: Promise<void> | null = null;
  private flushRequestedWhileRunning = false;
  private flushCounters: FlushCounters = {
    eventsReceived: 0,
    sameCameraCoalesces: 0,
    ignoredOlderUpdates: 0,
  };
  private agentInterval?: NodeJS.Timeout;
  private registryInterval?: NodeJS.Timeout;
  private zoneInterval?: NodeJS.Timeout;
  private liveStateInterval?: NodeJS.Timeout;
  private flushInterval?: NodeJS.Timeout;
  private readonly cameraOnlineThresholdMs = Number(
    process.env.CAMERA_ONLINE_THRESHOLD_MS ??
      process.env.CAMERA_STALE_MS ??
      process.env.CAMERA_STALE_TIMEOUT_MS ??
      60000,
  );
  private readonly countStreamRuntimeAsOnline =
    String(process.env.DASHBOARD_COUNT_STREAM_RUNTIME_AS_ONLINE ?? 'false').toLowerCase() ===
    'true';

  private readonly redisUrl = resolveTopologyRedisUrl();
  private readonly redisStreamKey = process.env.REDIS_STREAM_KEY ?? 'img:stream';
  private readonly persistRawEvents =
    String(process.env.OCCUPANCY_PERSIST_RAW_EVENTS ?? 'false').toLowerCase() === 'true';
  private readonly redisStreamMaxLen = Math.max(
    0,
    Number(process.env.REDIS_STREAM_MAXLEN ?? 20_000),
  );
  private readonly redisStreamTrimEvery = Math.max(
    1,
    Number(process.env.REDIS_STREAM_TRIM_EVERY ?? 250),
  );
  private readonly occupancyFlushIntervalMs = Math.max(
    50,
    Number(process.env.OCCUPANCY_FLUSH_INTERVAL_MS ?? 500),
  );
  private readonly occupancyRollupFlushBatchSize = Math.max(
    1,
    Number(process.env.OCCUPANCY_ROLLUP_FLUSH_BATCH_SIZE ?? 500),
  );
  private readonly occupancyMaxPendingCameras = Math.max(
    0,
    Number(process.env.OCCUPANCY_MAX_PENDING_CAMERAS ?? 5000),
  );
  private readonly occupancyOverwriteOlderPendingByTs =
    String(process.env.OCCUPANCY_OVERWRITE_OLDER_PENDING_BY_TS ?? 'true').toLowerCase() !== 'false';
  private readonly occupancyMetricsEnabled =
    String(process.env.OCCUPANCY_METRICS_ENABLED ?? 'false').toLowerCase() === 'true';
  private readonly occupancyBootstrapHistoryWindowMs = readNonNegativeNumberEnv(
    'OCCUPANCY_BOOTSTRAP_HISTORY_WINDOW_MS',
    DEFAULT_OCCUPANCY_BOOTSTRAP_HISTORY_WINDOW_MS,
  );
  private readonly cameraRollupBucketMs = timelineConfig.bucketMs.camera;
  private streamEntriesSinceTrim = 0;

  constructor(
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
    @InjectModel(OccupancyEventEntity.name)
    private readonly occupancyEventModel: Model<OccupancyEventEntity>,
    @InjectModel(OccupancyCameraRollupEntity.name)
    private readonly occupancyCameraRollupModel: Model<OccupancyCameraRollupEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(LiveStateEntity.name)
    private readonly liveStateModel: Model<LiveStateEntity>,
    private readonly realtimeWs: RealtimeWsService,
  ) {}

  async onModuleInit() {
    if (!isAlertsDomainEnabled('topology')) {
      this.logger.log('Occupancy runtime skipped for current service domain.');
      return;
    }
    await Promise.all([
      this.refreshAgents({ publish: false }),
      this.refreshRegistry({ publish: false }),
      this.refreshZones({ publish: false }),
      this.refreshLiveStates({ publish: false }),
    ]);
    await this.bootstrapHistory();
    if (!this.redisStreamKey) {
      this.logger.warn('REDIS_STREAM_KEY not configured. Occupancy updates disabled.');
      return;
    }
    try {
      this.redis = new Redis(this.redisUrl, { lazyConnect: true });
      await this.redis.connect();
      this.running = true;
      void this.consumeStream();
      this.flushInterval = setInterval(() => {
        void this.flushPendingStates('timer');
      }, this.occupancyFlushIntervalMs);
      this.agentInterval = setInterval(() => {
        this.refreshAgents().catch((error) => this.logger.error('Failed refreshing agents', error));
      }, 60_000);
      this.registryInterval = setInterval(() => {
        this.refreshRegistry().catch((error) =>
          this.logger.error('Failed refreshing camera registry', error),
        );
      }, 60_000);
      this.zoneInterval = setInterval(() => {
        this.refreshZones().catch((error) =>
          this.logger.error('Failed refreshing zone registry', error),
        );
      }, 60_000);
      this.liveStateInterval = setInterval(() => {
        this.refreshLiveStates().catch((error) =>
          this.logger.error('Failed refreshing live states', error),
        );
      }, 5000);
      this.logger.log(
        `Occupancy stream consumer connected to ${this.redisStreamKey} ` +
          `(flush every ${this.occupancyFlushIntervalMs}ms)`,
      );
    } catch (error) {
      this.logger.error('Failed to connect to Redis. Occupancy updates disabled.', error as Error);
    }
  }

  async onModuleDestroy() {
    this.running = false;
    if (this.flushInterval) clearInterval(this.flushInterval);
    if (this.agentInterval) clearInterval(this.agentInterval);
    if (this.registryInterval) clearInterval(this.registryInterval);
    if (this.zoneInterval) clearInterval(this.zoneInterval);
    if (this.liveStateInterval) clearInterval(this.liveStateInterval);
    await this.flushPendingStates('shutdown');
    await this.redis?.quit();
  }

  getSnapshot(tenantId: string): MallOccupancySnapshot {
    return this.getTenantState(tenantId).snapshot;
  }

  getSnapshotStream(tenantId: string) {
    return this.getTenantState(tenantId).snapshot$.asObservable();
  }

  private getTenantState(tenantId: string): TenantOccupancyState {
    const normalized = this.normalizeTenantId(tenantId);
    let state = this.tenantStates.get(normalized);
    if (!state) {
      const snapshot = this.createEmptySnapshot(normalized);
      const snapshot$ = new ReplaySubject<MallOccupancySnapshot>(1);
      snapshot$.next(snapshot);
      state = {
        snapshot,
        snapshot$,
        registryById: new Map<string, RegistryCamera>(),
        zonesById: new Map<string, ZoneEntity>(),
        agentCapacityById: new Map<string, number>(),
        cameraStates: new Map<string, CameraState>(),
        mallHistory: [],
        floorHistory: new Map<string, CameraSample[]>(),
        zoneHistory: new Map<string, CameraSample[]>(),
        onlineCameraIds: new Set<string>(),
        registryKeyToId: new Map<string, string>(),
      };
      this.tenantStates.set(normalized, state);
    }
    return state;
  }

  private normalizeTenantId(value?: string) {
    const normalized = this.maybeNormalizeTenantId(value);
    if (!normalized) {
      throw new BadRequestException('tenantId is required');
    }
    return normalized;
  }

  private maybeNormalizeTenantId(value?: string) {
    return value?.trim().toLowerCase() || '';
  }

  private async refreshRegistry(options: RefreshOptions = {}) {
    const cameras = (await this.cameraModel.find().lean().exec()) as RegistryCamera[];
    const grouped = new Map<string, RegistryCamera[]>();
    const nextRegistryKeyToTenantCameraId = new Map<string, Map<string, string>>();
    cameras.forEach((camera) => {
      const tenantId = this.maybeNormalizeTenantId(camera.tenantId);
      if (!tenantId) return;
      const list = grouped.get(tenantId) ?? [];
      list.push(camera);
      grouped.set(tenantId, list);
      if (!camera.id) {
        return;
      }
      const key = this.externalKey(camera.agentId, camera.cameraId);
      let tenantMap = nextRegistryKeyToTenantCameraId.get(key);
      if (!tenantMap) {
        tenantMap = new Map<string, string>();
        nextRegistryKeyToTenantCameraId.set(key, tenantMap);
      }
      tenantMap.set(tenantId, camera.id);
    });

    const targets: SnapshotRebuildTarget[] = [];
    const tenants = new Set<string>([...this.tenantStates.keys(), ...grouped.keys()]);
    for (const tenantId of tenants) {
      const state = this.getTenantState(tenantId);
      const nextRegistry = new Map<string, RegistryCamera>();
      const nextKeyMap = new Map<string, string>();
      for (const camera of grouped.get(tenantId) ?? []) {
        if (!camera.id) {
          continue;
        }
        nextRegistry.set(camera.id, camera);
        nextKeyMap.set(this.externalKey(camera.agentId, camera.cameraId), camera.id);
      }

      const registryChanged =
        !this.mapEquals(state.registryById, nextRegistry, (left, right) =>
          this.registryCameraEquals(left, right),
        ) || !this.stringMapEquals(state.registryKeyToId, nextKeyMap);
      if (!registryChanged) {
        continue;
      }

      state.registryById = nextRegistry;
      state.registryKeyToId = nextKeyMap;
      for (const cameraId of Array.from(state.cameraStates.keys())) {
        if (!nextRegistry.has(cameraId)) {
          state.cameraStates.delete(cameraId);
        }
      }
      state.onlineCameraIds = new Set(
        Array.from(state.onlineCameraIds).filter((cameraId) => nextRegistry.has(cameraId)),
      );
      targets.push({ tenantId, eventTs: state.snapshot.ts });
    }

    this.registryKeyToTenantCameraId = nextRegistryKeyToTenantCameraId;
    if (targets.length > 0) {
      this.rebuildTenantSnapshots(targets, {
        publish: options.publish !== false,
        appendHistory: false,
      });
    }
  }

  private async refreshZones(options: RefreshOptions = {}) {
    const zones = await this.zoneModel.find().lean().exec();
    const grouped = new Map<string, Map<string, ZoneEntity>>();
    zones.forEach((zone) => {
      const tenantId = this.maybeNormalizeTenantId(zone.tenantId);
      if (!tenantId) return;
      const map = grouped.get(tenantId) ?? new Map<string, ZoneEntity>();
      map.set(zone.id, zone);
      grouped.set(tenantId, map);
    });

    const targets: SnapshotRebuildTarget[] = [];
    const tenants = new Set<string>([...this.tenantStates.keys(), ...grouped.keys()]);
    for (const tenantId of tenants) {
      const state = this.getTenantState(tenantId);
      const nextZones = grouped.get(tenantId) ?? new Map<string, ZoneEntity>();
      if (
        this.mapEquals(state.zonesById, nextZones, (left, right) => this.zoneEquals(left, right))
      ) {
        continue;
      }
      state.zonesById = new Map(nextZones);
      targets.push({ tenantId, eventTs: state.snapshot.ts });
    }

    if (targets.length > 0) {
      this.rebuildTenantSnapshots(targets, {
        publish: options.publish !== false,
        appendHistory: false,
      });
    }
  }

  private async refreshLiveStates(options: RefreshOptions = {}) {
    const now = Date.now();
    const states = await this.liveStateModel.find().lean().exec();
    const grouped = new Map<string, Set<string>>();
    const addOnlineCamera = (tenantId: string, cameraId: string) => {
      const normalizedTenantId = this.maybeNormalizeTenantId(tenantId);
      if (!normalizedTenantId) return;
      const resolvedCameraId = this.toOptionalString(cameraId);
      if (!resolvedCameraId) {
        return;
      }
      const cameraIds = grouped.get(normalizedTenantId) ?? new Set<string>();
      cameraIds.add(resolvedCameraId);
      grouped.set(normalizedTenantId, cameraIds);
    };

    states.forEach((state) => {
      const updatedAt = typeof state.updatedAt === 'number' ? state.updatedAt : 0;
      if (!updatedAt) return;
      if (now - updatedAt > this.cameraOnlineThresholdMs) return;
      if (state.status === 'offline') return;
      if (!state.cameraId) return;
      addOnlineCamera(state.tenantId, state.cameraId);
    });

    for (const [tenantId, tenantState] of this.tenantStates) {
      tenantState.registryById.forEach((camera) => {
        if (this.countStreamRuntimeAsOnline && this.hasActiveStreamRuntime(camera)) {
          addOnlineCamera(tenantId, camera.id);
        }
      });
    }

    const targets: SnapshotRebuildTarget[] = [];
    const tenants = new Set<string>([...this.tenantStates.keys(), ...grouped.keys()]);
    for (const tenantId of tenants) {
      const state = this.getTenantState(tenantId);
      const nextOnlineCameraIds = grouped.get(tenantId) ?? new Set<string>();
      if (this.stringSetEquals(state.onlineCameraIds, nextOnlineCameraIds)) {
        continue;
      }
      state.onlineCameraIds = new Set(nextOnlineCameraIds);
      targets.push({ tenantId, eventTs: state.snapshot.ts });
    }

    if (targets.length > 0) {
      this.rebuildTenantSnapshots(targets, {
        publish: options.publish !== false,
        appendHistory: false,
      });
    }
  }

  private async refreshAgents(options: RefreshOptions = {}) {
    const agents = await this.agentModel.find().lean().exec();
    const grouped = new Map<string, Map<string, number>>();
    agents.forEach((agent) => {
      if (!agent.id) return;
      if (agent.capacity === undefined || agent.capacity === null) return;
      const numeric = Number(agent.capacity);
      if (!Number.isFinite(numeric) || numeric < 0) return;
      const tenantId = this.maybeNormalizeTenantId(agent.tenantId);
      if (!tenantId) return;
      const map = grouped.get(tenantId) ?? new Map<string, number>();
      map.set(agent.id, numeric);
      grouped.set(tenantId, map);
    });

    const targets: SnapshotRebuildTarget[] = [];
    const tenants = new Set<string>([...this.tenantStates.keys(), ...grouped.keys()]);
    for (const tenantId of tenants) {
      const state = this.getTenantState(tenantId);
      const nextCapacities = grouped.get(tenantId) ?? new Map<string, number>();
      if (this.numberMapEquals(state.agentCapacityById, nextCapacities)) {
        continue;
      }
      state.agentCapacityById = new Map(nextCapacities);
      targets.push({ tenantId, eventTs: state.snapshot.ts });
    }

    if (targets.length > 0) {
      this.rebuildTenantSnapshots(targets, {
        publish: options.publish !== false,
        appendHistory: false,
      });
    }
  }

  private async bootstrapHistory() {
    const maxTimelineWindow = Math.max(
      timelineConfig.mallWindowMs,
      timelineConfig.floorWindowMs,
      timelineConfig.zoneWindowMs,
      timelineConfig.cameraWindowMs,
    );
    const bootstrapWindowMs = Math.min(maxTimelineWindow, this.occupancyBootstrapHistoryWindowMs);
    const cutoff = Date.now() - bootstrapWindowMs;
    try {
      const events = (await this.occupancyCameraRollupModel
        .find({
          bucketMs: this.cameraRollupBucketMs,
          bucketTs: { $gte: cutoff },
        })
        .sort({ bucketTs: 1, sampleTs: 1 })
        .lean()
        .exec()) as RollupHistoryEvent[];

      for (const state of this.tenantStates.values()) {
        state.cameraStates.clear();
        state.mallHistory = [];
        state.floorHistory.clear();
        state.zoneHistory.clear();
      }

      const eventsByTenant = new Map<
        string,
        Array<{
          cameraId: string;
          floorId: string;
          zoneId?: string | null;
          peopleCount: number;
          ts: number;
        }>
      >();
      const latestByTenantCamera = new Map<string, Map<string, RollupHistoryEvent>>();

      for (const event of events) {
        const tenantId =
          typeof event?.tenantId === 'string' && event.tenantId.trim()
            ? this.maybeNormalizeTenantId(event.tenantId)
            : '';
        if (!tenantId || !event?.cameraId) {
          continue;
        }
        const ts = event.sampleTs ?? event.bucketTs;
        const tenantEvents = eventsByTenant.get(tenantId) ?? [];
        tenantEvents.push({
          cameraId: event.cameraId,
          floorId: event.floorId,
          zoneId: event.zoneId,
          peopleCount: event.peopleCount,
          ts,
        });
        eventsByTenant.set(tenantId, tenantEvents);
        const latestForTenant =
          latestByTenantCamera.get(tenantId) ?? new Map<string, RollupHistoryEvent>();
        latestForTenant.set(event.cameraId, event);
        latestByTenantCamera.set(tenantId, latestForTenant);
      }

      for (const [tenantId, tenantEvents] of eventsByTenant) {
        const history = buildDashboardHistory(tenantEvents);
        const state = this.getTenantState(tenantId);
        state.mallHistory = history.mall;
        state.floorHistory = new Map(Object.entries(history.floors));
        state.zoneHistory = new Map(Object.entries(history.zones));
        const latestForTenant = latestByTenantCamera.get(tenantId) ?? new Map();
        for (const [cameraId, event] of latestForTenant.entries()) {
          const registryCamera = state.registryById.get(cameraId);
          const zoneId = this.resolveZoneId(event.zoneId, registryCamera?.zoneId, state);
          const zoneName = this.resolveZoneName({
            zoneId,
            zoneName: event.zoneName,
            registryCamera,
            fallbackName: registryCamera?.name ?? cameraId,
          });
          state.cameraStates.set(cameraId, {
            cameraId,
            floorId: registryCamera?.agentId ?? event.floorId,
            zoneId,
            zoneName,
            peopleCount: this.normalizePeopleCount(event.peopleCount),
            overcrowd: undefined,
            series: [...(history.cameras[this.normalize(cameraId)] ?? [])],
            updatedAt: event.sampleTs ?? event.bucketTs,
          });
        }
      }

      this.rebuildTenantSnapshots(
        Array.from(this.tenantStates.keys()).map((tenantId) => ({
          tenantId,
          eventTs: this.getTenantState(tenantId).snapshot.ts,
        })),
        { publish: false, appendHistory: false },
      );
      this.logger.log(
        `Preloaded ${events.length} occupancy camera rollups from Mongo history ` +
          `(window=${bootstrapWindowMs}ms)`,
      );
    } catch (error) {
      this.logger.error('Failed to preload occupancy history', error as Error);
    }
  }

  private async consumeStream() {
    if (!this.redis) return;
    let lastId = '$';
    while (this.running && this.redis) {
      try {
        const response = await this.redis.xread(
          'BLOCK',
          5000,
          'STREAMS',
          this.redisStreamKey,
          lastId,
        );
        if (!response) {
          continue;
        }
        const [, entries] = response[0];
        for (const [id, fields] of entries) {
          lastId = id;
          this.handleStreamEntry(fields);
          await this.trimStreamIfNeeded();
        }
      } catch (error) {
        this.logger.error('Redis stream read failed', error as Error);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  private handleStreamEntry(fields: Array<string>) {
    const payload: Record<string, Buffer> = {};
    for (let i = 0; i < fields.length; i += 2) {
      payload[fields[i]] = Buffer.isBuffer(fields[i + 1])
        ? (fields[i + 1] as unknown as Buffer)
        : Buffer.from(String(fields[i + 1] ?? ''));
    }
    const metaRaw = payload.meta?.toString('utf-8');
    if (!metaRaw) return;
    let meta: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(metaRaw);
      meta =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
    } catch (error) {
      this.logger.warn(`Invalid meta payload: ${(error as Error).message}`);
      return;
    }
    if (meta.kind && meta.kind !== 'occupancy') {
      return;
    }

    const explicitTenantId =
      typeof meta.tenant_id === 'string' && meta.tenant_id.trim()
        ? this.maybeNormalizeTenantId(meta.tenant_id)
        : typeof meta.tenantId === 'string' && meta.tenantId.trim()
          ? this.maybeNormalizeTenantId(meta.tenantId)
          : '';
    const agentId = this.normalize(
      this.toOptionalString(meta.agent_id ?? meta.agentId ?? meta.cam_source),
    );
    // Canonical external field is camera_id. Legacy aliases remain accepted
    // for backward compatibility with existing occupancy and analytics producers.
    const externalCameraId = this.normalize(
      this.toOptionalString(meta.camera_id ?? meta.cameraId ?? meta.cam_index ?? meta.cam_id),
    );
    if (!agentId || !externalCameraId) return;
    const key = this.externalKey(agentId, externalCameraId);
    const tenantMap = this.registryKeyToTenantCameraId.get(key);
    if (!tenantMap || !tenantMap.size) {
      this.logger.debug(`Skipping unregistered camera ${agentId}/${externalCameraId}`);
      return;
    }
    if (!explicitTenantId) {
      this.logger.warn(
        `Skipping occupancy event without tenant for camera ${agentId}/${externalCameraId}`,
      );
      return;
    }
    const resolvedTenantId = explicitTenantId;
    const cameraId = tenantMap.get(resolvedTenantId);
    if (!cameraId) {
      this.logger.debug(
        `Skipping unresolved camera ${agentId}/${externalCameraId} for tenant ${resolvedTenantId}`,
      );
      return;
    }

    const tenantState = this.getTenantState(resolvedTenantId);
    const registryCamera = tenantState.registryById.get(cameraId);
    if (!registryCamera || registryCamera.permitted === false) {
      return;
    }
    if (!registryCamera.tenantId) {
      return;
    }

    const peopleCount = Number(meta.people_count ?? 0);
    if (!Number.isFinite(peopleCount)) {
      return;
    }
    const eventTs =
      Number(meta.video_ts_ms ?? meta.ts) ||
      (typeof meta.wall_ts === 'string' ? Date.parse(meta.wall_ts) : Date.now());
    if (!Number.isFinite(eventTs) || eventTs <= 0) {
      return;
    }

    const resolvedZoneId = this.resolveZoneId(meta.zone_id, registryCamera.zoneId, tenantState);
    const pendingState: PendingCameraState = {
      tenantId: resolvedTenantId,
      cameraId,
      floorId: registryCamera.agentId,
      peopleCount: this.normalizePeopleCount(peopleCount),
      ts: eventTs,
      zoneId: resolvedZoneId,
      zoneName: this.resolveZoneName({
        zoneId: resolvedZoneId,
        zoneName: this.toOptionalString(meta.zones_now),
        registryCamera,
        fallbackName: registryCamera.name,
      }),
      overcrowd: Boolean(meta.overcrowd),
    };

    this.recordPendingCameraState(pendingState);
    if (this.persistRawEvents) {
      this.pendingRawEvents.push({ ...pendingState });
    }
  }

  private async flushPendingStates(reason: string) {
    if (this.flushPromise) {
      this.flushRequestedWhileRunning = true;
      return this.flushPromise;
    }

    this.flushPromise = (async () => {
      let nextReason = reason;
      do {
        this.flushRequestedWhileRunning = false;
        await this.runFlush(nextReason);
        nextReason = 'follow-up';
      } while (this.flushRequestedWhileRunning);
    })().finally(() => {
      this.flushPromise = null;
    });

    return this.flushPromise;
  }

  private async runFlush(reason: string) {
    const pendingSize = this.pendingCameraStates.size;
    const pendingRawSize = this.pendingRawEvents.length;
    const retryRollupSize = this.pendingRollupRetries.size;
    const retryRawSize = this.pendingRawEventRetries.length;
    if (pendingSize === 0 && pendingRawSize === 0 && retryRollupSize === 0 && retryRawSize === 0) {
      return;
    }

    const flushStartedAt = Date.now();
    const counters = this.flushCounters;
    this.flushCounters = {
      eventsReceived: 0,
      sameCameraCoalesces: 0,
      ignoredOlderUpdates: 0,
    };

    const liveBatch = Array.from(this.pendingCameraStates.values());
    this.pendingCameraStates.clear();
    const rawBatch = this.persistRawEvents
      ? [...this.pendingRawEventRetries, ...this.pendingRawEvents]
      : [];
    this.pendingRawEventRetries = [];
    this.pendingRawEvents = [];
    const retryRollups = Array.from(this.pendingRollupRetries.values());
    this.pendingRollupRetries.clear();

    const changedTenantTs = new Map<string, number>();
    const appliedStates: PendingCameraState[] = [];
    let ignoredOlderDuringApply = 0;

    for (const sample of liveBatch) {
      const result = this.applyPendingCameraState(sample);
      if (result === 'ignored-older') {
        ignoredOlderDuringApply += 1;
        continue;
      }
      appliedStates.push(sample);
      changedTenantTs.set(
        sample.tenantId,
        Math.max(changedTenantTs.get(sample.tenantId) ?? 0, sample.ts),
      );
    }

    let mongoBulkWriteDurationMs = 0;
    let ignoredOlderDuringMongo = 0;
    const rollupWrites = this.mergeRollupWrites([
      ...retryRollups,
      ...appliedStates.map((sample) => this.toRollupWrite(sample)),
    ]);
    if (rollupWrites.length > 0) {
      try {
        const result = await this.flushRollupWrites(rollupWrites);
        mongoBulkWriteDurationMs += result.durationMs;
        ignoredOlderDuringMongo += result.ignoredOlderUpdates;
        if (result.failed.length > 0) {
          this.requeueRollupWrites(result.failed);
          this.logger.warn(
            `Requeued ${result.failed.length} occupancy rollup writes after bulkWrite failure.`,
          );
        }
      } catch (error) {
        this.requeueRollupWrites(rollupWrites);
        this.logger.warn(
          `Failed to flush occupancy rollups. Requeued ${rollupWrites.length} writes.`,
          error as Error,
        );
      }
    }

    if (this.persistRawEvents && rawBatch.length > 0) {
      try {
        const failed = await this.flushRawEvents(rawBatch);
        if (failed.length > 0) {
          this.pendingRawEventRetries.unshift(...failed);
          this.logger.warn(
            `Requeued ${failed.length} raw occupancy events after insertMany failure.`,
          );
        }
      } catch (error) {
        this.pendingRawEventRetries.unshift(...rawBatch);
        this.logger.warn(
          `Failed to flush raw occupancy events. Requeued ${rawBatch.length} events.`,
          error as Error,
        );
      }
    }

    const websocketPublishCount = this.rebuildTenantSnapshots(
      Array.from(changedTenantTs.entries()).map(([tenantId, eventTs]) => ({
        tenantId,
        eventTs,
      })),
      { publish: true, appendHistory: true },
    );

    const flushDurationMs = Date.now() - flushStartedAt;
    const ignoredOlderUpdates =
      counters.ignoredOlderUpdates + ignoredOlderDuringApply + ignoredOlderDuringMongo;
    const pendingSizeAfterFlush =
      this.pendingCameraStates.size +
      this.pendingRollupRetries.size +
      this.pendingRawEventRetries.length;

    if (this.occupancyMetricsEnabled) {
      this.logger.log(
        `Occupancy flush ${JSON.stringify({
          reason,
          eventsReceived: counters.eventsReceived,
          distinctCamerasFlushed: appliedStates.length,
          sameCameraCoalesces: counters.sameCameraCoalesces,
          flushDurationMs,
          mongoBulkWriteDurationMs,
          websocketPublishCount,
          pendingSize,
          ignoredOlderUpdates,
          pendingSizeAfterFlush,
          rollupRetrySize: this.pendingRollupRetries.size,
          rawRetrySize: this.pendingRawEventRetries.length,
        })}`,
      );
    }
  }

  private recordPendingCameraState(sample: PendingCameraState) {
    this.flushCounters.eventsReceived += 1;
    const key = this.pendingCameraKey(sample.tenantId, sample.cameraId);
    const existing = this.pendingCameraStates.get(key);
    const isNewKey = !existing;

    if (existing) {
      if (sample.ts < existing.ts) {
        this.flushCounters.ignoredOlderUpdates += 1;
        return;
      }

      if (sample.ts > existing.ts && !this.occupancyOverwriteOlderPendingByTs) {
        return;
      }

      // Equal timestamps are last-write-wins so repeated producers remain deterministic.
      this.flushCounters.sameCameraCoalesces += 1;
    }

    this.pendingCameraStates.set(key, sample);

    if (
      isNewKey &&
      this.occupancyMaxPendingCameras > 0 &&
      this.pendingCameraStates.size >= this.occupancyMaxPendingCameras
    ) {
      this.logger.warn(
        `Occupancy pending camera threshold reached ` +
          `(${this.pendingCameraStates.size}/${this.occupancyMaxPendingCameras}); ` +
          `triggering immediate flush.`,
      );
      void this.flushPendingStates('max-pending');
    }
  }

  private applyPendingCameraState(sample: PendingCameraState): 'applied' | 'ignored-older' {
    const tenantState = this.getTenantState(sample.tenantId);
    const existing = tenantState.cameraStates.get(sample.cameraId);
    if (existing && sample.ts < existing.updatedAt) {
      return 'ignored-older';
    }

    const registryCamera = tenantState.registryById.get(sample.cameraId);
    const floorId = registryCamera?.agentId ?? sample.floorId;
    const zoneId = this.resolveZoneId(sample.zoneId, registryCamera?.zoneId, tenantState);
    const zoneName = this.resolveZoneName({
      zoneId,
      zoneName: sample.zoneName,
      registryCamera,
      fallbackName: registryCamera?.name ?? sample.cameraId,
    });
    const cameraState =
      existing ??
      ({
        cameraId: sample.cameraId,
        floorId,
        zoneId,
        zoneName,
        peopleCount: 0,
        series: [],
        updatedAt: sample.ts,
      } as CameraState);

    cameraState.floorId = floorId;
    cameraState.zoneId = zoneId;
    cameraState.zoneName = zoneName;
    cameraState.peopleCount = this.normalizePeopleCount(sample.peopleCount);
    cameraState.overcrowd = Boolean(sample.overcrowd);
    cameraState.updatedAt = sample.ts;
    if (!cameraState.series) {
      cameraState.series = [];
    }
    appendBucketedSample(
      cameraState.series,
      sample.ts,
      cameraState.peopleCount,
      timelineConfig.cameraWindowMs,
      timelineConfig.bucketMs.camera,
    );
    tenantState.cameraStates.set(sample.cameraId, cameraState);
    return 'applied';
  }

  private rebuildTenantSnapshots(
    targets: SnapshotRebuildTarget[],
    options: { publish?: boolean; appendHistory?: boolean } = {},
  ) {
    let publishCount = 0;
    for (const target of targets) {
      this.rebuildSnapshot(target.tenantId, target.eventTs, options);
      if (options.publish !== false) {
        publishCount += 1;
      }
    }
    return publishCount;
  }

  private rebuildSnapshot(
    tenantId: string,
    eventTs: number,
    options: { publish?: boolean; appendHistory?: boolean } = {},
  ) {
    const tenantState = this.getTenantState(tenantId);
    const snapshotTs =
      Number.isFinite(eventTs) && eventTs > 0 ? eventTs : tenantState.snapshot.ts || Date.now();
    const floorMap = new Map<
      string,
      {
        floorId: string;
        name: string;
        capacity: number;
        camerasLive: number;
        camerasTotal: number;
        peopleCount: number;
        zones: Map<
          string,
          {
            zoneId: string;
            floorId: string;
            name: string;
            bounds?: ZoneBounds;
            peopleCount: number;
            cameras: CameraOccupancy[];
            series: CameraSample[];
          }
        >;
      }
    >();

    const ensureFloor = (floorId: string, name?: string) => {
      const normalized = floorId || 'unassigned';
      if (!floorMap.has(normalized)) {
        const configFloor = this.config.floors.find(
          (floor) => this.normalize(floor.id) === this.normalize(floorId),
        );
        const agentCapacity = tenantState.agentCapacityById.get(normalized);
        floorMap.set(normalized, {
          floorId: normalized,
          name: configFloor?.name ?? name ?? normalized,
          capacity:
            agentCapacity !== undefined && agentCapacity > 0
              ? agentCapacity
              : (configFloor?.capacity ?? 0),
          camerasLive: 0,
          camerasTotal: 0,
          peopleCount: 0,
          zones: new Map(),
        });
      }
      return floorMap.get(normalized)!;
    };

    tenantState.registryById.forEach((camera) => {
      const floor = ensureFloor(camera.agentId, camera.floorLabel ?? camera.agentId);
      floor.camerasTotal += 1;
      if (tenantState.onlineCameraIds.has(camera.id)) {
        floor.camerasLive += 1;
      }
    });

    tenantState.cameraStates.forEach((cameraState, cameraId) => {
      const registryCamera = tenantState.registryById.get(cameraId);
      const floorId = registryCamera?.agentId ?? cameraState.floorId;
      const floor = ensureFloor(floorId, registryCamera?.floorLabel ?? floorId);
      floor.peopleCount += cameraState.peopleCount;
      const zoneKey = cameraState.zoneId ?? 'unassigned';
      if (!floor.zones.has(zoneKey)) {
        const zoneMeta = cameraState.zoneId
          ? tenantState.zonesById.get(cameraState.zoneId)
          : undefined;
        floor.zones.set(zoneKey, {
          zoneId: zoneKey,
          floorId: floor.floorId,
          name: zoneMeta?.name ?? cameraState.zoneName ?? zoneKey,
          bounds: zoneMeta?.bounds,
          peopleCount: 0,
          cameras: [],
          series: [],
        });
      }
      const zone = floor.zones.get(zoneKey)!;
      zone.peopleCount += cameraState.peopleCount;
      zone.cameras.push({
        cameraId,
        agentId: floorId,
        floorId,
        zoneId: cameraState.zoneId,
        name: registryCamera?.name ?? cameraId,
        peopleCount: cameraState.peopleCount,
        overcrowd: cameraState.overcrowd,
        series: cameraState.series,
      });
    });

    floorMap.forEach((floor) => {
      floor.camerasLive = Math.min(floor.camerasLive, floor.camerasTotal);
    });

    const floors = Array.from(floorMap.values()).map((floor) => ({
      floorId: floor.floorId,
      name: floor.name,
      capacity: floor.capacity,
      peopleCount: floor.peopleCount,
      camerasLive: floor.camerasLive,
      camerasTotal: floor.camerasTotal,
      zones: Array.from(floor.zones.values()),
      series: tenantState.floorHistory.get(this.normalize(floor.floorId)) ?? [],
    }));

    if (options.appendHistory) {
      floors.forEach((floor) => {
        appendBucketedSample(
          this.getHistory(tenantState.floorHistory, this.normalize(floor.floorId)),
          snapshotTs,
          floor.peopleCount,
          timelineConfig.floorWindowMs,
          timelineConfig.bucketMs.floor,
        );
        floor.zones.forEach((zone) => {
          appendBucketedSample(
            this.getHistory(tenantState.zoneHistory, zone.zoneId),
            snapshotTs,
            zone.peopleCount,
            timelineConfig.zoneWindowMs,
            timelineConfig.bucketMs.zone,
          );
          zone.series = tenantState.zoneHistory.get(zone.zoneId) ?? [];
        });
      });
    } else {
      floors.forEach((floor) => {
        floor.zones.forEach((zone) => {
          zone.series = tenantState.zoneHistory.get(zone.zoneId) ?? [];
        });
      });
    }

    const mallPeople = floors.reduce((acc, floor) => acc + floor.peopleCount, 0);
    if (options.appendHistory) {
      appendBucketedSample(
        tenantState.mallHistory,
        snapshotTs,
        mallPeople,
        timelineConfig.mallWindowMs,
        timelineConfig.bucketMs.mall,
      );
    }

    const staticCapacity = floors.reduce((sum, floor) => sum + (floor.capacity || 0), 0);
    const mallCapacity =
      staticCapacity > 0
        ? staticCapacity
        : this.config.mallCapacity && this.config.mallCapacity > 0
          ? this.config.mallCapacity
          : 0;
    const workspaceName = this.resolveWorkspaceName(tenantId);
    tenantState.snapshot = {
      ts: snapshotTs,
      workspaceName,
      mallName: workspaceName,
      mallCapacity,
      peopleCount: mallPeople,
      camerasOnline: Array.from(tenantState.onlineCameraIds).filter((id) =>
        tenantState.registryById.has(id),
      ).length,
      camerasTotal: tenantState.registryById.size,
      floors,
      hourSeries: tenantState.mallHistory,
    };
    tenantState.snapshot$.next(tenantState.snapshot);
    if (options.publish !== false) {
      this.publishSnapshot(tenantId);
    }
  }

  private publishSnapshot(tenantId: string) {
    const tenantState = this.getTenantState(tenantId);
    this.realtimeWs.broadcast({ kind: 'occupancy', snapshot: tenantState.snapshot }, tenantId);
  }

  private createEmptySnapshot(tenantId: string): MallOccupancySnapshot {
    const workspaceName = this.resolveWorkspaceName(tenantId);
    return {
      ts: Date.now(),
      workspaceName,
      mallName: workspaceName,
      mallCapacity: this.config.mallCapacity,
      peopleCount: 0,
      camerasOnline: 0,
      camerasTotal: 0,
      floors: this.config.floors.map((floor) => ({
        floorId: floor.id,
        name: floor.name,
        capacity: floor.capacity,
        peopleCount: 0,
        camerasLive: 0,
        camerasTotal: 0,
        zones: [],
        series: [],
      })),
      hourSeries: [],
    };
  }

  private resolveWorkspaceName(tenantId: string) {
    return resolveTenantWorkspaceName(
      tenantId,
      process.env.TENANT_WORKSPACE_CATALOG_JSON,
      this.config.mallName,
    );
  }

  private externalKey(agentId?: string, camIndex?: string) {
    return `${this.normalize(agentId)}::${this.normalize(camIndex)}`;
  }

  private pendingCameraKey(tenantId: string, cameraId: string) {
    return `${this.normalizeTenantId(tenantId)}::${this.normalize(cameraId)}`;
  }

  private rollupRetryKey(entry: RollupWrite) {
    return `${this.pendingCameraKey(entry.tenantId, entry.cameraId)}::${entry.bucketTs}`;
  }

  private normalize(value?: string | null) {
    return value?.trim().toLowerCase() ?? '';
  }

  private normalizePeopleCount(value: number) {
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  private toOptionalString(value: unknown): string | undefined {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      const normalized = String(value).trim();
      return normalized.length > 0 ? normalized : undefined;
    }
    return undefined;
  }

  private resolveZoneId(
    zoneId?: unknown,
    fallbackZoneId?: string | null,
    tenantState?: TenantOccupancyState,
  ) {
    const fallback = this.normalize(this.toOptionalString(fallbackZoneId ?? undefined));
    const candidate = this.normalize(this.toOptionalString(zoneId));
    if (!candidate) {
      return fallback || undefined;
    }
    if (!tenantState || !tenantState.zonesById.size || tenantState.zonesById.has(candidate)) {
      return candidate;
    }
    return fallback || candidate;
  }

  private resolveZoneName(params: {
    zoneId?: string;
    zoneName?: string | null;
    registryCamera?: RegistryCamera;
    fallbackName: string;
  }) {
    const explicit = this.toOptionalString(params.zoneName ?? undefined);
    if (explicit) {
      return explicit;
    }
    return (
      this.toOptionalString(params.registryCamera?.zoneLabel) ??
      this.toOptionalString(params.registryCamera?.zoneId) ??
      params.zoneId ??
      params.fallbackName
    );
  }

  private getHistory(map: Map<string, CameraSample[]>, key: string) {
    let history = map.get(key);
    if (!history) {
      history = [];
      map.set(key, history);
    }
    return history;
  }

  private toRollupWrite(sample: PendingCameraState): RollupWrite {
    return {
      ...sample,
      bucketTs: bucketTimestamp(sample.ts, this.cameraRollupBucketMs),
    };
  }

  private mergeRollupWrites(entries: RollupWrite[]) {
    const merged = new Map<string, RollupWrite>();
    for (const entry of entries) {
      const key = this.rollupRetryKey(entry);
      const existing = merged.get(key);
      if (!existing || entry.ts >= existing.ts) {
        merged.set(key, entry);
      }
    }
    return Array.from(merged.values());
  }

  private requeueRollupWrites(entries: RollupWrite[]) {
    for (const entry of entries) {
      const key = this.rollupRetryKey(entry);
      const existing = this.pendingRollupRetries.get(key);
      if (!existing || entry.ts >= existing.ts) {
        this.pendingRollupRetries.set(key, entry);
      }
    }
  }

  private async flushRollupWrites(entries: RollupWrite[]) {
    let durationMs = 0;
    let ignoredOlderUpdates = 0;
    const failed: RollupWrite[] = [];

    for (const chunk of this.chunk(entries, this.occupancyRollupFlushBatchSize)) {
      const startedAt = Date.now();
      try {
        await this.occupancyCameraRollupModel.bulkWrite(
          chunk.map((entry) => ({
            updateOne: {
              filter: {
                tenantId: entry.tenantId,
                cameraId: entry.cameraId,
                bucketMs: this.cameraRollupBucketMs,
                bucketTs: entry.bucketTs,
                $or: [{ sampleTs: { $exists: false } }, { sampleTs: { $lte: entry.ts } }],
              },
              update: {
                $set: {
                  floorId: entry.floorId,
                  zoneId: entry.zoneId,
                  zoneName: entry.zoneName,
                  peopleCount: entry.peopleCount,
                  sampleTs: entry.ts,
                  tsDate: new Date(entry.bucketTs),
                },
                $setOnInsert: {
                  tenantId: entry.tenantId,
                  cameraId: entry.cameraId,
                  bucketMs: this.cameraRollupBucketMs,
                  bucketTs: entry.bucketTs,
                },
              },
              upsert: true,
            },
          })),
          { ordered: false },
        );
      } catch (error) {
        const writeErrors = this.extractWriteErrors(error);
        if (writeErrors.length === 0) {
          failed.push(...chunk);
          this.logger.warn(
            `Failed to persist occupancy camera rollup batch of ${chunk.length}.`,
            error as Error,
          );
          durationMs += Date.now() - startedAt;
          continue;
        }

        let unknownFatalError = false;
        const failedIndexes = new Set<number>();
        for (const writeError of writeErrors) {
          const code = Number((writeError as { code?: unknown }).code ?? Number.NaN);
          if (code === 11000) {
            ignoredOlderUpdates += 1;
            continue;
          }
          const index = Number((writeError as { index?: unknown }).index ?? Number.NaN);
          if (!Number.isInteger(index) || index < 0 || index >= chunk.length) {
            unknownFatalError = true;
            continue;
          }
          failedIndexes.add(index);
        }

        if (unknownFatalError) {
          failed.push(...chunk);
        } else if (failedIndexes.size > 0) {
          failed.push(...chunk.filter((_, index) => failedIndexes.has(index)));
        }

        if (unknownFatalError || failedIndexes.size > 0) {
          this.logger.warn(
            `Partial occupancy rollup bulkWrite failure ` +
              `(failed=${unknownFatalError ? chunk.length : failedIndexes.size}, chunk=${chunk.length}).`,
            error as Error,
          );
        }
      } finally {
        durationMs += Date.now() - startedAt;
      }
    }

    return { durationMs, ignoredOlderUpdates, failed };
  }

  private async flushRawEvents(entries: PendingCameraState[]) {
    const failed: PendingCameraState[] = [];
    for (const chunk of this.chunk(entries, this.occupancyRollupFlushBatchSize)) {
      try {
        await this.occupancyEventModel.insertMany(
          chunk.map((entry) => ({
            tenantId: entry.tenantId,
            cameraId: entry.cameraId,
            floorId: entry.floorId,
            zoneId: entry.zoneId,
            zoneName: entry.zoneName,
            peopleCount: entry.peopleCount,
            ts: entry.ts,
            tsDate: new Date(entry.ts),
          })),
          { ordered: true },
        );
      } catch (error) {
        failed.push(...chunk);
        this.logger.warn(
          `Failed to persist occupancy raw event batch of ${chunk.length}.`,
          error as Error,
        );
      }
    }
    return failed;
  }

  private extractWriteErrors(error: unknown) {
    if (!error || typeof error !== 'object') {
      return [];
    }
    if (
      'writeErrors' in error &&
      Array.isArray((error as { writeErrors?: unknown[] }).writeErrors)
    ) {
      return (error as { writeErrors: unknown[] }).writeErrors;
    }
    const result = (error as { result?: { writeErrors?: unknown[] } }).result;
    if (result?.writeErrors && Array.isArray(result.writeErrors)) {
      return result.writeErrors;
    }
    return [];
  }

  private chunk<T>(items: T[], size: number) {
    const chunks: T[][] = [];
    for (let index = 0; index < items.length; index += size) {
      chunks.push(items.slice(index, index + size));
    }
    return chunks;
  }

  private mapEquals<T>(
    left: Map<string, T>,
    right: Map<string, T>,
    compare: (leftValue: T, rightValue: T) => boolean,
  ) {
    if (left.size !== right.size) {
      return false;
    }
    for (const [key, leftValue] of left) {
      const rightValue = right.get(key);
      if (rightValue === undefined && !right.has(key)) {
        return false;
      }
      if (!compare(leftValue, rightValue as T)) {
        return false;
      }
    }
    return true;
  }

  private stringMapEquals(left: Map<string, string>, right: Map<string, string>) {
    return this.mapEquals(left, right, (leftValue, rightValue) => {
      return leftValue === rightValue;
    });
  }

  private numberMapEquals(left: Map<string, number>, right: Map<string, number>) {
    return this.mapEquals(left, right, (leftValue, rightValue) => {
      return leftValue === rightValue;
    });
  }

  private stringSetEquals(left: Set<string>, right: Set<string>) {
    if (left.size !== right.size) {
      return false;
    }
    for (const value of left) {
      if (!right.has(value)) {
        return false;
      }
    }
    return true;
  }

  private registryCameraEquals(left: RegistryCamera, right: RegistryCamera) {
    return (
      this.normalizeTenantId(left.tenantId) === this.normalizeTenantId(right.tenantId) &&
      this.normalize(left.id) === this.normalize(right.id) &&
      this.normalize(left.agentId) === this.normalize(right.agentId) &&
      this.normalize(left.cameraId) === this.normalize(right.cameraId) &&
      this.normalize(left.zoneId) === this.normalize(right.zoneId) &&
      this.toOptionalString(left.floorLabel) === this.toOptionalString(right.floorLabel) &&
      this.toOptionalString(left.zoneLabel) === this.toOptionalString(right.zoneLabel) &&
      this.toOptionalString(left.name) === this.toOptionalString(right.name) &&
      (left.permitted !== false) === (right.permitted !== false) &&
      this.streamRuntimeEquals(left.streamRuntime, right.streamRuntime)
    );
  }

  private hasActiveStreamRuntime(camera: RegistryCamera | undefined): boolean {
    if (!camera?.id) {
      return false;
    }
    return (
      camera.streamRuntime?.sdRunning === true ||
      camera.streamRuntime?.aiHdRunning === true ||
      camera.streamRuntime?.viewerHdRunning === true
    );
  }

  private streamRuntimeEquals(
    left: RegistryCamera['streamRuntime'],
    right: RegistryCamera['streamRuntime'],
  ) {
    return (
      left?.sdRunning === right?.sdRunning &&
      left?.aiHdRunning === right?.aiHdRunning &&
      left?.viewerHdRunning === right?.viewerHdRunning &&
      left?.lastAppliedVersion === right?.lastAppliedVersion &&
      left?.lastPolicyAckAt === right?.lastPolicyAckAt &&
      this.toOptionalString(left?.lastError) === this.toOptionalString(right?.lastError)
    );
  }

  private zoneEquals(left: ZoneEntity, right: ZoneEntity) {
    return (
      this.normalizeTenantId(left.tenantId) === this.normalizeTenantId(right.tenantId) &&
      this.normalize(left.id) === this.normalize(right.id) &&
      this.normalize(left.floorId) === this.normalize(right.floorId) &&
      this.toOptionalString(left.name) === this.toOptionalString(right.name) &&
      left.bounds?.x === right.bounds?.x &&
      left.bounds?.y === right.bounds?.y &&
      left.bounds?.width === right.bounds?.width &&
      left.bounds?.height === right.bounds?.height
    );
  }

  private async trimStreamIfNeeded() {
    if (!this.redis || this.redisStreamMaxLen <= 0) {
      return;
    }
    this.streamEntriesSinceTrim += 1;
    if (this.streamEntriesSinceTrim < this.redisStreamTrimEvery) {
      return;
    }
    this.streamEntriesSinceTrim = 0;
    try {
      await this.redis.call(
        'XTRIM',
        this.redisStreamKey,
        'MAXLEN',
        '~',
        String(this.redisStreamMaxLen),
      );
    } catch (error) {
      this.logger.warn('Failed to trim occupancy Redis stream', error as Error);
    }
  }
}

import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientProxy } from '@nestjs/microservices';
import type { MallOccupancySnapshot } from '@veyviz/shared';
import { LastFrameAtSchema } from '@veyviz/contracts';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveTenantWorkspaceName } from '@veyviz/shared/dist/domain/tenant-workspace-catalog';
import { timelineConfig } from '@veyviz/shared/dist/config/timeline';
import type { Model } from 'mongoose';
import { firstValueFrom, interval, startWith, switchMap } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import type { InternalMessage } from '../domains/internal-auth';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { HeartbeatEntity } from '../models/heartbeat.model';
import { LiveStateEntity } from '../models/live-state.model';
import { PerimeterEntity } from '../models/perimeter.model';
import { PerimeterEventEntity } from '../models/perimeter-event.model';
import { buildDashboardHistory } from './dashboard-history.util';
import { withInternalToken } from './watch-service-support';

const DIRECT_FEED_ERROR_MAX_LENGTH = 255;
const DIRECT_FEED_ERROR_DETAIL_MAX_LENGTH = 2048;
const DIRECT_FEED_DENY_REASON_MAX_LENGTH = 255;
const DIRECT_FEED_JWKS_KID_MAX_LENGTH = 255;
const DIRECT_FEED_APPLIED_CLIENTS_MAX_LENGTH = 128;
const DIRECT_FEED_APPLIED_CLIENT_MAX_LENGTH = 255;
const LAST_FRAME_CLOCK_SKEW_MS = 30_000;

/** Not everything thrown is an `Error`; `(error as Error).message` reads undefined off a string. */
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

type CameraReference = {
  tenantId: string;
  id: string;
  name: string;
  agentId: string;
  cameraId: string;
  zoneId?: string;
  site?: string;
  siteId?: string;
  floorLabel?: string;
  zoneLabel?: string;
  rtspUrl?: string;
  lnprEnabled?: boolean;
  gateControlEnabled?: boolean;
  lprFlowRole?: 'entry' | 'exit' | 'bidirectional';
  enabledAiRuleIntents?: string[];
};

type AgentReference = {
  id: string;
  tenantId: string;
  name?: string;
  siteId?: string;
  version?: string;
  capacity?: number;
  lastSeen?: number;
};

// Declared here rather than in dashboard-read-model.service.ts, which is a thin delegator onto
// this file: this service is where every dashboard payload is actually read. Keeping them here
// leaves one dependency direction (delegator -> this service) instead of a two-way import.
export type DashboardAuthContext = {
  principalType: 'user' | 'client' | 'device';
  principalIds: string[];
  permissionId: string;
  sourceIp?: string;
};

export type DashboardReadModelMessage = InternalMessage & {
  tenantId: string;
  authContext?: DashboardAuthContext;
};

type OperationalMessage = {
  internalToken?: string;
  tenantId: string;
  body?: Record<string, unknown>;
  thresholdMs?: number | string;
  siteId?: string;
  page?: { limit?: number; cursor?: string };
  authContext?: DashboardAuthContext;
};

@Injectable()
export class OperationalTelemetryService {
  private readonly logger = new Logger(OperationalTelemetryService.name);
  private readonly topologyClient: ClientProxy;
  private readonly onlineThresholdMs = Number(
    process.env.CAMERA_ONLINE_THRESHOLD_MS ??
      process.env.CAMERA_STALE_MS ??
      process.env.CAMERA_STALE_TIMEOUT_MS ??
      15000,
  );

  constructor(
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(HeartbeatEntity.name)
    private readonly heartbeatModel: Model<HeartbeatEntity>,
    @InjectModel(LiveStateEntity.name)
    private readonly liveStateModel: Model<LiveStateEntity>,
    @InjectModel(PerimeterEntity.name)
    private readonly perimeterModel: Model<PerimeterEntity>,
    @InjectModel(PerimeterEventEntity.name)
    private readonly perimeterEventModel: Model<PerimeterEventEntity>,
  ) {
    this.topologyClient = createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
      portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
    });
  }

  async ingestHeartbeat(payload: OperationalMessage) {
    const tenantId = this.requireTenant(payload.tenantId);
    const body = this.requireBody(payload.body);
    this.requireMatchingBodyTenant(tenantId, body);
    const agentId = this.requiredString(body.agentId, 'agentId');
    const tsValue = Number(body.ts);
    const ts = Number.isFinite(tsValue) && tsValue > 0 ? Math.trunc(tsValue) : Date.now();
    const reference = (await firstValueFrom(
      this.topologyClient.send(
        { cmd: 'agents.reference.touch' },
        withInternalToken({ tenantId, body: { ...body, agentId, ts } }),
      ),
    )) as { deviceId?: string; agent?: AgentReference };
    const live =
      body.live && typeof body.live === 'object' ? (body.live as Record<string, unknown>) : {};
    const status = this.normalizeStatus(live.status);
    const camerasOnline = this.nonNegativeInteger(live.camerasOnline);

    await this.heartbeatModel.create({
      tenantId,
      agentId,
      ts,
      tsDate: new Date(ts),
      deviceId: reference.deviceId,
      originProducerPrincipal: this.optionalString(body.originProducerPrincipal),
      connectorCapabilities: this.connectorCapabilities(body.connectorCapabilities),
      live: { camerasOnline, status },
    });
    if (reference.agent) await this.backfillAgents([reference.agent]);
    return { ok: true, agentId, ts };
  }

  async upsertLiveState(payload: OperationalMessage) {
    const body = this.requireBody(payload.body);
    const tenantId = this.requireTenant(this.optionalString(body.tenantId) ?? payload.tenantId);
    this.requireMatchingBodyTenant(this.requireTenant(payload.tenantId), body);
    const cameraId = this.requiredString(body.cameraId, 'cameraId');
    const agentId = this.requiredString(body.agentId, 'agentId');
    let lastFrameAt: number | undefined;
    if (body.lastFrameAt !== undefined) {
      const receipt = LastFrameAtSchema.safeParse(body.lastFrameAt);
      if (!receipt.success || Date.parse(receipt.data) > Date.now() + LAST_FRAME_CLOCK_SKEW_MS) {
        throw new BadRequestException('lastFrameAt must be a UTC frame receipt within 30s clock skew');
      }
      lastFrameAt = Date.parse(receipt.data);
    }
    const reference = (await firstValueFrom(
      this.topologyClient.send(
        { cmd: 'cameras.live-reference.resolve' },
        withInternalToken({ tenantId, body: { ...body, tenantId, cameraId, agentId } }),
      ),
    )) as { camera: CameraReference; deviceId?: string };
    const updatedAt = Date.now();
    const status = this.normalizeStatus(body.status);
    const fps = this.nonNegativeNumber(body.fps);
    const alertsInLastMin = this.nonNegativeInteger(body.alertsInLastMin);
    const streamRuntime = this.normalizeStreamRuntime(body.streamRuntime);

    await this.liveStateModel
      .findOneAndUpdate(
        { tenantId, cameraId: reference.camera.id },
        {
          ...(lastFrameAt !== undefined ? { $max: { lastFrameAt } } : {}),
          $set: {
            tenantId,
            cameraId: reference.camera.id,
            agentId: reference.camera.agentId,
            status,
            fps,
            alertsInLastMin,
            deviceId: reference.deviceId,
            streamRuntime,
            updatedAt,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
      .exec();
    await this.backfillCameras([reference.camera]);

    return {
      ok: true,
      data: {
        cameraId: reference.camera.id,
        status,
        fps,
        alertsInLastMin,
        updatedAt,
        deviceMapping: { decision: 'allow', deviceId: reference.deviceId },
      },
    };
  }

  async listLiveCameras(payload: OperationalMessage) {
    const tenantId = this.requireTenant(payload.tenantId);
    let cameras: CameraReference[];
    let nextCursor: string | undefined;
    if (payload.page !== undefined) {
      const response = await firstValueFrom(this.topologyClient.send(
        { cmd: 'cameras.registry' },
        withInternalToken({ tenantId, authContext: payload.authContext, siteId: payload.siteId, page: payload.page }),
      )) as { data?: unknown; nextCursor?: unknown };
      if (!Array.isArray(response?.data) || response.data.length > 1000 ||
          (response.nextCursor !== undefined && (typeof response.nextCursor !== 'string' || !response.nextCursor))) {
        throw new ServiceUnavailableException('camera page unavailable');
      }
      cameras = response.data as CameraReference[];
      nextCursor = response.nextCursor as string | undefined;
      await this.backfillCameras(cameras);
    } else {
      cameras = await this.loadCameraReferences(tenantId, payload.authContext);
    }
    const states = await this.liveStateModel.find({ tenantId, ...(payload.page !== undefined ? { cameraId: { $in: cameras.map((camera) => camera.id) } } : {}) }).lean<LiveStateEntity[]>().exec();
    const stateByCamera = new Map(states.map((state) => [state.cameraId, state]));
    const now = Date.now();

    const data = cameras
      .filter((camera) => !payload.siteId || (camera.site ?? camera.siteId) === payload.siteId)
      .map((camera) => {
        const state = stateByCamera.get(camera.id);
        const lastFrameAt = state?.lastFrameAt;
        const fresh = Boolean(state && now - Number(state.updatedAt) <= this.onlineThresholdMs);
        const runtime = state?.streamRuntime;
        const healthState = !state
          ? 'status_unavailable'
          : !fresh || state.status === 'offline'
            ? 'offline'
            : (runtime?.healthState ??
              (state.status === 'degraded' ? 'stream_fault' : undefined) ??
              (runtime?.sdRunning === true && this.nonNegativeNumber(state.fps) > 0
                ? 'streaming'
                : 'status_unavailable'));
        const status = !state
          ? 'unknown'
          : healthState === 'offline'
            ? 'offline'
            : healthState === 'stream_fault'
              ? 'error'
              : 'online';
        return {
          id: camera.id,
          name: camera.name,
          agentId: camera.agentId,
          cameraId: camera.cameraId,
          zoneId: camera.zoneId,
          site: camera.site ?? camera.siteId ?? '',
          status,
          healthState,
          ...(typeof lastFrameAt === 'number' && lastFrameAt > 0 &&
          Number.isSafeInteger(lastFrameAt) && lastFrameAt <= now + LAST_FRAME_CLOCK_SKEW_MS
            ? { lastFrameAt: new Date(lastFrameAt).toISOString() }
            : {}),
          fps: this.nonNegativeNumber(state?.fps),
          alertCount: this.nonNegativeInteger(state?.alertsInLastMin),
          streams: {
            sd:
              runtime?.sdRunning === true
                ? `tenants/${tenantId}/agents/${camera.agentId}/${camera.cameraId}/sd`
                : '',
            hd:
              runtime?.viewerHdRunning === true
                ? `tenants/${tenantId}/agents/${camera.agentId}/${camera.cameraId}/hd_hevc`
                : '',
          },
          // Preserve owner-normalized runtime and policy acknowledgements for health readback.
          ...(runtime ? { streamRuntime: runtime } : {}),
          rtspUrl: camera.rtspUrl ?? '',
          lnprEnabled: camera.lnprEnabled === true,
          gateControlEnabled: camera.gateControlEnabled === true,
          lprFlowRole: camera.lprFlowRole ?? 'bidirectional',
          enabledAiRuleIntents: camera.enabledAiRuleIntents ?? [],
          floorLabel: camera.floorLabel,
          zoneLabel: camera.zoneLabel,
        };
      });
    return payload.page !== undefined ? { data, ...(nextCursor ? { nextCursor } : {}) } : data;
  }

  async agentsHealth(payload: OperationalMessage) {
    const tenantId = this.requireTenant(payload.tenantId);
    const threshold = Number(payload.thresholdMs);
    const thresholdMs = Number.isFinite(threshold) ? Math.max(0, threshold) : 15000;
    const [agents, cameras, liveStates, latestHeartbeats] = await Promise.all([
      this.loadAgentReferences(tenantId),
      this.loadCameraReferences(tenantId),
      this.liveStateModel.find({ tenantId }).lean<LiveStateEntity[]>().exec(),
      this.heartbeatModel
        .aggregate([
          { $match: { tenantId } },
          { $sort: { agentId: 1, ts: -1 } },
          {
            $group: {
              _id: '$agentId',
              ts: { $first: '$ts' },
              live: { $first: '$live' },
              connectorCapabilities: { $first: '$connectorCapabilities' },
            },
          },
        ])
        .exec(),
    ]);
    const now = Date.now();
    const heartbeatByAgent = new Map(
      (
        latestHeartbeats as Array<{
          _id: string;
          ts?: number;
          live?: Record<string, unknown>;
          connectorCapabilities?: HeartbeatEntity['connectorCapabilities'];
        }>
      ).map((heartbeat) => [String(heartbeat._id), heartbeat]),
    );
    const cameraAgent = new Map<string, string>();
    cameras.forEach((camera) => cameraAgent.set(camera.id, camera.agentId));
    const liveCounts = new Map<string, number>();
    const latestLive = new Map<string, number>();
    liveStates.forEach((state) => {
      const agentId = state.agentId || cameraAgent.get(state.cameraId);
      if (!agentId || now - Number(state.updatedAt) > thresholdMs || state.status === 'offline')
        return;
      liveCounts.set(agentId, (liveCounts.get(agentId) ?? 0) + 1);
      latestLive.set(agentId, Math.max(latestLive.get(agentId) ?? 0, state.updatedAt));
    });

    const data = agents.map((agent) => {
      const heartbeat = heartbeatByAgent.get(agent.id);
      const lastSeen = Math.max(
        agent.lastSeen ?? 0,
        heartbeat?.ts ?? 0,
        latestLive.get(agent.id) ?? 0,
      );
      const online = now - lastSeen <= thresholdMs;
      const heartbeatCount = Number(heartbeat?.live?.camerasOnline ?? 0);
      const camerasOnline = Math.max(heartbeatCount, liveCounts.get(agent.id) ?? 0);
      return {
        id: agent.id,
        name: agent.name,
        siteId: agent.siteId,
        version: agent.version,
        lastSeen,
        online,
        camerasOnline,
        status: online ? (heartbeat?.live?.status ?? 'online') : 'offline',
        connectorCapabilities: heartbeat?.connectorCapabilities,
      };
    });
    return { data, meta: { count: data.length, thresholdMs } };
  }

  async getDashboardSnapshot(payload: DashboardReadModelMessage): Promise<MallOccupancySnapshot> {
    const tenantId = this.requireTenant(payload.tenantId);
    const [cameras, agents, perimeters, liveStates] = await Promise.all([
      this.loadCameraReferences(tenantId, payload.authContext),
      this.loadAgentReferences(tenantId),
      this.perimeterModel.find({ tenantId, type: 'perimeter' }).lean<PerimeterEntity[]>().exec(),
      this.liveStateModel.find({ tenantId }).lean<LiveStateEntity[]>().exec(),
    ]);
    const cameraIds = new Set(cameras.flatMap((camera) => [camera.id, camera.cameraId]));
    const counts = new Map<string, number>();
    perimeters.forEach((perimeter) => {
      if (!cameraIds.has(perimeter.cameraId)) return;
      counts.set(
        perimeter.cameraId,
        (counts.get(perimeter.cameraId) ?? 0) + Math.max(0, perimeter.latestCount ?? 0),
      );
    });
    const now = Date.now();
    const onlineIds = new Set(
      liveStates
        .filter(
          (state) => now - state.updatedAt <= this.onlineThresholdMs && state.status !== 'offline',
        )
        .map((state) => state.cameraId),
    );
    const capacityByAgent = new Map(
      agents.map((agent) => [agent.id, Math.max(0, agent.capacity ?? 0)]),
    );
    const floorIds = Array.from(new Set(cameras.map((camera) => camera.agentId)));
    const floors = floorIds.map((floorId) => {
      const floorCameras = cameras.filter((camera) => camera.agentId === floorId);
      const zoneIds = Array.from(
        new Set(floorCameras.map((camera) => camera.zoneId || 'unassigned')),
      );
      const zones = zoneIds.map((zoneId) => {
        const zoneCameras = floorCameras.filter(
          (camera) => (camera.zoneId || 'unassigned') === zoneId,
        );
        const cameraRows = zoneCameras.map((camera) => ({
          cameraId: camera.id,
          agentId: camera.agentId,
          floorId,
          ...(camera.zoneId ? { zoneId: camera.zoneId } : {}),
          name: camera.name,
          peopleCount: counts.get(camera.id) ?? counts.get(camera.cameraId) ?? 0,
        }));
        return {
          zoneId,
          floorId,
          name: zoneCameras[0]?.zoneLabel ?? zoneId,
          peopleCount: cameraRows.reduce((sum, camera) => sum + camera.peopleCount, 0),
          cameras: cameraRows,
        };
      });
      return {
        floorId,
        name: floorCameras[0]?.floorLabel ?? floorId,
        capacity: capacityByAgent.get(floorId) ?? 0,
        peopleCount: zones.reduce((sum, zone) => sum + zone.peopleCount, 0),
        camerasLive: floorCameras.filter((camera) => onlineIds.has(camera.id)).length,
        camerasTotal: floorCameras.length,
        zones,
      };
    });
    const workspaceName = resolveTenantWorkspaceName(
      tenantId,
      process.env.TENANT_WORKSPACE_CATALOG_JSON,
      process.env.DASHBOARD_MALL_NAME ?? 'Veyviz',
    );
    return {
      ts: now,
      workspaceName,
      mallName: workspaceName,
      mallCapacity: floors.reduce((sum, floor) => sum + floor.capacity, 0),
      peopleCount: floors.reduce((sum, floor) => sum + floor.peopleCount, 0),
      camerasOnline: cameras.filter((camera) => onlineIds.has(camera.id)).length,
      camerasTotal: cameras.length,
      floors,
    };
  }

  async getDashboardHistory(payload: DashboardReadModelMessage) {
    const tenantId = this.requireTenant(payload.tenantId);
    const cameras = await this.loadCameraReferences(tenantId, payload.authContext);
    if (!cameras.length) return { mall: [], floors: {}, zones: {}, cameras: {} };
    const cameraMap = new Map(
      cameras.flatMap((camera) => [
        [camera.id, camera],
        [camera.cameraId, camera],
      ]),
    );
    const cutoff =
      Date.now() -
      Math.max(
        timelineConfig.mallWindowMs,
        timelineConfig.floorWindowMs,
        timelineConfig.zoneWindowMs,
        timelineConfig.cameraWindowMs,
      );
    const events = await this.perimeterEventModel
      .find({
        tenantId,
        type: 'perimeter',
        cameraId: { $in: [...cameraMap.keys()] },
        ts: { $gte: cutoff },
      })
      .sort({ ts: 1 })
      .lean<PerimeterEventEntity[]>()
      .exec();
    return buildDashboardHistory(
      events.map((event) => {
        const camera = cameraMap.get(event.cameraId);
        return {
          cameraId: camera?.id ?? event.cameraId,
          floorId: camera?.agentId ?? event.agentId,
          zoneId: camera?.zoneId,
          peopleCount: event.count,
          ts: event.ts,
        };
      }),
    );
  }

  dashboardEvents(payload: DashboardReadModelMessage) {
    return interval(Number(process.env.DASHBOARD_SSE_INTERVAL_MS ?? 2000)).pipe(
      startWith(0),
      switchMap(() => this.getDashboardSnapshot(payload)),
    );
  }

  /**
   * The tenant's cameras, from Topology, with the local cache as the fallback.
   *
   * The `authContext` branch is the one that matters. A scoped read is Topology
   * asking IAM which of these cameras this principal may see, so the local cache
   * is not a substitute for it — the cache holds every camera in the tenant and
   * the scoped read is precisely what removes the ones this person may not look
   * at. Falling back to it would hand over cameras the principal has no grant
   * for, so the read stays fail-closed.
   *
   * It now fails *loudly* rather than returning an empty list. An empty list is
   * a real answer — "this account has been granted no cameras" — and the Live
   * screen and the dashboard both render it as fact: "0 of 0 cameras online",
   * every tile gone. That is indistinguishable from a site that has actually
   * gone dark, which is the one event this product exists to report, and it was
   * being produced by Topology or IAM simply being unreachable. Worse, the old
   * `catch` swallowed the error without a single log line, so nothing anywhere
   * recorded that it had happened.
   */
  private async loadCameraReferences(tenantId: string, authContext?: DashboardAuthContext) {
    try {
      const response = (await firstValueFrom(
        this.topologyClient.send(
          { cmd: 'cameras.registry' },
          withInternalToken({ tenantId, authContext }),
        ),
      )) as { items?: CameraReference[] };
      const items = Array.isArray(response?.items) ? response.items : [];
      await this.backfillCameras(items);
      return items;
    } catch (error) {
      if (authContext) {
        this.logger.error(
          `Scoped camera registry read failed for tenant "${tenantId}": ${errorMessage(error)}`,
        );
        throw new ServiceUnavailableException('camera inventory is temporarily unavailable');
      }
      // Unscoped reads may serve the cache: it is the same tenant-wide list the
      // registry would have returned, only older. Say so, because a dashboard
      // quietly serving yesterday's inventory looks exactly like a healthy one.
      this.logger.warn(
        `Camera registry read failed for tenant "${tenantId}"; serving the local ` +
          `camera cache, which may be stale: ${errorMessage(error)}`,
      );
      const cached = await this.cameraModel.find({ tenantId }).lean<CameraEntity[]>().exec();
      return cached.map((camera) => ({ ...camera, site: camera.siteId })) as CameraReference[];
    }
  }

  private async loadAgentReferences(tenantId: string) {
    try {
      const response = (await firstValueFrom(
        this.topologyClient.send(
          { cmd: 'agents.list' },
          withInternalToken({ tenantId, query: { page: 1, limit: 200 } }),
        ),
      )) as { data?: AgentReference[] };
      const data = Array.isArray(response?.data) ? response.data : [];
      await this.backfillAgents(data);
      return data;
    } catch (error) {
      // Tenant-wide, never principal-scoped, so the cache is a legitimate answer
      // here — but a silent one was not.
      this.logger.warn(
        `Agent list read failed for tenant "${tenantId}"; serving the local agent ` +
          `cache, which may be stale: ${errorMessage(error)}`,
      );
      return this.agentModel.find({ tenantId }).lean<AgentEntity[]>().exec();
    }
  }

  private async backfillCameras(cameras: CameraReference[]) {
    if (!cameras.length) return;
    try {
      await this.cameraModel.bulkWrite(
        cameras.map((camera) => ({
          updateOne: {
            filter: { tenantId: camera.tenantId, id: camera.id },
            update: {
              $set: {
                tenantId: camera.tenantId,
                id: camera.id,
                name: camera.name,
                agentId: camera.agentId,
                cameraId: camera.cameraId,
                zoneId: camera.zoneId,
                siteId: camera.site ?? camera.siteId ?? '',
                floorLabel: camera.floorLabel,
                zoneLabel: camera.zoneLabel,
                rtspUrl: camera.rtspUrl ?? 'reference://topology',
                lnprEnabled: camera.lnprEnabled === true,
                gateControlEnabled: camera.gateControlEnabled === true,
                lprFlowRole: camera.lprFlowRole ?? 'bidirectional',
                enabledAiRuleIntents: camera.enabledAiRuleIntents ?? [],
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    } catch (error) {
      // The read this backs is still answerable, so the failure is not fatal —
      // but it is not cosmetic either, and it used to leave no trace at all.
      // This table is the local camera registry, and the camera-offline rule
      // reads it for two decisions: which site a dark camera belongs to, and
      // whether a live-state row with no camera behind it is a decommissioned
      // camera to be ignored rather than an outage to be reported. A registry
      // that silently stops filling therefore degrades the product's only
      // detector for a site going dark, in a direction that makes it quieter.
      this.logger.warn(
        `Camera inventory backfill failed; the local camera registry the ` +
          `camera-offline rule reads is now stale: ${errorMessage(error)}`,
      );
    }
  }

  private async backfillAgents(agents: AgentReference[]) {
    if (!agents.length) return;
    try {
      await this.agentModel.bulkWrite(
        agents.map((agent) => ({
          updateOne: {
            filter: { tenantId: agent.tenantId, id: agent.id },
            update: {
              $set: {
                tenantId: agent.tenantId,
                id: agent.id,
                name: agent.name ?? agent.id,
                siteId: agent.siteId ?? '',
                version: agent.version,
                capacity: agent.capacity,
                lastSeen: agent.lastSeen ?? 0,
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    } catch (error) {
      this.logger.warn(
        `Agent inventory backfill failed; the local agent registry is now ` +
          `stale: ${errorMessage(error)}`,
      );
    }
  }

  private requireTenant(value?: string) {
    const tenantId = value?.trim();
    if (!tenantId) throw new BadRequestException('tenantId is required');
    return tenantId;
  }

  private requireBody(value?: Record<string, unknown>) {
    if (!value || typeof value !== 'object') throw new BadRequestException('body is required');
    return value;
  }

  private requireMatchingBodyTenant(tenantId: string, body: Record<string, unknown>) {
    const bodyTenantId = this.optionalString(body.tenantId);
    if (bodyTenantId && bodyTenantId !== tenantId) {
      throw new BadRequestException('tenantId mismatch');
    }
  }

  private requiredString(value: unknown, field: string) {
    const normalized = this.optionalString(value);
    if (!normalized) throw new BadRequestException(`${field} is required`);
    return normalized;
  }

  private connectorCapabilities(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const raw = value as Record<string, unknown>;
    const result: Record<string, number> = {};
    for (const key of ['sdPolicy', 'sdCloudPolicy', 'directAiSessionLease', 'viewerPeer']) {
      const version = raw[key];
      if (
        typeof version === 'number' &&
        Number.isInteger(version) &&
        version >= 0 &&
        version <= 100
      )
        result[key] = version;
    }
    return Object.keys(result).length ? result : undefined;
  }

  private optionalString(value: unknown) {
    return typeof value === 'string' ? value.trim() || undefined : undefined;
  }

  private boundedOptionalString(value: unknown, maxLength: number) {
    const normalized = this.optionalString(value);
    return normalized && normalized.length <= maxLength ? normalized : undefined;
  }

  private clampedNonNegativeInteger(value: unknown) {
    const number = Number(value);
    return Number.isFinite(number)
      ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(number)))
      : undefined;
  }

  private normalizeAppliedClients(value: unknown) {
    if (!Array.isArray(value)) return undefined;
    return value
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0 && entry.length <= DIRECT_FEED_APPLIED_CLIENT_MAX_LENGTH)
      .slice(0, DIRECT_FEED_APPLIED_CLIENTS_MAX_LENGTH);
  }

  private normalizeStatus(value: unknown): 'online' | 'degraded' | 'offline' {
    return value === 'offline' || value === 'degraded' ? value : 'online';
  }

  private nonNegativeNumber(value: unknown) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, number) : 0;
  }

  private nonNegativeInteger(value: unknown) {
    return Math.trunc(this.nonNegativeNumber(value));
  }

  private normalizeStreamRuntime(value: unknown) {
    if (!value || typeof value !== 'object') return undefined;
    const source = value as Record<string, unknown>;
    const directFeed = this.normalizeDirectFeed(source.directFeed);
    const peer =
      source.viewerPeer && typeof source.viewerPeer === 'object'
        ? (source.viewerPeer as Record<string, unknown>)
        : undefined;
    const viewerPeer =
      peer &&
      typeof peer.running === 'boolean' &&
      typeof peer.ready === 'boolean' &&
      (peer.signalingScope === undefined || peer.signalingScope === 'camera')
        ? {
            running: peer.running,
            ready: peer.ready,
            bootId: this.boundedOptionalString(peer.bootId, 128),
            configVersion: this.boundedOptionalString(peer.configVersion, 128),
            ...(peer.signalingScope === 'camera' ? { signalingScope: 'camera' as const } : {}),
            // Receipt time is server-owned; a connector cannot extend freshness.
            reportedAt: Date.now(),
          }
        : undefined;
    return {
      ...([
        'idle',
        'starting',
        'streaming',
        'stream_fault',
        'offline',
        'status_unavailable',
      ].includes(String(source.healthState))
        ? {
            healthState: source.healthState as
              | 'idle'
              | 'starting'
              | 'streaming'
              | 'stream_fault'
              | 'offline'
              | 'status_unavailable',
          }
        : {}),
      ...(typeof source.sdRunning === 'boolean' ? { sdRunning: source.sdRunning } : {}),
      ...(typeof source.aiHdRunning === 'boolean' ? { aiHdRunning: source.aiHdRunning } : {}),
      ...(typeof source.viewerHdRunning === 'boolean'
        ? { viewerHdRunning: source.viewerHdRunning }
        : {}),
      ...(Number.isFinite(Number(source.lastAppliedVersion))
        ? { lastAppliedVersion: this.nonNegativeInteger(source.lastAppliedVersion) }
        : {}),
      ...(Number.isFinite(Number(source.lastPolicyAckAt))
        ? { lastPolicyAckAt: this.nonNegativeInteger(source.lastPolicyAckAt) }
        : {}),
      ...(this.optionalString(source.lastError)
        ? { lastError: this.optionalString(source.lastError) }
        : {}),
      ...(directFeed ? { directFeed } : {}),
      ...(viewerPeer ? { viewerPeer } : {}),
    };
  }

  /**
   * Connector-reported state of its own direct ai_hd listener. Routing telemetry only:
   * the address authorizes nothing, it tells the read-ticket minter where the listener is
   * and whether it is actually up.
   */
  private normalizeDirectFeed(value: unknown) {
    if (!value || typeof value !== 'object') return undefined;
    const source = value as Record<string, unknown>;
    const bindHost = this.optionalString(source.bindHost);
    const rtspPort = Number(source.rtspPort);
    const lastError = this.boundedOptionalString(source.lastError, DIRECT_FEED_ERROR_MAX_LENGTH);
    const lastErrorDetail = this.boundedOptionalString(
      source.lastErrorDetail,
      DIRECT_FEED_ERROR_DETAIL_MAX_LENGTH,
    );
    const appliedClients = this.normalizeAppliedClients(source.appliedClients);
    const lastTicketAcceptedAt = this.clampedNonNegativeInteger(source.lastTicketAcceptedAt);
    const lastDenyReason = this.boundedOptionalString(
      source.lastDenyReason,
      DIRECT_FEED_DENY_REASON_MAX_LENGTH,
    );
    const authHeartbeatAt = this.clampedNonNegativeInteger(source.authHeartbeatAt);
    const authSessions = this.clampedNonNegativeInteger(source.authSessions);
    const kickedTotal = this.clampedNonNegativeInteger(source.kickedTotal);
    const controlPlaneAgeSec = this.clampedNonNegativeInteger(source.controlPlaneAgeSec);
    const jwksKid = this.boundedOptionalString(source.jwksKid, DIRECT_FEED_JWKS_KID_MAX_LENGTH);
    const directFeed = {
      ...(typeof source.active === 'boolean' ? { active: source.active } : {}),
      ...(typeof source.running === 'boolean' ? { running: source.running } : {}),
      ...(bindHost && bindHost.length <= 255 ? { bindHost } : {}),
      ...(Number.isSafeInteger(rtspPort) && rtspPort >= 1 && rtspPort <= 65535 ? { rtspPort } : {}),
      ...(lastError ? { lastError } : {}),
      ...(lastErrorDetail ? { lastErrorDetail } : {}),
      ...(appliedClients ? { appliedClients } : {}),
      ...(lastTicketAcceptedAt !== undefined ? { lastTicketAcceptedAt } : {}),
      ...(lastDenyReason ? { lastDenyReason } : {}),
      ...(authHeartbeatAt !== undefined ? { authHeartbeatAt } : {}),
      ...(authSessions !== undefined ? { authSessions } : {}),
      ...(kickedTotal !== undefined ? { kickedTotal } : {}),
      ...(controlPlaneAgeSec !== undefined ? { controlPlaneAgeSec } : {}),
      ...(jwksKid ? { jwksKid } : {}),
    };
    return Object.keys(directFeed).length ? directFeed : undefined;
  }
}

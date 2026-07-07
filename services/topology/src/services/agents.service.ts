import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { ZoneEntity } from '../models/zone.model';
import { HeartbeatEntity } from '../models/heartbeat.model';
import { LiveStateEntity } from '../models/livestate.model';
import { DeviceEntity } from '../models/device.model';
import { DevicesService } from './devices.service';

@Injectable()
export class AgentsService {
  constructor(
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
    @InjectModel(HeartbeatEntity.name)
    private readonly heartbeatModel: Model<HeartbeatEntity>,
    @InjectModel(LiveStateEntity.name)
    private readonly liveStateModel: Model<LiveStateEntity>,
    @InjectModel(DeviceEntity.name)
    private readonly deviceModel: Model<DeviceEntity>,
    private readonly devices: DevicesService,
  ) {}

  async list(query: Record<string, unknown>, tenantId: string) {
    const page = Math.max(1, Number(query.page ?? 1));
    const limit = Math.min(200, Math.max(1, Number(query.limit ?? 50)));
    const siteId = typeof query.siteId === 'string' ? query.siteId : undefined;
    const filter = {
      tenantId,
      ...(siteId ? { siteId } : {}),
    } as Record<string, unknown>;

    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      this.agentModel.find(filter).sort({ lastSeen: -1 }).skip(skip).limit(limit).lean().exec(),
      this.agentModel.countDocuments(filter),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));
    return {
      data,
      meta: {
        page,
        limit,
        count: total,
        totalPages,
        total_count: total,
      },
    };
  }

  async create(input: Record<string, unknown>, tenantId: string) {
    const id = (input.id as string | undefined)?.trim() || randomId();
    const name = String(input.name ?? '').trim();
    const siteId = String(input.siteId ?? '').trim();
    const parsedLastSeen = Number(input.lastSeen);
    const parsedCapacity =
      input.capacity === undefined || input.capacity === null ? undefined : Number(input.capacity);
    const payload: Partial<AgentEntity> & { id: string; lastSeen: number } = {
      id,
      tenantId,
      name,
      siteId,
      capabilities: input.capabilities as AgentEntity['capabilities'],
      version: typeof input.version === 'string' ? input.version.trim() : undefined,
      lastSeen:
        Number.isFinite(parsedLastSeen) && parsedLastSeen > 0
          ? Math.trunc(parsedLastSeen)
          : Date.now(),
      capacity:
        parsedCapacity !== undefined && Number.isFinite(parsedCapacity)
          ? parsedCapacity
          : undefined,
    };

    await this.assertAgentIdGloballyUniqueForTenant(id, tenantId);

    const saved = await this.agentModel
      .findOneAndUpdate({ tenantId, id }, payload, {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
      })
      .lean<AgentEntity>()
      .exec();

    return saved;
  }

  private async assertAgentIdGloballyUniqueForTenant(id: string, tenantId: string) {
    const existing = await this.agentModel
      .findOne({ id, tenantId: { $ne: tenantId } }, { id: 1, tenantId: 1 })
      .lean<Pick<AgentEntity, 'id' | 'tenantId'> | null>()
      .exec();
    if (existing) {
      throw new BadRequestException(
        'agentId must be globally unique across tenants because MQTT/RTSP runtime paths use agent-scoped topics',
      );
    }
  }

  async ingestHeartbeat(
    input: {
      agentId: string;
      ts: number;
      deviceId?: string;
      userPropertyDeviceId?: string;
      originProducerPrincipal?: string;
      live?: { camerasOnline?: number; status?: 'online' | 'degraded' | 'offline' };
    },
    tenantId: string,
  ) {
    const agentId = String(input.agentId ?? '').trim();
    if (!agentId) {
      throw new BadRequestException('agentId is required');
    }
    const mappingMode = this.deviceMappingMode();
    const mappingDecision = await this.devices.evaluateHeartbeatIngestMapping({
      tenantId,
      agentId,
      resolvedAgentId: agentId,
      deviceId: input.deviceId,
      userPropertyDeviceId: input.userPropertyDeviceId,
      mode: mappingMode,
      deviceIdRequired: this.isDeviceIdRequired(),
    });
    if (!mappingDecision.allowed) {
      throw new ForbiddenException(
        `device mapping denied: ${mappingDecision.reason ?? 'unmapped_device'}`,
      );
    }

    const ts = Number.isFinite(input.ts) ? Math.trunc(input.ts) : Date.now();
    const live = input.live && typeof input.live === 'object' ? input.live : {};
    await this.heartbeatModel.create({
      tenantId,
      agentId,
      ts,
      tsDate: new Date(ts),
      deviceId: mappingDecision.normalizedDeviceId,
      originProducerPrincipal: input.originProducerPrincipal,
      live: {
        camerasOnline: Number.isFinite(live.camerasOnline)
          ? Math.max(0, Math.trunc(live.camerasOnline as number))
          : 0,
        status: live.status === 'degraded' || live.status === 'offline' ? live.status : 'online',
      },
    });

    await this.agentModel
      .updateOne({ tenantId, id: agentId }, { $set: { lastSeen: ts } }, { upsert: false })
      .exec();
    if (mappingDecision.normalizedDeviceId) {
      await this.deviceModel
        .updateOne(
          { tenantId, deviceId: mappingDecision.normalizedDeviceId },
          { $set: { lastSeen: new Date(ts) } },
          { upsert: false },
        )
        .exec();
    }

    return { ok: true, agentId, ts };
  }

  private deviceMappingMode(): 'audit' | 'enforce' {
    const mode = process.env.DEVICE_MAPPING_MODE?.trim().toLowerCase();
    return mode === 'enforce' ? 'enforce' : 'audit';
  }

  private isDeviceIdRequired(): boolean {
    return process.env.DEVICE_ID_REQUIRED === 'true';
  }

  async delete(id: string, tenantId: string) {
    const trimmed = id.trim();
    if (!trimmed) {
      return { id: trimmed };
    }
    await Promise.all([
      this.cameraModel.deleteMany({ tenantId, agentId: trimmed }).exec(),
      this.zoneModel.deleteMany({ tenantId, floorId: trimmed }).exec(),
    ]);
    await this.agentModel.deleteOne({ id: trimmed, tenantId }).exec();
    return { id: trimmed };
  }

  async health(thresholdMs: number, tenantId: string) {
    const normalizedTenantId = tenantId?.trim();
    if (!normalizedTenantId) {
      throw new BadRequestException('tenantId is required');
    }
    const aggregateMatch = [{ $match: { tenantId: normalizedTenantId } }];
    const latest = (await this.heartbeatModel
      .aggregate([
        ...aggregateMatch,
        { $sort: { agentId: 1, ts: -1 } },
        {
          $group: {
            _id: '$agentId',
            ts: { $first: '$ts' },
            live: { $first: '$live' },
          },
        },
      ])
      .exec()) as Array<{ _id: string; ts?: number; live?: Record<string, unknown> }>;

    const hbByAgent = new Map<string, { ts?: number; live?: Record<string, unknown> }>(
      latest.map((item) => [item._id?.toString?.() ?? item._id, { ts: item.ts, live: item.live }]),
    );

    type AgentLean = {
      id?: string;
      name?: string;
      siteId?: string;
      version?: string;
      lastSeen?: number;
      _id?: { toString(): string };
    };

    const agents = (await this.agentModel
      .find({ tenantId: normalizedTenantId })
      .lean()
      .exec()) as unknown as AgentLean[];
    const now = Date.now();
    const normalizedThresholdMs = Number.isFinite(Number(thresholdMs))
      ? Math.max(0, Number(thresholdMs))
      : 15000;
    const [cameras, liveStates] = await Promise.all([
      this.cameraModel.find({ tenantId: normalizedTenantId }).lean().exec(),
      this.liveStateModel.find({ tenantId: normalizedTenantId }).lean().exec(),
    ]);
    const cameraAgentById = new Map<string, string>();
    for (const camera of cameras as Array<{ id?: string; cameraId?: string; agentId?: string }>) {
      const agentId = camera.agentId?.trim();
      if (!agentId) {
        continue;
      }
      for (const cameraId of [camera.id, camera.cameraId]) {
        const normalizedCameraId = cameraId?.trim();
        if (normalizedCameraId) {
          cameraAgentById.set(normalizedCameraId, agentId);
        }
      }
    }
    const liveCameraCountsByAgent = new Map<string, number>();
    const latestLiveStateByAgent = new Map<string, number>();
    for (const state of liveStates as Array<{
      cameraId?: string;
      status?: 'online' | 'degraded' | 'offline';
      updatedAt?: number;
    }>) {
      const updatedAt = Number(state.updatedAt ?? 0);
      if (!updatedAt || now - updatedAt > normalizedThresholdMs || state.status === 'offline') {
        continue;
      }
      const agentId = state.cameraId ? cameraAgentById.get(state.cameraId) : undefined;
      if (!agentId) {
        continue;
      }
      liveCameraCountsByAgent.set(agentId, (liveCameraCountsByAgent.get(agentId) ?? 0) + 1);
      latestLiveStateByAgent.set(
        agentId,
        Math.max(latestLiveStateByAgent.get(agentId) ?? 0, updatedAt),
      );
    }

    const data = agents.map((agent) => {
      const agentId = agent.id ?? agent._id?.toString?.();
      const heartbeat = agentId ? hbByAgent.get(agentId) : undefined;
      const latestLiveState = agentId ? (latestLiveStateByAgent.get(agentId) ?? 0) : 0;
      const lastSeen = Math.max(agent.lastSeen ?? 0, heartbeat?.ts ?? 0, latestLiveState);
      const online = now - lastSeen <= normalizedThresholdMs;
      const liveStateCamerasOnline = agentId ? (liveCameraCountsByAgent.get(agentId) ?? 0) : 0;
      const heartbeatCamerasOnline = Number(heartbeat?.live?.camerasOnline ?? 0);
      const camerasOnline = Math.max(heartbeatCamerasOnline, liveStateCamerasOnline);
      const heartbeatStatus = heartbeat?.live?.status;
      const status = !online
        ? 'offline'
        : liveStateCamerasOnline > 0
          ? heartbeatStatus === 'degraded'
            ? 'degraded'
            : 'online'
          : (heartbeatStatus ?? 'online');

      return {
        id: agentId,
        name: agent.name,
        siteId: agent.siteId,
        version: agent.version,
        lastSeen,
        online,
        camerasOnline,
        status,
      };
    });

    return { data, meta: { count: data.length, thresholdMs: normalizedThresholdMs } };
  }
}

function randomId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

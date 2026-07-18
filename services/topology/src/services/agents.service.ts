import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { ZoneEntity } from '../models/zone.model';

@Injectable()
export class AgentsService {
  constructor(
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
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

  async touchHeartbeatReference(
    input: {
      agentId: string;
      ts: number;
    },
    tenantId: string,
  ) {
    const agentId = String(input.agentId ?? '').trim();
    if (!agentId) {
      throw new BadRequestException('agentId is required');
    }
    const ts = Number.isFinite(input.ts) ? Math.trunc(input.ts) : Date.now();
    await this.agentModel
      .updateOne({ tenantId, id: agentId }, { $set: { lastSeen: ts } }, { upsert: false })
      .exec();
    const agent = await this.agentModel
      .findOne({ tenantId, id: agentId })
      .lean<AgentEntity | null>()
      .exec();
    return {
      ok: true,
      agentId,
      ts,
      agent,
    };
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
}

function randomId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

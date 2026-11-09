import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { ZoneEntity } from '../models/zone.model';
import { SitesService } from './sites.service';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import { GenericCameraScopeCommandService } from './generic-camera-scope-command.service';
import { GenericCameraAuthorityClient } from './generic-camera-authority.client';
import type {CameraScopeAuthorization} from './cameras.service';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';

@Injectable()
export class AgentsService {
  constructor(
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
    private readonly sites: SitesService = undefined!,
    private readonly outbox: TopologySyncOutboxService = undefined!,
    private readonly scopeCommands:GenericCameraScopeCommandService = undefined!,
    private readonly scopeAuthority:GenericCameraAuthorityClient = undefined!,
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

  async create(input: Record<string, unknown>, tenantId: string, authority?:CameraScopeAuthorization) {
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

    return this.guardAgentMutation(tenantId,id,'agent.upsert',ruleEpisodeHash({tenantId,id,input,actorId:authority?.actorId}),authority,async session => {
      await this.sites.assertActive(siteId, tenantId, session);
      await this.assertAgentIdGloballyUniqueForTenant(id,tenantId,session);
      const existing = await this.agentModel.findOne({ tenantId, id }).session(session).lean<AgentEntity | null>().exec();
      if((existing?.siteId??null)!==authority?.expectedAgentSite)throw new ServiceUnavailableException('Agent scope changed; reload the agent');
      if (existing?.siteId && existing.siteId !== siteId) await this.sites.assertActive(existing.siteId, tenantId, session);
      const saved = await this.agentModel
      .findOneAndUpdate({ tenantId, id }, payload, {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
        session,
      })
      .lean<AgentEntity>()
      .exec();

    return saved;
    },!!authority?.expectedAgentSite&&authority.expectedAgentSite!==siteId);
  }

  private async assertAgentIdGloballyUniqueForTenant(id: string, tenantId: string,session?:ClientSession|null) {
    const existing = await this.agentModel
      .findOne({ id, tenantId: { $ne: tenantId } }, { id: 1, tenantId: 1 })
      .session(session??null)
      .lean<Pick<AgentEntity, 'id' | 'tenantId'> | null>()
      .exec();
    if (existing) {
      throw new BadRequestException(
        'agentId must be globally unique across tenants because MQTT/RTSP runtime paths use agent-scoped topics',
      );
    }
  }

  async getForWrite(tenantId:string,id:string){
    const rows=await this.agentModel.find({tenantId,id}).limit(2).lean<AgentEntity[]>().exec();
    if(rows.length>1)throw new ServiceUnavailableException('Agent scope is ambiguous');return rows[0]??null;
  }

  private async guardAgentMutation<T>(tenantId:string,agentId:string,operation:string,requestHash:string,
    authority:CameraScopeAuthorization|undefined,mutation:(session:ClientSession)=>Promise<T>,moving=false):Promise<T>{
    if(!authority?.actorId||!this.scopeCommands||!this.scopeAuthority)throw new ServiceUnavailableException('Agent authority unavailable');
    const ids=async(session:ClientSession)=>{const rows=await this.cameraModel.find({tenantId,agentId}).select({id:1}).limit(5001).session(session).lean<CameraEntity[]>().exec();
      if(rows.length>5000)throw new ServiceUnavailableException('Agent camera cohort exceeds limit');
      if(moving&&rows.length)throw new ConflictException('Move cameras before moving their agent');return rows.map(row=>row.id).sort();};
    const block=await this.scopeCommands.reserve({tenantId,operation,targetId:agentId,requestHash,
      actor:{principalType:authority.principalType,principalId:authority.actorId,requiredPermission:operation==='agent.delete'?'topology.agents.delete':'topology.agents.write'}},
      async session=>{const values=[];for(const id of await ids(session))values.push(await this.scopeCommands.canonical(session,tenantId,id));return values;});
    let result!:T;try{
      await this.scopeCommands.block(block,this.scopeAuthority);
      await this.scopeCommands.apply(block,authority.authorize,ids,async session=>{result=await mutation(session);});
    }catch(error){try{await this.scopeCommands.cancel(block);}catch{/* Retain the exact command if scope or commit outcome is unknown. */}
      try{await this.scopeCommands.deliver(tenantId,block.commandId,this.scopeAuthority);}catch{/* Retain confirmation for recovery. */}throw error;}
    try{await this.scopeCommands.deliver(tenantId,block.commandId,this.scopeAuthority);}catch{/* Retain confirmation for recovery. */}return result;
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

  async delete(id: string, tenantId: string, authority?:CameraScopeAuthorization) {
    const trimmed = id.trim();
    if (!trimmed) {
      return { id: trimmed };
    }
    await this.guardAgentMutation(tenantId,trimmed,'agent.delete',ruleEpisodeHash({tenantId,id:trimmed,actorId:authority?.actorId}),authority,async session => {
      const agent = await this.agentModel.findOne({ id: trimmed, tenantId }).session(session).lean<AgentEntity | null>().exec();
      if (!agent||agent.siteId!==authority?.expectedAgentSite)throw new ServiceUnavailableException('Agent scope changed; reload the agent');
      await this.sites.assertActive(agent.siteId, tenantId, session);
      await this.cameraModel.deleteMany({ tenantId, agentId: trimmed }).session(session).exec();
      await this.zoneModel.deleteMany({ tenantId, floorId: trimmed }).session(session).exec();
      await this.agentModel.deleteOne({ id: trimmed, tenantId }).session(session).exec();
    });
    return { id: trimmed };
  }
}

function randomId() {
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

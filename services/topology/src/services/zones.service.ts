import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, FilterQuery, Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { SiteEntity } from '../models/site.model';
import { CameraEntity } from '../models/camera.model';
import type { ZoneBounds } from '../models/zone.model';
import { ZoneEntity } from '../models/zone.model';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import {GenericCameraScopeCommandService} from './generic-camera-scope-command.service';
import {GenericCameraAuthorityClient} from './generic-camera-authority.client';
import type {CameraScopeAuthorization} from './cameras.service';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import { SitesService } from './sites.service';

type ZoneRegistryPayload = {
  id: string;
  floorId: string;
  name: string;
  bounds: ZoneBounds;
};

export type ZoneUpsertScope = {
  id: string;
  floorId: string;
  siteId: string;
  current?: { floorId: string; siteId: string; documentId?: string };
};

@Injectable()
export class ZonesService {
  constructor(
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    private readonly topologySyncOutbox: TopologySyncOutboxService,
    private readonly sites: SitesService = undefined!,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity> = undefined!,
    @InjectModel(SiteEntity.name)
    private readonly siteModel: Model<SiteEntity> = undefined!,
    private readonly scopeCommands:GenericCameraScopeCommandService = undefined!,
    private readonly scopeAuthority:GenericCameraAuthorityClient = undefined!,
  ) {}

  async list(tenantId: string): Promise<ZoneRegistryPayload[]> {
    const docs = await this.zoneModel.find({ tenantId }).lean<ZoneEntity[]>().exec();
    return docs.map((doc) => ({
      id: doc.id,
      floorId: doc.floorId,
      name: doc.name,
      bounds: doc.bounds,
    }));
  }

  private upsertTarget(input: Record<string, unknown>) {
    const id =
      this.normalizeId(
        typeof input.id === 'string' && input.id
          ? input.id
          : `${String(input.floorId ?? '')}-${String(input.name ?? '')}`,
      );
    return { id, floorId: String(input.floorId ?? '').trim() };
  }

  async resolveUpsertScope(input: Record<string, unknown>, tenantId: string, session?: ClientSession | null): Promise<ZoneUpsertScope> {
    const target = this.upsertTarget(input);
    if (!target.id || !target.floorId) throw new BadRequestException('zone id and floorId are required');
    const rows = await this.zoneModel.find({ tenantId, id: target.id }).limit(2).session(session ?? null).lean<Array<ZoneEntity & { _id?: unknown }>>().exec();
    if (rows.length > 1) throw new ConflictException('Zone target is ambiguous');
    const floorSite = async (floorId: string) => {
      const floors = await this.agentModel.find({ tenantId, id: floorId }).limit(2).session(session ?? null).lean<AgentEntity[]>().exec();
      if (floors.length !== 1 || !floors[0].siteId) throw new ConflictException('Zone floor is unavailable or ambiguous');
      const sites = await this.siteModel.find({ tenantId, id: floors[0].siteId, status: { $ne: 'archived' } })
        .limit(2).session(session ?? null).lean<SiteEntity[]>().exec();
      if (sites.length !== 1) throw new ConflictException('Zone site is unavailable or ambiguous');
      return floors[0].siteId;
    };
    const siteId = await floorSite(target.floorId);
    const current = rows[0];
    return { ...target, siteId, ...(current ? { current: {
      floorId: current.floorId,
      siteId: current.floorId === target.floorId ? siteId : await floorSite(current.floorId),
      ...(current._id ? { documentId: String(current._id) } : {}),
    } } : {}) };
  }

  async upsert(input: Record<string, unknown>, tenantId: string, authorizedScope?: ZoneUpsertScope,authority?:CameraScopeAuthorization) {
    const target = this.upsertTarget(input);
    const payload = {
      ...target,
      tenantId,
      name: String(input.name ?? '').trim(),
      bounds: input.bounds as ZoneBounds,
    };
    await this.assertNoOverlap(tenantId, payload.floorId, payload.bounds, target.id);
    let doc: ZoneEntity | null;
    try {
      doc = await this.guardZoneMutation(tenantId,[target.id],'zone.upsert',ruleEpisodeHash({tenantId,input,actorId:authority?.actorId}),authority,async session => {
        if (authorizedScope) {
          if (!session) throw new ServiceUnavailableException('Zone authorization requires an owner transaction');
          const currentScope = await this.resolveUpsertScope(input, tenantId, session);
          if (JSON.stringify(currentScope) !== JSON.stringify(authorizedScope))
            throw new ConflictException('Zone parent or target changed; reload the zone');
        }
        await this.assertNoOverlap(tenantId,payload.floorId,payload.bounds,target.id,session);
        // Site fences serialize official floor moves/deletes with this authorization snapshot.
        await this.sites.assertActiveAgent(payload.floorId, tenantId, session);
        await this.sites.assertActiveZone(target.id, tenantId, true, session);
        const updated = await this.zoneModel
          .findOneAndUpdate({ tenantId, id: target.id }, payload, {
            new: true,
            upsert: true,
            setDefaultsOnInsert: true,
            session,
          })
          .lean<ZoneEntity>()
          .exec();
        if (updated) {
          await this.topologySyncOutbox.appendZoneUpsert(session, tenantId, updated);
        }
        return updated;
      },!!authorizedScope?.current&&authorizedScope.current.floorId!==target.floorId);
    } catch (error) {
      if (authorizedScope && error && typeof error === 'object' && 'code' in error && error.code === 11000)
        throw new ConflictException('Zone parent or target changed; reload the zone');
      throw error;
    }
    if (authorizedScope && !doc) throw new ConflictException('Zone parent or target changed; reload the zone');
    return { ...doc };
  }

  async delete(id: string, tenantId: string, authority?:CameraScopeAuthorization) {
    const normalized = this.normalizeId(id);
    const zoneIds = normalized === id ? [normalized] : [normalized, id];
    const result = await this.guardZoneMutation(tenantId,zoneIds,'zone.delete',ruleEpisodeHash({tenantId,id:normalized,actorId:authority?.actorId}),authority,async session => {
      const current=await this.sites.assertActiveZone(normalized, tenantId, false, session);
      if(!current||current.floorId!==authority?.expectedZoneFloor)throw new ConflictException('Zone scope changed; reload the zone');
      const cameras = await this.cameraModel
        .find({ tenantId, zoneId: { $in: zoneIds } })
        .session(session)
        .lean<CameraEntity[]>()
        .exec();
      if (cameras.length > 0) {
        await this.cameraModel.deleteMany({ tenantId, zoneId: { $in: zoneIds } }).session(session).exec();
      }
      const deleted = await this.zoneModel.deleteOne({ id: normalized, tenantId }).session(session).exec();
      if (deleted.deletedCount) {
        for (const camera of cameras) {
          await this.topologySyncOutbox.appendCameraDelete(session, tenantId, camera.id);
        }
        await this.topologySyncOutbox.appendZoneDelete(session, tenantId, normalized);
      }
      return deleted;
    });
    if (!result.deletedCount) {
      throw new BadRequestException(`Zone ${id} not found`);
    }
    return { id };
  }

  private async guardZoneMutation<T>(tenantId:string,zoneIds:string[],operation:string,requestHash:string,
    authority:CameraScopeAuthorization|undefined,mutation:(session:ClientSession)=>Promise<T>,moving=false):Promise<T>{
    if(!authority?.actorId||!this.scopeCommands||!this.scopeAuthority)throw new ServiceUnavailableException('Zone authority unavailable');
    const ids=async(session:ClientSession)=>{const rows=await this.cameraModel.find({tenantId,zoneId:{$in:zoneIds}}).select({id:1}).limit(5001).session(session).lean<CameraEntity[]>().exec();
      if(rows.length>5000)throw new ServiceUnavailableException('Zone camera cohort exceeds limit');
      if(moving&&rows.length)throw new ConflictException('Move cameras before moving their zone');return rows.map(row=>row.id).sort();};
    const block=await this.scopeCommands.reserve({tenantId,operation,targetId:zoneIds[0],requestHash,
      actor:{principalType:authority.principalType,principalId:authority.actorId,requiredPermission:operation==='zone.delete'?'topology.zones.delete':'topology.zones.write'}},
      async session=>{const values=[];for(const id of await ids(session))values.push(await this.scopeCommands.canonical(session,tenantId,id));return values;});
    let result!:T;try{await this.scopeCommands.block(block,this.scopeAuthority);await this.scopeCommands.apply(block,authority.authorize,ids,async session=>{result=await mutation(session);});}
    catch(error){try{await this.scopeCommands.cancel(block);}catch{/* Preserve unresolved command. */}try{await this.scopeCommands.deliver(tenantId,block.commandId,this.scopeAuthority);}catch{/* Recover the committed outbox. */}throw error;}
    try{await this.scopeCommands.deliver(tenantId,block.commandId,this.scopeAuthority);}catch{/* Recover the committed outbox. */}return result;
  }

  private normalizeId(value: string) {
    return value.trim().toLowerCase().replace(/\s+/g, '-');
  }

  private rectanglesOverlap(a: ZoneBounds, b: ZoneBounds) {
    const ax2 = a.x + a.width;
    const ay2 = a.y + a.height;
    const bx2 = b.x + b.width;
    const by2 = b.y + b.height;
    return !(ax2 <= b.x || bx2 <= a.x || ay2 <= b.y || by2 <= a.y);
  }

  private async assertNoOverlap(
    tenantId: string,
    floorId: string,
    bounds: ZoneBounds,
    excludeId?: string,
    session?:ClientSession|null,
  ) {
    const filter: FilterQuery<ZoneEntity> = { tenantId, floorId };
    if (excludeId) {
      filter.id = { $ne: excludeId };
    }
    const zones = await this.zoneModel.find(filter).session(session??null).lean<ZoneEntity[]>().exec();
    const overlapping = zones.find((zone) => this.rectanglesOverlap(zone.bounds, bounds));
    if (overlapping) {
      throw new BadRequestException(
        `Zone overlaps with ${overlapping.name} on floor ${floorId}. Adjust coordinates.`,
      );
    }
  }
}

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

  async upsert(input: Record<string, unknown>, tenantId: string, authorizedScope?: ZoneUpsertScope) {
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
      doc = await this.topologySyncOutbox.withTransaction('zone upsert', async (session) => {
        if (authorizedScope) {
          if (!session) throw new ServiceUnavailableException('Zone authorization requires an owner transaction');
          const currentScope = await this.resolveUpsertScope(input, tenantId, session);
          if (JSON.stringify(currentScope) !== JSON.stringify(authorizedScope))
            throw new ConflictException('Zone parent or target changed; reload the zone');
        }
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
      });
    } catch (error) {
      if (authorizedScope && error && typeof error === 'object' && 'code' in error && error.code === 11000)
        throw new ConflictException('Zone parent or target changed; reload the zone');
      throw error;
    }
    if (authorizedScope && !doc) throw new ConflictException('Zone parent or target changed; reload the zone');
    return { ...doc };
  }

  async delete(id: string, tenantId: string) {
    const normalized = this.normalizeId(id);
    const zoneIds = normalized === id ? [normalized] : [normalized, id];
    const result = await this.topologySyncOutbox.withTransaction('zone delete', async (session) => {
      await this.sites.assertActiveZone(normalized, tenantId, false, session);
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
  ) {
    const filter: FilterQuery<ZoneEntity> = { tenantId, floorId };
    if (excludeId) {
      filter.id = { $ne: excludeId };
    }
    const zones = await this.zoneModel.find(filter).lean<ZoneEntity[]>().exec();
    const overlapping = zones.find((zone) => this.rectanglesOverlap(zone.bounds, bounds));
    if (overlapping) {
      throw new BadRequestException(
        `Zone overlaps with ${overlapping.name} on floor ${floorId}. Adjust coordinates.`,
      );
    }
  }
}

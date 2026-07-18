import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import type { Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { CameraEntity } from '../models/camera.model';
import { SiteEntity } from '../models/site.model';
import { ZoneEntity } from '../models/zone.model';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';

@Injectable()
export class SitesService {
  constructor(
    @InjectModel(SiteEntity.name)
    private readonly siteModel: Model<SiteEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
    private readonly topologySyncOutbox: TopologySyncOutboxService,
  ) {}

  async list(tenantId: string) {
    const docs = (await this.siteModel
      .find({ tenantId })
      .sort({ name: 1 })
      .lean()
      .exec()) as Array<SiteEntity>;
    return {
      data: docs.map((doc) => ({
        id: doc.id,
        tenantId: doc.tenantId,
        name: doc.name,
        groupId: doc.groupId,
      })),
    };
  }

  async upsert(input: Record<string, unknown>, tenantId: string) {
    const id = (typeof input.id === 'string' && input.id.trim()) || randomUUID();
    const payload = {
      id,
      tenantId,
      name: String(input.name ?? '').trim(),
      groupId: typeof input.groupId === 'string' ? input.groupId.trim() : undefined,
    };
    const doc = await this.topologySyncOutbox.withTransaction('site upsert', async (session) => {
      const updated = await this.siteModel
        .findOneAndUpdate({ tenantId, id }, payload, {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
          session,
        })
        .lean<SiteEntity>()
        .exec();
      if (updated) {
        await this.topologySyncOutbox.appendSiteUpsert(session, tenantId, updated);
      }
      return updated;
    });

    return doc;
  }

  async delete(id: string, tenantId: string) {
    const trimmed = id.trim();
    if (!trimmed) {
      return { id: trimmed };
    }

    await this.topologySyncOutbox.withTransaction('site delete', async (session) => {
      const [site, agents] = await Promise.all([
        this.siteModel
          .findOne({ id: trimmed, tenantId })
          .session(session)
          .lean<SiteEntity | null>()
          .exec(),
        this.agentModel
          .find({ tenantId, siteId: trimmed }, { id: 1 })
          .session(session)
          .lean<Array<Pick<AgentEntity, 'id'>>>()
          .exec(),
      ]);
      const agentIds = agents.map((agent) => agent.id).filter(Boolean);
      const zoneFilter =
        agentIds.length > 0
          ? { tenantId, floorId: { $in: agentIds } }
          : { tenantId, floorId: { $in: [] } };
      const cameraFilter =
        agentIds.length > 0
          ? {
              tenantId,
              $or: [{ siteId: trimmed }, { agentId: { $in: agentIds } }],
            }
          : { tenantId, siteId: trimmed };
      const [zones, cameras] = await Promise.all([
        this.zoneModel.find(zoneFilter).session(session).lean<ZoneEntity[]>().exec(),
        this.cameraModel.find(cameraFilter).session(session).lean<CameraEntity[]>().exec(),
      ]);

      if (zones.length > 0) {
        await this.zoneModel.deleteMany(zoneFilter).session(session).exec();
      }
      if (cameras.length > 0) {
        await this.cameraModel.deleteMany(cameraFilter).session(session).exec();
      }
      if (agentIds.length > 0) {
        await this.agentModel.deleteMany({ tenantId, siteId: trimmed }).session(session).exec();
      }
      await this.siteModel.deleteOne({ id: trimmed, tenantId }).session(session).exec();

      for (const camera of cameras) {
        await this.topologySyncOutbox.appendCameraDelete(session, tenantId, camera.id);
      }
      for (const zone of zones) {
        await this.topologySyncOutbox.appendZoneDelete(session, tenantId, zone.id);
      }
      if (site) {
        await this.topologySyncOutbox.appendSiteDelete(session, tenantId, site.id);
      }
    });
    return { id: trimmed };
  }
}

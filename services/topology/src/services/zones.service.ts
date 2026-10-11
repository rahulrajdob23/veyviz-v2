import {
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { FilterQuery, Model } from 'mongoose';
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

@Injectable()
export class ZonesService {
  constructor(
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    private readonly topologySyncOutbox: TopologySyncOutboxService,
    private readonly sites: SitesService = undefined!,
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

  async upsert(input: Record<string, unknown>, tenantId: string) {
    const id =
      this.normalizeId(
        typeof input.id === 'string' && input.id
          ? input.id
          : `${String(input.floorId ?? '')}-${String(input.name ?? '')}`,
      );
    const payload = {
      id,
      tenantId,
      floorId: String(input.floorId ?? '').trim(),
      name: String(input.name ?? '').trim(),
      bounds: input.bounds as ZoneBounds,
    };
    await this.assertNoOverlap(tenantId, payload.floorId, payload.bounds, id);
    const doc = await this.topologySyncOutbox.withTransaction('zone upsert', async (session) => {
      await this.sites.assertActiveAgent(payload.floorId, tenantId, session);
      await this.sites.assertActiveZone(id, tenantId, true, session);
      const updated = await this.zoneModel
        .findOneAndUpdate({ tenantId, id }, payload, {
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

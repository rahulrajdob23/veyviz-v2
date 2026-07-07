import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type {
  TopologySyncChange,
  TopologySyncChangesResponse,
  TopologySyncEntityType,
  TopologySyncSnapshot,
} from '@veyviz/shared';
import type { Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraEntity } from '../models/camera.model';
import { SiteEntity } from '../models/site.model';
import { TopologySyncEventEntity } from '../models/topology-sync-event.model';
import { ZoneEntity } from '../models/zone.model';
import {
  toTopologySyncCamera,
  toTopologySyncCameraCalibration,
  toTopologySyncSite,
  toTopologySyncZone,
} from './topology-sync.utils';

@Injectable()
export class TopologySyncService {
  constructor(
    @InjectModel(SiteEntity.name)
    private readonly siteModel: Model<SiteEntity>,
    @InjectModel(ZoneEntity.name)
    private readonly zoneModel: Model<ZoneEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(CameraCalibrationEntity.name)
    private readonly cameraCalibrationModel: Model<CameraCalibrationEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @InjectModel(TopologySyncEventEntity.name)
    private readonly topologySyncEventModel: Model<TopologySyncEventEntity>,
  ) {}

  async getSnapshot(tenantId: string): Promise<{ data: TopologySyncSnapshot }> {
    const [sites, zones, cameras, cameraCalibrations, agents, latestEvent] = await Promise.all([
      this.siteModel.find({ tenantId }).sort({ name: 1 }).lean<SiteEntity[]>().exec(),
      this.zoneModel.find({ tenantId }).sort({ name: 1 }).lean<ZoneEntity[]>().exec(),
      this.cameraModel.find({ tenantId }).sort({ name: 1 }).lean<CameraEntity[]>().exec(),
      this.cameraCalibrationModel
        .find({ tenantId, status: 'published' })
        .sort({ registryId: 1, calibrationVersion: -1 })
        .lean<CameraCalibrationEntity[]>()
        .exec(),
      this.agentModel.find({ tenantId }).lean<AgentEntity[]>().exec(),
      this.topologySyncEventModel
        .findOne({ tenantId })
        .sort({ seq: -1 })
        .lean<TopologySyncEventEntity | null>()
        .exec(),
    ]);

    const agentSiteById = new Map<string, string>();
    for (const agent of agents) {
      agentSiteById.set(agent.id, agent.siteId);
    }
    const latestCalibrationByCamera = new Map<string, CameraCalibrationEntity>();
    for (const calibration of cameraCalibrations) {
      if (!latestCalibrationByCamera.has(calibration.registryId)) {
        latestCalibrationByCamera.set(calibration.registryId, calibration);
      }
    }

    return {
      data: {
        sites: sites.map((site) => toTopologySyncSite(site)),
        zones: zones.map((zone) => toTopologySyncZone(zone, agentSiteById.get(zone.floorId))),
        cameras: cameras.map((camera) => toTopologySyncCamera(camera)),
        cameraCalibrations: Array.from(latestCalibrationByCamera.values()).map((calibration) =>
          toTopologySyncCameraCalibration(calibration),
        ),
        nextCursor: latestEvent ? String(latestEvent.seq) : '0',
      },
    };
  }

  async listChanges(
    tenantId: string,
    after?: string,
    limit = 100,
    entityTypes?: TopologySyncEntityType[],
  ): Promise<{ data: TopologySyncChangesResponse }> {
    const normalizedAfter = this.parseCursor(after);
    const normalizedLimit = Math.max(1, Math.min(Math.trunc(limit), 500));
    const normalizedEntityTypes = Array.from(
      new Set((Array.isArray(entityTypes) ? entityTypes : []).filter(Boolean)),
    );
    const filter: Record<string, unknown> = {
      tenantId,
      seq: { $gt: normalizedAfter },
    };
    if (normalizedEntityTypes.length) {
      filter.entityType = { $in: normalizedEntityTypes };
    }

    const events = await this.topologySyncEventModel
      .find(filter)
      .sort({ seq: 1 })
      .limit(normalizedLimit)
      .lean<TopologySyncEventEntity[]>()
      .exec();

    const changes: TopologySyncChange[] = events.map((event) => ({
      cursor: String(event.seq),
      eventId: event.eventId,
      type: event.type,
      entityType: event.entityType,
      entityId: event.entityId,
      occurredAt: event.occurredAt.toISOString(),
      schemaVersion: event.schemaVersion,
      entityVersion: event.entityVersion,
      payload: event.payload as TopologySyncChange['payload'],
      tombstone: event.tombstone as TopologySyncChange['tombstone'],
    }));

    return {
      data: {
        changes,
        nextCursor: changes.length ? changes[changes.length - 1]?.cursor : after,
      },
    };
  }

  private parseCursor(cursor?: string) {
    if (!cursor?.trim()) {
      return 0;
    }
    const value = Number(cursor.trim());
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new BadRequestException('after must be a non-negative integer cursor');
    }
    return value;
  }
}

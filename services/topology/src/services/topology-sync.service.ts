import { CameraCalibrationCompiledSchema } from '@veyviz/shared/dist/domain/camera-calibration';
import { BadRequestException, GoneException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type {
  TopologySyncChange,
  TopologySyncChangesResponse,
  TopologySyncEntityType,
  TopologySyncSnapshot,
} from '@veyviz/shared';
import type { ClientSession, Model } from 'mongoose';
import { AiRuleCriteriaEntity } from '../models/ai-rule-criteria.model';
import { AgentEntity } from '../models/agent.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraEntity } from '../models/camera.model';
import { SiteEntity } from '../models/site.model';
import { TopologySyncEventEntity } from '../models/topology-sync-event.model';
import { ZoneEntity } from '../models/zone.model';
import {
  toTopologySyncAiRuleCriteria,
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
    @InjectModel(AiRuleCriteriaEntity.name)
    private readonly criteriaModel: Model<AiRuleCriteriaEntity>,
  ) {}

  async getSnapshot(tenantId: string, includeMeasurementConfig = false): Promise<{ data: TopologySyncSnapshot }> {
    const session = await this.topologySyncEventModel.db.startSession();
    try {
      return (await session.withTransaction(() => this.readSnapshot(tenantId, session, includeMeasurementConfig), {
        readConcern: { level: 'snapshot' },
      })) as { data: TopologySyncSnapshot };
    } finally {
      await session.endSession();
    }
  }

  private async readSnapshot(
    tenantId: string,
    session: ClientSession,
    includeMeasurementConfig: boolean,
  ): Promise<{ data: TopologySyncSnapshot }> {
    // Mongo transaction operations must run sequentially on the same session.
    const [sites, zones, cameras, cameraCalibrations, agents, latestEvent] = [
      await this.siteModel
        .find({ tenantId })
        .session(session)
        .sort({ name: 1 })
        .lean<SiteEntity[]>()
        .exec(),
      await this.zoneModel
        .find({ tenantId })
        .session(session)
        .sort({ name: 1 })
        .lean<ZoneEntity[]>()
        .exec(),
      await this.cameraModel
        .find({ tenantId })
        .session(session)
        .sort({ name: 1 })
        .lean<CameraEntity[]>()
        .exec(),
      await this.cameraCalibrationModel
        .find({ tenantId, calibrationVersion: { $exists: true } })
        .session(session)
        .sort({ registryId: 1, calibrationVersion: -1 })
        .lean<CameraCalibrationEntity[]>()
        .exec(),
      await this.agentModel.find({ tenantId }).session(session).lean<AgentEntity[]>().exec(),
      await this.topologySyncEventModel
        .findOne({ tenantId })
        .session(session)
        .sort({ seq: -1 })
        .lean<TopologySyncEventEntity | null>()
        .exec(),
    ];

    const criteria = await this.criteriaModel
      .find({ tenantId, active: true })
      .session(session)
      .sort({ registryId: 1, ruleId: 1 })
      .lean<AiRuleCriteriaEntity[]>()
      .exec();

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
        cameraCalibrations: Array.from(latestCalibrationByCamera.values())
          .filter((calibration) => calibration.status === 'published')
          .map(calibration => toTopologySyncCameraCalibration(calibration, includeMeasurementConfig)),
        aiRuleCriteria: criteria
          .filter(
            (row) =>
              latestCalibrationByCamera.get(row.registryId)?.status === 'published' &&
              latestCalibrationByCamera.get(row.registryId)?.calibrationVersion ===
                row.calibrationVersion,
          )
          .map(toTopologySyncAiRuleCriteria),
        nextCursor: latestEvent ? String(latestEvent.seq) : '0',
      },
    };
  }

  async listChanges(
    tenantId: string,
    after?: string,
    limit = 100,
    entityTypes?: TopologySyncEntityType[],
    includeMeasurementConfig = false,
  ): Promise<{ data: TopologySyncChangesResponse }> {
    const normalizedAfter = this.parseCursor(after);
    const [earliest, latest] = await Promise.all([
      this.topologySyncEventModel
        .findOne({ tenantId })
        .sort({ seq: 1 })
        .lean<TopologySyncEventEntity>()
        .exec(),
      this.topologySyncEventModel
        .findOne({ tenantId })
        .sort({ seq: -1 })
        .lean<TopologySyncEventEntity>()
        .exec(),
    ]);
    const floor = earliest ? earliest.seq - 1 : 0;
    if (normalizedAfter < floor || normalizedAfter > (latest?.seq ?? 0)) {
      throw new GoneException({
        code: 'topology_cursor_expired',
        message: 'Fetch GET /api/topology/snapshot before resuming changes',
        snapshotPath: '/api/topology/snapshot',
        minimumCursor: String(floor),
      });
    }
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

    // A publication may emit several rule tombstones/upserts and a calibration event.
    // Finish that transaction before advancing the cursor, even when it exceeds the page target.
    const tail = events[events.length - 1];
    if (events.length === normalizedLimit && tail?.correlationId) {
      const remainder = await this.topologySyncEventModel
        .find({
          ...filter,
          seq: { $gt: tail.seq },
          correlationId: tail.correlationId,
        })
        .sort({ seq: 1 })
        .lean<TopologySyncEventEntity[]>()
        .exec();
      events.push(...remainder);
    }

    const changes: TopologySyncChange[] = events.map((event) => ({
      cursor: String(event.seq),
      eventId: event.eventId,
      ...(event.correlationId ? { publicationId: event.correlationId } : {}),
      type: event.type,
      entityType: event.entityType,
      entityId: event.entityId,
      occurredAt: event.occurredAt.toISOString(),
      schemaVersion: event.schemaVersion,
      entityVersion: event.entityVersion,
      payload: event.entityType === 'cameraCalibration' && event.payload
        ? includeMeasurementConfig && event.payload.measurementConfigProjection
          ? CameraCalibrationCompiledSchema.parse(event.payload)
          : (({ measurementConfigProjection, ...legacy }) => legacy)(event.payload) as TopologySyncChange['payload']
        : event.payload as TopologySyncChange['payload'],
      tombstone: event.tombstone as TopologySyncChange['tombstone'],
    }));

    return {
      data: {
        changes,
        nextCursor: changes.length
          ? changes[changes.length - 1]?.cursor
          : String(latest?.seq ?? normalizedAfter),
      },
    };
  }

  private parseCursor(cursor?: string) {
    if (!cursor?.trim()) {
      return 0;
    }
    const value = Number(cursor.trim());
    if (!/^\d+$/.test(cursor.trim()) || !Number.isSafeInteger(value) || value < 0) {
      throw new BadRequestException('after must be a non-negative integer cursor');
    }
    return value;
  }
}

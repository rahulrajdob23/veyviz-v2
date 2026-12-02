import { CameraCalibrationCompiledSchema } from '@veyviz/shared/dist/domain/camera-calibration';
import { AiClientProjectionReadinessContextSchema } from '@veyviz/contracts/dist/ai-client-delivery-v1';
import { BadRequestException, GoneException, Injectable, ServiceUnavailableException } from '@nestjs/common';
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
import { MeasurementConfigProjectionOutboxEntity } from '../models/drawing-revisions.model';
import { SiteEntity } from '../models/site.model';
import { publishedCalibrationSyncEventFilter, TopologySyncEventEntity } from '../models/topology-sync-event.model';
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
    @InjectModel(MeasurementConfigProjectionOutboxEntity.name)
    private readonly projectionModel: Model<MeasurementConfigProjectionOutboxEntity> = undefined!,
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

  async getManagedProjection(tenantId: string, camera: CameraEntity) {
    const scope = { tenantId, registryId: camera.id };
    const session = await this.topologySyncEventModel.db.startSession();
    try {
      return await session.withTransaction(async () => {
        const calibration = await this.cameraCalibrationModel.findOne({ ...scope, calibrationVersion: { $exists: true } })
          .session(session).sort({ calibrationVersion: -1 }).lean<CameraCalibrationEntity>().exec();
        if (!calibration || calibration.status !== 'published') return { data: null };
        if (calibration.agentId !== camera.agentId || calibration.siteId !== camera.siteId ||
          calibration.cameraId !== camera.cameraId) {
          throw new ServiceUnavailableException('Managed readiness camera changed');
        }

        const issued = await this.projectionModel.findOne({ ...scope, calibrationVersion: calibration.calibrationVersion })
          .session(session).sort({ projectionSeq: -1 }).lean<MeasurementConfigProjectionOutboxEntity>().exec();
        const projection = issued?.projection;
        if (!issued || !projection || projection.tenantId !== tenantId || projection.registryId !== camera.id ||
          projection.cameraId !== camera.cameraId || projection.siteId !== camera.siteId ||
          projection.calibrationVersion !== calibration.calibrationVersion || projection.projectionSeq !== issued.projectionSeq) {
          throw new ServiceUnavailableException('Managed readiness projection is unavailable');
        }

        const publication = await this.topologySyncEventModel.findOne(publishedCalibrationSyncEventFilter(tenantId, calibration))
          .session(session).sort({ seq: -1 }).lean<TopologySyncEventEntity>().exec();
        const context = AiClientProjectionReadinessContextSchema.safeParse({ agentId: camera.agentId,
          streamVariant: calibration.frame.streamVariant, topologyCursor: String(publication?.seq) });
        if (!context.success) throw new ServiceUnavailableException('Managed readiness publication is unavailable');
        return { data: projection, readinessContext: context.data };
      }, { readConcern: { level: 'snapshot' } });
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
    const published = Array.from(latestCalibrationByCamera.values())
      .filter((calibration) => calibration.status === 'published');
    const camerasByRegistry = new Map(cameras.map(camera => [camera.id, camera]));
    const issuedCalibrations = published.filter(calibration => {
      const camera = camerasByRegistry.get(calibration.registryId);
      return camera?.tenantId === tenantId && camera.cameraId === calibration.cameraId &&
        camera.siteId === calibration.siteId;
    });
    const issued = new Map<string, MeasurementConfigProjectionOutboxEntity['projection']>();
    if (includeMeasurementConfig && issuedCalibrations.length) {
      if (!this.projectionModel)
        throw new ServiceUnavailableException('Issued measurement configuration is unavailable');
      // Reuse the durable handoff in this snapshot transaction, not a freshly timestamped rebuild.
      const projections = await this.projectionModel.aggregate<MeasurementConfigProjectionOutboxEntity>([
        { $match: { tenantId, $or: issuedCalibrations.map(({ registryId, calibrationVersion }) => ({ registryId, calibrationVersion })) } },
        { $sort: { registryId: 1, calibrationVersion: 1, projectionSeq: -1 } },
        { $group: { _id: { registryId: '$registryId', calibrationVersion: '$calibrationVersion' }, row: { $first: '$$ROOT' } } },
        { $replaceRoot: { newRoot: '$row' } },
      ]).session(session).exec();
      for (const row of projections) {
        const key = JSON.stringify([row.registryId, row.calibrationVersion]);
        if (row.tenantId !== tenantId || row.projection?.tenantId !== tenantId ||
          row.projection.registryId !== row.registryId || row.projection.calibrationVersion !== row.calibrationVersion ||
          row.projection.projectionSeq !== row.projectionSeq || issued.has(key))
          throw new ServiceUnavailableException('Issued measurement configuration is inconsistent');
        issued.set(key, row.projection);
      }
    }

    return {
      data: {
        sites: sites.map((site) => toTopologySyncSite(site)),
        zones: zones.map((zone) => toTopologySyncZone(zone, agentSiteById.get(zone.floorId))),
        cameras: cameras.map((camera) => toTopologySyncCamera(camera)),
        cameraCalibrations: published.map(calibration => toTopologySyncCameraCalibration(
          includeMeasurementConfig ? { ...calibration,
            measurementConfigProjection: issued.get(JSON.stringify([calibration.registryId, calibration.calibrationVersion])),
          } : calibration, includeMeasurementConfig)),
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

import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import type { ClientSession, Model } from 'mongoose';
import type { CameraCalibrationTombstone } from '@veyviz/shared';
import type {
  TopologySyncEntityType,
  TopologySyncEventType,
} from '../models/topology-sync-event.model';
import { AgentEntity } from '../models/agent.model';
import type { CameraCalibrationEntity } from '../models/camera-calibration.model';
import type { CameraEntity } from '../models/camera.model';
import { SyncCounterEntity } from '../models/sync-counter.model';
import type { SiteEntity } from '../models/site.model';
import { TopologySyncEventEntity } from '../models/topology-sync-event.model';
import type { ZoneEntity } from '../models/zone.model';
import {
  toTopologySyncCamera,
  toTopologySyncCameraCalibration,
  toTopologySyncSite,
  toTopologySyncZone,
} from './topology-sync.utils';

@Injectable()
export class TopologySyncOutboxService {
  private readonly logger = new Logger(TopologySyncOutboxService.name);

  constructor(
    @InjectModel(TopologySyncEventEntity.name)
    private readonly topologySyncEventModel: Model<TopologySyncEventEntity>,
    @InjectModel(SyncCounterEntity.name)
    private readonly syncCounterModel: Model<SyncCounterEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
  ) {}

  async withTransaction<T>(
    operationLabel: string,
    operation: (session: ClientSession | null) => Promise<T>,
  ): Promise<T> {
    if (this.allowNonTransactionalFallback()) {
      this.logger.warn(
        `${operationLabel} is using explicit non-transactional topology sync outbox fallback; use only for pre-onboarding/standalone Mongo runtimes.`,
      );
      return operation(null);
    }

    const session = await this.topologySyncEventModel.db.startSession();
    try {
      let value!: T;
      await session.withTransaction(async () => {
        value = await operation(session);
      });
      return value;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/Transaction numbers are only allowed|replica set|standalone/i.test(message)) {
        throw new ServiceUnavailableException(
          `${operationLabel} requires MongoDB transaction support; topology sync requires replica set transactions`,
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async appendSiteUpsert(session: ClientSession | null, tenantId: string, site: SiteEntity) {
    return this.appendEvent(session, tenantId, {
      type: 'topology.site.upsert',
      entityType: 'site',
      entityId: site.id,
      payload: toTopologySyncSite(site),
    });
  }

  async appendSiteDelete(session: ClientSession | null, tenantId: string, siteId: string) {
    return this.appendEvent(session, tenantId, {
      type: 'topology.site.delete',
      entityType: 'site',
      entityId: siteId,
      tombstone: { id: siteId },
    });
  }

  async appendZoneUpsert(session: ClientSession | null, tenantId: string, zone: ZoneEntity) {
    const agent = await this.agentModel
      .findOne({ tenantId, id: zone.floorId })
      .session(session ?? null)
      .lean<AgentEntity | null>()
      .exec();
    return this.appendEvent(session, tenantId, {
      type: 'topology.zone.upsert',
      entityType: 'zone',
      entityId: zone.id,
      payload: toTopologySyncZone(zone, agent?.siteId),
    });
  }

  async appendZoneDelete(session: ClientSession | null, tenantId: string, zoneId: string) {
    return this.appendEvent(session, tenantId, {
      type: 'topology.zone.delete',
      entityType: 'zone',
      entityId: zoneId,
      tombstone: { id: zoneId },
    });
  }

  async appendCameraUpsert(session: ClientSession | null, tenantId: string, camera: CameraEntity) {
    return this.appendEvent(session, tenantId, {
      type: 'topology.camera.upsert',
      entityType: 'camera',
      entityId: camera.id,
      entityVersion: camera.streamPolicy?.version,
      payload: toTopologySyncCamera(camera),
    });
  }

  async appendCameraDelete(session: ClientSession | null, tenantId: string, cameraId: string) {
    return this.appendEvent(session, tenantId, {
      type: 'topology.camera.delete',
      entityType: 'camera',
      entityId: cameraId,
      tombstone: { id: cameraId },
    });
  }

  async appendCameraCalibrationUpsert(
    session: ClientSession | null,
    tenantId: string,
    calibration: CameraCalibrationEntity,
  ) {
    return this.appendEvent(session, tenantId, {
      type: 'topology.cameraCalibration.upsert',
      entityType: 'cameraCalibration',
      entityId: calibration.id,
      entityVersion: calibration.calibrationVersion,
      payload: toTopologySyncCameraCalibration(calibration),
    });
  }

  async appendCameraCalibrationDelete(
    session: ClientSession | null,
    tenantId: string,
    calibrationId: string,
    tombstone: CameraCalibrationTombstone,
  ) {
    return this.appendEvent(session, tenantId, {
      type: 'topology.cameraCalibration.delete',
      entityType: 'cameraCalibration',
      entityId: calibrationId,
      entityVersion: tombstone.calibrationVersion,
      tombstone,
    });
  }

  private async appendEvent(
    session: ClientSession | null,
    tenantId: string,
    input: {
      type: TopologySyncEventType;
      entityType: TopologySyncEntityType;
      entityId: string;
      entityVersion?: number;
      payload?: Record<string, unknown>;
      tombstone?: Record<string, unknown>;
    },
  ) {
    const occurredAt = new Date();
    const counterId = `tenant:${tenantId}:topology`;
    const counter = await this.syncCounterModel
      .findOneAndUpdate(
        { _id: counterId },
        {
          $inc: { nextSeq: 1 },
          $set: { updatedAt: occurredAt },
          $setOnInsert: { _id: counterId },
        },
        {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
          ...(session ? { session } : {}),
        },
      )
      .lean<SyncCounterEntity>()
      .exec();

    const seq = counter?.nextSeq ?? 1;
    await this.topologySyncEventModel.create(
      [
        {
          tenantId,
          seq,
          eventId: randomUUID(),
          type: input.type,
          entityType: input.entityType,
          entityId: input.entityId,
          entityVersion: input.entityVersion,
          schemaVersion: 1,
          occurredAt,
          payload: input.payload,
          tombstone: input.tombstone,
          createdAt: occurredAt,
        },
      ],
      session ? { session } : undefined,
    );
    return seq;
  }

  private allowNonTransactionalFallback() {
    return process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK === 'true';
  }
}

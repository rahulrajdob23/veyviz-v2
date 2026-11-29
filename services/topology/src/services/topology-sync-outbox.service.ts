import { Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { RuntimeConfigDeviceIdentitySource } from './runtime-config-device-identity.source';
import { publishDirectAiTopologyNotice, publishTopologySyncNotice } from './topology-sync-notice';
import { randomUUID } from 'crypto';
import type { ClientSession, Model } from 'mongoose';
import type { CameraCalibrationTombstone } from '@veyviz/shared';
import type {
  TopologySyncEntityType,
  TopologySyncEventType,
} from '../models/topology-sync-event.model';
import type { AiRuleCriteriaEntity } from '../models/ai-rule-criteria.model';
import { AgentEntity } from '../models/agent.model';
import type { CameraCalibrationEntity } from '../models/camera-calibration.model';
import type { CameraEntity } from '../models/camera.model';
import { SyncCounterEntity } from '../models/sync-counter.model';
import type { SiteEntity } from '../models/site.model';
import { TopologySyncEventEntity } from '../models/topology-sync-event.model';
import type { ZoneEntity } from '../models/zone.model';
import {
  toTopologySyncAiRuleCriteria,
  toTopologySyncCamera,
  toTopologySyncCameraCalibration,
  toTopologySyncSite,
  toTopologySyncZone,
} from './topology-sync.utils';

@Injectable()
export class TopologySyncOutboxService {
  private readonly batchIds = new WeakMap<ClientSession, string>();
  private readonly pendingNotices = new WeakMap<ClientSession, Set<string>>();
  private readonly pendingDirectNotices = new WeakMap<ClientSession, Map<string, Set<string>>>();
  private readonly logger = new Logger(TopologySyncOutboxService.name);

  constructor(
    @InjectModel(TopologySyncEventEntity.name)
    private readonly topologySyncEventModel: Model<TopologySyncEventEntity>,
    @InjectModel(SyncCounterEntity.name)
    private readonly syncCounterModel: Model<SyncCounterEntity>,
    @InjectModel(AgentEntity.name)
    private readonly agentModel: Model<AgentEntity>,
    @Optional() private readonly deviceIdentity?: RuntimeConfigDeviceIdentitySource,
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
        this.pendingNotices.set(session, new Set());
        this.pendingDirectNotices.set(session, new Map());
        this.batchIds.set(session, randomUUID());
        value = await operation(session);
      });
      for (const tenantId of this.pendingNotices.get(session) ?? [])
        await this.notifyChanged(tenantId);
      for (const [tenantId, cameras] of this.pendingDirectNotices.get(session) ?? [])
        for (const cameraRef of cameras) await this.notifyDirectAi(tenantId, cameraRef);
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
      this.pendingNotices.delete(session);
      this.pendingDirectNotices.delete(session);
      this.batchIds.delete(session);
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
    const sequence = await this.appendEvent(session, tenantId, {
      type: 'topology.cameraCalibration.upsert',
      entityType: 'cameraCalibration',
      entityId: calibration.id,
      entityVersion: calibration.calibrationVersion,
      payload: toTopologySyncCameraCalibration(calibration, true),
    });
    if (calibration.tenantId === tenantId && calibration.status === 'published' && calibration.registryId &&
        Number.isSafeInteger(calibration.calibrationVersion) && Number(calibration.calibrationVersion) > 0) {
      if (session) {
        const pending = this.pendingDirectNotices.get(session);
        if (pending) {
          const cameras = pending.get(tenantId) ?? new Set<string>();
          cameras.add(calibration.registryId);
          pending.set(tenantId, cameras);
        }
      } else await this.notifyDirectAi(tenantId, calibration.registryId);
    }
    return sequence;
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

  async appendAiRuleCriteriaUpsert(
    session: ClientSession | null,
    tenantId: string,
    row: AiRuleCriteriaEntity,
  ) {
    return this.appendEvent(session, tenantId, {
      type: 'topology.aiRuleCriteria.upsert',
      entityType: 'aiRuleCriteria',
      entityId: row.criteriaRevisionId,
      payload: toTopologySyncAiRuleCriteria(row),
    });
  }

  async appendAiRuleCriteriaDelete(
    session: ClientSession | null,
    tenantId: string,
    row: AiRuleCriteriaEntity,
  ) {
    return this.appendEvent(session, tenantId, {
      type: 'topology.aiRuleCriteria.delete',
      entityType: 'aiRuleCriteria',
      entityId: row.criteriaRevisionId,
      tombstone: {
        id: row.criteriaRevisionId,
        registryId: row.registryId,
        calibrationVersion: row.calibrationVersion,
        ruleId: row.ruleId,
      },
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
          correlationId: session ? this.batchIds.get(session) : undefined,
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
    if (session) this.pendingNotices.get(session)?.add(tenantId);
    else await this.notifyChanged(tenantId);
    return seq;
  }

  private async notifyChanged(tenantId: string) {
    if (!['1', 'true'].includes(process.env.TOPOLOGY_SYNC_MQTT_ENABLED ?? '')) return;
    try {
      if (!this.deviceIdentity) throw new Error('identity source unavailable');
      const associations = await this.deviceIdentity.loadAiWakeAssociations(tenantId, 'topology');
      for (const association of associations.filter((row) => row.family === 'topology'))
        await publishTopologySyncNotice(tenantId, association);
    } catch {
      // A notice is only a hint: committed journal entries remain available through HTTPS polling.
      this.logger.warn(
        'Topology sync wake notification unavailable; clients must recover via HTTPS polling',
      );
    }
  }

  private async notifyDirectAi(tenantId: string, cameraRef: string) {
    if (process.env.AI_CLIENT_MQTT_ENABLED !== 'true') return;
    try {
      const routes = await this.deviceIdentity?.loadDirectAiTopologyRoutes(tenantId, cameraRef) ?? [];
      for (const route of routes) await publishDirectAiTopologyNotice(route);
    } catch {
      this.logger.warn('AI MQTT topology notice unavailable; committed setup remains available through HTTPS');
    }
  }

  private allowNonTransactionalFallback() {
    return process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK === 'true';
  }
}

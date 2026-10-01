import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { InjectModel } from '@nestjs/mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  CameraCalibrationDraftInputSchema,
  type CameraCalibrationDraftInput,
  type CameraCalibrationTombstone,
} from '@veyviz/shared/dist/domain/camera-calibration';
import type { ClientSession, Model } from 'mongoose';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraEntity } from '../models/camera.model';
import { AgentEntity } from '../models/agent.model';
import { ZoneEntity } from '../models/zone.model';
import { resolveCameraByRegistryId } from './camera-registry-lookup';
import { CameraCalibrationFramesService } from './camera-calibration-frames.service';
import { toTopologySyncCameraCalibration } from './topology-sync.utils';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import { AiRuleCriteriaService } from './ai-rule-criteria.service';
import { assertDrawingAlertTypeUsable, type ResolvedAlertType } from './drawing-revisions.service';

type Actor = {
  actorId?: string;
};

@Injectable()
export class CameraCalibrationsService {
  constructor(
    @InjectModel(CameraCalibrationEntity.name)
    private readonly calibrationModel: Model<CameraCalibrationEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    private readonly calibrationFrames: CameraCalibrationFramesService,
    private readonly topologySyncOutbox: TopologySyncOutboxService,
    private readonly aiRuleCriteria: AiRuleCriteriaService,
    @Optional() @InjectModel(AgentEntity.name) private readonly agents?: Model<AgentEntity>,
    @Optional() @InjectModel(ZoneEntity.name) private readonly zones?: Model<ZoneEntity>,
  ) {}

  async getForCamera(tenantId: string, registryId: string) {
    const camera = await this.resolveCamera(tenantId, registryId);
    const [draft, published] = await Promise.all([
      this.findDraft(tenantId, camera.id),
      this.findLatestPublished(tenantId, camera.id),
    ]);
    return {
      data: {
        draft: draft ? toTopologySyncCameraCalibration(draft) : null,
        published: published ? toTopologySyncCameraCalibration(published) : null,
      },
    };
  }

  async saveDraft(tenantId: string, registryId: string, input: unknown, actor: Actor = {}) {
    const camera = await this.resolveCamera(tenantId, registryId);
    const draft = this.parseDraft(input);
    await this.assertMeasurementTargets(tenantId, camera.siteId, draft);
    await this.calibrationFrames.assertFrameReference(
      tenantId,
      camera.id,
      draft.frame.sourceFrameId,
      draft.frame.frameHash,
    );
    const now = new Date();
    const existing = await this.findDraft(tenantId, camera.id);
    if (existing && now.getTime() <= new Date(existing.updatedAt).getTime()) {
      now.setTime(new Date(existing.updatedAt).getTime() + 1);
    }
    if (
      draft.expectedDraftUpdatedAt !== undefined &&
      draft.expectedDraftUpdatedAt !==
        (existing ? new Date(existing.updatedAt).toISOString() : null)
    ) {
      throw new ConflictException('Drawing draft changed; reload before saving');
    }
    const record = this.buildRecord({
      id: this.draftId(camera.id),
      tenantId,
      camera,
      draft,
      status: 'draft',
      now,
      actorId: actor.actorId,
      createdAt: existing?.createdAt ?? now,
      createdBy: existing?.createdBy ?? actor.actorId,
    });

    const saved = await this.calibrationModel
      .findOneAndUpdate(
        {
          tenantId,
          id: record.id,
          ...(draft.expectedDraftUpdatedAt !== undefined
            ? { updatedAt: existing ? existing.updatedAt : { $exists: false } }
            : {}),
        },
        record,
        {
          upsert: !existing,
          new: true,
          setDefaultsOnInsert: true,
        },
      )
      .lean<CameraCalibrationEntity>()
      .exec()
      .catch((error) => {
        if (error?.code === 11000)
          throw new ConflictException('Drawing draft changed; reload before saving');
        throw error;
      });
    if (!saved) throw new ConflictException('Drawing draft changed; reload before saving');

    return { data: toTopologySyncCameraCalibration(saved) };
  }

  async publishDraft(
    tenantId: string,
    registryId: string,
    actor: Actor = {},
    resolvedAlertTypes?: Record<string, ResolvedAlertType | null>,
  ) {
    return this.topologySyncOutbox.withTransaction(
      'camera calibration publish',
      async (session) => {
        const camera = await this.resolveCamera(tenantId, registryId, session);
        const draft = await this.findDraft(tenantId, camera.id, session);
        if (!draft) {
          throw new NotFoundException('camera calibration draft not found');
        }
        const draftPayload = this.parseDraft(this.copyCalibrationPayload(draft));
        await this.assertMeasurementTargets(tenantId, camera.siteId, draftPayload);
        this.assertDrawingAlertTypesUsable(draftPayload, camera, resolvedAlertTypes);
        this.assertPublishableDraft(draftPayload);

        const latest = await this.findLatestAnyVersion(tenantId, camera.id, session);
        if (
          latest?.status === 'published' &&
          latest.siteId === camera.siteId &&
          latest.agentId === camera.agentId &&
          isDeepStrictEqual(this.parseDraft(this.copyCalibrationPayload(latest)), draftPayload)
        ) {
          return { data: toTopologySyncCameraCalibration(latest) };
        }
        const nextVersion = Math.max(0, Number(latest?.calibrationVersion ?? 0)) + 1;
        const now = new Date();
        const publishedId = this.publishedId(camera.id, nextVersion);
        const published = await this.calibrationModel
          .findOneAndUpdate(
            { tenantId, id: publishedId },
            {
              ...draftPayload,
              id: publishedId,
              tenantId,
              registryId: camera.id,
              cameraId: camera.cameraId,
              agentId: camera.agentId,
              siteId: camera.siteId,
              zoneId: camera.zoneId,
              status: 'published',
              calibrationVersion: nextVersion,
              createdAt: now,
              createdBy: actor.actorId,
              updatedAt: now,
              updatedBy: actor.actorId,
              publishedAt: now,
              publishedBy: actor.actorId,
            },
            { upsert: true, new: true, setDefaultsOnInsert: true, session },
          )
          .lean<CameraCalibrationEntity>()
          .exec();

        await this.aiRuleCriteria.rebindForPublishedCalibration(
          tenantId,
          camera,
          published,
          latest?.status === 'published' ? latest.calibrationVersion : undefined,
          session,
          actor,
          resolvedAlertTypes,
        );
        await this.topologySyncOutbox.appendCameraCalibrationUpsert(session, tenantId, published);

        return { data: toTopologySyncCameraCalibration(published) };
      },
    );
  }

  async deletePublished(tenantId: string, registryId: string, actor: Actor = {}) {
    return this.topologySyncOutbox.withTransaction('camera calibration delete', async (session) => {
      const camera = await this.resolveCamera(tenantId, registryId, session);
      const published = await this.findLatestPublished(tenantId, camera.id, session);
      if (!published) {
        throw new NotFoundException('published camera calibration not found');
      }

      const now = new Date();
      const updated = await this.calibrationModel
        .findOneAndUpdate(
          { tenantId, id: published.id },
          {
            status: 'deleted',
            updatedAt: now,
            updatedBy: actor.actorId,
            deletedAt: now,
            deletedBy: actor.actorId,
          },
          { new: true, session },
        )
        .lean<CameraCalibrationEntity>()
        .exec();
      if (!updated) {
        throw new NotFoundException('published camera calibration not found');
      }

      await this.aiRuleCriteria.deactivateForCalibration(
        tenantId,
        camera.id,
        published.calibrationVersion,
        session,
        actor,
      );
      const tombstone: CameraCalibrationTombstone = {
        id: updated.id,
        registryId: updated.registryId,
        cameraId: updated.cameraId,
        calibrationVersion: updated.calibrationVersion,
        status: 'deleted',
      };
      await this.topologySyncOutbox.appendCameraCalibrationDelete(
        session,
        tenantId,
        updated.id,
        tombstone,
      );
      return { data: tombstone };
    });
  }

  private async assertMeasurementTargets(
    tenantId: string,
    siteId: string,
    draft: CameraCalibrationDraftInput,
  ) {
    const geometries = [...draft.entranceLines, ...draft.perimeterPolygons];
    const targets = geometries.flatMap((geometry) =>
      geometry.measurementTarget ? [geometry.measurementTarget] : [],
    );
    if (!targets.length) return;
    if (!this.agents || !this.zones)
      throw new BadRequestException('Measurement location validation is unavailable');
    const [floors, zones] = await Promise.all([
      this.agents
        .find({
          tenantId,
          siteId,
          id: { $in: [...new Set(targets.map((target) => target.floorId))] },
        })
        .lean<AgentEntity[]>()
        .exec(),
      this.zones
        .find({
          tenantId,
          id: {
            $in: [...new Set(targets.flatMap((target) => (target.zoneId ? [target.zoneId] : [])))],
          },
        })
        .lean<ZoneEntity[]>()
        .exec(),
    ]);
    if (
      targets.some(
        (target) =>
          !floors.some((floor) => floor.id === target.floorId) ||
          (target.zoneId &&
            !zones.some((zone) => zone.id === target.zoneId && zone.floorId === target.floorId)),
      )
    ) {
      throw new BadRequestException('Measured floor and area must belong to this tenant and site');
    }
    if (
      draft.entranceLines.some(
        (line) => line.isStallEntry && line.measurementTarget && !line.measurementTarget.zoneId,
      )
    ) {
      throw new BadRequestException('Store crossings require a measured area');
    }
  }

  private parseDraft(input: unknown): CameraCalibrationDraftInput {
    const parsed = CameraCalibrationDraftInputSchema.safeParse(input);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'invalid camera calibration draft',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    return parsed.data;
  }

  private assertPublishableDraft(draft: CameraCalibrationDraftInput) {
    const blockingError = draft.validationErrors?.find(
      (error) => (error.severity ?? 'error') === 'error',
    );
    if (blockingError) {
      throw new BadRequestException({
        message: 'camera calibration draft has validation errors',
        issues: [
          {
            path: blockingError.path?.join('.') ?? '',
            message: blockingError.message,
          },
        ],
      });
    }

    const geometryCount =
      draft.entranceLines.length + draft.perimeterPolygons.length + draft.ignoreRegions.length;
    if (geometryCount === 0) {
      throw new BadRequestException('camera calibration draft requires at least one AI rule');
    }

    const missingRule =
      draft.entranceLines.find((line) => !line.rule) ??
      draft.perimeterPolygons.find((polygon) => !polygon.rule) ??
      draft.ignoreRegions.find((region) => !region.rule);
    if (missingRule) {
      throw new BadRequestException('camera calibration geometry requires AI rule metadata');
    }
  }

  private assertDrawingAlertTypesUsable(
    draft: CameraCalibrationDraftInput,
    camera: CameraEntity,
    resolvedAlertTypes?: Record<string, ResolvedAlertType | null>,
  ) {
    for (const geometry of [...draft.entranceLines, ...draft.perimeterPolygons]) {
      const key = geometry.rule?.alertTypeKey;
      if (typeof key === 'string' && key.trim()) {
        const alertTypeKey = key.trim();
        assertDrawingAlertTypeUsable(alertTypeKey, resolvedAlertTypes?.[alertTypeKey], camera);
      }
    }
  }

  private buildRecord(input: {
    id: string;
    tenantId: string;
    camera: CameraEntity;
    draft: CameraCalibrationDraftInput;
    status: 'draft';
    now: Date;
    actorId?: string;
    createdAt: Date;
    createdBy?: string;
  }): CameraCalibrationEntity {
    return {
      id: input.id,
      tenantId: input.tenantId,
      registryId: input.camera.id,
      cameraId: input.camera.cameraId,
      agentId: input.camera.agentId,
      siteId: input.camera.siteId,
      zoneId: input.camera.zoneId,
      status: input.status,
      schemaVersion: '1',
      frame: input.draft.frame,
      entranceLines: input.draft.entranceLines,
      perimeterPolygons: input.draft.perimeterPolygons,
      ignoreRegions: input.draft.ignoreRegions,
      detectionGate: input.draft.detectionGate,
      validationErrors: input.draft.validationErrors,
      createdAt: input.createdAt,
      createdBy: input.createdBy,
      updatedAt: input.now,
      updatedBy: input.actorId,
    } as CameraCalibrationEntity;
  }

  private copyCalibrationPayload(calibration: CameraCalibrationEntity) {
    return {
      schemaVersion: '1' as const,
      frame: calibration.frame,
      entranceLines: calibration.entranceLines ?? [],
      perimeterPolygons: calibration.perimeterPolygons ?? [],
      ignoreRegions: calibration.ignoreRegions ?? [],
      detectionGate: calibration.detectionGate,
      validationErrors: calibration.validationErrors ?? [],
    };
  }

  private async resolveCamera(
    tenantId: string,
    registryId: string,
    session?: ClientSession | null,
  ): Promise<CameraEntity> {
    return resolveCameraByRegistryId(this.cameraModel, tenantId, registryId, session);
  }

  private async findDraft(tenantId: string, registryId: string, session?: ClientSession | null) {
    return this.withOptionalSession(
      this.calibrationModel.findOne({ tenantId, registryId, status: 'draft' }),
      session,
    )
      .lean()
      .exec() as Promise<CameraCalibrationEntity | null>;
  }

  private async findLatestPublished(
    tenantId: string,
    registryId: string,
    session?: ClientSession | null,
  ) {
    return this.withOptionalSession(
      this.calibrationModel.findOne({ tenantId, registryId, status: 'published' }),
      session,
    )
      .sort({ calibrationVersion: -1 })
      .lean()
      .exec() as Promise<CameraCalibrationEntity | null>;
  }

  private async findLatestAnyVersion(
    tenantId: string,
    registryId: string,
    session?: ClientSession | null,
  ) {
    return this.withOptionalSession(
      this.calibrationModel.findOne({
        tenantId,
        registryId,
        calibrationVersion: { $exists: true },
      }),
      session,
    )
      .sort({ calibrationVersion: -1 })
      .lean()
      .exec() as Promise<CameraCalibrationEntity | null>;
  }

  private withOptionalSession<T extends { session(session: ClientSession): T }>(
    query: T,
    session?: ClientSession | null,
  ): T {
    return session ? query.session(session) : query;
  }

  private draftId(registryId: string) {
    return `${registryId}:calibration:draft`;
  }

  private publishedId(registryId: string, version: number) {
    return `${registryId}:calibration:v${version}`;
  }
}

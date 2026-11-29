import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isDeepStrictEqual } from 'node:util';
import { TaxonomyFenceService, calibrationAlertTypeKeys } from './taxonomy-fence.service';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  CameraCalibrationSchema,
  CameraCalibrationDraftInputSchema,
  CameraCalibrationPublishInputSchema,
  type CameraCalibrationDraftInput,
  type CameraCalibrationValidationError,
  type CameraCalibrationTombstone,
} from '@veyviz/shared/dist/domain/camera-calibration';
import type { ClientSession, Model } from 'mongoose';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraEntity } from '../models/camera.model';
import { AgentEntity } from '../models/agent.model';
import { ZoneEntity } from '../models/zone.model';
import { resolveCameraByRegistryId } from './camera-registry-lookup';
import { SitesService } from './sites.service';
import { CameraCalibrationFramesService } from './camera-calibration-frames.service';
import { toTopologySyncCameraCalibration } from './topology-sync.utils';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import { AiRuleCriteriaService } from './ai-rule-criteria.service';
import {
  DrawingRevisionsService,
  assertDrawingAlertTypeUsable,
  type ResolvedAlertType,
} from './drawing-revisions.service';
import {
  diagnoseDrawingCommissioning,
  drawingCommissioningFailureDiagnostics,
  replaceDrawingCommissioningDiagnostics,
} from './drawing-commissioning-diagnostics';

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
    @Optional() private readonly drawingRevisions?: DrawingRevisionsService,
    private readonly taxonomyFences: TaxonomyFenceService = undefined!,
    private readonly sites: SitesService = undefined!,
  ) {}

  async getForCamera(tenantId: string, registryId: string, publishRequestId?: string) {
    if (publishRequestId) {
      const publication = await this.findPublication(tenantId, registryId, publishRequestId);
      if (publication) {
        return {
          data: {
            draft: null,
            published: null,
            publication: {
              reviewedPublication: publication.reviewedPublication,
              result: publication.publicationResult,
            },
          },
        };
      }
    }
    const camera = await this.resolveCamera(tenantId, registryId);
    const [draft, published] = await Promise.all([
      this.findDraft(tenantId, camera.id),
      this.findLatestPublished(tenantId, camera.id),
    ]);
    const editorDraft = draft ? toTopologySyncCameraCalibration(draft) : null;
    const publishedDraftUpdatedAt = draft?.lastPublishedDraftUpdatedAt;
    return {
      data: {
        draft: editorDraft,
        published: published ? toTopologySyncCameraCalibration(published) : null,
        ...(editorDraft && publishedDraftUpdatedAt === editorDraft.audit.updatedAt
          ? { publishedDraftUpdatedAt }
          : {}),
        ...(published?.calibrationVersion && !published.drawingRuleSet
          ? { legacyCriteriaReadiness: (await this.aiRuleCriteria.validateCriteriaForPublishedCalibration(tenantId, camera.id, published.calibrationVersion)).data }
          : {}),
        ...(draft?.drawingRuleSet && published && !published.drawingRuleSet && this.drawingRevisions
          ? { legacyMigrationPreflight: await this.drawingRevisions.readLegacyMigrationPreflight(camera, draft, published) }
          : {}),
        ...(this.drawingRevisions
          ? {
              canonicalRuntimeCapabilities:
                await this.drawingRevisions.readRuntimeCapabilities(tenantId, camera.id),
            }
          : {}),
        ...(publishRequestId
          ? {
              publication: null,
            }
          : {}),
      },
    };
  }

  async getHistoricalRevision(tenantId: string, registryId: string, calibrationVersion: number) {
    if (!Number.isSafeInteger(calibrationVersion) || calibrationVersion < 1)
      throw new BadRequestException('A positive calibration revision is required');
    // Historical results require the canonical current camera and its current active site.
    const camera = await this.cameraModel.findOne({ tenantId, id: registryId }).lean().exec();
    if (!camera) throw new NotFoundException('camera not found');
    if (!this.sites) throw new ServiceUnavailableException('Site authority unavailable');
    await this.sites.assertActive(camera.siteId, tenantId);
    const rows = await this.calibrationModel.find({ tenantId, registryId: camera.id, calibrationVersion }).limit(2).lean().exec();
    if (rows.length === 0) throw new NotFoundException('calibration revision not found');
    if (rows.length !== 1) throw new ServiceUnavailableException('Calibration revision is ambiguous');
    const row = rows[0], parsed = CameraCalibrationSchema.safeParse(row.publicationResult);
    if (!parsed.success || parsed.data.id !== row.id || parsed.data.tenantId !== tenantId ||
      parsed.data.registryId !== camera.id || parsed.data.siteId !== camera.siteId || row.siteId !== camera.siteId ||
      parsed.data.calibrationVersion !== calibrationVersion || parsed.data.status !== 'published')
      throw new ServiceUnavailableException('Calibration publication receipt is unavailable');
    return { data: { draft: null, published: row.publicationResult } };
  }

  async saveDraft(tenantId: string, registryId: string, input: unknown, actor: Actor = {}) {
    let attempt = 0;
    return this.topologySyncOutbox.withTransaction('calibration draft save',
      (session) => this.saveDraftInTransaction(tenantId, registryId, input, actor, session, ++attempt === 1));
  }

  private async saveDraftInTransaction(tenantId: string, registryId: string, input: unknown, actor: Actor, session: ClientSession | null, allowStaleReplay: boolean) {
    const camera = await this.resolveCamera(tenantId, registryId, session);
    await this.sites.assertActive(camera.siteId, tenantId, session);
    const draft = this.parseDraft(input);
    const keys = calibrationAlertTypeKeys(draft);
    if (keys.length) {
      if (!this.taxonomyFences) throw new ServiceUnavailableException('Drawing taxonomy authority unavailable');
      const types = await this.taxonomyFences.resolve(session, tenantId, keys);
      for (const key of keys) assertDrawingAlertTypeUsable(key, types[key], camera);
    }
    await this.assertMeasurementTargets(tenantId, camera.siteId, draft);
    await this.calibrationFrames.assertFrameReference(
      tenantId,
      camera.id,
      draft.frame.sourceFrameId,
      draft.frame.frameHash,
    );
    const now = new Date();
    const existing = await this.findDraft(tenantId, camera.id, session);
    if (existing?.drawingRuleSet && !draft.drawingRuleSet)
      throw new ConflictException(
        'This draft contains a complete V2 rule set; reload with a compatible editor before saving',
      );
    if (existing && now.getTime() <= new Date(existing.updatedAt).getTime()) {
      now.setTime(new Date(existing.updatedAt).getTime() + 1);
    }
    if (
      draft.expectedDraftUpdatedAt !== undefined &&
      draft.expectedDraftUpdatedAt !==
        (existing ? new Date(existing.updatedAt).toISOString() : null)
    ) {
      // A new stale retry may read the identical winner. A transaction retry that
      // already raced its CAS must still report the optimistic-write conflict.
      if (allowStaleReplay && existing && isDeepStrictEqual(
        this.parseDraft({ ...this.copyCalibrationPayload(existing), validationErrors: replaceDrawingCommissioningDiagnostics(existing.validationErrors, []) }),
        this.parseDraft({ ...this.copyCalibrationPayload(draft), validationErrors: replaceDrawingCommissioningDiagnostics(draft.validationErrors, []) }),
      )) return { data: toTopologySyncCameraCalibration(existing) };
      throw new ConflictException('Drawing draft changed; reload before saving');
    }
    const record = await this.buildRecord({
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
    if (!draft.drawingRuleSet) {
      const geometries = [...draft.entranceLines, ...draft.perimeterPolygons];
      const previous = [...(existing?.entranceLines ?? []), ...(existing?.perimeterPolygons ?? [])];
      record.legacyAlertRuleIds = [...new Set([
        ...(existing?.legacyAlertRuleIds ?? []),
        ...previous.filter((geometry) => geometry.rule?.alertTypeKey).map((geometry) => geometry.rule!.ruleId),
        ...geometries.filter((geometry) => geometry.rule && (
          geometry.rule.alertTypeKey || ['queue_zone', 'dwell_zone', 'restricted_zone', 'lpr_gate'].includes(geometry.rule.intent)
        )).map((geometry) => geometry.rule!.ruleId),
      ])];
    }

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
          session,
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
    input?: unknown,
  ) {
    const parsed = CameraCalibrationPublishInputSchema.safeParse(input);
    if (!parsed.success)
      throw new BadRequestException(
        'Reviewed draft timestamp and publication request ID are required',
      );
    const reviewed = parsed.data;
    let diagnosticRefresh: { id: string; registryId: string; updatedAt: Date; lastPublishedRequestId?: string; lastPublishedDraftUpdatedAt?: string; validationErrors: CameraCalibrationValidationError[] } | undefined;
    const refreshDiagnostics = async () => {
      if (!diagnosticRefresh) return;
      // Diagnostic custody is separate from a rejected publication transaction.
      // Exact draft CAS wins against human edits; never alter the editor's stamp/audit.
      await this.calibrationModel.updateOne({
        tenantId, id: diagnosticRefresh.id, registryId: diagnosticRefresh.registryId,
        status: 'draft', updatedAt: diagnosticRefresh.updatedAt,
        lastPublishedRequestId: diagnosticRefresh.lastPublishedRequestId ?? { $exists: false },
        lastPublishedDraftUpdatedAt: diagnosticRefresh.lastPublishedDraftUpdatedAt ?? { $exists: false },
      }, { $set: { validationErrors: diagnosticRefresh.validationErrors } }, { timestamps: false }).exec();
    };
    return this.topologySyncOutbox.withTransaction(
      'camera calibration publish',
      async (session) => {
        diagnosticRefresh = undefined;
        if (!session)
          throw new ServiceUnavailableException(
            'Reviewed publication requires MongoDB transaction support',
          );
        const committed = await this.findPublication(
          tenantId,
          registryId,
          reviewed.publishRequestId,
          session,
        );
        if (committed) {
          if (
            committed.reviewedPublication?.expectedDraftUpdatedAt !==
              reviewed.expectedDraftUpdatedAt ||
            (committed.reviewedPublication?.changeReason ?? '') !== (reviewed.changeReason ?? '') ||
            !isDeepStrictEqual(committed.reviewedPublication?.legacyMigration, reviewed.legacyMigration)
          ) {
            throw new ConflictException(
              'Publication request ID was used for a different reviewed draft',
            );
          }
          return { data: committed.publicationResult! };
        }
        const camera = await this.resolveCamera(tenantId, registryId, session);
        await this.sites.assertActive(camera.siteId, tenantId, session);
        const draft = await this.findDraft(tenantId, camera.id, session);
        if (!draft) {
          throw new NotFoundException('camera calibration draft not found');
        }
        if (new Date(draft.updatedAt).toISOString() !== reviewed.expectedDraftUpdatedAt) {
          throw new ConflictException('Drawing draft changed; reload before publishing');
        }
        const draftPayload = this.parseDraft(this.copyCalibrationPayload(draft));
        const keys = calibrationAlertTypeKeys(draftPayload);
        if (keys.length && !this.taxonomyFences) throw new ServiceUnavailableException('Drawing taxonomy authority unavailable');
        resolvedAlertTypes = keys.length ? await this.taxonomyFences.resolve(session, tenantId, keys) : {};
        await this.assertMeasurementTargets(tenantId, camera.siteId, draftPayload);
        const latest = await this.findLatestAnyVersion(tenantId, camera.id, session);
        this.assertDrawingAlertTypesUsable(draftPayload, camera, resolvedAlertTypes, [
          ...(draft.legacyAlertRuleIds ?? []),
          ...[...(latest?.entranceLines ?? []), ...(latest?.perimeterPolygons ?? [])]
            .filter((geometry) => geometry.rule?.alertTypeKey)
            .map((geometry) => geometry.rule!.ruleId),
        ]);
        if (draftPayload.drawingRuleSet) {
          try {
            if (!this.drawingRevisions) throw new ServiceUnavailableException({
              message: 'Canonical Drawing publication owner is unavailable', reason: 'runtime_unavailable',
              commissioningDiagnostics: diagnoseDrawingCommissioning(draftPayload.drawingRuleSet, { tenantId, handoffEnabled: true, capabilities: null }),
            });
            const capabilities = await this.drawingRevisions.assertRuntimeCapabilities(tenantId, draftPayload.drawingRuleSet, camera.id);
            const diagnostics = diagnoseDrawingCommissioning(draftPayload.drawingRuleSet, {
              tenantId,
              handoffEnabled: true,
              capabilities,
              acquisitionAvailable: capabilities?.acquisitionAvailable,
            });
            draftPayload.validationErrors = replaceDrawingCommissioningDiagnostics(draftPayload.validationErrors, diagnostics);
          } catch (error) {
            const diagnostics = drawingCommissioningFailureDiagnostics(error instanceof HttpException ? error.getResponse() : null);
            if (diagnostics) diagnosticRefresh = {
              id: draft.id, registryId: camera.id, updatedAt: draft.updatedAt,
              lastPublishedRequestId: draft.lastPublishedRequestId, lastPublishedDraftUpdatedAt: draft.lastPublishedDraftUpdatedAt,
              validationErrors: replaceDrawingCommissioningDiagnostics(draft.validationErrors, diagnostics),
            };
            throw error;
          }
        }
        this.assertPublishableDraft(draftPayload);

        const guardedDraft = await this.calibrationModel
          .findOneAndUpdate(
            {
              tenantId,
              id: draft.id,
              status: 'draft',
              updatedAt: draft.updatedAt,
              lastPublishedDraftUpdatedAt: { $ne: reviewed.expectedDraftUpdatedAt },
            },
            {
              $set: {
                lastPublishedRequestId: reviewed.publishRequestId,
                lastPublishedDraftUpdatedAt: reviewed.expectedDraftUpdatedAt,
                ...(draftPayload.drawingRuleSet ? { validationErrors: draftPayload.validationErrors } : {}),
              },
            },
            { new: true, session },
          )
          .lean()
          .exec();
        if (!guardedDraft)
          throw new ConflictException('Drawing draft changed; reload before publishing');
        const nextVersion = Math.max(0, Number(latest?.calibrationVersion ?? 0)) + 1;
        const now = new Date();
        const publishedId = this.publishedId(camera.id, nextVersion);
        const publicationRecord: CameraCalibrationEntity = {
          ...draftPayload,
          ...(draft.legacyAlertRuleIds ? { legacyAlertRuleIds: draft.legacyAlertRuleIds } : {}),
          id: publishedId,
          tenantId,
          registryId: camera.id,
          cameraId: camera.cameraId,
          agentId: camera.agentId,
          siteId: camera.siteId,
          zoneId: camera.zoneId,
          status: 'published',
          calibrationVersion: nextVersion,
          reviewedPublication: {
            publishRequestId: reviewed.publishRequestId,
            expectedDraftUpdatedAt: reviewed.expectedDraftUpdatedAt,
            changeReason: reviewed.changeReason ?? '',
            ...(reviewed.legacyMigration ? { legacyMigration: reviewed.legacyMigration } : {}),
          },
          createdAt: now,
          createdBy: actor.actorId,
          updatedAt: now,
          updatedBy: actor.actorId,
          publishedAt: now,
          publishedBy: actor.actorId,
        };
        // Freeze the JSON response shape before BSON encodes optional undefined values as null.
        publicationRecord.publicationResult = JSON.parse(
          JSON.stringify(toTopologySyncCameraCalibration(publicationRecord)),
        );
        const published = await this.calibrationModel
          .findOneAndUpdate({ tenantId, id: publishedId }, publicationRecord, {
            upsert: true,
            new: true,
            setDefaultsOnInsert: true,
            session,
          })
          .lean<CameraCalibrationEntity>()
          .exec();

        const result = publicationRecord.publicationResult!;

        if (published.drawingRuleSet) {
          if (!this.drawingRevisions)
            throw new ServiceUnavailableException(
              'Canonical Drawing publication owner is unavailable',
            );
          const projection = await this.drawingRevisions.publishCalibrationRuleSet(
            session,
            camera,
            published,
            latest,
            actor,
            resolvedAlertTypes,
          );
          await this.calibrationModel.updateOne(
            { tenantId, id: published.id },
            { $set: { measurementConfigProjection: projection } },
            { session },
          ).exec();
          published.measurementConfigProjection = projection;
          if (latest?.status === 'published')
            await this.aiRuleCriteria.deactivateForCalibration(
              tenantId,
              camera.id,
              latest.calibrationVersion,
              session,
              actor,
            );
        } else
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

        return { data: result };
      },
    ).catch(async (error) => { await refreshDiagnostics(); throw error; });
  }

  async deletePublished(tenantId: string, registryId: string, actor: Actor = {}) {
    return this.topologySyncOutbox.withTransaction('camera calibration delete', async (session) => {
      const camera = await this.resolveCamera(tenantId, registryId, session);
      await this.sites.assertActive(camera.siteId, tenantId, session);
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
      if (published.drawingRuleSet) {
        if (!session || !this.drawingRevisions)
          throw new ServiceUnavailableException(
            'Canonical Drawing withdrawal requires its transactional owner',
          );
        await this.drawingRevisions.publishCalibrationRuleSet(
          session,
          camera,
          {
            ...published,
            entranceLines: [],
            perimeterPolygons: [],
            drawingRuleSet: { schemaVersion: '2', bindings: [], rules: [] },
          },
          published,
          actor,
        );
      }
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
    const unsupported = draft.drawingRuleSet?.rules
      .filter((rule) => rule.enabled)
      .flatMap((rule) => rule.condition.predicates)
      .find((predicate) =>
        [
          'individual_dwell',
          'line_crossing_count',
          'lpr_policy_outcome',
          'detection_confidence',
        ].includes(predicate.predicate),
      );
    if (unsupported)
      throw new BadRequestException({
        message: `Canonical incident predicate ${unsupported.predicate} requires supported execution evidence; the complete draft remains saved`,
        reason: 'unsupported_evidence',
        predicate: unsupported.predicate,
      });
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
    if (geometryCount === 0 && !draft.drawingRuleSet) {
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
    requiredLegacyAlertRuleIds: readonly string[] = [],
  ) {
    if (draft.drawingRuleSet) {
      for (const rule of draft.drawingRuleSet.rules) {
        if (rule.alertTypeKey)
          assertDrawingAlertTypeUsable(
            rule.alertTypeKey,
            resolvedAlertTypes?.[rule.alertTypeKey],
            camera,
          );
      }
      return;
    }
    for (const geometry of [...draft.entranceLines, ...draft.perimeterPolygons]) {
      const key = geometry.rule?.alertTypeKey;
      if (!key && geometry.rule && requiredLegacyAlertRuleIds.includes(geometry.rule.ruleId)) {
        throw new BadRequestException(`Alert Type is required for edited alert rule ${geometry.rule.ruleId}`);
      }
      if (typeof key === 'string' && key.trim()) {
        const alertTypeKey = key.trim();
        assertDrawingAlertTypeUsable(alertTypeKey, resolvedAlertTypes?.[alertTypeKey], camera);
      }
    }
  }

  private async buildRecord(input: {
    id: string;
    tenantId: string;
    camera: CameraEntity;
    draft: CameraCalibrationDraftInput;
    status: 'draft';
    now: Date;
    actorId?: string;
    createdAt: Date;
    createdBy?: string;
  }): Promise<CameraCalibrationEntity> {
    const diagnostics = !input.draft.drawingRuleSet ? [] : this.drawingRevisions
      ? (await this.drawingRevisions.readCommissioningDiagnostics(input.tenantId, input.draft.drawingRuleSet, input.camera.id)).diagnostics
      : diagnoseDrawingCommissioning(input.draft.drawingRuleSet, { tenantId: input.tenantId, handoffEnabled: true, capabilities: null });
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
      ...(input.draft.drawingRuleSet ? { drawingRuleSet: input.draft.drawingRuleSet } : {}),
      validationErrors: replaceDrawingCommissioningDiagnostics(input.draft.validationErrors, diagnostics),
      createdAt: input.createdAt,
      createdBy: input.createdBy,
      updatedAt: input.now,
      updatedBy: input.actorId,
    } as CameraCalibrationEntity;
  }

  private copyCalibrationPayload(calibration: CameraCalibrationEntity | CameraCalibrationDraftInput) {
    return {
      schemaVersion: '1' as const,
      frame: calibration.frame,
      entranceLines: calibration.entranceLines ?? [],
      perimeterPolygons: calibration.perimeterPolygons ?? [],
      ignoreRegions: calibration.ignoreRegions ?? [],
      detectionGate: calibration.detectionGate,
      ...(calibration.drawingRuleSet ? { drawingRuleSet: calibration.drawingRuleSet } : {}),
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

  private async findPublication(
    tenantId: string,
    registryId: string,
    publishRequestId: string,
    session?: ClientSession | null,
  ) {
    const publication = (await this.withOptionalSession(
      this.calibrationModel.findOne({
        tenantId,
        registryId,
        'reviewedPublication.publishRequestId': publishRequestId,
      }),
      session,
    )
      .lean()
      .exec()) as CameraCalibrationEntity | null;
    if (
      publication?.reviewedPublication?.publishRequestId === publishRequestId &&
      !publication.publicationResult
    )
      throw new ServiceUnavailableException(
        'Publication receipt is unavailable; do not create a replacement request',
      );
    return publication?.reviewedPublication?.publishRequestId === publishRequestId
      ? publication
      : null;
  }

  private async findLatestPublished(
    tenantId: string,
    registryId: string,
    session?: ClientSession | null,
  ) {
    const latest = await this.findLatestAnyVersion(tenantId, registryId, session);
    return latest?.status === 'published' ? latest : null;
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

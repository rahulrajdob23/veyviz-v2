import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  Optional,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { TaxonomyFenceService } from './taxonomy-fence.service';
import { createHash, randomUUID } from 'crypto';
import { SitesService } from './sites.service';
import { SiteEntity } from '../models/site.model';
import {
  DrawingPresentationRequestSchema,
  type DrawingPresentationResponse,
} from '@veyviz/shared/dist/domain/drawing-presentation';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules. Same reason as `ai-rule-criteria.service.ts`.
import {
  DRAWING_INTENT_GEOMETRY,
  DRAWING_INTENT_MEASUREMENT_KINDS,
  DrawingGeometryActivationRequestSchema,
  DrawingGeometryRevisionV2Schema,
  DrawingMeasurementBindingActivationRequestSchema,
  DrawingMeasurementBindingV1Schema,
  DrawingRuleActivationRequestSchema,
  DrawingRuleRevisionV2Schema,
  DrawingRuleSetDraftSchema,
  MEASUREMENT_V2_LIMITS,
  MeasurementConfigProjectionV2Schema,
  isCountOnlyCrossingSet,
  type DrawingRuntimeCommissioningV2,
  type DrawingGeometryRevisionV2,
  type DrawingMeasurementBindingV1,
  type DrawingRuleRevisionV2,
  type MeasurementConfigProjectionV2,
} from '@veyviz/shared/dist/domain/measurement-v2';
import {
  isMeasurementV2EnabledForTenant,
  readMeasurementV2Flags,
} from '@veyviz/shared/dist/domain/measurement-v2-flags';
import type { ClientSession, Model } from 'mongoose';
import type {
  CameraCalibrationEntranceLine,
  CameraCalibrationPerimeterPolygon,
} from '@veyviz/shared';
import {
  DrawingGeometryRevisionEntity,
  DrawingRuleRevisionEntity,
  MeasurementBindingRevisionEntity,
  MeasurementConfigProjectionOutboxEntity,
} from '../models/drawing-revisions.model';
import { AiRuleCriteriaEntity } from '../models/ai-rule-criteria.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraEntity } from '../models/camera.model';
import { SyncCounterEntity } from '../models/sync-counter.model';
import { resolveCameraByRegistryId } from './camera-registry-lookup';
import { rejectForbiddenContent } from './forbidden-content';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import { MeasurementConfigDeliveryService } from './measurement-config-delivery.service';
import { diagnoseDrawingCommissioning } from './drawing-commissioning-diagnostics';

type Actor = { actorId?: string };

/**
 * What the gateway resolved from the Alert Type owner, pack-14 §2.1.
 *
 * `undefined` means the caller never asked. `null` means it asked and the tenant has no such type.
 * The two are kept apart deliberately: collapsing them would let a caller that forgot the lookup
 * activate a rule mapped to an alert type nobody checked.
 */
export type ResolvedAlertType = {
  key: string;
  enabled: boolean;
  scope?: {
    siteIds?: string[];
    agentIds?: string[];
    floorIds?: string[];
    zoneIds?: string[];
    cameraIds?: string[];
  } | null;
};

/**
 * Structural, not `ZodTypeAny`. `zod` is a transitive dependency here — it arrives through
 * `@veyviz/shared` — and importing its types directly would make this service declare a dependency
 * its own `package.json` does not have, which compiles on a hoisted workspace install and fails in
 * the scoped Docker build. Every zod schema satisfies this shape.
 */
type ParsableSchema<T> = {
  safeParse(
    value: unknown,
  ):
    | { success: true; data: T }
    | { success: false; error: { issues: Array<{ path: readonly unknown[]; message: string }> } };
};

/** The two revision collections share a supersede/withdraw path; this is the part it touches. */
type RevisionModel = {
  updateMany(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: Record<string, unknown>,
  ): { exec(): Promise<{ matchedCount?: number } | null> };
};

const URL_LIKE_PATTERN = /^(https?|wss?|s3|gs|rtsp|rtsps|data):/i;

/**
 * The two fields the boot sweep needs off a revision row, and the only two it reads.
 *
 * Both revision collections carry them, and both also embed a whole revision payload the sweep has
 * no use for — so this is a projection rather than a convenience type.
 */
type SeedTarget = Pick<MeasurementBindingRevisionEntity, 'registryId' | 'calibrationVersion'>;
const SEED_TARGET_FIELDS = 'registryId calibrationVersion';

/**
 * Its own counter row, not the topology-sync one. Sharing that sequence would make Analytics see a
 * gap every time a camera was renamed, and gap detection is the only thing the number is for.
 * `tenant-purge.service.ts` deletes BOTH ids — a counter left behind survives the customer.
 */
export function measurementConfigCounterId(tenantId: string) {
  return `tenant:${tenantId}:measurement-config`;
}

/**
 * Pack-14 Phase B: geometry, measurement bindings and rules as three sets of immutable revisions,
 * with optimistic concurrency and atomic activation.
 *
 * WHAT THIS FIXES THAT `ai_rule_criteria` COULD NOT:
 *
 *  - One geometry, many rules. Its unique index is keyed on `ruleId`, so every rule carried its own
 *    copy of the shape and two rules over one polygon could disagree about where the polygon is.
 *  - A rule can be switched off. `ai_rule_criteria` has a create route and two read routes and
 *    nothing else — a rule could be superseded, never stopped (ADR-009 decision 5).
 *  - A stale editor cannot silently win. `activateRevision` there does a blind supersede: two
 *    operators on one rule, last write survives and the first is discarded without a message.
 *  - The supersede and the insert are one transaction. There, `updateMany({active:false})` is
 *    awaited and THEN `create` runs; a fault between them leaves the camera with no active rule.
 *
 * A `count_zone` rule is expressible here and reaches the projection, which is what the owner asked
 * for. Evaluating it is Phase D's — the measurement half already resolves to occupancy at
 * `services/analytics/src/services/analytics.service.ts:1335`.
 */
@Injectable()
export class DrawingRevisionsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DrawingRevisionsService.name);

  /**
   * A HANDLE to observe the sweep boot started, not a guard against a second one. Boot deliberately
   * does not await it (see `onApplicationBootstrap`), so this is how anything that genuinely needs
   * the run to have finished — today, only the tests — can await it.
   *
   * It does NOT stop a second sweep from racing the first: nothing consults this field before
   * starting one, and `seedAll()` is public and unguarded. That costs nothing today only because
   * topology runs `replicas: 1` (`deploy/k8s/base/platform-core/topology-service/deployment.yaml`),
   * so an overlap here is a rolling-update transient, not routine — and even then the outbox unique
   * index `{tenantId, projectionSeq}` plus the atomic `$inc` counter mean a race writes one extra
   * row that Analytics supersedes, not a conflict.
   */
  seeding: Promise<void> = Promise.resolve();

  constructor(
    @InjectModel(DrawingGeometryRevisionEntity.name)
    private readonly geometryModel: Model<DrawingGeometryRevisionEntity>,
    @InjectModel(MeasurementBindingRevisionEntity.name)
    private readonly bindingModel: Model<MeasurementBindingRevisionEntity>,
    @InjectModel(DrawingRuleRevisionEntity.name)
    private readonly ruleModel: Model<DrawingRuleRevisionEntity>,
    @InjectModel(AiRuleCriteriaEntity.name)
    private readonly criteriaModel: Model<AiRuleCriteriaEntity>,
    @InjectModel(MeasurementConfigProjectionOutboxEntity.name)
    private readonly projectionModel: Model<MeasurementConfigProjectionOutboxEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(CameraCalibrationEntity.name)
    private readonly calibrationModel: Model<CameraCalibrationEntity>,
    @InjectModel(SyncCounterEntity.name)
    private readonly syncCounterModel: Model<SyncCounterEntity>,
    private readonly outbox: TopologySyncOutboxService,
    @Optional() private readonly delivery?: MeasurementConfigDeliveryService,
    private readonly taxonomyFences: TaxonomyFenceService = undefined!,
    private readonly sites: SitesService = undefined!,
    @InjectModel(SiteEntity.name) private readonly siteModel: Model<SiteEntity> = undefined!,
  ) {}

  private tenantHandoffEnabled(tenantId: string) {
    const flags = readMeasurementV2Flags(process.env);
    return isMeasurementV2EnabledForTenant(flags, tenantId) && (flags.ruleEngineMode === 'active' || flags.countOnlyEnabled);
  }

  async readRuntimeCapabilities(tenantId: string, registryId?: string) {
    const capabilities = await this.delivery?.readCapabilities(tenantId, this.tenantHandoffEnabled(tenantId) ? undefined : registryId);
    if (!capabilities) return null;
    const { exactCrossingScope: _scope, ...publicCapabilities } = capabilities;
    return publicCapabilities;
  }

  async readCommissioningDiagnostics(
    tenantId: string,
    set: NonNullable<CameraCalibrationEntity['drawingRuleSet']>,
    registryId?: string,
  ) {
    const flags = readMeasurementV2Flags(process.env);
    const tenantHandoff = this.tenantHandoffEnabled(tenantId);
    const capabilities: DrawingRuntimeCommissioningV2 | null = tenantHandoff ? await this.readRuntimeCapabilities(tenantId)
      : registryId ? await this.delivery?.readCapabilities(tenantId, registryId) ?? null : null;
    const scope = capabilities?.exactCrossingScope;
    const handoffEnabled = tenantHandoff || !!(scope && scope.registryId === registryId &&
      capabilities?.tenantId === tenantId && capabilities.acquisitionAvailable === true &&
      capabilities.ruleEvaluationAvailable === false && isCountOnlyCrossingSet(set, scope.boundaryIds));
    return {
      capabilities,
      diagnostics: diagnoseDrawingCommissioning(set, {
        tenantId, capabilities,
        acquisitionAvailable: capabilities?.acquisitionAvailable ?? (flags.ruleEngineMode === 'active' && capabilities?.available === true),
        handoffEnabled,
      }),
    };
  }

  async assertRuntimeCapabilities(
    tenantId: string,
    set: NonNullable<CameraCalibrationEntity['drawingRuleSet']>,
    registryId?: string,
  ) {
    const { capabilities, diagnostics } = await this.readCommissioningDiagnostics(tenantId, set, registryId);
    const blocking = diagnostics.find((issue) => issue.severity === 'error');
    if (blocking) {
      const unsupported = ['drawing_measurement_unsupported', 'drawing_predicate_unsupported'].includes(blocking.code);
      const response = {
        message: blocking.message,
        reason: unsupported ? 'unsupported_evidence' : 'runtime_unavailable',
        commissioningDiagnostics: diagnostics,
      };
      if (unsupported) throw new BadRequestException(response);
      throw new ServiceUnavailableException(response);
    }
    // Admission succeeded only for current available capabilities of this tenant.
    // Root replaces this hold only with the versioned per-camera install/ACK/current issued proof.
    if (set.rules.some(rule => rule.enabled && rule.evaluationPolicy))
      throw new ServiceUnavailableException('Configured rule evaluation requires current issued camera authority; the complete draft remains saved');
    return capabilities!;
  }

  /** Compatibility is reviewed against the current owner state, then rechecked at cutover. */
  async readLegacyMigrationPreflight(
    camera: CameraEntity,
    draft: CameraCalibrationEntity,
    previous: CameraCalibrationEntity,
    session: ClientSession | null = null,
  ) {
    const issues: Array<{ code: string; geometryId?: string; ruleId?: string }> = [];
    const set = this.parse(DrawingRuleSetDraftSchema, draft.drawingRuleSet, 'complete drawing rule set');
    const criteria = await this.criteriaModel.find({
      tenantId: camera.tenantId, registryId: camera.id,
      calibrationVersion: previous.calibrationVersion, active: true,
    }).limit(MEASUREMENT_V2_LIMITS.maxProjectionSetSize + 1).session(session).lean<AiRuleCriteriaEntity[]>().exec();
    if (criteria.length > MEASUREMENT_V2_LIMITS.maxProjectionSetSize)
      issues.push({ code: 'legacy_criteria_limit' });
    const fields = ['tenantId', 'siteId', 'registryId', 'cameraId'] as const;
    if (previous.status !== 'published' || previous.drawingRuleSet || !previous.calibrationVersion ||
        fields.some(key => previous[key] !== draft[key]) || previous.tenantId !== camera.tenantId ||
        previous.registryId !== camera.id || previous.siteId !== camera.siteId || previous.cameraId !== camera.cameraId)
      issues.push({ code: 'legacy_scope_changed' });
    for (const field of ['frame', 'entranceLines', 'perimeterPolygons', 'ignoreRegions', 'detectionGate'] as const)
      if (this.hash(previous[field] ?? null) !== this.hash(draft[field] ?? null))
        issues.push({ code: `legacy_${field}_changed` });
    if (set.rules.length) issues.push({ code: 'legacy_alert_rules_require_review' });
    const geometries = [...previous.entranceLines, ...previous.perimeterPolygons];
    for (const geometry of geometries) {
      const bindings = set.bindings.filter(binding => binding.geometryId === geometry.id);
      const rule = geometry.rule;
      if (!rule || rule.intent !== 'count_zone' || rule.objectClass !== 'person' || rule.alertTypeKey ||
          !previous.perimeterPolygons.some(polygon => polygon.id === geometry.id)) {
        issues.push({ code: 'legacy_measurement_not_compatible', geometryId: geometry.id });
        continue;
      }
      if (bindings.length !== 1 || bindings[0].intent !== 'count_zone' || bindings[0].measurementKind !== 'occupancy' ||
          bindings[0].objectClass !== 'person' || bindings[0].siteOccupancyContribution ||
          bindings[0].enabled !== (geometry.enabled !== false))
        issues.push({ code: 'legacy_binding_not_compatible', geometryId: geometry.id });
    }
    if (set.bindings.some(binding => !geometries.some(geometry => geometry.id === binding.geometryId)))
      issues.push({ code: 'legacy_binding_scope_changed' });
    for (const row of criteria) {
      const binding = set.bindings.find(item => item.geometryId === row.geometryId);
      if (row.tenantId !== camera.tenantId || row.registryId !== camera.id || row.siteId !== camera.siteId ||
          row.cameraId !== camera.cameraId || row.enabled || row.criteria.enabled || row.intent !== 'count_zone' || row.criteria.intent !== 'count_zone' ||
          row.criteria.alertTypeKey || row.criteria.objectClass !== 'person' || row.criteria.countBehavior !== 'count_latest' ||
          row.criteria.schedule.mode !== 'always_active' || row.criteria.contributesToOccupancy || !binding ||
          binding.currentAnalyticsEnabled !== row.criteria.contributesToAnalytics ||
          binding.historyAnalyticsEnabled !== row.criteria.contributesToAnalytics)
        issues.push({ code: 'legacy_criteria_require_review', geometryId: row.geometryId, ruleId: row.ruleId });
    }
    const compatibilityHash = this.hash({
      previous: { id: previous.id, calibrationVersion: previous.calibrationVersion, frame: previous.frame,
        entranceLines: previous.entranceLines, perimeterPolygons: previous.perimeterPolygons,
        ignoreRegions: previous.ignoreRegions, detectionGate: previous.detectionGate },
      draft: { frame: draft.frame, entranceLines: draft.entranceLines, perimeterPolygons: draft.perimeterPolygons,
        ignoreRegions: draft.ignoreRegions, detectionGate: draft.detectionGate, drawingRuleSet: set },
      criteria: criteria.map(row => ({ ruleId: row.ruleId, criteriaRevisionId: row.criteriaRevisionId,
        criteriaHash: row.criteriaHash, enabled: row.enabled, criteria: row.criteria })).sort((a, b) => a.ruleId.localeCompare(b.ruleId)),
    });
    return { compatible: issues.length === 0, expectedCalibrationVersion: previous.calibrationVersion,
      compatibilityHash, issues };
  }

  /** Publication, legacy deactivation and outbox handoff share the calibration owner's transaction. */
  async publishCalibrationRuleSet(
    session: ClientSession,
    camera: CameraEntity,
    published: CameraCalibrationEntity,
    previous: CameraCalibrationEntity | null,
    actor: Actor = {},
    alertTypes?: Record<string, ResolvedAlertType | null>,
  ) {
    if (!session)
      throw new ServiceUnavailableException('Canonical Drawing publication requires its transactional owner');
    const set = this.parse(
      DrawingRuleSetDraftSchema,
      published.drawingRuleSet,
      'complete drawing rule set',
    );
    const scopedCrossing = !this.tenantHandoffEnabled(camera.tenantId);
    const countOnlyBoundaryIds = scopedCrossing
      ? (await this.assertRuntimeCapabilities(camera.tenantId, set, camera.id)).exactCrossingScope?.boundaryIds
      : undefined;
    if (scopedCrossing && !countOnlyBoundaryIds?.length)
      throw new ServiceUnavailableException('Commissioned crossing scope unavailable');
    if (set.rules.some(rule => rule.enabled && rule.evaluationPolicy))
      throw new ServiceUnavailableException('Configured rule evaluation installation authority is unavailable');
    if (
      previous &&
      !previous.drawingRuleSet &&
      (previous.entranceLines?.length ?? 0) + (previous.perimeterPolygons?.length ?? 0) > 0
    ) {
      const preflight = await this.readLegacyMigrationPreflight(camera, published, previous, session);
      const receipt = published.reviewedPublication?.legacyMigration;
      if (!preflight.compatible || !receipt || receipt.expectedCalibrationVersion !== preflight.expectedCalibrationVersion ||
          receipt.compatibilityHash !== preflight.compatibilityHash)
        throw new ConflictException({
          message: 'Legacy rule migration requires exact reviewed compatibility; existing legacy evaluation is preserved',
          reason: 'legacy_migration_review_required', preflight,
        });
    }
    const scope = { tenantId: camera.tenantId, registryId: camera.id };
    const [bindingRows, ruleRows] = await Promise.all([
      this.bindingModel
        .find(scope)
        .session(session)
        .lean<MeasurementBindingRevisionEntity[]>()
        .exec(),
      this.ruleModel.find(scope).session(session).lean<DrawingRuleRevisionEntity[]>().exec(),
    ]);
    const currentBindings = new Map(
      bindingRows
        .filter((row) => row.active && !row.withdrawn)
        .map((row) => [row.measurementBindingId, row]),
    );
    const currentRules = new Map(
      ruleRows.filter((row) => row.active && !row.withdrawn).map((row) => [row.ruleId, row]),
    );
    const bindingIds = new Set(set.bindings.map((binding) => binding.measurementBindingId));
    const ruleIds = new Set(set.rules.map((rule) => rule.ruleId));
    const geometryIds = new Set([
      ...set.bindings.map((binding) => binding.geometryId),
      ...set.rules.map((rule) => rule.geometryId),
    ]);
    if (geometryIds.size > MEASUREMENT_V2_LIMITS.maxProjectionSetSize)
      throw new BadRequestException('Complete Drawing set exceeds the geometry projection limit');
    for (const binding of set.bindings) {
      if (
        bindingRows.some(
          (row) => row.measurementBindingId === binding.measurementBindingId && row.withdrawn,
        )
      )
        throw new ConflictException('Deleted measurement binding cannot be resurrected');
      const current = currentBindings.get(binding.measurementBindingId);
      const expected =
        binding.baseRevisionId ??
        (previous?.drawingRuleSet ? current?.bindingRevisionId : undefined);
      this.assertBaseRevision(expected, current?.bindingRevisionId, 'binding');
      const geometry = this.findDrawnGeometry(published, binding.geometryId);
      if (DRAWING_INTENT_GEOMETRY[binding.intent] !== geometry.geometryType)
        throw new BadRequestException('Measurement binding intent does not match geometry');
      if (
        ['count_zone', 'queue_zone', 'dwell_zone', 'restricted_zone', 'lpr_gate'].includes(binding.intent) &&
        !camera.enabledAiRuleIntents?.includes(binding.intent)
      )
        throw new BadRequestException(`Camera is not assigned AI intent ${binding.intent}`);
      if (binding.intent === 'lpr_gate' && !camera.lnprEnabled)
        throw new BadRequestException('LPR binding requires an LNPR-enabled camera');
      const drawn = [...published.entranceLines, ...published.perimeterPolygons].find(
        (item) => item.id === binding.geometryId,
      );
      if (drawn?.enabled === false && binding.enabled)
        throw new BadRequestException(
          'Enabled binding cannot reference a disabled measurement geometry',
        );
    }
    for (const rule of set.rules) {
      if (ruleRows.some((row) => row.ruleId === rule.ruleId && row.withdrawn))
        throw new ConflictException('Deleted drawing rule cannot be resurrected');
      const current = currentRules.get(rule.ruleId);
      this.assertBaseRevision(
        rule.baseRevisionId ?? (previous?.drawingRuleSet ? current?.ruleRevisionId : undefined),
        current?.ruleRevisionId,
        'rule',
      );
      if (rule.enabled && rule.reviewStatus !== 'approved')
        throw new BadRequestException('Enabled Drawing rules require approval before publication');
      assertDrawingAlertTypeUsable(
        rule.alertTypeKey,
        rule.alertTypeKey ? alertTypes?.[rule.alertTypeKey] : null,
        camera,
      );
    }
    const now = new Date();
    const version = published.calibrationVersion!;
    const geometries = new Map<string, DrawingGeometryRevisionV2>();
    for (const geometryId of geometryIds) {
      const { geometryType, points, enterFrom } = this.findDrawnGeometry(published, geometryId);
      const revision = this.parse(
        DrawingGeometryRevisionV2Schema,
        {
          ...scope,
          siteId: camera.siteId,
          cameraId: camera.cameraId,
          calibrationVersion: version,
          geometryId,
          geometryRevisionId: `geo_${randomUUID()}`,
          // The enclosing published calibration carries the arrow without changing the projection contract.
          geometryHash: this.hash({ geometryId, geometryType, points,
            ...(enterFrom && enterFrom !== 'unknown' ? { enterFrom } : {}) }),
          geometryType,
          points,
          createdBy: actor.actorId ?? 'system',
          createdAt: now.toISOString(),
        },
        'geometry revision',
      );
      await this.geometryModel.create([{ ...revision, createdAt: now }], { session });
      geometries.set(geometryId, revision);
    }
    // Omission is withdrawal. Disabled entries remain current identities with
    // enabled=false, so they can be re-enabled without resurrecting tombstones.
    if (bindingRows.length)
      await this.bindingModel
        .updateMany(
          { ...scope, measurementBindingId: { $nin: [...bindingIds] }, withdrawn: false },
          { $set: { active: false, withdrawn: true } },
          { session },
        )
        .exec();
    if (ruleRows.length)
      await this.ruleModel
        .updateMany(
          { ...scope, ruleId: { $nin: [...ruleIds] }, withdrawn: false },
          { $set: { active: false, withdrawn: true } },
          { session },
        )
        .exec();
    for (const binding of set.bindings) {
      const current = currentBindings.get(binding.measurementBindingId);
      await this.supersedeActive(
        this.bindingModel,
        session,
        { ...scope, measurementBindingId: binding.measurementBindingId, active: true },
        'bindingRevisionId',
        binding.baseRevisionId ??
          (previous?.drawingRuleSet ? current?.bindingRevisionId : undefined),
        'measurement binding',
      );
      const geometryRevisionId = geometries.get(binding.geometryId)!.geometryRevisionId;
      const { baseRevisionId: _base, ...fields } = binding;
      const draft = {
        ...fields,
        ...scope,
        siteId: camera.siteId,
        cameraId: camera.cameraId,
        calibrationVersion: version,
        bindingRevisionId: `mbr_${randomUUID()}`,
        createdBy: current?.binding.createdBy ?? actor.actorId ?? 'system',
        createdAt: current?.binding.createdAt ?? now.toISOString(),
        updatedBy: actor.actorId ?? 'system',
        updatedAt: now.toISOString(),
      };
      const revision = this.parse(
        DrawingMeasurementBindingV1Schema,
        { ...draft, bindingHash: this.contentHash(draft, geometryRevisionId) },
        'measurement binding',
      );
      await this.bindingModel.create(
        [
          {
            ...scope,
            calibrationVersion: version,
            measurementBindingId: binding.measurementBindingId,
            bindingRevisionId: revision.bindingRevisionId,
            geometryRevisionId,
            active: true,
            withdrawn: false,
            binding: revision,
            createdAt: now,
            createdBy: actor.actorId ?? 'system',
          },
        ],
        { session },
      );
    }
    for (const rule of set.rules) {
      const current = currentRules.get(rule.ruleId);
      const baseRevisionId =
        rule.baseRevisionId ?? (previous?.drawingRuleSet ? current?.ruleRevisionId : undefined);
      await this.supersedeActive(
        this.ruleModel,
        session,
        { ...scope, ruleId: rule.ruleId, active: true },
        'ruleRevisionId',
        baseRevisionId,
        'drawing rule',
      );
      const geometryRevisionId = geometries.get(rule.geometryId)!.geometryRevisionId;
      const draft = {
        ...rule,
        baseRevisionId,
        ...scope,
        cameraId: camera.cameraId,
        calibrationVersion: version,
        ruleRevisionId: `rr_${randomUUID()}`,
        active: true,
        updatedBy: actor.actorId ?? 'system',
        updatedAt: now.toISOString(),
      };
      const revision = this.parse(
        DrawingRuleRevisionV2Schema,
        { ...draft, ruleHash: this.contentHash(draft, geometryRevisionId) },
        'drawing rule',
      );
      await this.ruleModel.create(
        [
          {
            ...scope,
            calibrationVersion: version,
            ruleId: rule.ruleId,
            ruleRevisionId: revision.ruleRevisionId,
            geometryRevisionId,
            active: true,
            withdrawn: false,
            rule: revision,
            createdAt: now,
            createdBy: actor.actorId ?? 'system',
          },
        ],
        { session },
      );
    }
    const projection = await this.projectConfiguration(session, camera, version, now, countOnlyBoundaryIds);
    if (!projection)
      throw new ServiceUnavailableException('Canonical configuration handoff is unavailable');
    return projection;
  }

  // --- geometry -------------------------------------------------------------

  async listGeometryRevisions(tenantId: string, registryId: string, calibrationVersion?: number) {
    const camera = await this.resolveCamera(tenantId, registryId);
    const rows = await this.geometryModel
      .find(this.scoped(tenantId, { registryId: camera.id }, calibrationVersion))
      .sort({ calibrationVersion: -1, geometryId: 1 })
      .lean<DrawingGeometryRevisionEntity[]>()
      .exec();
    return { data: rows.map((row) => this.toGeometryDto(row)) };
  }

  /**
   * Idempotent by content. The published calibration is the geometry authority (pack-14 §2.1), so
   * this takes a SNAPSHOT of it rather than accepting points from the caller — a caller-supplied
   * shape would be a second drawing surface, and the two would diverge the first time a calibration
   * was republished.
   */
  async activateGeometryRevision(
    tenantId: string,
    registryId: string,
    body: unknown,
    actor: Actor = {},
  ) {
    this.reject(body);
    const camera = await this.resolveCamera(tenantId, registryId);
    const request = this.parse(DrawingGeometryActivationRequestSchema, body, 'geometry activation');
    const published = await this.findPublishedCalibration(
      tenantId,
      camera.id,
      request.calibrationVersion,
    );
    if (published.drawingRuleSet)
      throw new ConflictException(
        'Use the reviewed complete Drawing publication to change canonical configuration',
      );
    const drawn = this.findDrawnGeometry(published, request.geometryId);
    const geometryHash = this.hash({
      geometryId: request.geometryId,
      geometryType: drawn.geometryType,
      points: drawn.points,
    });

    const identity = {
      tenantId,
      registryId: camera.id,
      calibrationVersion: request.calibrationVersion,
      geometryId: request.geometryId,
      geometryHash,
    };
    const existing = await this.geometryModel
      .findOne(identity)
      .lean<DrawingGeometryRevisionEntity>()
      .exec();
    if (existing) {
      return { data: this.toGeometryDto(existing), created: false };
    }

    const now = new Date();
    const revision: DrawingGeometryRevisionV2 = this.parse(
      DrawingGeometryRevisionV2Schema,
      {
        tenantId,
        siteId: camera.siteId,
        registryId: camera.id,
        cameraId: camera.cameraId,
        calibrationVersion: request.calibrationVersion,
        geometryId: request.geometryId,
        geometryRevisionId: `geo_${randomUUID()}`,
        geometryHash,
        geometryType: drawn.geometryType,
        points: drawn.points,
        createdBy: actor.actorId ?? 'system',
        createdAt: now.toISOString(),
      },
      'geometry revision',
    );

    try {
      await this.inTransaction('drawing geometry creation', async (session) => {
        await this.sites.assertActive(camera.siteId, tenantId, session);
        await this.geometryModel.create([{ ...revision, createdAt: now }], session ? { session } : undefined);
      });
    } catch (error) {
      // Check-then-create races itself: two operators opening the same camera both miss the
      // `existing` read and both insert, and the unique index on the content identity refuses the
      // second with a 500. The loser wants exactly what the winner just wrote, so re-read and
      // answer `created: false` — the same answer the first caller would have got a moment later.
      if (!this.isDuplicateKey(error)) {
        throw error;
      }
      const raced = await this.geometryModel
        .findOne(identity)
        .lean<DrawingGeometryRevisionEntity>()
        .exec();
      if (!raced) {
        throw new ConflictException('Geometry changed; reload before saving');
      }
      return { data: this.toGeometryDto(raced), created: false };
    }
    return { data: revision, created: true };
  }

  // --- measurement bindings -------------------------------------------------

  /** One row per binding — the CURRENT revision of each, not every revision ever saved. */
  async listBindings(tenantId: string, registryId: string, calibrationVersion?: number) {
    const camera = await this.resolveCamera(tenantId, registryId);
    const rows = await this.bindingModel
      .find(this.scoped(tenantId, { registryId: camera.id }, calibrationVersion))
      .sort({ createdAt: -1, _id: -1 })
      .lean<MeasurementBindingRevisionEntity[]>()
      .exec();
    return {
      data: this.latestPerKey(
        rows,
        (row) => row.measurementBindingId,
        (row) => [-row.calibrationVersion, row.measurementBindingId],
      ).map((row) => this.toBindingDto(row)),
    };
  }

  async activateBinding(tenantId: string, registryId: string, body: unknown, actor: Actor = {}) {
    this.reject(body);
    const camera = await this.resolveCamera(tenantId, registryId);
    const request = this.parse(
      DrawingMeasurementBindingActivationRequestSchema,
      body,
      'measurement binding',
    );
    this.assertIntentShape(request.intent, request.measurementKind);

    const geometry = await this.requireGeometryRevision(
      tenantId,
      camera.id,
      request.calibrationVersion,
      request.geometryId,
    );
    if (DRAWING_INTENT_GEOMETRY[request.intent] !== geometry.geometryType) {
      throw new BadRequestException(
        `intent ${request.intent} cannot be drawn as a ${geometry.geometryType}`,
      );
    }

    const measurementBindingId = request.measurementBindingId ?? `mb_${randomUUID()}`;
    const current = await this.bindingModel
      .findOne({ tenantId, registryId: camera.id, measurementBindingId, active: true })
      .lean<MeasurementBindingRevisionEntity>()
      .exec();
    this.assertBaseRevision(request.baseRevisionId, current?.bindingRevisionId, 'binding');

    const now = new Date();
    const bindingRevisionId = `mbr_${randomUUID()}`;
    const draft = {
      tenantId,
      siteId: camera.siteId,
      registryId: camera.id,
      cameraId: camera.cameraId,
      calibrationVersion: request.calibrationVersion,
      geometryId: request.geometryId,
      measurementBindingId,
      measurementKind: request.measurementKind,
      intent: request.intent,
      objectClass: request.objectClass,
      requiredCapabilities: request.requiredCapabilities,
      currentAnalyticsEnabled: request.currentAnalyticsEnabled,
      historyAnalyticsEnabled: request.historyAnalyticsEnabled,
      siteOccupancyContribution: request.siteOccupancyContribution,
      freshnessThresholdSeconds: request.freshnessThresholdSeconds,
      enabled: request.enabled,
      bindingRevisionId,
      createdBy: current?.createdBy ?? actor.actorId ?? 'system',
      createdAt: this.toIso(current?.createdAt ?? now),
      updatedBy: actor.actorId ?? 'system',
      updatedAt: now.toISOString(),
    };
    const binding: DrawingMeasurementBindingV1 = this.parse(
      DrawingMeasurementBindingV1Schema,
      { ...draft, bindingHash: this.contentHash(draft, geometry.geometryRevisionId) },
      'measurement binding',
    );

    await this.inTransaction('measurement binding activation', async (session) => {
      await this.assertIndependentWriterAllowed(camera, session);
      await this.assertProjectionHasRoom(session, camera, request.calibrationVersion, {
        set: 'bindings',
        isNew: !current,
        geometryRevisionId: geometry.geometryRevisionId,
      });
      await this.supersedeActive(
        this.bindingModel,
        session,
        { tenantId, registryId: camera.id, measurementBindingId, active: true },
        'bindingRevisionId',
        request.baseRevisionId,
        'measurement binding',
      );
      await this.bindingModel.create(
        [
          {
            tenantId,
            registryId: camera.id,
            calibrationVersion: request.calibrationVersion,
            measurementBindingId,
            bindingRevisionId,
            geometryRevisionId: geometry.geometryRevisionId,
            active: true,
            withdrawn: false,
            binding,
            createdAt: now,
            createdBy: actor.actorId ?? 'system',
          },
        ],
        session ? { session } : undefined,
      );
      await this.projectConfiguration(session, camera, request.calibrationVersion, now);
    });

    return { data: binding };
  }

  async deactivateBinding(
    tenantId: string,
    registryId: string,
    measurementBindingId: string,
    actor: Actor = {},
  ) {
    const camera = await this.resolveCamera(tenantId, registryId);
    return this.withdraw(
      this.bindingModel,
      camera,
      { measurementBindingId },
      {
        withdrawn: false,
        label: 'measurement binding',
        requireActive: true,
        readTargets: (filter, session) =>
          this.bindingModel
            .find(filter)
            .session(session)
            .lean<MeasurementBindingRevisionEntity[]>()
            .exec(),
        // Inside the transaction, not before it: a rule activated in the gap would otherwise end up
        // naming a binding that no longer exists, and Phase D would inherit a rule it can never
        // evaluate and no screen would explain why.
        beforeWithdraw: async (session) => {
          const referencing = await this.rulesReferencingBinding(
            session,
            camera,
            measurementBindingId,
          );
          if (referencing.length > 0) {
            throw new ConflictException({
              message: `measurement binding ${measurementBindingId} is used by ${referencing.length} active rule(s)`,
              code: 'measurement_binding_referenced',
              measurementBindingId,
              rules: referencing,
            });
          }
        },
      },
      actor,
    );
  }

  // --- rules ----------------------------------------------------------------

  /** A bounded owner read; names come only from current tenant-owned Drawing records. */
  async listPresentation(input: unknown): Promise<DrawingPresentationResponse> {
    const request = this.parse(DrawingPresentationRequestSchema, input, 'drawing presentation');
    const { tenantId } = request;
    if ([tenantId, ...request.registryIds].some(id => id !== id.trim() || !id.trim()))
      throw new BadRequestException('Drawing presentation requires exact nonblank identifiers');
    if (!this.siteModel) throw new ServiceUnavailableException('Drawing site authority unavailable');
    const registryIds = [...new Set(request.registryIds)];
    // Registry IDs are tenant-scoped. Unknown and foreign IDs are both omitted; probing
    // other tenants would reveal existence and reject valid IDs shared by two tenants.
    const cameras = await this.cameraModel.find({ tenantId, id: { $in: registryIds } })
      .select('id tenantId siteId siteArchived').limit(registryIds.length + 1)
      .lean<CameraEntity[]>().exec();
    if (cameras.length > registryIds.length || cameras.some(camera =>
      camera.tenantId !== tenantId || !camera.siteId || !registryIds.includes(camera.id)) ||
      new Set(cameras.map(camera => camera.id)).size !== cameras.length)
      throw new ForbiddenException('Drawing presentation scope is unavailable');
    if (!cameras.length) return { tenantId, items: [] };
    const siteIds = [...new Set(cameras.map(camera => camera.siteId))];
    const sites = await this.siteModel.find({ tenantId, id: { $in: siteIds } })
      .select('id tenantId status').lean<SiteEntity[]>().exec();
    const siteById = new Map(sites.map(site => [site.id, site]));
    if (cameras.some(camera => siteById.get(camera.siteId)?.tenantId !== tenantId))
      throw new ForbiddenException('Drawing presentation scope is unavailable');
    const currentCameras = cameras.filter(camera => !camera.siteArchived &&
      siteById.get(camera.siteId)?.status !== 'archived');
    const currentIds = currentCameras.map(camera => camera.id);
    if (!currentIds.length) return { tenantId, items: [] };
    const [calibrations, rules] = await Promise.all([
      this.calibrationModel.find({ tenantId, registryId: { $in: currentIds }, calibrationVersion: { $exists: true } })
        .select('tenantId registryId siteId status calibrationVersion entranceLines perimeterPolygons ignoreRegions')
        .sort({ calibrationVersion: -1, _id: -1 }).lean<CameraCalibrationEntity[]>().exec(),
      this.ruleModel.find({ tenantId, registryId: { $in: currentIds } })
        .select('registryId ruleId rule createdAt withdrawn').sort({ createdAt: -1, _id: -1 })
        .lean<DrawingRuleRevisionEntity[]>().exec(),
    ]);
    const calibrationByRegistry = new Map<string, CameraCalibrationEntity>();
    for (const calibration of calibrations)
      if (!calibrationByRegistry.has(calibration.registryId))
        calibrationByRegistry.set(calibration.registryId, calibration);
    const rulesByRegistry = new Map<string, DrawingPresentationResponse['items'][number]['rules']>();
    const seenRules = new Map<string, Set<string>>();
    for (const row of rules) {
      const seen = seenRules.get(row.registryId) ?? new Set<string>();
      if (seen.has(row.ruleId)) continue;
      seen.add(row.ruleId);
      seenRules.set(row.registryId, seen);
      if (row.withdrawn) continue;
      const items = rulesByRegistry.get(row.registryId) ?? [];
      items.push({ ruleId: row.ruleId, name: row.rule.name, geometryId: row.rule.geometryId });
      rulesByRegistry.set(row.registryId, items);
    }
    return { tenantId, items: currentCameras.map(camera => {
      const calibration = calibrationByRegistry.get(camera.id);
      if (calibration && calibration.siteId !== camera.siteId)
        throw new ForbiddenException('Drawing presentation scope is unavailable');
      const geometries = calibration?.status === 'published'
        ? [...(calibration.entranceLines ?? []), ...(calibration.perimeterPolygons ?? []), ...(calibration.ignoreRegions ?? [])]
          .map(geometry => ({ geometryId: geometry.id, name: geometry.name }))
        : [];
      return { registryId: camera.id, siteId: camera.siteId,
        rules: rulesByRegistry.get(camera.id) ?? [], geometries };
    }) };
  }

  /**
   * One row per rule, and it is the rule's CURRENT revision.
   *
   * Not every stored revision, which is what a plain `find` returns: a rule revised three times
   * would appear three times, twice with `active: false`, and the operator's Rules list would show
   * two switched-off copies of a rule that is running. The audit view is `listRuleRevisions`.
   */
  async listRules(tenantId: string, registryId: string, calibrationVersion?: number) {
    const camera = await this.resolveCamera(tenantId, registryId);
    const rows = await this.ruleModel
      .find(this.scoped(tenantId, { registryId: camera.id, withdrawn: false }, calibrationVersion))
      .sort({ createdAt: -1, _id: -1 })
      .lean<DrawingRuleRevisionEntity[]>()
      .exec();
    return {
      data: this.latestPerKey(
        rows,
        (row) => row.ruleId,
        (row) => [-row.calibrationVersion, row.ruleId],
      ).map((row) => this.toRuleDto(row)),
    };
  }

  /** Withdrawn revisions ARE returned here and nowhere else: this is the audit view of one rule. */
  async listRuleRevisions(tenantId: string, registryId: string, ruleId: string) {
    const camera = await this.resolveCamera(tenantId, registryId);
    const rows = await this.ruleModel
      .find({ tenantId, registryId: camera.id, ruleId })
      .sort({ createdAt: -1, _id: -1 })
      .lean<DrawingRuleRevisionEntity[]>()
      .exec();
    if (rows.length === 0) {
      throw new NotFoundException('drawing rule not found');
    }
    return { data: rows.map((row) => this.toRuleDto(row)) };
  }

  async activateRule(
    tenantId: string,
    registryId: string,
    body: unknown,
    actor: Actor = {},
    alertType?: ResolvedAlertType | null,
  ) {
    this.reject(body);
    const camera = await this.resolveCamera(tenantId, registryId);
    const request = this.parse(DrawingRuleActivationRequestSchema, body, 'drawing rule');
    if (request.evaluationPolicy) throw new ServiceUnavailableException('Configured rule evaluation installation authority is unavailable');
    const geometry = await this.requireGeometryRevision(
      tenantId,
      camera.id,
      request.calibrationVersion,
      request.geometryId,
    );

    const bindings = await this.bindingModel
      .find({
        tenantId,
        registryId: camera.id,
        measurementBindingId: { $in: request.measurementBindingIds },
        active: true,
        withdrawn: false,
      })
      .lean<MeasurementBindingRevisionEntity[]>()
      .exec();
    const found = new Set(bindings.map((row) => row.measurementBindingId));
    const missing = request.measurementBindingIds.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new BadRequestException(`no active measurement binding for ${missing.join(', ')}`);
    }
    if (bindings.some((row) => row.geometryRevisionId !== geometry.geometryRevisionId)) {
      throw new BadRequestException(
        'every measurement binding on a rule must sit on the rule geometry revision',
      );
    }

    const ruleId = request.ruleId ?? `rule_${randomUUID()}`;
    const current = await this.ruleModel
      .findOne({ tenantId, registryId: camera.id, ruleId, active: true })
      .lean<DrawingRuleRevisionEntity>()
      .exec();
    // A deleted rule stays deleted. Without this, re-POSTing its id with no `baseRevisionId` reads
    // as "a brand new rule" — because the tombstone is `active: false` — and the audit trail would
    // then hold one ruleId with both withdrawn and live revisions under it.
    if (!current && request.ruleId) {
      const withdrawn = await this.ruleModel
        .findOne({ tenantId, registryId: camera.id, ruleId, withdrawn: true })
        .lean<DrawingRuleRevisionEntity>()
        .exec();
      if (withdrawn) {
        throw new ConflictException('drawing rule was deleted and cannot be revised');
      }
    }
    this.assertBaseRevision(request.baseRevisionId, current?.ruleRevisionId, 'rule');

    const now = new Date();
    const ruleRevisionId = `rr_${randomUUID()}`;
    const draft = {
      ruleId,
      ruleRevisionId,
      name: request.name,
      tenantId,
      registryId: camera.id,
      cameraId: camera.cameraId,
      calibrationVersion: request.calibrationVersion,
      geometryId: request.geometryId,
      measurementBindingIds: request.measurementBindingIds,
      condition: request.condition,
      ...(request.evaluationPolicy ? { evaluationPolicy: request.evaluationPolicy } : {}),
      schedule: request.schedule,
      severityOverride: request.severityOverride,
      alertTypeKey: request.alertTypeKey,
      episodePolicy: request.episodePolicy,
      enabled: request.enabled,
      active: true,
      reviewStatus: request.reviewStatus,
      // The REQUEST's token, not the outside read's: after `supersedeActive` the two are provably
      // equal, and taking it from the request removes the stored value's dependence on a read that
      // happened before the transaction opened.
      baseRevisionId: request.baseRevisionId,
      updatedBy: actor.actorId ?? 'system',
      updatedAt: now.toISOString(),
    };
    const rule: DrawingRuleRevisionV2 = this.parse(
      DrawingRuleRevisionV2Schema,
      { ...draft, ruleHash: this.contentHash(draft, geometry.geometryRevisionId) },
      'drawing rule',
    );

    await this.inTransaction('drawing rule activation', async (session) => {
      if (request.alertTypeKey) {
        if (!this.taxonomyFences) throw new ServiceUnavailableException('Drawing taxonomy authority unavailable');
        const types = await this.taxonomyFences.resolve(session, tenantId, [request.alertTypeKey]);
        assertDrawingAlertTypeUsable(request.alertTypeKey, types[request.alertTypeKey], camera);
      }
      await this.assertIndependentWriterAllowed(camera, session);
      await this.assertProjectionHasRoom(session, camera, request.calibrationVersion, {
        set: 'rules',
        isNew: !current,
        geometryRevisionId: geometry.geometryRevisionId,
      });
      await this.supersedeActive(
        this.ruleModel,
        session,
        { tenantId, registryId: camera.id, ruleId, active: true },
        'ruleRevisionId',
        request.baseRevisionId,
        'drawing rule',
      );
      await this.ruleModel.create(
        [
          {
            tenantId,
            registryId: camera.id,
            calibrationVersion: request.calibrationVersion,
            ruleId,
            ruleRevisionId,
            geometryRevisionId: geometry.geometryRevisionId,
            active: true,
            withdrawn: false,
            rule,
            createdAt: now,
            createdBy: actor.actorId ?? 'system',
          },
        ],
        session ? { session } : undefined,
      );
      await this.projectConfiguration(session, camera, request.calibrationVersion, now);
    });

    return { data: rule };
  }

  /**
   * Every active rule in the tenant that names this alert type, so the Alert Type owner's delete
   * can be refused with 409 rather than silently orphaning the rules (pack-14 §2.1).
   *
   * A DEACTIVATED rule does not hold the alert type: §2.1 says the delete is refused "until rules
   * are remapped OR DEACTIVATED", so switching the rule off is one of the two ways out.
   */
  async listRulesReferencingAlertType(tenantId: string, alertTypeKey: string) {
    if (!this.taxonomyFences) throw new ServiceUnavailableException('Drawing taxonomy authority unavailable');
    return this.taxonomyFences.references(tenantId, alertTypeKey);
  }

  /** The switch-off `ai_rule_criteria` never had. The revision stays; `active` goes false. */
  async deactivateRule(tenantId: string, registryId: string, ruleId: string, actor: Actor = {}) {
    const camera = await this.resolveCamera(tenantId, registryId);
    return this.withdraw(
      this.ruleModel,
      camera,
      { ruleId },
      {
        withdrawn: false,
        label: 'drawing rule',
        // Only the live revision is switched off; the superseded ones were never on.
        requireActive: true,
        readTargets: (filter, session) =>
          this.ruleModel.find(filter).session(session).lean<DrawingRuleRevisionEntity[]>().exec(),
      },
      actor,
    );
  }

  /**
   * Delete is a tombstone — see the `withdrawn` comment on the model.
   *
   * IT TOMBSTONES EVERY REVISION OF THE RULE, NOT THE ACTIVE ONE. Marking only the active row left
   * a revised rule visible in the list under its previous revision, and left a rule that had been
   * switched off impossible to delete at all — `active: true` matched nothing, so the operator got
   * a 404 for a rule they could see on the screen.
   */
  async deleteRule(tenantId: string, registryId: string, ruleId: string, actor: Actor = {}) {
    const camera = await this.resolveCamera(tenantId, registryId);
    return this.withdraw(
      this.ruleModel,
      camera,
      { ruleId },
      {
        withdrawn: true,
        label: 'drawing rule',
        requireActive: false,
        readTargets: (filter, session) =>
          this.ruleModel.find(filter).session(session).lean<DrawingRuleRevisionEntity[]>().exec(),
      },
      actor,
    );
  }

  // --- configuration projection ---------------------------------------------

  /**
   * The current active set for ONE camera at ONE calibration version, read for Analytics.
   *
   * EVERY QUERY IN HERE IS TENANT-SCOPED and that is not decoration: `registryId` is unique per
   * agent, not per cell, so a read without `tenantId` would hand one customer another customer's
   * cameras, thresholds and site names.
   *
   * With no `calibrationVersion` the newest version that has an active binding or rule answers, and
   * failing that the camera's newest published calibration — so a camera whose last rule was just
   * switched off answers an EMPTY ACTIVE SET rather than `null`. `null` is reserved for the one
   * case with no version to name at all: a camera that has never had a calibration published.
   */
  async readProjection(
    tenantId: string,
    registryId: string,
    calibrationVersion?: number,
  ): Promise<{ data: MeasurementConfigProjectionV2 | null }> {
    const camera = await this.resolveCamera(tenantId, registryId);
    const version =
      calibrationVersion ?? (await this.currentCalibrationVersion(tenantId, camera.id));
    if (version === undefined) {
      return { data: null };
    }
    const projectionSeq = await this.newestProjectionSeq(camera, version);
    const active = await this.collectActiveSet(null, camera, version);
    if (projectionSeq !== await this.newestProjectionSeq(camera, version) ||
        (calibrationVersion === undefined && version !== await this.currentCalibrationVersion(tenantId, camera.id))) {
      throw new ConflictException('Measurement configuration changed during read; retry');
    }
    return {
      data: this.parse(
        MeasurementConfigProjectionV2Schema,
        {
          ...active,
          projectionSeq,
          projectedAt: new Date().toISOString(),
        },
        'measurement configuration projection',
      ),
    };
  }

  /**
   * THE SEQUENCE OF THE DURABLE HANDOVER THIS CONTENT BELONGS TO — never a new one.
   *
   * A read used to hardcode `1` while the seed path returned the counter's value, so the same
   * route answered a different `projectionSeq` on its first call than on every later one. A
   * consumer that keeps the newest sequence per (tenant, camera, calibration version) and refuses
   * anything older — which is what Phase C's `applyProjection` does — then took `1` and refused
   * every camera that had ever had a real handover.
   *
   * `1` survives only for the case that genuinely has no handover yet: no row for this camera at
   * this version, so the contract's floor is the honest answer and a consumer applies it first.
   * The index `{tenantId, registryId, calibrationVersion, projectionSeq: -1}` serves this exactly.
   *
   * Dropping the field instead was considered and rejected: `MeasurementConfigProjectionV2Schema`
   * requires a positive integer, so removing it is a wire change, and Phase C is already rebased
   * onto this branch.
   */
  private async newestProjectionSeq(camera: CameraEntity, calibrationVersion: number) {
    const newest = await this.projectionModel
      .findOne({ tenantId: camera.tenantId, registryId: camera.id, calibrationVersion })
      .sort({ projectionSeq: -1 })
      .lean<MeasurementConfigProjectionOutboxEntity>()
      .exec();
    return newest?.projectionSeq ?? 1;
  }

  /**
   * THE MECHANISM THAT ACTUALLY RUNS, and it runs here rather than being declared for someone else.
   *
   * Activation and deactivation write the outbox, so a tenant admitted BEFORE anyone drew is
   * covered. A tenant admitted AFTERWARDS has revisions and no row, and nothing swept them: its
   * first handover would wait for its next edit, which may be never. The previous shape seeded on
   * the projection READ, and nothing in the product calls that read — Phase C drains the outbox on
   * a timer rather than calling it. A seeder the product never calls is the same hole with a
   * function in front of it.
   *
   * CORRECTION, MEASURED. An earlier version of this comment said the read was unreachable from a
   * browser because "the eleven gateway routes have no `/web-api/topology/...` proxy". THAT IS
   * FALSE. `apps/web/app/web-api/[...path]/route.ts` is an allow-by-default catch-all:
   * `resolveUpstreamBase` sends `path[0] === 'topology'` to the topology base, and `forward` builds
   * `${base}/api/${path.join('/')}` for ANY authenticated path, with no route allowlist and a 404
   * only for an empty path. So `GET /web-api/topology/cameras/:id/measurement-config-projection`
   * really does arrive here under `@Roles('admin','viewer')`. That makes taking the write OFF the
   * read MORE load-bearing, not less — a viewer could otherwise trigger a durable write.
   *
   * BOOT IS THE RIGHT TRIGGER, not a timer, and the reason is measurable rather than stylistic:
   * admission is `MEASUREMENT_V2_TENANT_ALLOWLIST`, which reaches this process as `envFrom` a
   * ConfigMap. Kubernetes snapshots that at container start, so `process.env` cannot change
   * without a restart — "the moment a tenant becomes admitted" and "the moment this process starts
   * with that tenant listed" are the same moment. A poller would re-ask a question whose answer
   * only changes at boot.
   *
   * `onApplicationBootstrap`, not `onModuleInit`: it runs after every module has initialised, so
   * the Mongoose connection is established rather than raced.
   *
   * IT IS NOT AWAITED, AND THAT IS THE BLOCKING CONSTRAINT RATHER THAN A STYLE CHOICE. Measured in
   * the installed framework, not reasoned: `@nestjs/microservices/nest-microservice.js` runs
   * `listen()` -> `registerModules()` -> `await callInitHook()` -> `await callBootstrapHook()` ->
   * and only THEN `this.server.listen(...)`. Anything this hook awaits therefore holds the TCP
   * port CLOSED. Topology's rendered probes are `tcpSocket: http`, `initialDelaySeconds: 15`,
   * `periodSeconds: 20`, no `failureThreshold` so the default 3 applies — kubelet kills the pod
   * about 75 seconds after start if the port is still shut. A cell with enough admitted targets,
   * or a slow Mongo (`bufferTimeoutMS` defaults to 10s, so eight admitted tenants failing their
   * first scan is 80 seconds on its own), would then CrashLoopBackOff the whole topology service —
   * cameras, sites, calibrations, occupancy and MQTT ACL rendering, none of which this sweep is
   * about.
   *
   * MEASURED, NOT ASSUMED — and the true claim is narrower than an earlier version of this comment
   * made it: this sweep does NOT make topology tolerate a Mongo (or Redis) outage, and it never did.
   * `@nestjs/mongoose`'s `MongooseCoreModule` already awaits `connection.asPromise()` inside
   * `NestFactory.createMicroservice`, before `listen()` is ever called — earlier than any lifecycle
   * hook this class owns — and `libs/shared/src/config/service-mongo.ts` sets no `lazyConnection`,
   * so that await is unconditional. Redis blocks independently of Mongo too: `features.service.ts`
   * and `polygons.service.ts` both throw `CRITICAL FATAL` from `onModuleInit` when Redis is
   * unreachable, inside the same awaited `callInitHook()`. A dead Mongo or dead Redis already held
   * the port shut before this sweep existed, `void` or not.
   *
   * What `void` actually buys is narrower and still real: this sweep does not ADD its own latency on
   * top of a port-open that is already gated on Mongo and Redis. Skipping it would not make a
   * Mongo-down boot survive; awaiting it would only make an already-blocked boot wait longer.
   * Nothing depends on the sweep completing: Phase C's drainer re-ticks every 5s forever, and each
   * camera is its own transaction, so nothing is left half-written.
   *
   * `seeding` is the handle for the run boot started, so a caller that genuinely needs to wait
   * (today: the tests) waits for THAT run rather than starting a second, racing one.
   */
  onApplicationBootstrap() {
    // The `catch` is not decoration. An un-awaited promise that rejects is an unhandled rejection,
    // and Node 20 exits the process on one by default — which would reintroduce exactly the class
    // of failure the `void` above removes, by a different door. `seedAll` already catches every
    // fault it can name; this catches the one nobody named.
    this.seeding = this.seedAll().catch((error) => {
      this.logger.error(
        'measurement configuration seed sweep failed outright',
        error instanceof Error ? error.stack : String(error),
      );
    });
  }

  /**
   * Sweeps every admitted tenant, retries the ones whose scan FAILED exactly once, and says what it
   * did.
   *
   * The retry and the summary line exist because a failed sweep used to be invisible: a cell whose
   * Mongo blipped at pod start came up healthy, handed nothing over, and stayed that way until
   * somebody restarted the pod. One immediate retry is worth having and needs no timer — a scan
   * failure already means Mongoose buffered for `bufferTimeoutMS` (10s by default) before giving
   * up, so the second attempt is a fresh 10-second window rather than the same instant.
   *
   * The summary line is the half that makes the silence readable: with tenants admitted this ALWAYS
   * logs, so "ran and found nothing" (`0 target(s)`) is distinguishable from "never ran" (no line
   * at all, which is the honest report when the flag is off or the allowlist is empty).
   */
  async seedAll() {
    const flags = readMeasurementV2Flags(process.env);
    if (!flags.ingestEnabled || flags.tenantAllowlist.length === 0) {
      return;
    }
    let pending = flags.tenantAllowlist;
    let targets = 0;
    for (let attempt = 1; attempt <= 2 && pending.length > 0; attempt += 1) {
      const failed: string[] = [];
      for (const tenantId of pending) {
        try {
          targets += await this.seedAdmittedTenant(tenantId);
        } catch (error) {
          failed.push(tenantId);
          this.logger.error(
            `measurement configuration seed attempt ${attempt} failed for tenant ${tenantId}`,
            error instanceof Error ? error.stack : String(error),
          );
        }
      }
      pending = failed;
    }
    const swept = flags.tenantAllowlist.length - pending.length;
    this.logger.log(
      `measurement configuration seed swept ${swept}/${flags.tenantAllowlist.length} admitted tenant(s), ${targets} target(s) considered` +
        (pending.length > 0 ? `, still failing: ${pending.join(',')}` : ''),
    );
  }

  /**
   * Every (camera, calibration version) this tenant has an active revision on, seeded once each.
   * Returns how many targets it considered, for the summary line.
   *
   * PROJECTED TO TWO FIELDS on purpose: the scan is unbounded by tenant size, and these documents
   * embed whole revision payloads. Two fields per row is the difference between a key list and the
   * tenant's entire drawing history in memory at once.
   */
  private async seedAdmittedTenant(tenantId: string) {
    const scope = { tenantId, active: true, withdrawn: false };
    const [bindings, rules] = await Promise.all([
      this.bindingModel.find(scope).select(SEED_TARGET_FIELDS).lean<SeedTarget[]>().exec(),
      this.ruleModel.find(scope).select(SEED_TARGET_FIELDS).lean<SeedTarget[]>().exec(),
    ]);
    const targets = new Map<string, SeedTarget>();
    for (const row of [...bindings, ...rules]) {
      // `\u0000` as the escape sequence, never the raw byte: a literal NUL in the source makes grep
      // and ripgrep call this whole file binary and skip its contents, and this repo's review
      // process runs on grep sweeps.
      targets.set(`${row.registryId}\u0000${row.calibrationVersion}`, {
        registryId: row.registryId,
        calibrationVersion: row.calibrationVersion,
      });
    }
    for (const { registryId, calibrationVersion } of targets.values()) {
      // Per camera, so one deleted camera or one write fault cannot cost every other camera its
      // handover — the failure this sweep exists to end.
      try {
        const camera = await this.resolveCamera(tenantId, registryId);
        await this.seedProjectionIfMissing(camera, calibrationVersion);
      } catch (error) {
        this.logger.error(
          `measurement configuration seed failed for ${tenantId}/${registryId} at calibration version ${calibrationVersion}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return targets.size;
  }

  /**
   * The first durable row for one camera at one calibration version, written only if there is none.
   *
   * Bounded on purpose: the tenant must be admitted, and no row may exist for that exact (tenant,
   * camera, calibration version) — so it fires at most once per camera per version however many
   * times the sweep runs.
   *
   * THE EMPTY-ACTIVE-SET GUARD THAT USED TO SIT HERE IS DELETED, because nothing could reach it and
   * a test claimed it did. Every target the sweep produces comes from a row matching
   * `{tenantId, active: true, withdrawn: false}`, and `collectActiveSet` reads that same filter
   * narrowed to this camera and this calibration version — so its result contains at least the row
   * the target was derived from, and the guard was a vestige of the read-seeder this branch
   * removed. Deleting it also deletes the `collectActiveSet` call that existed only to feed it:
   * `projectConfiguration` runs the same read inside the transaction, so every seeded target used
   * to pay for it twice.
   */
  private async seedProjectionIfMissing(camera: CameraEntity, calibrationVersion: number) {
    if (camera.siteArchived === true) return null;
    if (!isMeasurementV2EnabledForTenant(readMeasurementV2Flags(process.env), camera.tenantId)) {
      return null;
    }
    const existing = await this.projectionModel
      .findOne({ tenantId: camera.tenantId, registryId: camera.id, calibrationVersion })
      .lean<MeasurementConfigProjectionOutboxEntity>()
      .exec();
    if (existing) {
      return null;
    }
    // Through the same writer as every other row, so the sequence, the transaction and the shape
    // cannot drift from the ones activation writes.
    return this.inTransaction('measurement configuration seed', async (session) => {
      await this.sites.assertActive(camera.siteId, camera.tenantId, session);
      return this.projectConfiguration(session, camera, calibrationVersion, new Date());
    });
  }

  /**
   * Written inside the caller's transaction, so a projection can never describe a revision set that
   * was rolled back.
   *
   * AN EMPTY ACTIVE SET IS STILL A ROW. Turning off the last rule or the last binding used to write
   * nothing, so the newest durable projection went on advertising a deactivated binding forever,
   * and the sequence number it had already consumed showed the reader a gap that meant nothing.
   * "Nothing is active on this camera at this calibration version" is a state, and it is the state
   * Analytics most needs told.
   *
   * ONE ROW PER (CAMERA, CALIBRATION VERSION). The contract says one camera, one calibration
   * version, the whole active set; a projection that mixed versions had to pick one of them for its
   * own `calibrationVersion` field, and the rules on the others then read as belonging to a
   * calibration they were never drawn against.
   *
   * The active set is collected BEFORE the counter moves, so a sequence number is consumed only by
   * a row that is really written.
   *
   * Flag-gated per ADR-009 decision 6: with the tenant not admitted, activation still commits its
   * revisions and hands nothing over. A tenant admitted AFTER its rules were drawn is swept by
   * `onApplicationBootstrap` above, which is the only thing that sweeps them — admission itself
   * reproduces nothing, and this comment claimed it did until it was measured.
   */
  private async projectConfiguration(
    session: ClientSession | null,
    camera: CameraEntity,
    calibrationVersion: number,
    now: Date,
    countOnlyBoundaryIds?: readonly string[],
  ) {
    if (!countOnlyBoundaryIds && !isMeasurementV2EnabledForTenant(readMeasurementV2Flags(process.env), camera.tenantId)) {
      return null;
    }
    const active = await this.collectActiveSet(session, camera, calibrationVersion);
    if (countOnlyBoundaryIds && !isCountOnlyCrossingSet(active, countOnlyBoundaryIds))
      throw new ForbiddenException('Projection exceeds the commissioned count-only crossing scope');
    const counterId = measurementConfigCounterId(camera.tenantId);
    const counter = await this.syncCounterModel
      .findOneAndUpdate(
        { _id: counterId },
        { $inc: { nextSeq: 1 }, $set: { updatedAt: now }, $setOnInsert: { _id: counterId } },
        { upsert: true, new: true, setDefaultsOnInsert: true, ...(session ? { session } : {}) },
      )
      .lean<SyncCounterEntity>()
      .exec();
    const projection = this.parse(
      MeasurementConfigProjectionV2Schema,
      { ...active, projectionSeq: counter?.nextSeq ?? 1, projectedAt: now.toISOString() },
      'measurement configuration projection',
    );
    await this.projectionModel.create(
      [
        {
          tenantId: camera.tenantId,
          registryId: camera.id,
          calibrationVersion,
          projectionSeq: projection.projectionSeq,
          projection,
          createdAt: now,
        },
      ],
      session ? { session } : undefined,
    );
    const published = await this.calibrationModel.findOne({
      tenantId: camera.tenantId, registryId: camera.id, calibrationVersion: { $exists: true },
    }).session(session ?? null).sort({ calibrationVersion: -1 }).lean<CameraCalibrationEntity>().exec();
    if (published?.status === 'published' && published.calibrationVersion === calibrationVersion) {
      // Binding-only edits must reach AI sync in the same commit as the issued projection.
      // A complete publication inserts its new calibration later and emits its own upsert.
      await this.outbox.appendCameraCalibrationUpsert(session, camera.tenantId, {
        ...published, measurementConfigProjection: projection,
      });
    }
    return projection;
  }

  /**
   * Everything in a projection except the sequence and the timestamp, so the durable write and the
   * live read cannot describe the active set differently.
   *
   * `calibrationVersion` is a FILTER, not an observation. Reading it off whichever geometry row
   * happened to come back first is how a projection stamped v12 ended up carrying a rule drawn on
   * v13 — and, because the geometry map was keyed on `geometryId`, resolving the v12 rule to the
   * v13 points.
   */
  /** Read the owner active set inside the caller's existing transaction; never use the handover outbox as authority. */
  async activeGeometriesForSupervision(camera: CameraEntity, calibrationVersion: number, session: ClientSession) {
    if (!session.inTransaction() || !Number.isSafeInteger(calibrationVersion) || calibrationVersion < 1)
      throw new BadRequestException('Current drawing scope unavailable');
    const active = await this.collectActiveSet(session, camera, calibrationVersion);
    return active.geometries.filter(item => item.tenantId === camera.tenantId && item.siteId === camera.siteId &&
      item.registryId === camera.id && item.cameraId === camera.cameraId && item.calibrationVersion === calibrationVersion)
      .map(item => item.geometryRevisionId);
  }

  private async collectActiveSet(
    session: ClientSession | null,
    camera: CameraEntity,
    calibrationVersion: number,
  ) {
    const scope = {
      tenantId: camera.tenantId,
      registryId: camera.id,
      calibrationVersion,
      active: true,
      withdrawn: false,
    };
    const bindings = await this.bindingModel
      .find(scope)
      .session(session ?? null)
      .lean<MeasurementBindingRevisionEntity[]>()
      .exec();
    const rules = await this.ruleModel
      .find(scope)
      .session(session ?? null)
      .lean<DrawingRuleRevisionEntity[]>()
      .exec();
    const geometryRevisionIds = [
      ...new Set([
        ...bindings.map((row) => row.geometryRevisionId),
        ...rules.map((row) => row.geometryRevisionId),
      ]),
    ];
    const geometries =
      geometryRevisionIds.length === 0
        ? []
        : await this.geometryModel
            .find({ tenantId: camera.tenantId, geometryRevisionId: { $in: geometryRevisionIds } })
            .session(session ?? null)
            .lean<DrawingGeometryRevisionEntity[]>()
            .exec();

    return {
      tenantId: camera.tenantId,
      siteId: camera.siteId,
      registryId: camera.id,
      cameraId: camera.cameraId,
      calibrationVersion,
      geometries: geometries.map((row) => this.toGeometryDto(row)),
      bindings: bindings.map((row) => row.binding),
      rules: rules.map((row) => row.rule),
      geometryRevisionIdByMeasurementBindingId: Object.fromEntries(
        bindings.map((row) => [row.measurementBindingId, row.geometryRevisionId]),
      ),
      geometryRevisionIdByRuleId: Object.fromEntries(
        rules.map((row) => [row.ruleId, row.geometryRevisionId]),
      ),
    };
  }

  /**
   * REFUSE THE 257TH ACTIVATION, because the alternative is a camera nobody can edit in either
   * direction.
   *
   * The projection caps each of its three arrays at `maxProjectionSetSize`. While a tenant is
   * ADMITTED that cap enforces itself, badly: the parse throws inside the activation transaction,
   * which rolls back — refused, with an unreadable "invalid measurement configuration projection".
   * While a tenant is NOT admitted `projectConfiguration` returns before it parses anything, so a
   * camera can accumulate any number of active bindings. Admit that tenant afterwards and EVERY
   * edit fails, deactivation included: switching one off still rebuilds a projection that is over
   * the cap, so the camera cannot even be brought back under it.
   *
   * The check therefore sits at the activation door and is NOT flag-gated — the accumulation is
   * what has to be impossible, not the projection of it. Inside the transaction, so two concurrent
   * activations cannot both pass at the cap.
   *
   * Conservative by at most one on `geometries`: a revision that moves a rule to a new shape counts
   * the new shape even in the case where the old one drops out with it. It refuses one earlier than
   * strictly necessary at the boundary and never one later.
   *
   * NOT FIXED HERE, and it needs no fix today: a camera whose stored set is ALREADY over the cap
   * stays unprojectable. No such camera exists — all four V2 flags ship off in every profile and no
   * cell has ever admitted a tenant — and the real repair is a paging contract for the projection,
   * which belongs to the phase that gives it one.
   */
  private async assertProjectionHasRoom(
    session: ClientSession | null,
    camera: CameraEntity,
    calibrationVersion: number,
    adding: { set: 'bindings' | 'rules'; isNew: boolean; geometryRevisionId: string },
  ) {
    const active = await this.collectActiveSet(session, camera, calibrationVersion);
    const after = {
      geometries:
        active.geometries.length +
        (active.geometries.some((row) => row.geometryRevisionId === adding.geometryRevisionId)
          ? 0
          : 1),
      bindings: active.bindings.length + (adding.set === 'bindings' && adding.isNew ? 1 : 0),
      rules: active.rules.length + (adding.set === 'rules' && adding.isNew ? 1 : 0),
    };
    for (const [label, size] of Object.entries(after)) {
      if (size > MEASUREMENT_V2_LIMITS.maxProjectionSetSize) {
        throw new ConflictException({
          message: `this camera already has ${MEASUREMENT_V2_LIMITS.maxProjectionSetSize} active ${label} on calibration version ${calibrationVersion}; switch one off before adding another`,
          code: 'projection_set_full',
        });
      }
    }
  }

  /** The version a projection read means when the caller does not name one. */
  private async currentCalibrationVersion(tenantId: string, registryId: string) {
    const [binding, rule, published] = await Promise.all([
      this.bindingModel
        .findOne({ tenantId, registryId, active: true, withdrawn: false })
        .sort({ calibrationVersion: -1 })
        .lean<MeasurementBindingRevisionEntity>()
        .exec(),
      this.ruleModel
        .findOne({ tenantId, registryId, active: true, withdrawn: false })
        .sort({ calibrationVersion: -1 })
        .lean<DrawingRuleRevisionEntity>()
        .exec(),
      this.calibrationModel
        .findOne({ tenantId, registryId, status: 'published' })
        .sort({ calibrationVersion: -1 })
        .lean<CameraCalibrationEntity>()
        .exec(),
    ]);
    const versions = [binding?.calibrationVersion, rule?.calibrationVersion].filter(
      (value): value is number => typeof value === 'number',
    );
    if (versions.length > 0) {
      return Math.max(...versions);
    }
    return typeof published?.calibrationVersion === 'number'
      ? published.calibrationVersion
      : undefined;
  }

  // --- shared helpers -------------------------------------------------------

  /**
   * Optimistic concurrency, pack-14 §2.1. A MISSING token where a revision exists is a 409 too:
   * "I did not know there was one" and "I know and I am replacing it" are different intentions, and
   * treating the first as the second is how a second operator's work vanishes without a message.
   */
  private assertBaseRevision(
    baseRevisionId: string | undefined,
    activeRevisionId: string | undefined,
    label: string,
  ) {
    if (baseRevisionId === activeRevisionId) {
      return;
    }
    throw new ConflictException({
      message: `${label} was changed by someone else`,
      code: 'stale_revision',
      activeRevisionId: activeRevisionId ?? null,
      baseRevisionId: baseRevisionId ?? null,
    });
  }

  /**
   * The ONE transaction boundary every activation and every withdrawal goes through.
   *
   * Named rather than inlined at the three call sites so that "is activation atomic" is a single
   * fact with a single answer. Everything a state change touches — the supersede, the insert, the
   * sequence bump and the projection row — commits together or not at all. A projection that
   * survived a rolled-back revision set would tell Analytics to measure something that no longer
   * exists; a supersede that survived a failed insert leaves the camera with no active rule, which
   * is exactly what the V1 path does today.
   */
  private inTransaction<T>(
    label: string,
    operation: (session: ClientSession | null) => Promise<T>,
  ) {
    return this.outbox.withTransaction(label, operation);
  }

  /**
   * Supersede the active revision, and make the optimistic-concurrency decision WHILE DOING IT.
   *
   * THE CHECK CANNOT LIVE OUTSIDE THE TRANSACTION, and the difference is not theoretical.
   * `session.withTransaction` RE-RUNS its callback after a `TransientTransactionError`, which is
   * what MongoDB reports when two transactions race the same partial-unique active row. A check
   * made before the transaction opened is not re-made on that re-run, so the stale editor's
   * revision would supersede the freshly-committed one and the first operator would never be told:
   * the exact defect this service exists to fix, reproduced one layer down.
   *
   * The base revision id is part of the FILTER, so both directions are the same question:
   *   base supplied — nothing matched means the revision it names is no longer the active one.
   *   base omitted  — anything matched means an active revision existed that the caller did not
   *                   know about, and "I did not know there was one" is not "I am replacing it".
   * Either way the throw aborts the transaction, so the deactivation it just wrote is rolled back.
   *
   * Supersede BEFORE the insert, inside the transaction: the active partial-unique index refuses
   * two active rows, and doing it outside is the `ai_rule_criteria` defect — a fault between the
   * two writes leaves the camera with no active revision at all.
   */
  private async supersedeActive(
    model: RevisionModel,
    session: ClientSession | null,
    filter: Record<string, unknown>,
    revisionIdField: string,
    baseRevisionId: string | undefined,
    label: string,
  ) {
    const expected = baseRevisionId === undefined ? {} : { [revisionIdField]: baseRevisionId };
    const superseded = await model
      .updateMany(
        { ...filter, ...expected },
        { $set: { active: false } },
        session ? { session } : {},
      )
      .exec();
    const matched = superseded?.matchedCount ?? 0;
    if (baseRevisionId === undefined ? matched > 0 : matched === 0) {
      throw new ConflictException({
        message: `${label} was changed by someone else`,
        code: 'stale_revision',
        // Deliberately not re-read: naming the winning revision would cost another round trip
        // inside the transaction to produce a value the client has to re-fetch anyway.
        activeRevisionId: null,
        baseRevisionId: baseRevisionId ?? null,
      });
    }
  }

  private async withdraw(
    model: RevisionModel,
    camera: CameraEntity,
    key: Record<string, string>,
    options: {
      withdrawn: boolean;
      label: string;
      /** Deactivate touches the live revision only; delete tombstones every revision of the key. */
      requireActive: boolean;
      readTargets: (
        filter: Record<string, unknown>,
        session: ClientSession | null,
      ) => Promise<Array<{ calibrationVersion: number }>>;
      beforeWithdraw?: (session: ClientSession | null) => Promise<void>;
    },
    actor: Actor,
  ) {
    const now = new Date();
    const filter = {
      tenantId: camera.tenantId,
      registryId: camera.id,
      ...key,
      // A TOMBSTONE IS NOT A TARGET. Delete matches every revision of the key rather than the live
      // one, so without this a second DELETE of an already-deleted rule matched the tombstones,
      // reported success and rebuilt the projection — measured: one delete wrote 3 rows, three
      // deletes wrote 5, burning tenant sequence numbers on a double-click. Deactivate already
      // 404s on an already-deactivated rule and delete now behaves the same way. Unconditional
      // rather than keyed on `options.withdrawn`: the deactivate filters carry `active: true` and
      // nothing is ever both active and withdrawn, so on those paths it is a no-op by
      // construction, and one filter with one rule cannot drift the way two branches can.
      withdrawn: false,
      ...(options.requireActive ? { active: true } : {}),
    };
    const matched = await this.inTransaction(`${options.label} deactivation`, async (session) => {
      await this.assertIndependentWriterAllowed(camera, session);
      await options.beforeWithdraw?.(session);
      // Read the rows before flipping them: the projection has to be rebuilt for the calibration
      // version each row sits on, and after the update there is nothing left that names it.
      const targets = await options.readTargets(filter, session);
      if (targets.length === 0) {
        throw new NotFoundException(
          `${options.requireActive ? 'active ' : ''}${options.label} not found`,
        );
      }
      await model
        .updateMany(
          filter,
          { $set: { active: false, withdrawn: options.withdrawn } },
          session ? { session } : {},
        )
        .exec();
      for (const calibrationVersion of new Set(targets.map((row) => row.calibrationVersion))) {
        await this.projectConfiguration(session, camera, calibrationVersion, now);
      }
      return targets.length;
    });
    return {
      data: {
        ...key,
        active: false,
        withdrawn: options.withdrawn,
        deactivatedAt: now.toISOString(),
        deactivatedBy: actor.actorId ?? 'system',
        matched,
      },
    };
  }

  /** The active rules that name this binding, so its switch-off cannot orphan one. */
  private async assertIndependentWriterAllowed(
    camera: CameraEntity,
    session: ClientSession | null,
  ) {
    await this.sites.assertActive(camera.siteId, camera.tenantId, session);
    const published = await this.calibrationModel
      .findOne({ tenantId: camera.tenantId, registryId: camera.id, status: 'published' })
      .sort({ calibrationVersion: -1 })
      .session(session ?? null)
      .lean<CameraCalibrationEntity>()
      .exec();
    if (published?.drawingRuleSet)
      throw new ConflictException(
        'Use the reviewed complete Drawing publication to change canonical configuration',
      );
  }

  private async rulesReferencingBinding(
    session: ClientSession | null,
    camera: CameraEntity,
    measurementBindingId: string,
  ) {
    const rows = await this.ruleModel
      .find({ tenantId: camera.tenantId, registryId: camera.id, active: true, withdrawn: false })
      .session(session ?? null)
      .lean<DrawingRuleRevisionEntity[]>()
      .exec();
    // Filtered here rather than with a dotted `rule.measurementBindingIds` query: the ids live
    // inside the stored contract document, which carries no index, and a camera holds few rules.
    return rows
      .filter((row) => (row.rule?.measurementBindingIds ?? []).includes(measurementBindingId))
      .map((row) => ({ ruleId: row.ruleId, name: row.rule.name }));
  }

  /**
   * The newest row per stable key, then ordered for the screen.
   *
   * `rows` arrives newest-first, so the first sighting of a key is its current revision. Done in
   * memory rather than as an aggregation because the whole set is one camera's revisions; if a
   * camera ever accumulates enough revisions for that to matter, this becomes a `$group` on
   * `{ruleId}` with `$first` — the shape is the same either way.
   */
  private latestPerKey<T>(
    rows: T[],
    keyOf: (row: T) => string,
    orderBy: (row: T) => Array<string | number>,
  ): T[] {
    const latest = new Map<string, T>();
    for (const row of rows) {
      const key = keyOf(row);
      if (!latest.has(key)) {
        latest.set(key, row);
      }
    }
    return [...latest.values()].sort((left, right) => {
      const a = orderBy(left);
      const b = orderBy(right);
      for (let index = 0; index < a.length; index += 1) {
        if (a[index] < b[index]) return -1;
        if (a[index] > b[index]) return 1;
      }
      return 0;
    });
  }

  /**
   * pack-14 §2.1: "An Alert Type must exist, be enabled, belong to the same tenant and be
   * scope-compatible before a mapped rule activates."
   *
   * The lookup is the GATEWAY'S. It is the process that already talks to the Alert Type owner, and
   * a topology→alerts call would make two services authorities for one decision. What arrives here
   * is the resolved row, and `undefined` — the caller never asked — is REFUSED rather than waved
   * through, so a future caller that forgets the resolution cannot activate an unchecked mapping.
   * "Belongs to the same tenant" is answered by construction: `alert-types.list` is tenant-scoped
   * by its own handler, so a row from another tenant cannot be in the answer.
   */
  private async requireGeometryRevision(
    tenantId: string,
    registryId: string,
    calibrationVersion: number,
    geometryId: string,
  ) {
    // `_id` is the tiebreak and it is not decoration: two revisions of one shape written in the
    // same millisecond have equal `createdAt`, and "whichever the storage engine returns first" is
    // not an answer when the question is which polygon a new rule will measure. Mongo's ObjectId
    // is monotonic within a writer, so it orders what the timestamp cannot.
    const geometry = await this.geometryModel
      .findOne({ tenantId, registryId, calibrationVersion, geometryId })
      .sort({ createdAt: -1, _id: -1 })
      .lean<DrawingGeometryRevisionEntity>()
      .exec();
    if (!geometry) {
      throw new NotFoundException('geometry revision not found; activate the geometry first');
    }
    return geometry;
  }

  private assertIntentShape(
    intent: keyof typeof DRAWING_INTENT_MEASUREMENT_KINDS,
    measurementKind: string,
  ) {
    const allowed: readonly string[] = DRAWING_INTENT_MEASUREMENT_KINDS[intent];
    if (!allowed.includes(measurementKind)) {
      throw new BadRequestException(`intent ${intent} cannot bind ${measurementKind}`);
    }
  }

  private scoped(
    tenantId: string,
    extra: Record<string, unknown>,
    calibrationVersion?: number,
  ): Record<string, unknown> {
    return {
      tenantId,
      ...extra,
      ...(calibrationVersion === undefined ? {} : { calibrationVersion }),
    };
  }

  private async resolveCamera(tenantId: string, registryId: string): Promise<CameraEntity> {
    return resolveCameraByRegistryId(this.cameraModel, tenantId, registryId);
  }

  private async findPublishedCalibration(
    tenantId: string,
    registryId: string,
    calibrationVersion: number,
  ): Promise<CameraCalibrationEntity> {
    const published = await this.calibrationModel
      .findOne({ tenantId, registryId, status: 'published', calibrationVersion })
      .lean<CameraCalibrationEntity>()
      .exec();
    if (!published) {
      throw new NotFoundException('published camera calibration not found');
    }
    return published;
  }

  private findDrawnGeometry(
    calibration: CameraCalibrationEntity,
    geometryId: string,
  ): Pick<DrawingGeometryRevisionV2, 'geometryType' | 'points'> & { enterFrom?: CameraCalibrationEntranceLine['enterFrom'] } {
    const line = (calibration.entranceLines ?? []).find(
      (candidate: CameraCalibrationEntranceLine) => candidate.id === geometryId,
    );
    if (line) {
      return { geometryType: 'line', points: [...line.points], enterFrom: line.enterFrom };
    }
    const polygon = (calibration.perimeterPolygons ?? []).find(
      (candidate: CameraCalibrationPerimeterPolygon) => candidate.id === geometryId,
    );
    if (polygon) {
      return { geometryType: 'polygon', points: [...polygon.points] };
    }
    throw new NotFoundException('geometry not found in the published calibration');
  }

  private parse<T>(schema: ParsableSchema<T>, value: unknown, label: string): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new BadRequestException({
        message: `invalid ${label}`,
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    return parsed.data;
  }

  private hash(value: unknown) {
    return `sha256:${createHash('sha256')
      .update(this.stableStringify(value), 'utf8')
      .digest('hex')}`;
  }

  /**
   * `ruleHash` and `bindingHash` over the CONTENT, with the per-save fields removed.
   *
   * Hashing the whole draft made them unique by construction — the freshly minted revision id and
   * `updatedAt` are different on every save — so two identical saves produced two different
   * "content" hashes and the field could answer no question at all. `geometryHash` is a real
   * content hash and dedupes on it; these now mean the same thing, so a reader can tell a genuine
   * edit from a re-save of the same values. They do not DEDUPE the way geometry does, and that is
   * deliberate: a rule revision is an audit record, so an identical re-save still creates one.
   *
   * `geometryRevisionId` IS PART OF THE CONTENT even though the stored draft carries only
   * `geometryId`. Measured: drag the polygon, republish the same calibration version, re-save the
   * rule unchanged, and the two revisions bind to different points under a BYTE-IDENTICAL hash —
   * so rebinding a rule to a different shape, which is the edit that most changes what it
   * measures, read as no change at all. §2.7 has the Operations Ledger auditing this chain, and
   * anything deduping on `ruleHash` would have recorded nothing.
   *
   * It is folded into the HASH INPUT and not into the draft: both contract schemas are `.strict()`
   * and would refuse the extra key.
   */
  private contentHash(draft: Record<string, unknown>, geometryRevisionId: string) {
    const perSave = new Set([
      'ruleRevisionId',
      'bindingRevisionId',
      'baseRevisionId',
      'createdAt',
      'createdBy',
      'updatedAt',
      'updatedBy',
    ]);
    return this.hash({
      ...Object.fromEntries(Object.entries(draft).filter(([key]) => !perSave.has(key))),
      geometryRevisionId,
    });
  }

  private isDuplicateKey(error: unknown) {
    return (
      typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000
    );
  }

  private stableStringify(value: unknown): string {
    if (Array.isArray(value)) {
      return `[${value.map((item) => this.stableStringify(item)).join(',')}]`;
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      return `{${Object.keys(record)
        .sort()
        .filter((key) => record[key] !== undefined)
        .map((key) => `${JSON.stringify(key)}:${this.stableStringify(record[key])}`)
        .join(',')}}`;
    }
    return JSON.stringify(value);
  }

  private reject(value: unknown) {
    rejectForbiddenContent(value, { urlLikePattern: URL_LIKE_PATTERN, fieldLabel: 'drawing' });
  }

  private toGeometryDto(row: DrawingGeometryRevisionEntity): DrawingGeometryRevisionV2 {
    return {
      tenantId: row.tenantId,
      siteId: row.siteId,
      registryId: row.registryId,
      cameraId: row.cameraId,
      calibrationVersion: row.calibrationVersion,
      geometryId: row.geometryId,
      geometryRevisionId: row.geometryRevisionId,
      geometryHash: row.geometryHash,
      geometryType: row.geometryType,
      points: row.points,
      createdBy: row.createdBy,
      createdAt: this.toIso(row.createdAt),
    };
  }

  private toBindingDto(row: MeasurementBindingRevisionEntity) {
    return {
      ...row.binding,
      geometryRevisionId: row.geometryRevisionId,
      active: row.active,
      withdrawn: row.withdrawn,
    };
  }

  private toRuleDto(row: DrawingRuleRevisionEntity) {
    return {
      ...row.rule,
      geometryRevisionId: row.geometryRevisionId,
      active: row.active,
      withdrawn: row.withdrawn,
    };
  }

  private toIso(value: Date | string) {
    return value instanceof Date ? value.toISOString() : value;
  }
}

export function assertDrawingAlertTypeUsable(
  alertTypeKey: string | undefined,
  alertType: ResolvedAlertType | null | undefined,
  camera: CameraEntity,
) {
  if (!alertTypeKey) {
    return;
  }
  if (alertType === undefined) {
    throw new BadRequestException(
      `alert type ${alertTypeKey} was not resolved, so the rule cannot be mapped to it`,
    );
  }
  if (alertType === null) {
    throw new BadRequestException(`alert type ${alertTypeKey} does not exist for this tenant`);
  }
  if (alertType.key !== alertTypeKey) {
    throw new BadRequestException(`alert type ${alertTypeKey} was resolved as ${alertType.key}`);
  }
  if (!alertType.enabled) {
    throw new BadRequestException(`alert type ${alertTypeKey} is disabled`);
  }
  assertScopeAdmitsCamera(alertTypeKey, alertType.scope, camera);
}

function assertScopeAdmitsCamera(
  alertTypeKey: string,
  scope: ResolvedAlertType['scope'],
  camera: CameraEntity,
) {
  if (!scope) {
    return;
  }
  const refuse = (reason: string) => {
    throw new BadRequestException(`alert type ${alertTypeKey} ${reason}`);
  };
  const admits = (named: string[] | undefined, ...held: Array<string | undefined>) =>
    !named ||
    named.length === 0 ||
    held.some((value) => value !== undefined && named.includes(value));

  if (!admits(scope.siteIds, camera.siteId)) refuse('is scoped to other sites');
  if (!admits(scope.agentIds, camera.agentId)) refuse('is scoped to other agents');
  // Either identifier admits it: a scope written against the registry id and one written against
  // the canonical camera id both mean this camera.
  if (!admits(scope.cameraIds, camera.cameraId, camera.id)) refuse('is scoped to other cameras');
  if (!admits(scope.zoneIds, camera.zoneId)) refuse('is scoped to zones this camera is not in');
  // A camera row carries a `floorLabel` and no floor id, so a floor scope cannot be evaluated
  // from here. Unevaluable is REFUSED, not assumed compatible — the operator widens the alert
  // type or drops the floor scope, and either way nobody is told a rule is mapped when the
  // mapping was never checked.
  if (scope.floorIds && scope.floorIds.length > 0) {
    refuse('is scoped by floor, which a camera-level rule cannot be checked against');
  }
}

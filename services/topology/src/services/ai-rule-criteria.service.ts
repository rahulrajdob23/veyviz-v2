import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { TaxonomyFenceService } from './taxonomy-fence.service';
import { createHash, randomUUID } from 'crypto';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  AiRuleCriteriaSchema,
  type AiRuleCriteria,
  type AiRuleSchedule,
} from '@veyviz/shared/dist/domain/ai-rule-criteria';
import {
  AiRuleMeasurementEventSchema,
  type AiRuleMeasurementEvent,
} from '@veyviz/shared/dist/domain/ai-rule-measurements';
// Type-only, so they are erased at emit and cost the pod nothing — left on the barrel.
import type {
  CameraCalibrationEntranceLine,
  CameraCalibrationPerimeterPolygon,
} from '@veyviz/shared';
import type { ClientSession, Model } from 'mongoose';
import { AiRuleCriteriaEntity } from '../models/ai-rule-criteria.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraEntity } from '../models/camera.model';
import { resolveCameraByRegistryId } from './camera-registry-lookup';
import { SitesService } from './sites.service';
import { rejectForbiddenContent } from './forbidden-content';
import { TopologySyncOutboxService } from './topology-sync-outbox.service';
import { assertDrawingAlertTypeUsable, type ResolvedAlertType } from './drawing-revisions.service';

type Actor = {
  actorId?: string;
};

type PublishedRuleGeometry =
  | {
      type: 'line';
      geometry: CameraCalibrationEntranceLine;
    }
  | {
      type: 'polygon';
      geometry: CameraCalibrationPerimeterPolygon;
    };

type ValidatedAiRuleMeasurementEvent = AiRuleMeasurementEvent & {
  agentId: string;
  cameraName: string;
  zoneId?: string;
  zoneName?: string;
};

type ValidatedAiRuleMeasurement = {
  data:
    | {
        accepted: true;
        event: ValidatedAiRuleMeasurementEvent;
        criteria: AiRuleCriteria;
      }
    | {
        accepted: false;
        reason: 'outside_active_schedule';
        eventId: string;
      };
};

// Anchored at the start of the string, unlike the calibration-readiness guard's: this one
// only rejects a value that IS a URL, not a sentence that mentions one. The difference is
// live behaviour, so unifying the two needs its own decision.
const URL_LIKE_PATTERN = /^(https?|wss?|s3|gs|rtsp|rtsps|data):/i;
const DAYS_OF_WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

@Injectable()
export class AiRuleCriteriaService {
  constructor(
    @InjectModel(AiRuleCriteriaEntity.name)
    private readonly criteriaModel: Model<AiRuleCriteriaEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    @InjectModel(CameraCalibrationEntity.name)
    private readonly calibrationModel: Model<CameraCalibrationEntity>,
    private readonly outbox: TopologySyncOutboxService,
    private readonly taxonomyFences: TaxonomyFenceService = undefined!,
    private readonly sites: SitesService = undefined!,
  ) {}

  async list(tenantId: string, registryId: string, calibrationVersion?: number) {
    const camera = await this.resolveCamera(tenantId, registryId);
    const query: Record<string, unknown> = {
      tenantId,
      registryId: camera.id,
    };
    if (calibrationVersion !== undefined) {
      query.calibrationVersion = calibrationVersion;
    }

    const rows = await this.criteriaModel
      .find(query)
      .sort({ calibrationVersion: -1, ruleId: 1, updatedAt: -1 })
      .lean<AiRuleCriteriaEntity[]>()
      .exec();
    return { data: rows.map((row) => this.toDto(row)) };
  }

  async getActiveForCalibration(tenantId: string, registryId: string, calibrationVersion: number) {
    const camera = await this.resolveCamera(tenantId, registryId);
    const rows = await this.criteriaModel
      .find({
        tenantId,
        registryId: camera.id,
        calibrationVersion,
        active: true,
      })
      .sort({ ruleId: 1 })
      .lean<AiRuleCriteriaEntity[]>()
      .exec();
    return { data: rows.map((row) => this.toDto(row)) };
  }

  async activateRevision(
    tenantId: string,
    registryId: string,
    body: unknown,
    actor: Actor = {},
    alertType?: ResolvedAlertType | null,
  ) {
    this.rejectForbiddenContent(body);
    const camera = await this.resolveCamera(tenantId, registryId);
    const parsed = this.parseCriteria(tenantId, camera, body);
    const published = await this.findPublishedCalibration(
      tenantId,
      camera.id,
      parsed.calibrationVersion,
    );
    const geometry = this.findRuleGeometry(published, parsed);
    if ((geometry.geometry.rule?.alertTypeKey ?? undefined) !== parsed.alertTypeKey) {
      throw new ConflictException('Alert Type changed; publish the Drawing before saving criteria');
    }
    this.assertCameraAssignedIntent(camera, parsed);
    this.assertLprCapabilities(camera, parsed);
    if (['queue_zone', 'dwell_zone', 'restricted_zone', 'lpr_gate'].includes(parsed.intent) && !parsed.alertTypeKey) {
      throw new BadRequestException('Alert Type is required for edited alert criteria');
    }

    const now = new Date();
    const criteriaHash = this.hashCriteria(parsed);
    const criteria: AiRuleCriteria = {
      ...parsed,
      criteriaHash,
    };
    const record: AiRuleCriteriaEntity = {
      tenantId,
      siteId: camera.siteId,
      registryId: camera.id,
      cameraId: camera.cameraId,
      calibrationVersion: parsed.calibrationVersion,
      geometryId: parsed.geometryId,
      ruleId: parsed.ruleId,
      criteriaRevisionId: parsed.criteriaRevisionId,
      criteriaHash,
      intent: parsed.intent,
      active: true,
      enabled: parsed.enabled,
      criteria,
      createdAt: now,
      createdBy: actor.actorId,
      updatedAt: now,
      updatedBy: actor.actorId,
    };

    return this.outbox.withTransaction('AI rule criteria activation', async (session) => {
      await this.sites.assertActive(camera.siteId, tenantId, session);
      if (parsed.alertTypeKey) {
        if (!this.taxonomyFences) throw new ServiceUnavailableException('Drawing taxonomy authority unavailable');
        const types = await this.taxonomyFences.resolve(session, tenantId, [parsed.alertTypeKey]);
        assertDrawingAlertTypeUsable(parsed.alertTypeKey, types[parsed.alertTypeKey], camera);
      }
      // Check inside every transaction attempt: a concurrent calibration publication
      // also advances the tenant outbox counter, forcing one transaction to retry.
      const latest = await this.calibrationModel
        .findOne({
          tenantId,
          registryId: camera.id,
          status: 'published',
        })
        .session(session)
        .sort({ calibrationVersion: -1 })
        .lean<CameraCalibrationEntity>()
        .exec();
      if (latest?.calibrationVersion !== parsed.calibrationVersion) {
        throw new ConflictException(
          'Calibration changed; reload the Drawing before saving criteria',
        );
      }
      const previous = await this.criteriaModel
        .find({
          tenantId,
          registryId: camera.id,
          calibrationVersion: parsed.calibrationVersion,
          ruleId: parsed.ruleId,
          active: true,
        })
        .session(session)
        .lean<AiRuleCriteriaEntity[]>()
        .exec();
      await this.replaceActiveCriteria(previous, [record], session, actor);
      return { data: this.toDto(record), geometryType: geometry.type };
    });
  }

  async rebindForPublishedCalibration(
    tenantId: string,
    camera: CameraEntity,
    published: CameraCalibrationEntity,
    previousVersion: number | undefined,
    session: ClientSession | null,
    actor: Actor = {},
    resolvedAlertTypes?: Record<string, ResolvedAlertType | null>,
  ) {
    if (!previousVersion) return;
    const previous = await this.criteriaModel
      .find({
        tenantId,
        registryId: camera.id,
        calibrationVersion: previousVersion,
        active: true,
      })
      .session(session)
      .lean<AiRuleCriteriaEntity[]>()
      .exec();
    const taxonomyKeys = [...new Set(previous.map((row) => {
      const geometryRule = this.findRuleGeometry(published, row.criteria).geometry.rule;
      return geometryRule && Object.prototype.hasOwnProperty.call(geometryRule, 'alertTypeKey')
        ? geometryRule.alertTypeKey : row.criteria.alertTypeKey;
    }).filter((key): key is string => typeof key === 'string' && key.length > 0))];
    if (taxonomyKeys.length) {
      if (!this.taxonomyFences) throw new ServiceUnavailableException('Drawing taxonomy authority unavailable');
      resolvedAlertTypes = await this.taxonomyFences.resolve(session, tenantId, taxonomyKeys);
    }
    const records = previous.map((row) => {
      const geometry = this.findRuleGeometry(published, row.criteria);
      if (geometry.geometry.rule?.objectClass !== row.criteria.objectClass) {
        throw new BadRequestException(
          'Saved rule object class changed; review criteria before publishing',
        );
      }
      this.assertCameraAssignedIntent(camera, row.criteria);
      this.assertLprCapabilities(camera, row.criteria);
      if (row.siteId !== camera.siteId) {
        throw new BadRequestException(
          'Saved criteria must be reviewed after moving the camera to another site',
        );
      }
      const geometryRule = geometry.geometry.rule;
      const hasGeometryAlertType =
        geometryRule !== undefined &&
        Object.prototype.hasOwnProperty.call(geometryRule, 'alertTypeKey');
      const alertTypeKey = hasGeometryAlertType
        ? (geometryRule.alertTypeKey ?? undefined)
        : row.criteria.alertTypeKey;
      if (alertTypeKey) {
        assertDrawingAlertTypeUsable(alertTypeKey, resolvedAlertTypes?.[alertTypeKey], camera);
      }
      const now = new Date();
      const criteria: AiRuleCriteria = {
        ...row.criteria,
        ...(geometry.geometry.rule && 'alertTypeKey' in geometry.geometry.rule
          ? { alertTypeKey: geometry.geometry.rule.alertTypeKey ?? undefined }
          : {}),
        calibrationVersion: published.calibrationVersion!,
        criteriaRevisionId: `criteria_${randomUUID()}`,
        ...(geometry.geometry.name ? { ruleName: geometry.geometry.name } : {}),
        enabled: row.criteria.enabled && geometry.geometry.enabled !== false,
      };
      criteria.criteriaHash = this.hashCriteria(criteria);
      return {
        ...row,
        criteria,
        calibrationVersion: criteria.calibrationVersion,
        criteriaRevisionId: criteria.criteriaRevisionId,
        criteriaHash: criteria.criteriaHash,
        enabled: criteria.enabled,
        createdAt: now,
        updatedAt: now,
        createdBy: actor.actorId,
        updatedBy: actor.actorId,
      };
    });
    await this.replaceActiveCriteria(previous, records, session, actor);
  }

  async deactivateForCalibration(
    tenantId: string,
    registryId: string,
    calibrationVersion: number | undefined,
    session: ClientSession | null,
    actor: Actor = {},
  ) {
    const previous = await this.criteriaModel
      .find({
        tenantId,
        registryId,
        calibrationVersion,
        active: true,
      })
      .session(session)
      .lean<AiRuleCriteriaEntity[]>()
      .exec();
    await this.replaceActiveCriteria(previous, [], session, actor);
  }

  private async replaceActiveCriteria(
    previous: AiRuleCriteriaEntity[],
    records: AiRuleCriteriaEntity[],
    session: ClientSession | null,
    actor: Actor,
  ) {
    for (const row of previous) {
      await this.criteriaModel
        .updateMany(
          {
            tenantId: row.tenantId,
            criteriaRevisionId: row.criteriaRevisionId,
            active: true,
          },
          { $set: { active: false, updatedAt: new Date(), updatedBy: actor.actorId } },
        )
        .session(session)
        .exec();
      await this.outbox.appendAiRuleCriteriaDelete(session, row.tenantId, row);
    }
    for (const record of records) {
      // lean rows may include persistence IDs; each revision needs its own Mongo identity.
      const { _id: _ignored, ...newRevision } = record as AiRuleCriteriaEntity & { _id?: unknown };
      await this.criteriaModel.create([newRevision], session ? { session } : {});
      await this.outbox.appendAiRuleCriteriaUpsert(session, record.tenantId, record);
    }
  }

  async validateCriteriaForPublishedCalibration(
    tenantId: string,
    registryId: string,
    calibrationVersion: number,
  ) {
    const camera = await this.resolveCamera(tenantId, registryId);
    const published = await this.findPublishedCalibration(tenantId, camera.id, calibrationVersion);
    const active = await this.getActiveForCalibration(tenantId, camera.id, calibrationVersion);
    const activeByRule = new Set(active.data.map((criteria) => criteria.ruleId));
    const missingRules = this.listAdvancedRules(published)
      .filter((rule) => !activeByRule.has(rule.ruleId))
      .map((rule) => rule.ruleId);

    return {
      data: {
        valid: missingRules.length === 0,
        missingRules,
      },
    };
  }

  async validateMeasurementIngest(
    tenantId: string,
    body: unknown,
  ): Promise<ValidatedAiRuleMeasurement> {
    this.rejectForbiddenContent(body);
    const parsed = this.parseMeasurement(tenantId, body);
    const camera = await this.resolveCamera(tenantId, parsed.registryId);
    await this.sites.assertActive(camera.siteId, tenantId);
    this.assertMeasurementCamera(camera, parsed);
    const published = await this.findPublishedCalibration(
      tenantId,
      camera.id,
      parsed.calibrationVersion,
    );
    const measured = this.findRuleGeometry(published, parsed).geometry;
    if (measured.enabled === false)
      throw new BadRequestException('Measurement geometry is disabled');
    if (
      'objectClass' in parsed &&
      measured.rule &&
      'objectClass' in measured.rule &&
      measured.rule.objectClass !== 'any' &&
      measured.rule.objectClass !== parsed.objectClass
    ) {
      throw new BadRequestException('Measurement object class does not match configured geometry');
    }

    const activeCriteria = await this.criteriaModel
      .findOne({
        tenantId,
        registryId: camera.id,
        cameraId: camera.cameraId,
        calibrationVersion: parsed.calibrationVersion,
        geometryId: parsed.geometryId,
        ruleId: parsed.ruleId,
        criteriaRevisionId: parsed.criteriaRevisionId,
        criteriaHash: parsed.criteriaHash,
        intent: parsed.intent,
        active: true,
        ...(parsed.intent === 'count_zone' ? {} : { enabled: true }),
      })
      .lean<AiRuleCriteriaEntity>()
      .exec();
    if (!activeCriteria) {
      throw new NotFoundException('active AI rule criteria not found for measurement');
    }

    const criteria = activeCriteria.criteria;
    if (criteria.criteriaRevisionId && criteria.criteriaRevisionId !== parsed.criteriaRevisionId) {
      throw new BadRequestException('AI rule criteria revision does not match measurement');
    }
    const scheduleActive = this.isScheduleActive(criteria.schedule, parsed.occurredAt);
    if (parsed.intent !== 'count_zone' && !scheduleActive) {
      return {
        data: {
          accepted: false,
          reason: 'outside_active_schedule',
          eventId: parsed.eventId,
        },
      };
    }

    return {
      data: {
        accepted: true,
        event: {
          ...parsed,
          agentId: camera.agentId,
          cameraName: camera.name,
          zoneId: camera.zoneId,
          zoneName: camera.zoneLabel,
        },
        // Count acquisition continues when an independent alert policy is disabled/out of hours.
        criteria:
          parsed.intent === 'count_zone'
            ? { ...criteria, enabled: criteria.enabled && scheduleActive }
            : criteria,
      },
    };
  }

  private parseCriteria(tenantId: string, camera: CameraEntity, body: unknown): AiRuleCriteria {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('criteria body is required');
    }

    const candidate = {
      ...(body as Record<string, unknown>),
      tenantId,
      siteId: camera.siteId,
      registryId: camera.id,
      cameraId: camera.cameraId,
    };
    const parsed = AiRuleCriteriaSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'invalid AI rule criteria',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    return parsed.data;
  }

  private parseMeasurement(tenantId: string, body: unknown): AiRuleMeasurementEvent {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('AI rule measurement body is required');
    }

    const candidate = {
      ...(body as Record<string, unknown>),
      tenantId,
    };
    const parsed = AiRuleMeasurementEventSchema.safeParse(candidate);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'invalid AI rule measurement',
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    return parsed.data;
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
      .findOne({
        tenantId,
        registryId,
        status: 'published',
        calibrationVersion,
      })
      .lean<CameraCalibrationEntity>()
      .exec();
    if (!published) {
      throw new NotFoundException('published camera calibration not found');
    }
    return published;
  }

  private findRuleGeometry(
    calibration: CameraCalibrationEntity,
    criteria: Pick<AiRuleCriteria, 'geometryId' | 'ruleId' | 'intent'>,
  ): PublishedRuleGeometry {
    const line = (calibration.entranceLines ?? []).find(
      (candidate) =>
        candidate.id === criteria.geometryId &&
        candidate.rule?.ruleId === criteria.ruleId &&
        candidate.rule.intent === criteria.intent,
    );
    if (line) {
      if (criteria.intent !== 'lpr_gate') {
        throw new BadRequestException('line geometry cannot use polygon AI rule criteria');
      }
      return { type: 'line', geometry: line };
    }

    const polygon = (calibration.perimeterPolygons ?? []).find(
      (candidate) =>
        candidate.id === criteria.geometryId &&
        candidate.rule?.ruleId === criteria.ruleId &&
        candidate.rule.intent === criteria.intent,
    );
    if (polygon) {
      if (criteria.intent === 'lpr_gate') {
        throw new BadRequestException('LPR gate criteria requires line geometry');
      }
      return { type: 'polygon', geometry: polygon };
    }

    throw new NotFoundException('AI rule criteria target not found in published calibration');
  }

  private assertLprCapabilities(camera: CameraEntity, criteria: AiRuleCriteria) {
    if (criteria.intent !== 'lpr_gate') {
      return;
    }
    if (!camera.lnprEnabled) {
      throw new BadRequestException('LPR gate criteria requires an LNPR-enabled camera');
    }
    if (criteria.automationAllowed && !camera.gateControlEnabled) {
      throw new BadRequestException('LPR automation requires gate-control-enabled camera');
    }
    const flowRole = camera.lprFlowRole ?? 'bidirectional';
    if (
      flowRole !== 'bidirectional' &&
      criteria.gateFlowRole !== 'bidirectional' &&
      flowRole !== criteria.gateFlowRole
    ) {
      throw new BadRequestException('LPR gate flow role does not match camera capability');
    }
  }

  private assertCameraAssignedIntent(camera: CameraEntity, criteria: AiRuleCriteria) {
    const enabledIntents = new Set(
      Array.isArray(camera.enabledAiRuleIntents) ? camera.enabledAiRuleIntents : [],
    );
    if (!enabledIntents.has(criteria.intent)) {
      throw new BadRequestException(`Camera is not assigned AI intent ${criteria.intent}`);
    }
  }

  private assertMeasurementCamera(camera: CameraEntity, event: AiRuleMeasurementEvent) {
    if (event.registryId !== camera.id) {
      throw new BadRequestException('AI rule measurement registryId does not match camera');
    }
    if (event.cameraId !== camera.cameraId) {
      throw new BadRequestException('AI rule measurement cameraId does not match camera');
    }
    if (event.siteId !== camera.siteId) {
      throw new BadRequestException('AI rule measurement siteId does not match camera');
    }
  }

  private listAdvancedRules(calibration: CameraCalibrationEntity) {
    return [
      ...(calibration.entranceLines ?? []).flatMap((line) =>
        line.rule?.intent === 'lpr_gate'
          ? [{ ruleId: line.rule.ruleId, geometryId: line.id, intent: line.rule.intent }]
          : [],
      ),
      ...(calibration.perimeterPolygons ?? []).flatMap((polygon) =>
        polygon.rule?.intent === 'queue_zone' ||
        polygon.rule?.intent === 'count_zone' ||
        polygon.rule?.intent === 'dwell_zone' ||
        polygon.rule?.intent === 'restricted_zone'
          ? [{ ruleId: polygon.rule.ruleId, geometryId: polygon.id, intent: polygon.rule.intent }]
          : [],
      ),
    ];
  }

  private hashCriteria(criteria: AiRuleCriteria) {
    const canonical = this.stableStringify(
      this.omitKeys(criteria, [
        'criteriaHash',
        'criteriaSummary',
        'criteriaRevisionId',
        'createdAt',
        'createdBy',
        'ruleName',
        'updatedAt',
        'updatedBy',
      ]),
    );
    return `sha256:${createHash('sha256').update(canonical, 'utf8').digest('hex')}`;
  }

  private stableStringify(value: unknown): string {
    if (Array.isArray(value)) {
      return `[${value.map((item) => this.stableStringify(item)).join(',')}]`;
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      return `{${Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${this.stableStringify(record[key])}`)
        .join(',')}}`;
    }
    return JSON.stringify(value);
  }

  private omitKeys<T extends Record<string, unknown>>(value: T, keys: string[]) {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (!keys.includes(key)) {
        output[key] = item;
      }
    }
    return output;
  }

  private rejectForbiddenContent(value: unknown) {
    rejectForbiddenContent(value, { urlLikePattern: URL_LIKE_PATTERN, fieldLabel: 'criteria' });
  }

  private isScheduleActive(schedule: AiRuleSchedule, occurredAt: string) {
    if (schedule.mode === 'always_active') {
      return true;
    }
    const local = this.localSchedulePoint(schedule.timezone, occurredAt);
    const localMinute = local.hour * 60 + local.minute;
    const ranges = this.scheduleRangesByDay(schedule);
    return (ranges.get(local.day) ?? []).some(
      (range) => localMinute >= range.start && localMinute < range.end,
    );
  }

  private scheduleRangesByDay(schedule: Extract<AiRuleSchedule, { mode: 'windows' }>) {
    const rangesByDay = new Map<string, Array<{ start: number; end: number }>>();
    const addRange = (day: string, start: number, end: number) => {
      const ranges = rangesByDay.get(day) ?? [];
      ranges.push({ start, end });
      rangesByDay.set(day, ranges);
    };

    for (const window of schedule.windows) {
      const start = this.minutesFromLocalTime(window.startLocal);
      const end = this.minutesFromLocalTime(window.endLocal);
      for (const day of window.daysOfWeek) {
        if (end > start) {
          addRange(day, start, end);
          continue;
        }
        addRange(day, start, 24 * 60);
        addRange(this.nextScheduleDay(day), 0, end);
      }
    }
    return rangesByDay;
  }

  private localSchedulePoint(timezone: string, occurredAt: string) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(occurredAt));
    const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    const day = value('weekday').toLowerCase().slice(0, 3);
    if (!DAYS_OF_WEEK.includes(day as (typeof DAYS_OF_WEEK)[number])) {
      throw new BadRequestException('unable to evaluate AI rule schedule day');
    }
    return {
      day,
      hour: Number(value('hour')),
      minute: Number(value('minute')),
    };
  }

  private minutesFromLocalTime(value: string) {
    const [hours, minutes] = value.split(':').map(Number);
    return hours * 60 + minutes;
  }

  private nextScheduleDay(day: string) {
    const index = DAYS_OF_WEEK.indexOf(day as (typeof DAYS_OF_WEEK)[number]);
    return DAYS_OF_WEEK[(index + 1) % DAYS_OF_WEEK.length];
  }

  private toDto(row: AiRuleCriteriaEntity) {
    return {
      tenantId: row.tenantId,
      siteId: row.siteId,
      registryId: row.registryId,
      cameraId: row.cameraId,
      calibrationVersion: row.calibrationVersion,
      geometryId: row.geometryId,
      ruleId: row.ruleId,
      criteriaRevisionId: row.criteriaRevisionId,
      criteriaHash: row.criteriaHash,
      intent: row.intent,
      active: row.active,
      enabled: row.enabled,
      criteria: row.criteria,
      createdAt: this.toIso(row.createdAt),
      createdBy: row.createdBy,
      updatedAt: this.toIso(row.updatedAt),
      updatedBy: row.updatedBy,
    };
  }

  private toIso(value: Date | string | undefined) {
    if (!value) return undefined;
    return value instanceof Date ? value.toISOString() : value;
  }
}

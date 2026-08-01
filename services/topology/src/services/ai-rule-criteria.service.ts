import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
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
import type { Model } from 'mongoose';
import { AiRuleCriteriaEntity } from '../models/ai-rule-criteria.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraEntity } from '../models/camera.model';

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

const FORBIDDEN_KEY_PATTERN =
  /(url|uri|credential|secret|password|token|api[_-]?key|private[_-]?key|webhook|callback)/i;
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

  async activateRevision(tenantId: string, registryId: string, body: unknown, actor: Actor = {}) {
    this.rejectForbiddenContent(body);
    const camera = await this.resolveCamera(tenantId, registryId);
    const parsed = this.parseCriteria(tenantId, camera, body);
    const published = await this.findPublishedCalibration(
      tenantId,
      camera.id,
      parsed.calibrationVersion,
    );
    const geometry = this.findRuleGeometry(published, parsed);
    this.assertCameraAssignedIntent(camera, parsed);
    this.assertLprCapabilities(camera, parsed);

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

    await this.criteriaModel
      .updateMany(
        {
          tenantId,
          registryId: camera.id,
          cameraId: camera.cameraId,
          calibrationVersion: parsed.calibrationVersion,
          ruleId: parsed.ruleId,
          active: true,
        },
        {
          $set: {
            active: false,
            updatedAt: now,
            updatedBy: actor.actorId,
          },
        },
      )
      .exec();

    const created = await this.criteriaModel.create([record]);
    return { data: this.toDto(created[0] ?? record), geometryType: geometry.type };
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
    this.assertMeasurementCamera(camera, parsed);
    const published = await this.findPublishedCalibration(
      tenantId,
      camera.id,
      parsed.calibrationVersion,
    );
    this.findRuleGeometry(published, parsed);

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
        enabled: true,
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
    if (!this.isScheduleActive(criteria.schedule, parsed.occurredAt)) {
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
        criteria,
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
    const normalized = registryId?.trim();
    if (!normalized) {
      throw new BadRequestException('registryId is required');
    }

    const byId = await this.cameraModel
      .findOne({ tenantId, id: normalized })
      .lean<CameraEntity>()
      .exec();
    if (byId) return byId;

    const byCameraId = await this.cameraModel
      .findOne({ tenantId, cameraId: normalized })
      .lean<CameraEntity>()
      .exec();
    if (byCameraId) return byCameraId;

    throw new NotFoundException('camera not found');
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

  private rejectForbiddenContent(value: unknown, path: string[] = []) {
    if (Array.isArray(value)) {
      value.forEach((item, index) => this.rejectForbiddenContent(item, [...path, String(index)]));
      return;
    }
    if (!value || typeof value !== 'object') {
      if (typeof value === 'string' && URL_LIKE_PATTERN.test(value.trim())) {
        throw new BadRequestException(`forbidden URL-like value at ${path.join('.')}`);
      }
      return;
    }

    for (const [key, item] of Object.entries(value)) {
      if (FORBIDDEN_KEY_PATTERN.test(key)) {
        throw new BadRequestException(`forbidden criteria field: ${[...path, key].join('.')}`);
      }
      this.rejectForbiddenContent(item, [...path, key]);
    }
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

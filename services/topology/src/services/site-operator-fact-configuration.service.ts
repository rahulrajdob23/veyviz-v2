import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  SiteBusinessTimePolicySchema,
  SiteOperatorFactConfigurationAdminResponseSchema,
  SiteOperatorFactConfigurationInputSchema,
  type SiteBusinessTimePolicy,
  type SiteOperatorFactConfigurationAdminResponse,
  type SiteOperatorFactConfigurationInput,
} from '@veyviz/contracts/dist/operator-facts';
import type { Model } from 'mongoose';
import { CameraEntity } from '../models/camera.model';
import { SiteOperatorFactConfigurationEntity } from '../models/site-operator-fact-configuration.model';
import { SiteEntity } from '../models/site.model';

import { DerivedMeasurementConfigurationService } from './derived-measurement-configuration.service';

const MAX_IDENTITY_BYTES = 256;

export type SiteOperatorFactApprovalActor = {
  id: string;
  tenantId: string;
  principalType: 'user';
};

type StoredConfiguration = Omit<SiteOperatorFactConfigurationEntity, 'approvedAt'> & {
  approvedAt: Date | string;
};

function exactId(value: unknown, field: string): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value !== value.trim() ||
    /[\u0000-\u001f\u007f]/u.test(value) ||
    /[\uD800-\uDFFF]/u.test(value) ||
    Buffer.byteLength(value, 'utf8') > MAX_IDENTITY_BYTES
  ) {
    throw new BadRequestException(`${field} is invalid`);
  }
  return value;
}

function iso(value: Date | string): string | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

@Injectable()
export class SiteOperatorFactConfigurationService {
  constructor(
    @InjectModel(SiteOperatorFactConfigurationEntity.name)
    private readonly configurationModel: Model<SiteOperatorFactConfigurationEntity>,
    @InjectModel(SiteEntity.name)
    private readonly siteModel: Model<SiteEntity>,
    @InjectModel(CameraEntity.name)
    private readonly cameraModel: Model<CameraEntity>,
    private readonly derived: DerivedMeasurementConfigurationService,
  ) {}

  /** Scope IDs come from authenticated IAM resolution, never caller-selected query/body identifiers. */
  async ownerSnapshot(tenantId: string, siteId: string, allowedCameraIds?: string[]) {
    const target = this.target(tenantId, siteId);
    if (allowedCameraIds !== undefined) {
      if (!Array.isArray(allowedCameraIds) || new Set(allowedCameraIds).size !== allowedCameraIds.length) {
        throw new BadRequestException('allowedCameraIds is invalid');
      }
      allowedCameraIds = Array.from(allowedCameraIds, (cameraId) => exactId(cameraId, 'allowedCameraIds'));
    }
    const { site, configuration } = await this.load(target.tenantId, target.siteId);
    if (allowedCameraIds !== undefined && (
      !allowedCameraIds.length ||
      !await this.cameraModel.exists({ ...target, $or: [
        { id: { $in: allowedCameraIds } }, { cameraId: { $in: allowedCameraIds } },
      ] }).exec()
    )) {
      throw new ForbiddenException('Site access denied');
    }
    const sources = await this.derived.readWithCurrentAssignments(tenantId, siteId);
    const policy = this.policy(site, target);
    const parsed = configuration ? this.parseStored(configuration) : null;
    const approved = parsed && policy && this.approvalIsCurrent(parsed, policy, sources);
    return {
      authority: { ...target, siteLabel: this.siteLabel(site), policy, ...sources },
      approvals: approved ? parsed.boundarySets.map((set) => ({
        ...target,
        source: 'operator_confirmed' as const,
        confirmedBy: parsed.approvedBy,
        confirmedAt: parsed.approvedAt,
        timePolicyVersion: parsed.expectedTimePolicyVersion,
        boundarySetId: set.id,
        assignments: set.assignments,
        completeExteriorCoverage: set.completeExteriorCoverage,
        nonOverlapping: set.nonOverlapping,
        openingBaseline: set.openingBaseline,
      })) : [],
    };
  }

  async readAdmin(
    tenantId: string,
    siteId: string,
  ): Promise<SiteOperatorFactConfigurationAdminResponse> {
    const target = this.target(tenantId, siteId);
    const { site, configuration } = await this.load(target.tenantId, target.siteId);
    const siteLabel = this.siteLabel(site);
    const policy = this.policy(site, target);
    if (!configuration) return this.unavailable(target, siteLabel, policy, 'missing', 0);
    const parsed = this.parseStored(configuration);
    if (!parsed) {
      const recoverableRevision =
        Number.isSafeInteger(configuration.configurationRevision) &&
        configuration.configurationRevision > 0 &&
        configuration.configurationRevision < Number.MAX_SAFE_INTEGER
          ? configuration.configurationRevision
          : 0;
      return this.unavailable(target, siteLabel, policy, 'invalid', recoverableRevision);
    }
    const sources = await this.derived.readWithCurrentAssignments(target.tenantId, target.siteId);
    if (!this.approvalIsCurrent(parsed, policy, sources)) {
      return this.unavailable(target, siteLabel, policy, 'invalid', parsed.configurationRevision);
    }
    return this.configured(target, siteLabel, parsed);
  }

  async save(
    tenantId: string,
    siteId: string,
    body: unknown,
    actor: SiteOperatorFactApprovalActor,
    requestId?: string,
  ): Promise<SiteOperatorFactConfigurationAdminResponse> {
    const target = this.target(tenantId, siteId);
    const input = SiteOperatorFactConfigurationInputSchema.safeParse(body);
    if (!input.success || input.data.directAreas.length || input.data.boundarySets.length !== 1) {
      throw new BadRequestException('Approve only the derived site exterior boundary set');
    }
    const set = input.data.boundarySets[0];
    exactId(set.id, 'boundary set id');
    exactId(set.label, 'boundary set label');
    for (const assignment of set.assignments) {
      exactId(assignment.cameraId, 'cameraId');
      exactId(assignment.boundaryId, 'boundaryId');
    }
    if (!actor || actor.principalType !== 'user' || actor.tenantId !== target.tenantId || !actor.id) {
      throw new BadRequestException('A tenant administrator is required');
    }
    const approvedBy = exactId(actor.id, 'actor id');
    const auditRequestId = requestId === undefined ? undefined : exactId(requestId, 'request id');
    const { site, configuration } = await this.load(target.tenantId, target.siteId);
    const siteLabel = this.siteLabel(site);
    const policy = this.policy(site, target);
    if (!policy) throw new ConflictException('Confirm the site reporting time before approving a balance');
    if (input.data.expectedTimePolicyVersion !== policy.version) {
      throw new ConflictException('Reporting time changed; reload the site setup');
    }
    const currentRevision = configuration?.configurationRevision ?? 0;
    if (!Number.isSafeInteger(currentRevision) || currentRevision < 0 || currentRevision >= Number.MAX_SAFE_INTEGER || input.data.expectedConfigurationRevision !== currentRevision) {
      throw new ConflictException('People-count setup changed; reload the site');
    }
    const sources = await this.derived.readWithCurrentAssignments(target.tenantId, target.siteId);
    const currentSet = this.siteBoundary(sources, target.siteId);
    if (!currentSet || !this.sameBoundary(set, currentSet)) {
      throw new ConflictException('Exterior boundary configuration changed; reload the site setup');
    }
    const baseline = Date.parse(set.openingBaseline.asOf);
    if (baseline < Date.parse(policy.effectiveFrom) || baseline > Date.now()) {
      throw new BadRequestException('Opening baseline must be within the active reporting-time policy and cannot be in the future');
    }
    const approvedAt = new Date();
    const nextRevision = currentRevision + 1;
    const payload: SiteOperatorFactConfigurationEntity = {
      ...target,
      configurationRevision: nextRevision,
      supersedesRevision: currentRevision || null,
      timePolicyVersion: policy.version,
      sourceConfigurationVersion: currentSet.configurationVersion,
      directAreas: [],
      boundarySets: [{ ...set, openingBaseline: { value: set.openingBaseline.value, asOf: new Date(set.openingBaseline.asOf) } }],
      approvedBy,
      approvedAt,
      ...(auditRequestId ? { approvalRequestId: auditRequestId } : {}),
    };
    try {
      await this.configurationModel.create(payload);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 11000) {
        throw new ConflictException('People-count setup changed; reload the site');
      }
      throw error;
    }
    return this.configured(target, siteLabel, {
      ...input.data,
      configurationRevision: nextRevision,
      supersedesRevision: currentRevision || null,
      sourceConfigurationVersion: currentSet.configurationVersion,
      approvedBy,
      approvedAt: approvedAt.toISOString(),
      approvalRequestId: auditRequestId,
    });
  }

  private siteBoundary(sources: Awaited<ReturnType<DerivedMeasurementConfigurationService['read']>>, siteId: string) {
    return sources.boundarySets.find((set) => set.scope.kind === 'site' && set.scope.id === siteId && set.id === `site:${siteId}` && /^[a-f0-9]{64}$/.test(set.configurationVersion));
  }

  private sameBoundary(
    requested: SiteOperatorFactConfigurationInput['boundarySets'][number],
    current: NonNullable<ReturnType<SiteOperatorFactConfigurationService['siteBoundary']>>,
  ) {
    const assignments = (items: typeof requested.assignments) => items.map((item) => JSON.stringify([item.cameraId, item.boundaryId])).sort();
    return requested.id === current.id && requested.label === current.label &&
      JSON.stringify(assignments(requested.assignments)) === JSON.stringify(assignments(current.assignments));
  }

  private approvalIsCurrent(
    configuration: NonNullable<ReturnType<SiteOperatorFactConfigurationService['parseStored']>>,
    policy: SiteBusinessTimePolicy | null,
    sources: Awaited<ReturnType<DerivedMeasurementConfigurationService['read']>>,
  ) {
    const set = policy ? this.siteBoundary(sources, policy.siteId) : undefined;
    const baseline = Date.parse(configuration.boundarySets[0].openingBaseline.asOf);
    return !!policy && !!set &&
      configuration.expectedTimePolicyVersion === policy.version &&
      configuration.sourceConfigurationVersion === set.configurationVersion &&
      this.sameBoundary(configuration.boundarySets[0], set) &&
      baseline >= Date.parse(policy.effectiveFrom) && baseline <= Date.parse(configuration.approvedAt);
  }

  private async load(tenantId: string, siteId: string) {
    const [site, configuration] = await Promise.all([
      this.siteModel.findOne({ tenantId, id: siteId }).lean<SiteEntity | null>().exec(),
      this.configurationModel
        .findOne({ tenantId, siteId })
        .sort({ configurationRevision: -1 })
        .lean<StoredConfiguration | null>()
        .exec(),
    ]);
    if (!site) throw new NotFoundException('Site not found');
    return { site, configuration };
  }

  private target(tenantId: string, siteId: string) {
    return {
      tenantId: exactId(tenantId, 'tenantId'),
      siteId: exactId(siteId, 'siteId'),
    };
  }

  private siteLabel(site: SiteEntity) {
    try {
      return exactId(site.name, 'site label');
    } catch {
      throw new ServiceUnavailableException('Site label is unavailable');
    }
  }

  private policy(
    site: SiteEntity,
    target: { tenantId: string; siteId: string },
  ): SiteBusinessTimePolicy | null {
    const parsed = SiteBusinessTimePolicySchema.safeParse(site.reportingTimePolicy);
    return parsed.success &&
      parsed.data.tenantId === target.tenantId &&
      parsed.data.siteId === target.siteId
      ? parsed.data
      : null;
  }

  private parseStored(configuration: StoredConfiguration) {
    const approvedAt = iso(configuration.approvedAt);
    const directAreas = configuration.directAreas?.map((area) => ({
      cameraId: area.cameraId,
      areaId: area.areaId,
      label: area.label,
    }));
    const boundarySets = configuration.boundarySets?.map((set) => ({
      id: set.id,
      label: set.label,
      assignments: set.assignments?.map((assignment) => ({
        cameraId: assignment.cameraId,
        boundaryId: assignment.boundaryId,
      })),
      completeExteriorCoverage: set.completeExteriorCoverage,
      nonOverlapping: set.nonOverlapping,
      openingBaseline: {
        value: set.openingBaseline?.value,
        asOf: set.openingBaseline ? iso(set.openingBaseline.asOf) : null,
      },
    }));
    const input = SiteOperatorFactConfigurationInputSchema.safeParse({
      expectedConfigurationRevision: configuration.supersedesRevision ?? 0,
      expectedTimePolicyVersion: configuration.timePolicyVersion,
      directAreas,
      boundarySets,
    });
    if (
      !input.success ||
      !Number.isSafeInteger(configuration.configurationRevision) ||
      configuration.configurationRevision <= 0 ||
      configuration.configurationRevision !== (configuration.supersedesRevision ?? 0) + 1 ||
      !approvedAt ||
      Date.parse(approvedAt) > Date.now() ||
      directAreas?.length !== 0 || boundarySets?.length !== 1 ||
      !/^[a-f0-9]{64}$/.test(configuration.sourceConfigurationVersion ?? '')
    ) {
      return null;
    }
    try {
      const approvedBy = exactId(configuration.approvedBy, 'approvedBy');
      const approvalRequestId = configuration.approvalRequestId
        ? exactId(configuration.approvalRequestId, 'approval request id')
        : undefined;
      return {
        ...input.data,
        configurationRevision: configuration.configurationRevision,
        supersedesRevision: configuration.supersedesRevision,
        approvedBy,
        approvedAt,
        approvalRequestId,
        sourceConfigurationVersion: configuration.sourceConfigurationVersion,
      };
    } catch {
      return null;
    }
  }

  private configured(
    target: { tenantId: string; siteId: string },
    siteLabel: string,
    configuration: NonNullable<ReturnType<SiteOperatorFactConfigurationService['parseStored']>>,
  ): SiteOperatorFactConfigurationAdminResponse {
    return SiteOperatorFactConfigurationAdminResponseSchema.parse({
      data: {
        status: 'configured',
        ...target,
        siteLabel,
        configurationRevision: configuration.configurationRevision,
        timePolicyVersion: configuration.expectedTimePolicyVersion,
        directAreas: configuration.directAreas,
        boundarySets: configuration.boundarySets,
        approval: {
          source: 'operator_confirmed',
          confirmedBy: configuration.approvedBy,
          confirmedAt: configuration.approvedAt,
          ...(configuration.approvalRequestId
            ? { requestId: configuration.approvalRequestId }
            : {}),
        },
      },
    });
  }

  private unavailable(
    target: { tenantId: string; siteId: string },
    siteLabel: string,
    policy: SiteBusinessTimePolicy | null,
    reason: 'missing' | 'invalid',
    configurationRevision: number,
  ): SiteOperatorFactConfigurationAdminResponse {
    return SiteOperatorFactConfigurationAdminResponseSchema.parse({
      data: {
        status: 'unavailable',
        ...target,
        siteLabel,
        configurationRevision,
        timePolicyVersion: policy?.version ?? null,
        directAreas: [],
        boundarySets: [],
        reason:
          reason === 'missing'
            ? 'operator_fact_configuration_missing'
            : 'operator_fact_configuration_invalid',
      },
    });
  }

  private async siteCamerasAreCurrent(
    target: { tenantId: string; siteId: string },
    input: Pick<SiteOperatorFactConfigurationInput, 'directAreas' | 'boundarySets'>,
  ) {
    const requested = new Set([
      ...input.directAreas.map((area) => area.cameraId),
      ...input.boundarySets.flatMap((set) =>
        set.assignments.map((assignment) => assignment.cameraId),
      ),
    ]);
    const cameras = await this.cameraModel
      .find({ ...target, id: { $in: [...requested] } }, { _id: 0, id: 1, tenantId: 1, siteId: 1 })
      .lean<Array<Pick<CameraEntity, 'id' | 'tenantId' | 'siteId'>>>()
      .exec();
    const found = new Set(cameras.map((camera) => camera.id));
    return found.size === requested.size && [...requested].every((cameraId) => found.has(cameraId));
  }
}

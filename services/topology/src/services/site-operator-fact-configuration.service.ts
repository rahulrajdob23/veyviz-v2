import {
  BadRequestException,
  Injectable,
  GoneException,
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

  /** Exact owner response consumed by Analytics. No caller-supplied scope or arithmetic enters it. */
  async ownerSnapshot(tenantId: string, siteId: string) {
    const target = this.target(tenantId, siteId);
    const site = await this.siteModel.findOne({ tenantId, id: siteId }).lean<SiteEntity | null>().exec();
    if (!site) throw new NotFoundException('Site not found');
    const sources = await this.derived.read(tenantId, siteId);
    return {
      authority: { ...target, siteLabel: this.siteLabel(site), policy: this.policy(site, target), ...sources },
      // Legacy blanket checkboxes and opening values are not commissioning/correction evidence.
      approvals: [],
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
    if (!(await this.siteCamerasAreCurrent(target, parsed))) {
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
    throw new GoneException('Counting sources are derived from applied measurement configuration; manual site counting setup is retired');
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
      Date.parse(approvedAt) > Date.now()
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

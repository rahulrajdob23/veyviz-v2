import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { planIdSchema, type PlanCatalogue } from '@veyviz/contracts';
import {
  MeasurementAIPlanCurrentProofSchema,
  MeasurementAIPlanCurrentRequestSchema,
  MeasurementCountingTenantProofSchema,
  type MeasurementAIPlanCurrentProof,
  type MeasurementAIPlanUnavailableReason,
} from '@veyviz/contracts/dist/measurement-ai-plan-v1';
import { TenantEntity } from '../models/tenant.model';
import { EMPTY_PLAN_CATALOGUE, PLAN_CATALOGUE, findPlan } from './plan-catalogue';

type CurrentPlanRow = Pick<TenantEntity, 'slug' | 'planId' | 'planRevision' | 'entitlementRevision' | 'lifecycleState' | 'measurementAIHold' | 'measurementPlanControl'>;
type PlanMetadata = Pick<MeasurementAIPlanCurrentProof, 'planId' | 'planRevision' | 'entitlementRevision'>;
const projection = { _id: 0, slug: 1, planId: 1, planRevision: 1, entitlementRevision: 1, lifecycleState: 1, measurementAIHold: 1, measurementPlanControl: 1 };
const unknownPlan: PlanMetadata = { planId: null, planRevision: null, entitlementRevision: null };
const validRevision = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Current commercial plan only. This read neither grants work nor fences a running writer. */
@Injectable()
export class MeasurementAIPlanService {
  constructor(
    @InjectModel(TenantEntity.name) private readonly tenants: Model<TenantEntity>,
    @Optional() @Inject(PLAN_CATALOGUE) private readonly catalogue: PlanCatalogue = EMPTY_PLAN_CATALOGUE,
  ) {}

  async readCurrent(input: unknown): Promise<MeasurementAIPlanCurrentProof> {
    return this.read(input);
  }

  async readCountingTenant(input: unknown) {
    const { tenantId } = MeasurementAIPlanCurrentRequestSchema.parse(input);
    const row = await this.tenants.findOne({ slug: tenantId }, projection).maxTimeMS(3_000).lean<CurrentPlanRow>().exec();
    return MeasurementCountingTenantProofSchema.parse({
      version: 1, tenantId,
      status: row?.slug === tenantId && row.lifecycleState === 'ACTIVE' && row.measurementAIHold === undefined
        ? 'active' : 'denied',
    });
  }

  /** Internal only: release has already pinned the held withdrawal and operation in its CAS. */
  async readCurrentForRelease(input: unknown, binding: { releaseOperationId: string; withdrawOperationId: string; disabledGeneration: number }): Promise<MeasurementAIPlanCurrentProof> {
    return this.read(input, binding);
  }

  private async read(input: unknown, binding?: { releaseOperationId: string; withdrawOperationId: string; disabledGeneration: number }): Promise<MeasurementAIPlanCurrentProof> {
    const request = MeasurementAIPlanCurrentRequestSchema.safeParse(input);
    if (!request.success) throw new BadRequestException('A canonical tenant slug is required for the current AI plan read');
    const { tenantId } = request.data;
    const unavailable = (reason: MeasurementAIPlanUnavailableReason, metadata = unknownPlan): MeasurementAIPlanCurrentProof =>
      MeasurementAIPlanCurrentProofSchema.parse({ version: 1, tenantId, ...metadata, status: 'unavailable', reason });
    let row: CurrentPlanRow | null;
    try { row = await this.tenants.findOne({ slug: tenantId }, projection).maxTimeMS(3_000).lean<CurrentPlanRow>().exec(); }
    catch { return unavailable('owner_unavailable'); }
    // Do not disclose another tenant's plan even if an inconsistent adapter returns a foreign row.
    if (!row || row.slug !== tenantId) return unavailable('tenant_unavailable');
    const planId = planIdSchema.safeParse(row.planId);
    if (!planId.success || planId.data !== row.planId || !validRevision(row.planRevision) || !validRevision(row.entitlementRevision))
      return unavailable('tenant_metadata_invalid');
    const metadata = { planId: planId.data, planRevision: row.planRevision, entitlementRevision: row.entitlementRevision };
    if (row.lifecycleState !== 'ACTIVE') return unavailable('tenant_not_active', metadata);
    if (binding !== undefined && row.measurementAIHold === undefined) return unavailable('plan_unavailable', metadata);
    if (row.measurementAIHold !== undefined) {
      const hold = row.measurementAIHold;
      if (!binding || !hold || typeof hold !== 'object' || Array.isArray(hold)) return unavailable('plan_unavailable', metadata);
      const value = hold as Record<string, unknown>;
      const matchingHold = value.withdrawOperationId === binding.withdrawOperationId &&
        ((value.state === 'held' && Object.keys(value).length === 2) ||
         (value.state === 'release_pending' && Object.keys(value).length === 3 && value.releaseOperationId === binding.releaseOperationId));
      if (!matchingHold || !binding.withdrawOperationId || !binding.releaseOperationId ||
          !Number.isSafeInteger(binding.disabledGeneration) || binding.disabledGeneration < 1)
        return unavailable('plan_unavailable', metadata);
      const control = row.measurementPlanControl as { desired?: { expectedGeneration?: unknown; fence?: {state?: unknown;sourceOperationId?: unknown;planGeneration?: unknown} } } | undefined;
      const desired = control?.desired, fence = desired?.fence;
      if (!(fence?.state === 'disabled' && fence.sourceOperationId === binding.withdrawOperationId && fence.planGeneration === binding.disabledGeneration) &&
          !(fence?.state === 'enabled' && fence.sourceOperationId === binding.releaseOperationId && desired?.expectedGeneration === binding.disabledGeneration))
        return unavailable('plan_unavailable', metadata);
    }
    if (row.planRevision === 0) return unavailable('tenant_metadata_invalid', metadata);
    const plan = findPlan(this.catalogue, row.planId);
    if (!plan) return unavailable('plan_unavailable', metadata);
    if (!validRevision(plan.catalogueRevision) || plan.catalogueRevision === 0 || plan.catalogueRevision !== row.planRevision)
      return unavailable('plan_revision_mismatch', metadata);
    const included: unknown = 'aiIncluded' in plan ? plan.aiIncluded : undefined;
    if (typeof included !== 'boolean') return unavailable('ai_plan_unconfigured', metadata);
    return MeasurementAIPlanCurrentProofSchema.parse({ version: 1, tenantId, ...metadata,
      status: included ? 'eligible' : 'ineligible', reason: included ? 'plan_includes_ai' : 'plan_excludes_ai' });
  }
}

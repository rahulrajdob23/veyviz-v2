import { z } from 'zod';
import { planIdSchema } from './billing-entitlements';

const tenantId = z.string().min(1).max(63).regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const identity = { version: z.literal(1), tenantId };
const currentPlan = { planId: planIdSchema, planRevision: revision.positive(), entitlementRevision: revision.positive() };

export const MeasurementAIPlanCurrentRequestSchema = z.object({ tenantId }).strict();
export const MeasurementAIPlanUnavailableReasonSchema = z.enum([
  'tenant_unavailable', 'tenant_not_active', 'tenant_metadata_invalid', 'plan_unavailable',
  'plan_revision_mismatch', 'ai_plan_unconfigured', 'owner_unavailable',
]);
export const MeasurementAIPlanCurrentProofSchema = z.discriminatedUnion('status', [
  z.object({ ...identity, ...currentPlan, status: z.literal('eligible'), reason: z.literal('plan_includes_ai') }).strict(),
  z.object({ ...identity, ...currentPlan, status: z.literal('ineligible'), reason: z.literal('plan_excludes_ai') }).strict(),
  z.object({ ...identity, planId: planIdSchema.nullable(), planRevision: revision.nullable(), entitlementRevision: revision.nullable(),
    status: z.literal('unavailable'), reason: MeasurementAIPlanUnavailableReasonSchema }).strict(),
]);

export type MeasurementAIPlanCurrentRequest = z.infer<typeof MeasurementAIPlanCurrentRequestSchema>;
export type MeasurementAIPlanCurrentProof = z.infer<typeof MeasurementAIPlanCurrentProofSchema>;
export type MeasurementAIPlanUnavailableReason = z.infer<typeof MeasurementAIPlanUnavailableReasonSchema>;

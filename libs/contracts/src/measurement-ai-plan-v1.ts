import { z } from 'zod';
import { planIdSchema } from './billing-entitlements';

const tenantId = z.string().min(1).max(63).regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const identity = { version: z.literal(1), tenantId };
const currentPlan = { planId: planIdSchema, planRevision: revision.positive(), entitlementRevision: revision };

export const MeasurementAIPlanCurrentRequestSchema = z.object({ tenantId }).strict();
export const MeasurementAIPlanUnavailableReasonSchema = z.enum([
  'tenant_unavailable', 'tenant_not_active', 'tenant_metadata_invalid', 'plan_unavailable',
  'plan_revision_mismatch', 'ai_plan_unconfigured', 'owner_unavailable',
]);
const boundedId = z.string().min(1).max(200).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value));
export const MeasurementCommissioningGrantSchema = z.object({
  tenantId, grantId: boundedId, issuerRef: boundedId, clientId: boundedId,
  mode: z.literal('synthetic'), issuedAt: z.string().datetime(), expiresAt: z.string().datetime(),
  expectedPlanId: planIdSchema, expectedPlanRevision: revision.positive(), expectedEntitlementRevision: revision,
  scopes: z.array(z.object({ registryId: boundedId,
    measurementBindingIds: z.array(boundedId).min(1).max(64).refine(ids => new Set(ids).size === ids.length),
  }).strict()).min(1).max(64),
}).strict().superRefine((grant, context) => {
  const duration = Date.parse(grant.expiresAt) - Date.parse(grant.issuedAt);
  if (duration <= 0 || duration > 86_400_000 || new Set(grant.scopes.map(scope => scope.registryId)).size !== grant.scopes.length)
    context.addIssue({ code: 'custom', message: 'Commissioning requires unique scopes and a maximum one-day window' });
});
export const MeasurementCommissioningGrantsSchema = z.array(MeasurementCommissioningGrantSchema).max(32)
  .refine(grants => new Set(grants.map(grant => grant.tenantId)).size === grants.length &&
    new Set(grants.map(grant => grant.grantId)).size === grants.length, 'Commissioning policy must be unambiguous');
export const MeasurementCommissioningEnsureSchema = z.object({ tenantId, clientId: boundedId, actorId: boundedId,
  registryId: boundedId, measurementBindingIds: z.array(boundedId).min(1).max(64),
  expiresAt: z.string().datetime(), commandId: boundedId,
}).strict();
const planEligible = z.object({ ...identity, ...currentPlan, status: z.literal('eligible'), reason: z.literal('plan_includes_ai') }).strict();
const commissioningEligible = z.object({ ...identity, ...currentPlan, status: z.literal('eligible'),
  reason: z.literal('commissioning_grant'), commissioning: MeasurementCommissioningGrantSchema,
}).strict().superRefine((proof, context) => {
  const grant = proof.commissioning;
  if (proof.tenantId !== grant.tenantId || proof.planId !== grant.expectedPlanId ||
    proof.planRevision !== grant.expectedPlanRevision || proof.entitlementRevision !== grant.expectedEntitlementRevision)
    context.addIssue({ code: 'custom', message: 'Commissioning must match the exact current owner metadata' });
});
export const MeasurementAIPlanEligibleProofSchema = z.union([planEligible, commissioningEligible]);
export const MeasurementAIPlanCurrentProofSchema = z.union([
  planEligible,
  z.object({ ...identity, ...currentPlan, status: z.literal('ineligible'), reason: z.literal('plan_excludes_ai') }).strict(),
  z.object({ ...identity, planId: planIdSchema.nullable(), planRevision: revision.nullable(), entitlementRevision: revision.nullable(),
    status: z.literal('unavailable'), reason: MeasurementAIPlanUnavailableReasonSchema }).strict(),
  commissioningEligible,
]);

export type MeasurementAIPlanCurrentRequest = z.infer<typeof MeasurementAIPlanCurrentRequestSchema>;
export type MeasurementAIPlanCurrentProof = z.infer<typeof MeasurementAIPlanCurrentProofSchema>;
export type MeasurementAIPlanUnavailableReason = z.infer<typeof MeasurementAIPlanUnavailableReasonSchema>;
export type MeasurementCommissioningGrant = z.infer<typeof MeasurementCommissioningGrantSchema>;

/** Operator commissioning is separate from plan inclusion and never grants a camera or machine identity. */
export function measurementCommissioningAllows(proof: MeasurementAIPlanCurrentProof, request: {
  tenantId: string; clientId: string; registryId: string; measurementBindingIds: readonly string[]; expiresAt: string;
}, now = Date.now()): boolean {
  if (proof.tenantId !== request.tenantId || proof.status !== 'eligible') return false;
  if (proof.reason === 'plan_includes_ai') return true;
  const grant = proof.commissioning;
  const scope = grant.scopes.find(item => item.registryId === request.registryId);
  const expiry = Date.parse(request.expiresAt);
  return grant.clientId === request.clientId && Date.parse(grant.issuedAt) <= now &&
    Date.parse(grant.expiresAt) > now && expiry > now && expiry <= Date.parse(grant.expiresAt) &&
    !!scope && request.measurementBindingIds.length === scope.measurementBindingIds.length &&
    new Set(request.measurementBindingIds).size === request.measurementBindingIds.length &&
    request.measurementBindingIds.every(id => scope.measurementBindingIds.includes(id));
}

export const MeasurementCountingTenantProofSchema = z.object({
  version: z.literal(1), tenantId, status: z.enum(['active', 'denied']),
}).strict();

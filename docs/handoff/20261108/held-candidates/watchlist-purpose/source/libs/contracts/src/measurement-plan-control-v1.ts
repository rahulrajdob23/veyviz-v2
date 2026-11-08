import { z } from 'zod';
import { MeasurementAIPlanCurrentProofSchema } from './measurement-ai-plan-v1';
import { MeasurementWorkFenceSchema } from './ai-measurement-work-v1';

const id = z.string().min(1).max(200).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value));
const generation = z.number().int().nonnegative().safe();
const hash = z.string().regex(/^[a-f0-9]{64}$/);

export const MeasurementPlanControlFenceSchema = z.object({
  tenantId: MeasurementAIPlanCurrentProofSchema.options[0].shape.tenantId,
  planGeneration: generation.positive(),
  state: z.enum(['enabled', 'disabled']),
  decision: MeasurementAIPlanCurrentProofSchema,
  sourceOperationId: id,
  actorId: id,
}).strict().superRefine((value, context) => {
  if (value.decision.tenantId !== value.tenantId || value.state === 'enabled' && value.decision.status !== 'eligible')
    context.addIssue({ code: 'custom', message: 'commercial control differs from its current owner decision' });
});

export const MeasurementPlanControlInstallSchema = z.object({
  version: z.literal(1), authorityEventId: id, payloadHash: hash,
  expectedGeneration: generation, fence: MeasurementPlanControlFenceSchema,
}).strict().refine(value => value.expectedGeneration < Number.MAX_SAFE_INTEGER &&
  value.fence.planGeneration === value.expectedGeneration + 1, 'commercial generation must advance exactly once');
export const MeasurementPlanControlAckSchema = z.object({ data: z.object({
  version: z.literal(1), authorityEventId: id, payloadHash: hash, fence: MeasurementPlanControlFenceSchema,
}).strict() }).strict();
export const MeasurementPlanControlAcceptedReceiptSchema = z.object({
  install: MeasurementPlanControlInstallSchema,
  result: z.enum(['pending_writer_ack', 'parked_pending_control_ack']), recordedAt: z.string().datetime(),
}).strict();
export const MeasurementPlanControlReceiptReadResponseSchema = z.object({
  data: MeasurementPlanControlAcceptedReceiptSchema.nullable(),
}).strict();
export const MeasurementPlanWithdrawRequestSchema = z.object({ targetTenantId: id, idempotencyKey: id }).strict();
export const MeasurementPlanReleaseHoldRequestSchema = MeasurementPlanWithdrawRequestSchema.extend({
  expectedWithdrawOperationId: id, expectedDisabledGeneration: generation.positive(),
}).strict();
export const MeasurementPlanIntentReadSchema = z.object({
  tenantId: MeasurementAIPlanCurrentProofSchema.options[0].shape.tenantId, authorityEventId: id,
}).strict();
export const MeasurementPlanIntentReadResponseSchema = z.object({ data: MeasurementPlanControlInstallSchema }).strict();
export const MeasurementPlanControlCurrentRequestSchema = z.object({
  tenantId: MeasurementAIPlanCurrentProofSchema.options[0].shape.tenantId,
}).strict();
export const MeasurementPlanControlCurrentResponseSchema = z.object({
  data: MeasurementPlanControlAckSchema.shape.data.nullable(),
}).strict();
export const MeasurementCommercialAuthoritySchema = z.object({
  version: z.literal(1), planGeneration: generation.positive(), authorityEventId: id, payloadHash: hash,
}).strict();

// V1 work installs, claims and historic hashes stay immutable; commercial admission has its own envelope.
export const MeasurementPlanWorkInstallV2Schema = z.object({
  version: z.literal(2), authorityEventId: id, payloadHash: hash,
  expectedGeneration: generation, fence: MeasurementWorkFenceSchema,
  commercialAuthority: MeasurementCommercialAuthoritySchema,
}).strict();
export const MeasurementPlanWorkAckV2Schema = z.object({ data: z.object({
  version: z.literal(2), authorityEventId: id, payloadHash: hash, fence: MeasurementWorkFenceSchema,
  commercialAuthority: MeasurementCommercialAuthoritySchema,
}).strict() }).strict();


// Purpose is a distinct owner intent; legacy work installs never imply a grant.
export const MeasurementClassificationPurposeSchema = z.object({
  kind: z.literal('watchlist_classification'), revision: generation.positive(),
  state: z.enum(['active', 'revoked']),
}).strict();
const classificationPurposeInstall = z.object({
  version: z.literal(1), authorityEventId: id, payloadHash: hash,
  expectedRevision: generation, fence: MeasurementWorkFenceSchema,
  purpose: MeasurementClassificationPurposeSchema,
}).strict();
export const MeasurementClassificationPurposeInstallSchema = classificationPurposeInstall.refine(value => value.expectedRevision < Number.MAX_SAFE_INTEGER && value.purpose.revision === value.expectedRevision + 1,
  'classification purpose revision must advance exactly once');
export const MeasurementClassificationPurposeAckSchema = z.object({ data: classificationPurposeInstall.omit({expectedRevision:true}) }).strict();
export const MeasurementClassificationPurposeTransitionSchema = z.object({
  commandId: id, action: z.enum(['grant', 'revoke']), expectedRevision: generation,
  fence: MeasurementWorkFenceSchema,
}).strict();
export const MeasurementClassificationPurposeAdminChangeSchema = MeasurementClassificationPurposeTransitionSchema.extend({reason:id}).strict();
export type MeasurementClassificationPurposeTransition = z.infer<typeof MeasurementClassificationPurposeTransitionSchema>;
export const MEASUREMENT_CLASSIFICATION_PURPOSE_COMMANDS = {
  install: 'analytics.measurement-classification-purpose.install.v1',
} as const;
export type MeasurementClassificationPurposeInstall = z.infer<typeof MeasurementClassificationPurposeInstallSchema>;
export type MeasurementClassificationPurposeAck = z.infer<typeof MeasurementClassificationPurposeAckSchema>;

export type MeasurementPlanControlFence = z.infer<typeof MeasurementPlanControlFenceSchema>;
export type MeasurementPlanControlInstall = z.infer<typeof MeasurementPlanControlInstallSchema>;
export type MeasurementPlanControlAck = z.infer<typeof MeasurementPlanControlAckSchema>;
export type MeasurementCommercialAuthority = z.infer<typeof MeasurementCommercialAuthoritySchema>;
export type MeasurementPlanWorkInstallV2 = z.infer<typeof MeasurementPlanWorkInstallV2Schema>;
export type MeasurementPlanWorkAckV2 = z.infer<typeof MeasurementPlanWorkAckV2Schema>;

export const MEASUREMENT_PLAN_COMMANDS = {
  readIntent: 'tenancy.measurement-ai-plan.read-intent.v1',
  withdraw: 'tenancy.measurement-ai-plan.withdraw.v1',
  releaseHold: 'tenancy.measurement-ai-plan.release-hold.v1',
  readAcceptance: 'device_identity.ai-plan.control.read-acceptance.v1',
  accept: 'device_identity.ai-plan.control.accept.v1',
  current: 'device_identity.ai-plan.control.current.v1',
  acknowledge: 'device_identity.ai-plan.control.acknowledge.v1',
  install: 'analytics.measurement-plan.fence.install.v1',
  installWork: 'analytics.measurement-work.fence.install.v2',
} as const;

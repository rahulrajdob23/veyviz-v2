import { z } from 'zod';
import { MeasurementWorkLifecycleAuthoritySchema } from './ai-measurement-work-v1';
import { MeasurementAIPlanCurrentProofSchema } from './measurement-ai-plan-v1';

const scopedActor = MeasurementWorkLifecycleAuthoritySchema.omit({ measurementEntitled: true })
  .extend({ version: z.literal(2) });
const active = (action: 'grant' | 'renew' | 'takeover') => scopedActor.extend({
  action: z.literal(action), measurementEntitled: z.literal(true),
  planDecision: MeasurementAIPlanCurrentProofSchema.options[0],
}).strict();
const withdraw = (action: 'revoke' | 'expire') => scopedActor.extend({ action: z.literal(action) }).strict();

// Revocation must remain possible when current AI eligibility is unavailable or has been withdrawn.
export const MeasurementWorkLifecycleAuthorityV2Schema = z.discriminatedUnion('action', [
  active('grant'), active('renew'), active('takeover'), withdraw('revoke'), withdraw('expire'),
]);
export type MeasurementWorkLifecycleAuthorityV2 = z.infer<typeof MeasurementWorkLifecycleAuthorityV2Schema>;

/** Internal Device Identity decision derived from current owner reads and a verified sender. */
export const MeasurementWorkReconciliationAuthorityV1Schema = z.object({
  version: z.literal(1),
  principalType: z.literal('device_identity_reconciler'),
  publisherId: MeasurementWorkLifecycleAuthoritySchema.shape.actorId,
  action: z.enum(['grant', 'renew', 'takeover']),
  calibrationVersion: z.number().int().positive().safe(),
  projectionSeq: z.number().int().positive().safe(),
  requiresCommissioningScope: z.literal(true).optional(),
}).strict();
export type MeasurementWorkReconciliationAuthorityV1 = z.infer<typeof MeasurementWorkReconciliationAuthorityV1Schema>;

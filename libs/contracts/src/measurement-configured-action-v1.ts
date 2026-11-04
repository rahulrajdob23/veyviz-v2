import { z } from 'zod';
import { RuleCheckpointV1Schema } from './rule-milestone-v1';
import { CanonicalRuleEffectV1Schema } from './canonical-rule-effect-v1';
import { MeasurementWorkFenceSchema } from './ai-measurement-work-v1';
import { MeasurementCommercialAuthoritySchema } from './measurement-plan-control-v1';

const ref = z.string().min(1).max(200).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value));
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const sequence = z.number().int().nonnegative().safe();
const ruleIdentity = z.object({ruleId:ref,ruleRevisionId:ref,ruleHash:z.string().regex(/^sha256:[0-9a-f]{64}$/)}).strict();
const obligationKey = (value: z.infer<typeof ruleIdentity>) => JSON.stringify([value.ruleId,value.ruleRevisionId,value.ruleHash]);

/** receiptHash = SHA-256 of measurementPayloadHash canonical JSON (sorted object keys, ordered arrays, undefined encoded as null), omitting receiptHash.
 * Each effectsHash is the native OriginalEffectsV1 bundleHash, in captured effect order.
 * actionId hashes the immutable frame, projection and complete authority identity.
 * This owner evaluation receipt is not a policy decision or notification cut. */
export const ConfiguredActionReceiptSchema = z.object({
  version:z.literal(1), actionId:ref, tenantId:ref, registryId:ref, sourceInstanceId:ref, frameEventId:ref,
  framePayloadHash:hash, projectionSeq:sequence.positive(), projectionHash:hash, calibrationVersion:sequence.positive(),
  assignment:MeasurementWorkFenceSchema,
  configuredAuthority:z.object({contractVersion:z.literal('analytics.configured-rule-evaluation.v1'),capabilityVersion:z.literal(1),authorityRef:ref,expiresAt:z.string().datetime({offset:true})}).strict(),
  commercialAuthority:MeasurementCommercialAuthoritySchema.optional(),
  bindings:z.array(z.object({measurementBindingId:ref,authorityEventId:ref,admitted:z.boolean(),status:z.enum(['current_applied','history_only','not_applied','not_in_frame']),reason:ref.optional(),workGeneration:sequence.optional()}).strict()).max(256),
  obligations:z.array(ruleIdentity).max(256),
  completions:z.array(ruleIdentity.extend({decisionId:ref,decisionHash:hash,result:z.enum(['true','false','unknown']),effectsHash:hash}).strict()).max(256),
  boundaryCompletions:z.array(ruleIdentity.extend({decisionId:ref,decisionHash:hash,effectsHash:hash}).strict()).max(256),
  effects:z.array(z.object({ruleId:ref,decisionId:ref,effectHash:hash,operation:z.enum(['open','observe','close'])}).strict()).max(768),
  policyEvaluation:z.literal('not_performed'),receiptHash:hash,
}).strict().superRefine((value,ctx)=>{
  const obligations=value.obligations.map(obligationKey), completions=value.completions.map(obligationKey);
  if(value.assignment.tenantId!==value.tenantId || value.assignment.registryId!==value.registryId || value.assignment.sourceInstanceId!==value.sourceInstanceId || value.assignment.state!=='active' || value.bindings.length!==value.assignment.measurementBindingIds.length || value.bindings.some(binding=>!value.assignment.measurementBindingIds.includes(binding.measurementBindingId) || (binding.admitted && binding.workGeneration!==value.assignment.workGeneration) || (binding.status==='not_in_frame' && binding.admitted)))
    ctx.addIssue({code:z.ZodIssueCode.custom,message:'configured action authority scope mismatch'});
  if(new Set(value.bindings.map(row=>row.measurementBindingId)).size!==value.bindings.length ||
     new Set(obligations).size!==obligations.length || new Set(completions).size!==completions.length ||
     obligations.length!==completions.length || obligations.some(key=>!completions.includes(key)) ||
     new Set([...value.completions,...value.boundaryCompletions].map(row=>row.decisionId)).size!==value.completions.length+value.boundaryCompletions.length ||
     value.boundaryCompletions.some(row=>!value.obligations.some(obligation=>obligation.ruleId===row.ruleId)) ||
     new Set(value.effects.map(row=>row.effectHash)).size!==value.effects.length ||
     value.effects.some(effect=>![...value.completions,...value.boundaryCompletions].some(row=>row.ruleId===effect.ruleId&&row.decisionId===effect.decisionId)))
    ctx.addIssue({code:z.ZodIssueCode.custom,message:'configured action membership is inconsistent'});
});
export type ConfiguredActionReceipt = z.infer<typeof ConfiguredActionReceiptSchema>;
export const CONFIGURED_ACTION_COMMAND = 'alerts.measurement.configured-action.accept.v1' as const;
export const ConfiguredActionCommandSchema = z.object({tenantId:ref,internalToken:z.string().min(1).max(4096),body:ConfiguredActionReceiptSchema}).strict()
  .refine(value=>value.tenantId===value.body.tenantId,'tenant mismatch');
export const ConfiguredActionAckSchema = z.object({data:z.object({version:z.literal(1),receiptId:ref,payloadHash:hash,status:z.enum(['accepted','duplicate'])}).strict()}).strict();

export const CONFIGURED_ACTION_READ_COMMAND = 'analytics.measurements.configured-action.read.v1' as const;
export const ConfiguredActionReadSchema = z.object({tenantId:ref,registryId:ref,actionId:ref,receiptHash:hash,internalToken:z.string().min(1).max(4096)}).strict();
export const ConfiguredActionReadResultSchema = z.object({data:ConfiguredActionReceiptSchema}).strict();

export const CONFIGURED_ACTION_EFFECT_READ_COMMAND = 'analytics.measurements.configured-action.effect.read.v1' as const;
export const ConfiguredActionEffectReadSchema = ConfiguredActionReadSchema.extend({effectHash:hash}).strict();
export const ConfiguredActionEffectReadResultSchema = z.object({data:z.object({effect:CanonicalRuleEffectV1Schema.omit({legacyPayload:true}).extend({legacyPayloadHash:hash}),sourceEventId:ref.optional()}).strict()}).strict();

/** Historical owner proof; current DID/config authority is checked separately by the consumer. */
export const CONFIGURED_ACTION_DECISION_READ_COMMAND = 'analytics.measurements.configured-action.decision.read.v1' as const;
export const ConfiguredActionDecisionReadSchema = ConfiguredActionReadSchema.extend({decisionId:ref}).strict();
export const ConfiguredActionDecisionReadResultSchema = z.object({data:z.object({decisionKind:z.enum(['current','boundary']),decisionId:ref,decisionHash:hash,
  sourceEventId:ref.optional(),checkpoint:RuleCheckpointV1Schema,sourceEvidence:z.literal('verified_retained')}).strict()}).strict()
  .refine(value=>value.data.checkpoint.checkpointId===value.data.decisionId&&value.data.checkpoint.payloadHash===value.data.decisionHash,'decision checkpoint mismatch');

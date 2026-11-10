import { z } from 'zod';
import { ref } from './response-policy-v1';

// These are hypothetical inputs, never owner evidence or operational facts.
const time = z.number().int().nonnegative().safe();
const sample = z.object({
  id: ref, selectorId: ref, registryId: ref, onsetMs: time.nullable(), kind: z.enum(['point', 'state']),
  stateThroughMs: time.optional(), correlationKey: ref.optional(),
}).strict().superRefine((value, ctx) => {
  if (value.stateThroughMs !== undefined && (value.kind !== 'state' || value.onsetMs === null || value.stateThroughMs < value.onsetMs))
    ctx.addIssue({ code: 'custom', message: 'invalid simulated state interval' });
});
const coverage = z.object({ selectorId: ref, registryId: ref, lowerMs: time, upperMs: time, correlationKey: ref.optional() }).strict()
  .refine(value => value.lowerMs <= value.upperMs, 'invalid simulated coverage interval');
const order = z.object({ beforeId: ref, afterId: ref }).strict().refine(value => value.beforeId !== value.afterId, 'invalid simulated ordering');
export const ResponsePolicySimulationV2Schema = z.object({
  version: z.literal('responsePolicySimulationV2'), samples: z.array(sample).max(64),
  coverage: z.array(coverage).max(64), ordering: z.array(order).max(64),
}).strict().superRefine((value, ctx) => {
  const ids = new Set(value.samples.map(item => item.id));
  if (ids.size !== value.samples.length || value.ordering.some(item => !ids.has(item.beforeId) || !ids.has(item.afterId)))
    ctx.addIssue({ code: 'custom', message: 'invalid simulated sample references' });
});
export type ResponsePolicySimulationV2 = z.infer<typeof ResponsePolicySimulationV2Schema>;

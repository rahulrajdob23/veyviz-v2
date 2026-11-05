import {z} from 'zod';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/u.test(value));
const hash=z.string().regex(/^[a-f0-9]{64}$/),positive=z.number().int().positive().safe();
/** Shared exact current-head identity; immutable cuts extend it without importing the operation union. */
export const RuleActionableHeadV1Schema=z.object({tenantId:ref,registryId:ref,ruleId:ref,episodeId:ref,
  streamGeneration:positive,decisionThrough:positive,checkpointId:ref,checkpointHash:hash}).strict();

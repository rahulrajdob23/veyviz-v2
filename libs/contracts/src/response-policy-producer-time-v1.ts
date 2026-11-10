import {z} from 'zod';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
const time=z.number().int().nonnegative().safe().max(8_640_000_000_000_000);
export const GENERIC_HTTP_TIME_CONTRACT='veyviz.generic-event-time.v1' as const;

// These are configured producer limits, separate from a customer's condition timing.
export const GenericHttpTimeAssumptionsSchema=z.object({version:z.literal(GENERIC_HTTP_TIME_CONTRACT),
  configId:ref,configRevision:ref,unit:z.literal('unix_epoch_milliseconds'),precisionMs:time.positive(),clockErrorMs:time,
  maxFutureSkewMs:time,maxAdmissionAgeMs:time}).strict();
export type GenericHttpTimeAssumptions=z.infer<typeof GenericHttpTimeAssumptionsSchema>;

export const POLICY_PRODUCER_TIME_COMMANDS={
  read:'alerts.response-policy.producer-time.read.v1',save:'alerts.response-policy.producer-time.save.v1',
} as const;
export const PolicyProducerTimeReadRequestSchema=z.object({registryId:ref,clientId:ref}).strict();
export const PolicyProducerTimeSaveRequestSchema=PolicyProducerTimeReadRequestSchema.extend({
  expectedRevision:z.number().int().nonnegative().safe(),enabled:z.boolean(),assumptions:GenericHttpTimeAssumptionsSchema,
}).strict();
export const PolicyProducerTimeProfileSchema=PolicyProducerTimeReadRequestSchema.extend({
  revision:z.number().int().positive().safe(),enabled:z.boolean(),assumptions:GenericHttpTimeAssumptionsSchema,
}).strict();
export const PolicyProducerTimeResultSchema=z.object({
  data:PolicyProducerTimeProfileSchema.nullable(),orderedRuntimeAvailable:z.boolean(),
}).strict();
export type PolicyProducerTimeProfile=z.infer<typeof PolicyProducerTimeProfileSchema>;
export type PolicyProducerTimeResult=z.infer<typeof PolicyProducerTimeResultSchema>;

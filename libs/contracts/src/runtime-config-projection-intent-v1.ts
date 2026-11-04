import {z} from 'zod';
const id=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
const positive=z.number().int().positive().safe(),hash=z.string().regex(/^[a-f0-9]{64}$/);
export const RuntimeConfigIntentSchema=z.object({version:z.literal(1),tenantId:id,registryId:id,projectionSeq:positive,calibrationVersion:positive,
  payloadHash:hash,state:z.enum(['enabled','disabled'])}).strict();
export const RuntimeConfigReadRequestSchema=RuntimeConfigIntentSchema.pick({tenantId:true,registryId:true,projectionSeq:true,payloadHash:true}).strict();
export const RuntimeConfigReadResponseSchema=z.object({data:z.object({intent:RuntimeConfigIntentSchema,phase:z.enum(['staged','committed'])}).strict().nullable()}).strict();
export const RuntimeConfigInstallSchema=z.object({intent:RuntimeConfigIntentSchema,phase:z.enum(['hold','final'])}).strict();
export const RuntimeConfigAckSchema=z.object({data:RuntimeConfigInstallSchema}).strict();
export const RUNTIME_CONFIG_COMMANDS={readIntent:'analytics.runtime-config.intent.read.v1',install:'alerts.runtime-config.fence.install.v1'} as const;
export type RuntimeConfigIntent=z.infer<typeof RuntimeConfigIntentSchema>;

import { z } from 'zod';
import { RecordingManualActorSchema } from './recording-deletion';

export const RECORDING_RETENTION_COMMAND = 'recordings.retention.configure' as const;
export const RecordingRetentionConfigureInputSchema = z.object({
  expectedRevision: z.number().int().safe().nonnegative(), enabled: z.boolean(),
  retentionMs: z.number().int().safe().positive().max(10 * 366 * 86400_000).optional(),
}).strict().refine(value => !value.enabled || value.retentionMs !== undefined, 'Enabled retention requires a duration');
export const RecordingRetentionConfigureRequestSchema = z.object({
  tenantId: z.string().trim().min(1).max(256), cameraId: z.string().trim().min(1).max(256),
  internalToken: z.string().min(1).max(8192), correlationId: z.string().max(256).optional(),
  actor: RecordingManualActorSchema, input: RecordingRetentionConfigureInputSchema,
}).strict();
export const RecordingRetentionConfigureResponseSchema = z.object({
  revision: z.number().int().safe().positive(), effectiveFrom: z.string().datetime(), enabled: z.boolean(),
  retentionMs: z.number().int().safe().positive().optional(), appliesTo: z.literal('future_captures'),
}).strict();
export type RecordingRetentionConfigureRequest = z.infer<typeof RecordingRetentionConfigureRequestSchema>;
export const RecordingRetentionCommandSchemas = {
  [RECORDING_RETENTION_COMMAND]: RecordingRetentionConfigureRequestSchema,
} as const;

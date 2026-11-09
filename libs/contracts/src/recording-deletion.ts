import { z } from 'zod';

export const RecordingManualActorSchema = z.object({
  principalId: z.string().trim().min(1).max(512),
  principalIds: z.array(z.string().trim().min(1).max(512)).max(64).optional(),
  sourceIp: z.string().trim().min(1).max(128).optional(),
  authorizedUntil: z.number().int().safe().positive(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  assertion: z.string().min(1).max(8192),
}).strict();
export type RecordingManualActor = z.infer<typeof RecordingManualActorSchema>;

export const RecordingDeletionReceiptSchema = z.object({
  deleted: z.boolean(),
  status: z.enum(['completed', 'pending', 'blocked']),
  operationId: z.string().min(1).max(128),
  reasonCode: z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/).optional(),
}).strict().refine(value => value.deleted === (value.status === 'completed'), 'Deletion success requires completed physical disposition');
export type RecordingDeletionReceipt = z.infer<typeof RecordingDeletionReceiptSchema>;

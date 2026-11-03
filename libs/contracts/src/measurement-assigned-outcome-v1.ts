import { z } from 'zod';
import { MeasurementWorkFenceSchema } from './ai-measurement-work-v1';

export const MeasurementAssignedScopeSchema = MeasurementWorkFenceSchema.pick({
  tenantId: true, registryId: true, assignmentId: true, workGeneration: true, publisherId: true,
}).strict();

export const MeasurementAssignedBindingOutcomeSchema = z.object({
  measurementBindingId: z.string().trim().min(1).max(200),
  status: z.enum(['current_applied', 'history_only', 'not_applied']),
  reason: z.string().min(1).max(100).optional(),
  workGeneration: z.number().int().positive().safe().optional(),
}).strict();

// Compose the canonical shared receipt schema before accepting this transport response.
export const MeasurementAssignedOutcomeBaseSchema = z.object({
  data: z.object({
    scope: MeasurementAssignedScopeSchema,
    receipt: z.unknown(),
    bindings: z.array(MeasurementAssignedBindingOutcomeSchema).max(128)
      .refine(bindings => new Set(bindings.map(value => value.measurementBindingId)).size === bindings.length,
        'a binding has one committed outcome'),
  }).strict(),
}).strict();

export type MeasurementAssignedBindingOutcome = z.infer<typeof MeasurementAssignedBindingOutcomeSchema>;

import { z } from 'zod';
import { IdSchema } from '../source/libs/shared/src/domain/ids';
const ForensicsCallbackResultSchema = z
  .object({
    id: z.string().min(1).optional(),
    externalId: z.string().min(1).optional(),
    personId: z.string().min(1),
    personName: z.string().min(1).optional(),
    confidence: z.number().min(0).max(1).optional(),
    capturedAt: z.string().min(1).optional(),
    cameraId: z.string().min(1).optional(),
    cameraName: z.string().min(1).optional(),
    zoneId: z.string().min(1).optional(),
    siteId: z.string().min(1).optional(),
    frameUrl: z.string().url().optional(),
    snippetUrl: z.string().url().optional(),
    description: z.string().min(1).optional(),
  })
  .passthrough();

export const ForensicsCallbackSchema = z
  .object({
    searchId: IdSchema,
    taskId: z.string().min(1).optional(),
    opId: z.string().min(1).optional(),
    job_id: z.string().min(1).optional(),
    status: z.enum(['queued', 'running', 'done', 'error']),
    results: z.array(ForensicsCallbackResultSchema).optional(),
    error: z.string().min(1).optional(),
    text: z.string().min(1).optional(),
  })
  .passthrough()
  .refine(
    (value) => Boolean(value.taskId || value.opId || value.job_id),
    'taskId, opId, or job_id is required',
  );

export type ForensicsCallbackInput = z.infer<typeof ForensicsCallbackSchema>;

import { z } from 'zod';
import {
  ForensicsSearchPersonSchema,
  ForensicsSearchSourceSchema,
} from '../services/forensics.types';

export type ForensicsDispatchRecordStatus =
  | 'pending'
  | 'processing'
  | 'retry'
  | 'accepted'
  | 'dead';

export const ForensicsDispatchRequestSchema = z
  .object({
    searchId: z.string().trim().min(1),
    taskId: z.string().trim().min(1),
    tenantId: z.string().trim().min(1),
    source: ForensicsSearchSourceSchema,
    person: ForensicsSearchPersonSchema,
    callbackUrl: z.string().trim().min(1),
    requestId: z.string().trim().min(1).optional(),
  })
  .passthrough();

export const ForensicsDispatchRecordSchema = z
  .object({
    id: z.string().trim().min(1),
    tenantId: z.string().trim().min(1),
    searchId: z.string().trim().min(1),
    taskId: z.string().trim().min(1),
    personId: z.string().trim().min(1),
    status: z.enum(['pending', 'processing', 'retry', 'accepted', 'dead']),
    attemptCount: z.number().int().nonnegative(),
    maxAttempts: z.number().int().positive(),
    createdAt: z.string().trim().min(1),
    updatedAt: z.string().trim().min(1),
    request: ForensicsDispatchRequestSchema,
    nextAttemptAt: z.number().nonnegative(),
    leaseUntil: z.number().nonnegative().optional(),
    lastAttemptAt: z.string().trim().min(1).optional(),
    acceptedAt: z.string().trim().min(1).optional(),
    completedAt: z.string().trim().min(1).optional(),
    externalJobId: z.string().trim().min(1).optional(),
    lastError: z.string().trim().min(1).optional(),
  })
  .passthrough();

export type ForensicsDispatchRequest = z.infer<
  typeof ForensicsDispatchRequestSchema
>;
export type ForensicsDispatchRecord = z.infer<
  typeof ForensicsDispatchRecordSchema
>;

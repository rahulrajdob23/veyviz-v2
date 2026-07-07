import { z } from 'zod';

export const contractErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'VALIDATION_FAILED',
  'TIMEOUT',
  'CIRCUIT_OPEN',
  'UPSTREAM_UNAVAILABLE',
  'INTERNAL_ERROR'
]);

export const contractErrorSchema = z.object({
  code: contractErrorCodeSchema,
  message: z.string().min(1),
  statusCode: z.number().int().min(100).max(599),
  retryable: z.boolean().default(false),
  correlationId: z.string().optional(),
  details: z.record(z.unknown()).optional()
});

export type ContractErrorCode = z.infer<typeof contractErrorCodeSchema>;
export type ContractError = z.infer<typeof contractErrorSchema>;

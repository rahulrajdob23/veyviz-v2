import { z } from 'zod';
import { requestPrincipalSchema, tenantIdSchema } from './tenant-context';

export const correlationIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .optional();

export const internalRpcEnvelopeSchema = z
  .object({
    tenantId: tenantIdSchema,
    internalToken: z.string().min(1).optional(),
    correlationId: correlationIdSchema,
    causationId: z.string().trim().min(1).max(200).optional(),
    idempotencyKey: z.string().trim().min(1).max(240).optional(),
    principal: requestPrincipalSchema.optional()
  })
  .passthrough();

export type InternalRpcEnvelope = z.infer<typeof internalRpcEnvelopeSchema>;

export function parseInternalRpcEnvelope(value: unknown): InternalRpcEnvelope {
  return internalRpcEnvelopeSchema.parse(value);
}

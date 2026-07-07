import { z } from 'zod';

export const tenantIdSchema = z
  .string()
  .trim()
  .min(1, 'tenantId is required')
  .max(160, 'tenantId is unexpectedly long');

export const serviceClientIdSchema = z
  .string()
  .trim()
  .min(1, 'serviceClientId is required')
  .max(200, 'serviceClientId is unexpectedly long');

export const connectorDeviceIdSchema = z
  .string()
  .trim()
  .min(1, 'connectorDeviceId is required')
  .max(200, 'connectorDeviceId is unexpectedly long');

export const cellIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .optional();

export const requestPrincipalSchema = z
  .object({
    tenantId: tenantIdSchema,
    realm: z.string().trim().min(1).max(160).optional(),
    cellId: cellIdSchema,
    serviceClientId: serviceClientIdSchema.optional(),
    connectorDeviceId: connectorDeviceIdSchema.optional(),
    userId: z.string().trim().min(1).max(200).optional(),
    sourceIp: z.string().trim().min(1).max(120).optional()
  })
  .passthrough();

export type TenantId = z.infer<typeof tenantIdSchema>;
export type ServiceClientId = z.infer<typeof serviceClientIdSchema>;
export type ConnectorDeviceId = z.infer<typeof connectorDeviceIdSchema>;
export type RequestPrincipal = z.infer<typeof requestPrincipalSchema>;

export function requireTenantId(value: unknown): TenantId {
  return tenantIdSchema.parse(value);
}

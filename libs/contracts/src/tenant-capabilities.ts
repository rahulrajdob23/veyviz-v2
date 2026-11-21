import { z } from 'zod';
import { PLATFORM_TENANT_ID } from './tenancy-commands';

export const TENANT_CAPABILITIES_INTERNAL_COMMANDS = {
  current: 'tenancy.tenant.capabilities.current',
} as const;
const realm = z.string().min(1).max(128).regex(/^[A-Za-z0-9._-]+$/);
export const tenantCapabilitiesRequestSchema = z.object({
  tenantId: z.literal(PLATFORM_TENANT_ID),
  realm,
});
export const tenantCapabilitiesResultSchema = z.object({
  realm,
  moduleRevision: z.number().int().nonnegative(),
  capabilities: z.array(z.string().min(1)).max(100),
}).strict();
export type TenantCapabilitiesResult = z.infer<typeof tenantCapabilitiesResultSchema>;

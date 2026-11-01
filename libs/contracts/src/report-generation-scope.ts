import { z } from 'zod';

// Internal owner authority, stamped after public DTO validation by the authenticated Gateway.
export const reportGenerationScopeSchema = z.object({
  tenantId: z.string().trim().min(1).max(256),
  principalId: z.string().trim().min(1).max(256),
  allowedCameraIds: z.array(z.string().trim().min(1).max(256)).max(10000)
    .refine(ids => new Set(ids).size === ids.length),
  tenantWideAuthority: z.boolean(),
}).strict();
export type ReportGenerationScope = z.infer<typeof reportGenerationScopeSchema>;

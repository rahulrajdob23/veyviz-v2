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

const reportTimezone = z.string().trim().min(1).max(120).refine(value => {
  try {new Intl.DateTimeFormat('en', {timeZone:value}); return true;} catch {return false;}
}, 'A valid IANA timezone is required');
export const reportGenerationQueueSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(200),
  site: z.string().trim().min(1).max(200),
  from: z.string().datetime(), to: z.string().datetime(), timezone: reportTimezone,
  targetRevision: z.number().int().nonnegative().safe(),
}).strict().refine(value => Date.parse(value.from) < Date.parse(value.to) &&
  Date.parse(value.to)-Date.parse(value.from) <= 366*24*60*60*1000, 'Report window must increase and be bounded');
export const reportGenerationQuerySchema = z.discriminatedUnion('operation', [
  z.object({operation:z.literal('queue'), input:reportGenerationQueueSchema}).strict(),
  z.object({operation:z.literal('read'), reportRunId:z.string().trim().min(1).max(200)}).strict(),
]);
export type ReportGenerationQuery = z.infer<typeof reportGenerationQuerySchema>;

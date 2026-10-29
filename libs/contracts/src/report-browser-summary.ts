import { z } from 'zod';
import { reportArtifactIdSchema } from './report-artifact-access';

export const reportBrowserSummaryRequestSchema = z.discriminatedUnion('phase', [
  z.object({ phase: z.literal('prepare') }).strict(),
  z.object({
    phase: z.literal('commit'),
    reportRunId: reportArtifactIdSchema,
    factIds: z.array(z.string().min(1).max(128)).max(64),
  }).strict(),
]);

export type ReportBrowserSummaryRequest = z.infer<typeof reportBrowserSummaryRequestSchema>;

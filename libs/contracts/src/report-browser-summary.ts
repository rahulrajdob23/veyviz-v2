import { z } from 'zod';
import { reportArtifactIdSchema } from './report-artifact-access';

const modelId = z.enum(['lfm3', 'qwen3.5-2b']);
const factIds = z.array(z.string().min(1).max(128)).min(1).max(16)
  .refine(ids => new Set(ids).size === ids.length, 'Fact IDs must be distinct');
const processedFactIds = z.array(z.string().min(1).max(128)).min(1).max(2048)
  .refine(ids => new Set(ids).size === ids.length, 'Processed fact IDs must be distinct');
const snapshotHash = z.string().regex(/^[a-f0-9]{64}$/);

export const reportBrowserSummaryRequestSchema = z.discriminatedUnion('phase', [
  z.object({ phase: z.literal('prepare') }).strict(),
  z.object({
    phase: z.literal('commit'),
    reportRunId: reportArtifactIdSchema,
    factIds: z.array(z.string().min(1).max(128)).max(64),
    modelId: modelId.optional(),
    processedFactIds: processedFactIds.optional(),
    snapshotHash: snapshotHash.optional(),
  }).strict(),
  z.object({
    phase: z.literal('compare'),
    reportRunId: reportArtifactIdSchema,
    factIds,
    modelId,
    processedFactIds,
    snapshotHash,
  }).strict(),
]);

export type ReportBrowserSummaryRequest = z.infer<typeof reportBrowserSummaryRequestSchema>;

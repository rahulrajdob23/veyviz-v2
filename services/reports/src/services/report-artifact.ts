import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { ReportRunEntity } from '../models/report-run.model';

export const reportArtifactSchema = z.object({
  bucket:z.string().min(1),objectKey:z.string().min(1),generation:z.string().min(1),
  sha256:z.string().regex(/^[a-f0-9]{64}$/),sizeBytes:z.number().int().positive().safe(),
  contentType:z.literal('application/pdf'),filename:z.string().min(1),createdAt:z.string().datetime(),
  reportBinding:z.string().regex(/^[a-f0-9]{64}$/),rendererVersion:z.string().min(1).max(100),
}).strict();
export type ReportArtifact = z.infer<typeof reportArtifactSchema>;
export const REPORT_ARTIFACT_RENDERER_VERSION = 'enterprise-pdf-v2-labels';
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export function reportArtifactBinding(row: ReportRunEntity, rendererVersion: string) {
  if (row.summary === undefined) throw new Error('Artifact requires the saved winning summary');
  return createHash('sha256').update(canonical({tenantId:row.tenantId,reportRunId:row.reportRunId,
    scope:row.scope,template:row.snapshot.template,summary:row.summary,
    summaryValidation:row.snapshot.summaryValidation ?? 'legacy-unchecked',rendererVersion})).digest('hex');
}
export function reportArtifactObjectKey(tenantId: string, reportRunId: string) {
  const tenant = createHash('sha256').update(tenantId).digest('hex');
  const run = createHash('sha256').update(reportRunId).digest('hex');
  return `reports/${tenant}/${run}.pdf`;
}

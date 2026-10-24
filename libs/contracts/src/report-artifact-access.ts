import { z } from 'zod';

export const REPORT_ARTIFACT_COMMANDS = {
  read: 'reports.artifact.read',
  history: 'reports.artifact.history',
} as const;
export const MAX_REPORT_ARTIFACT_BYTES = 32 * 1024 * 1024;
const id = z.string().min(1).max(256).regex(/^[^\s/\\\u0000-\u001f\u007f]+$/);
export const reportArtifactIdSchema = id;
const cameraIds = z.array(id).max(500);
export const reportArtifactAccessScopeSchema = z.object({
  basis: z.literal('topology_owner_v1'), tenantId: id, siteId: id,
  cameraIds: cameraIds.min(1).refine(values => new Set(values).size === values.length),
}).strict().refine(scope => scope.siteId !== 'all');
// Aggregate authority is read-only; delivery keeps its single-site contract.
export const reportArtifactReadAccessScopeSchema = z.union([
  reportArtifactAccessScopeSchema,
  z.object({
    basis: z.literal('topology_tenant_owner_v1'), tenantId: id, siteId: z.literal('all'),
    siteIds: z.array(id.refine(value => value !== 'all')).min(1).max(10000)
      .refine(values => new Set(values).size === values.length),
    cameraIds: cameraIds.min(1).refine(values => new Set(values).size === values.length),
  }).strict(),
]);
const request = { tenantId: id, allowedCameraIds: z.array(id).max(10000).refine(values => new Set(values).size === values.length), internalToken: z.string().min(1).optional() };
export const reportArtifactReadRequestSchema = z.object({
  ...request, reportRunId: id, includeBytes: z.boolean(),
}).strict();
export const reportArtifactHistoryQuerySchema = z.object({ site: id.optional() }).strict();
export const reportArtifactHistoryRequestSchema = z.object({ ...request, site: id.optional() }).strict();
export const reportArtifactMetadataSchema = z.object({
  reportId: id,
  filename: z.string().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$/),
  contentType: z.literal('application/pdf'),
  version: z.string().regex(/^[a-f0-9]{64}$/),
  sizeBytes: z.number().int().positive().max(MAX_REPORT_ARTIFACT_BYTES),
  generatedAt: z.string().datetime(),
  siteId: id.optional(),
  siteName: z.string().min(1).max(256).optional(),
}).strict();
export const reportArtifactReadResponseSchema = reportArtifactMetadataSchema.extend({
  bytesBase64: z.string().min(1).max(Math.ceil(MAX_REPORT_ARTIFACT_BYTES / 3) * 4)
    .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/).optional(),
}).strict();
export const reportArtifactHistoryResponseSchema = z.object({
  data: z.array(reportArtifactMetadataSchema).max(50),
}).strict();
export type ReportArtifactMetadata = z.infer<typeof reportArtifactMetadataSchema>;

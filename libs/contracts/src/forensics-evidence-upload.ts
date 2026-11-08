import { z } from 'zod';

const segment = z.string().min(1).max(180).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
export const ForensicsStoredEvidenceObjectSchema = z.object({
  provider: z.enum(['gcs', 's3', 'b2', 'nas', 'ssd']), bindingId: segment, bindingRevision: segment,
  tenantId: segment, cameraId: segment, owner: z.literal('forensics'), objectKey: z.string().min(1).max(4000),
  version: z.string().min(1).max(2048).optional(),
}).strict();
export const ForensicsEvidenceUploadRequestSchema = z.object({
  searchId: segment,
  taskId: segment,
  resultId: segment,
  requestId: segment,
  kind: z.enum(['frame', 'snippet']),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'video/mp4']),
  byteLength: z.number().int().positive().max(100 * 1024 * 1024),
  md5: z.string().regex(/^[A-Za-z0-9+/]{22}==$/),
}).strict().superRefine((value, ctx) => {
  if ((value.kind === 'snippet') !== (value.contentType === 'video/mp4'))
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'kind and contentType do not match' });
  if (value.kind === 'frame' && value.byteLength > 25 * 1024 * 1024)
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'frame exceeds 25 MiB' });
});
export const ForensicsEvidenceUploadLookupSchema = z.object({
  searchId: segment, taskId: segment, requestId: segment,
}).strict();
export const ForensicsEvidenceObjectMetadataSchema = z.object({
  byteLength: z.number().int().positive(), contentType: z.string().min(1),
  md5: z.string().min(1), generation: z.string().regex(/^\d+$/).optional(), objectVersion: z.string().min(1).max(2048).optional(),
  timeCreated: z.string().datetime({ offset: true }),
  temporaryHold: z.boolean().optional(), eventBasedHold: z.boolean().optional(),
}).strict().refine(value => Boolean(value.generation || value.objectVersion), 'native object version required');
export const ForensicsEvidenceUploadGrantSchema = z.object({
  request: ForensicsEvidenceUploadRequestSchema,
  tenantId: segment, serviceClientId: z.string().min(1).max(200),
  bucket: z.string().min(3), objectKey: z.string().min(1), locator: z.string().url(),
  retentionPolicyRef: z.string().min(1).max(500),
  retentionDays: z.number().int().positive().max(36500),
  uploadedAt: z.string().datetime({ offset: true }).optional(),
  temporaryHold: z.boolean().optional(), eventBasedHold: z.boolean().optional(),
  expiresAt: z.number().int().positive(),
  completedAt: z.number().int().positive().optional(),
  generation: z.string().regex(/^\d+$/).optional(),
  objectVersion: z.string().min(1).max(2048).optional(),
  storedObject: ForensicsStoredEvidenceObjectSchema.optional(),
}).strict();
export type ForensicsEvidenceUploadRequest = z.infer<typeof ForensicsEvidenceUploadRequestSchema>;
export type ForensicsEvidenceUploadLookup = z.infer<typeof ForensicsEvidenceUploadLookupSchema>;
export type ForensicsEvidenceUploadGrant = z.infer<typeof ForensicsEvidenceUploadGrantSchema>;
export type ForensicsEvidenceObjectMetadata = z.infer<typeof ForensicsEvidenceObjectMetadataSchema>;

/** Operator-pinned receipt of the existing tenant policy; no duration is inferred from its name. */
export const ForensicsEvidencePolicyBindingsSchema = z.record(segment, z.object({
  bucket: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,221}[a-z0-9]$/),
  policyId: z.string().min(1).max(200),
  retentionDays: z.number().int().positive().max(36500),
  bindingRef: z.string().min(1).max(500),
  storageBinding: z.object({ provider: z.enum(['gcs', 's3', 'b2', 'nas', 'ssd']), id: segment, revision: segment }).strict().optional(),
}).strict());

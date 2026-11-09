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
  md5: z.string().regex(/^[A-Za-z0-9+/]{21}[AQgw]==$/),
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
const nativeHash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
export const ForensicsNativeUploadSessionSchema = z.object({
  version: z.literal(1), protocol: z.enum(['gcs-resumable-v1', 's3-multipart-single-v1']),
  bindingHash: nativeHash, sessionHash: nativeHash, targetHash: nativeHash, nonce: z.string().uuid(),
  uploadId: z.string().min(1).max(2048).optional(),
}).strict().refine(value => value.protocol === 's3-multipart-single-v1' ? Boolean(value.uploadId) : value.uploadId === undefined, 'GCS bearer URI must not be retained');
export const ForensicsNativeUploadCompletionSchema = z.object({
  nativeWriteSettled: z.literal(true), protocol: z.enum(['gcs-resumable-v1', 's3-multipart-single-v1']),
  bindingHash: nativeHash, sessionHash: nativeHash, sizeBytes: z.number().int().positive().max(104857600),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'video/mp4']),
  md5Base64: z.string().regex(/^[A-Za-z0-9+/]{21}[AQgw]==$/), version: z.string().min(1).max(2048),
  timeCreated: z.string().datetime({ offset: true }),
}).strict();
export const ForensicsNativeUploadAbortSchema = z.object({
  nativeWriteSettled: z.literal(true), protocol: z.enum(['gcs-resumable-v1', 's3-multipart-single-v1']),
  bindingHash: nativeHash, sessionHash: nativeHash, outcome: z.enum(['aborted', 'completed']),
  completion: ForensicsNativeUploadCompletionSchema.optional(),
}).strict().refine(value => (value.outcome === 'completed') === (value.completion !== undefined), 'terminal outcome required');
export const ForensicsNativeInitializationSchema = z.object({
  attemptId: z.string().uuid(), bindingHash: nativeHash, startedAt: z.number().int().positive(),
  state: z.enum(['reserved', 'issued', 'completing', 'aborting', 'completed', 'aborted']),
  operationId: z.string().uuid().optional(),
}).strict();
export type ForensicsNativeUploadSession = z.infer<typeof ForensicsNativeUploadSessionSchema>;
export type ForensicsNativeUploadCompletion = z.infer<typeof ForensicsNativeUploadCompletionSchema>;
export type ForensicsNativeUploadAbort = z.infer<typeof ForensicsNativeUploadAbortSchema>;
export const ForensicsEvidenceUploadGrantSchema = z.object({
  cameraId: segment.optional(),
  nativeInit: ForensicsNativeInitializationSchema.optional(),
  nativeSession: ForensicsNativeUploadSessionSchema.optional(),
  nativeCompletion: ForensicsNativeUploadCompletionSchema.optional(),
  nativeAbort: ForensicsNativeUploadAbortSchema.optional(),
  nativeDisposition: z.object({ purgeId: z.string().min(1).max(128), state: z.enum(['pending', 'removed', 'missing']),
    operationId: z.string().uuid(), confirmedAt: z.number().int().positive().optional(), version: z.string().min(1).max(2048).optional() }).strict().optional(),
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

export const ForensicsEvidenceNativeInitializeSchema = z.object({ lookup: ForensicsEvidenceUploadLookupSchema, attemptId: z.string().uuid() }).strict();
export const ForensicsEvidenceNativeIssuedSchema = ForensicsEvidenceNativeInitializeSchema.extend({ session: ForensicsNativeUploadSessionSchema });
export const ForensicsEvidenceNativeBeginCompleteSchema = z.object({ lookup: ForensicsEvidenceUploadLookupSchema, operationId: z.string().uuid() }).strict();
export const ForensicsEvidenceNativeReceiptSchema = ForensicsEvidenceNativeBeginCompleteSchema.extend({ receipt: ForensicsNativeUploadCompletionSchema });

export const ForensicsNativeDisposeRequestSchema = z.object({
  tenantId: segment, purgeId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/),
  grant: ForensicsEvidenceUploadGrantSchema, action: z.enum(['abort', 'reconcile', 'delete']),
}).strict().refine(value => value.tenantId === value.grant.tenantId, 'purge tenant must match grant');
export const ForensicsNativeDisposeResponseSchema = z.object({
  action: z.enum(['aborted', 'settled', 'removed', 'missing']),
  nativeCompletion: ForensicsNativeUploadCompletionSchema.optional(), nativeAbort: ForensicsNativeUploadAbortSchema.optional(),
}).strict().refine(value => value.action === 'settled' ? value.nativeCompletion !== undefined && value.nativeAbort === undefined :
  value.action === 'aborted' ? value.nativeAbort?.outcome === 'aborted' && value.nativeCompletion === undefined :
  value.nativeCompletion === undefined && value.nativeAbort === undefined, 'native disposal outcome must be explicit');

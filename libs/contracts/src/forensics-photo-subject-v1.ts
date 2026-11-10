import { z } from 'zod';
import { ForensicsNativeUploadAbortSchema, ForensicsNativeUploadCompletionSchema, ForensicsNativeUploadSessionSchema } from './forensics-evidence-upload';

const ref = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/);
const policyRef = z.string().trim().min(1).max(500);
const actorRef = z.string().trim().min(1).max(256);
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const content = z.object({ contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  byteLength: z.number().int().positive().max(25 * 1024 * 1024), md5: z.string().regex(/^[A-Za-z0-9+/]{21}[AQgw]==$/) }).strict();
export const PhotoSubjectAuthoritySchema = z.object({ tenantId: ref, actorId: actorRef, recordingId: ref, cameraId: ref,
  purpose: z.literal('recording_photo_search'), policyRevision: policyRef, authorizationRef: policyRef,
  authorizationRevision: policyRef, authorizationValidUntil: z.number().int().positive().safe(),
  authorizationMethod: z.enum(['operator_declared', 'externally_verified']), authorizationAt: z.number().int().positive().safe(), retentionPolicyRef: policyRef,
  retentionDays: z.number().int().positive().max(36500), retentionUntil: z.number().int().positive().safe(),
  uploadExpiresAt: z.number().int().positive().safe(), storageBindingId: ref, storageBindingRevision: ref,
  bucket: z.string().min(3).max(222), objectKey: z.string().min(1).max(4000) }).strict();
export const PhotoSubjectRequestSchema = z.object({ subjectRef: ref, requestId: ref, tenantId: ref, actorId: actorRef,
  recordingId: ref, cameraId: ref, createdAt: z.number().int().positive().safe(), authorizationDeclared: z.boolean(), content }).strict();
export const PhotoSubjectDispositionSchema = z.object({ bindingHash: hash, nativeWriteSettled: z.literal(true), objectAbsent: z.literal(true),
  version: z.string().min(1).max(2048).optional(), attemptId: z.string().uuid().optional(),
  operationId: z.string().uuid().optional(), sessionHash: hash.optional() }).strict();
export const PhotoSubjectRecordBaseSchema = z.object({ request: PhotoSubjectRequestSchema, authority: PhotoSubjectAuthoritySchema,
  bindingHash: hash, state: z.enum(['reserved', 'initializing', 'issued', 'completing', 'ready', 'reconciling', 'revoked']),
  attemptId: z.string().uuid().optional(), operationId: z.string().uuid().optional(),
  session: ForensicsNativeUploadSessionSchema.optional(), receipt: ForensicsNativeUploadCompletionSchema.optional(),
  verifiedSha256: hash.optional(), disposition: PhotoSubjectDispositionSchema.optional(),
  reconciliationKind: z.enum(['initialization', 'abort', 'completion', 'delete']).optional(),
  abortReceipt: ForensicsNativeUploadAbortSchema.optional() }).strict();
export type PhotoSubjectAuthority = z.infer<typeof PhotoSubjectAuthoritySchema>;
export type PhotoSubjectRequest = z.infer<typeof PhotoSubjectRequestSchema>;
// Internal owner-to-Gateway read authorization; never returned to the worker.
export const PhotoSubjectFetchGrantSchema = z.object({ tenantId: ref, cameraId: ref, subjectRef: ref,
  storageBindingId: ref, storageBindingRevision: ref, bucket: z.string().min(3).max(222),
  objectKey: z.string().min(1).max(4000), version: z.string().min(1).max(2048), sha256: hash,
  contentType: content.shape.contentType, byteLength: content.shape.byteLength,
  leaseUntil: z.string().datetime({ offset: true }) }).strict();
export const PhotoSubjectPurgeDisposeRequestSchema = z.object({ tenantId: ref,
  purgeId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/),
  subject: PhotoSubjectRecordBaseSchema, action: z.enum(['abort', 'reconcile', 'delete']) }).strict();

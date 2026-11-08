import { z } from 'zod';

const id = z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/);
const reference = z.object({ id, name: z.string().min(1).max(500).optional() }).strict();
const nativeHash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
export const RecordingNativeUploadSessionSchema = z.object({
  version: z.literal(1), protocol: z.enum(['gcs-resumable-v1', 's3-multipart-single-v1']),
  bindingHash: nativeHash, sessionHash: nativeHash, targetHash: nativeHash, nonce: z.string().uuid(),
  uploadId: z.string().min(1).max(2048).optional(),
}).strict().refine(value => value.protocol === 's3-multipart-single-v1' ? Boolean(value.uploadId) : value.uploadId === undefined,
  'only S3 sessions retain their private native upload ID');
export const RecordingNativeUploadCompletionSchema = z.object({
  nativeWriteSettled: z.literal(true), protocol: z.enum(['gcs-resumable-v1', 's3-multipart-single-v1']), bindingHash: nativeHash, sessionHash: nativeHash,
  sizeBytes: z.number().int().positive().max(536_870_912), contentType: z.literal('video/mp4'),
  md5Base64: z.string().regex(/^[A-Za-z0-9+/]{21}[AQgw]==$/), version: z.string().min(1).max(2048), timeCreated: z.string().datetime(),
}).strict();
export type RecordingNativeUploadSession = z.infer<typeof RecordingNativeUploadSessionSchema>;
export type RecordingNativeUploadCompletion = z.infer<typeof RecordingNativeUploadCompletionSchema>;
export const RecordingNativeUploadAbortSchema = z.object({
  nativeWriteSettled: z.literal(true), protocol: z.enum(['gcs-resumable-v1', 's3-multipart-single-v1']), bindingHash: nativeHash, sessionHash: nativeHash,
  outcome: z.enum(['aborted', 'completed']), completion: RecordingNativeUploadCompletionSchema.optional(),
}).strict().refine(value => value.outcome === 'completed' ? value.completion !== undefined : value.completion === undefined, 'terminal abort outcome must be explicit');
export type RecordingNativeUploadAbort = z.infer<typeof RecordingNativeUploadAbortSchema>;
export const RecordingUploadRequestSchema = z.object({
  recordingId: id, camera: reference, floor: reference.optional(),
  contentType: z.literal('video/mp4').default('video/mp4'),
  fileName: z.string().trim().min(1).max(180).optional(),
  ttlSeconds: z.number().int().min(60).max(900).optional(),
  sizeBytes: z.number().int().positive().max(536_870_912).optional(),
  md5Base64: z.string().regex(/^[A-Za-z0-9+/]{21}[AQgw]==$/).optional(),
}).strict().refine(value => (value.sizeBytes === undefined) === (value.md5Base64 === undefined), 'sizeBytes and md5Base64 must be supplied together');
export const RecordingUploadMediaSchema = z.object({
  uploadGrantId: z.string().uuid(), durationSeconds: z.number().nonnegative().max(86_400).optional(),
  bucket: z.string().min(3).max(222).optional(), objectKey: z.string().min(1).max(2048).optional(),
  publicUrl: z.string().url().optional(), sizeBytes: z.number().int().positive().max(536_870_912).optional(),
}).strict().refine(value => (value.bucket === undefined) === (value.objectKey === undefined), 'legacy object tuple must be complete');
export const RecordingLegacyUploadMediaSchema = z.object({
  bucket: z.string().min(3).max(222), objectKey: z.string().min(1).max(2048),
  publicUrl: z.string().url().optional(), sizeBytes: z.number().int().positive().max(536_870_912).optional(),
  durationSeconds: z.number().nonnegative().max(86_400).optional(),
}).strict();
export const RecordingIngestUploadMediaSchema = z.union([RecordingUploadMediaSchema, RecordingLegacyUploadMediaSchema]);
export const RecordingUploadGrantReplySchema = z.object({
  uploadGrantId: z.string().uuid(), uploadUrl: z.string().url(), method: z.literal('PUT'),
  expiresAt: z.number().int().positive(), expiresInSeconds: z.number().int().positive(),
  headers: z.record(z.string()), recordingMedia: RecordingUploadMediaSchema,
  bucket: z.string().optional(), objectKey: z.string().optional(),
}).strict();
export type RecordingUploadRequest = z.infer<typeof RecordingUploadRequestSchema>;
export type RecordingUploadMedia = z.infer<typeof RecordingUploadMediaSchema>;
export type RecordingUploadGrantReply = z.infer<typeof RecordingUploadGrantReplySchema>;

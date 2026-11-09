import { RecordingUploadRequestSchema } from './recording-upload-grant';
import { z } from 'zod';

const objectKeySegmentSchema = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9_.:-]+$/);

const uploadBaseSchema = z.object({
  fileName: z.string().trim().min(1).max(180).optional(),
  ttlSeconds: z.number().int().min(60).max(900).optional(),
});

export const alertMediaUploadRequestSchema = uploadBaseSchema.extend({
  alertId: objectKeySegmentSchema,
  camera: z.object({ id: objectKeySegmentSchema, name: z.string().min(1).max(500).optional() }).strict().optional(),
  sizeBytes: z.number().int().positive().max(536_870_912).optional(),
  md5Base64: z.string().regex(/^[A-Za-z0-9+/]{21}[AQgw]==$/).optional(),
  kind: z.enum(['snapshot', 'alertRecording']).default('snapshot'),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'video/mp4']),
}).strict()
  .refine(value => (value.sizeBytes === undefined) === (value.md5Base64 === undefined), 'sizeBytes and md5Base64 must be supplied together')
  .refine(value => value.kind === 'alertRecording' ? value.contentType === 'video/mp4' : value.contentType !== 'video/mp4', 'media MIME must match capture purpose');

export const recordingMediaUploadRequestSchema = RecordingUploadRequestSchema;

export type AlertMediaUploadRequest = z.infer<typeof alertMediaUploadRequestSchema>;
export type RecordingMediaUploadRequest = z.infer<typeof recordingMediaUploadRequestSchema>;

export type MediaUploadDecision = {
  bucket?: string;
  objectKey?: string;
  uploadGrantId?: string;
  uploadUrl: string;
  method: 'PUT';
  expiresAt: number;
  expiresInSeconds: number;
  headers: Record<string, string>;
};

import { z } from 'zod';

const objectKeySegmentSchema = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9_.:-]+$/);

const requiredReferenceSchema = z.object({
  id: z.string().trim().min(1).max(160),
  name: z.string().trim().min(1).max(500).optional(),
});

const uploadBaseSchema = z.object({
  fileName: z.string().trim().min(1).max(180).optional(),
  ttlSeconds: z.number().int().min(60).max(900).optional(),
});

export const alertMediaUploadRequestSchema = uploadBaseSchema.extend({
  alertId: objectKeySegmentSchema,
  kind: z.enum(['snapshot', 'alertRecording']).default('snapshot'),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'video/mp4']),
});

export const recordingMediaUploadRequestSchema = uploadBaseSchema.extend({
  recordingId: objectKeySegmentSchema,
  camera: requiredReferenceSchema.optional(),
  floor: requiredReferenceSchema.optional(),
  contentType: z.literal('video/mp4').default('video/mp4'),
});

export type AlertMediaUploadRequest = z.infer<typeof alertMediaUploadRequestSchema>;
export type RecordingMediaUploadRequest = z.infer<typeof recordingMediaUploadRequestSchema>;

export type MediaUploadDecision = {
  bucket: string;
  objectKey: string;
  uploadUrl: string;
  method: 'PUT';
  expiresAt: number;
  expiresInSeconds: number;
  headers: { 'Content-Type': string };
};

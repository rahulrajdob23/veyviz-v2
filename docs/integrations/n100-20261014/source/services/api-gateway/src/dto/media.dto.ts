import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const NamedReferenceSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
});

const RequiredReferenceSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
});

const MediaObjectSchema = z.object({
  bucket: z.string().min(1),
  objectKey: z.string().min(1),
  publicUrl: z.string().url().optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  durationSeconds: z.number().nonnegative().optional(),
});

const ExternalAlertIdSchema = z
  .string()
  .trim()
  .min(1, 'Alert id is required')
  .max(160, 'Alert id must be 160 characters or fewer')
  .regex(
    /^[A-Za-z0-9_.:-]+$/,
    'Alert id may only contain letters, numbers, _, ., :, or -',
  );

const ExternalRecordingIdSchema = z
  .string()
  .trim()
  .min(1, 'Recording id is required')
  .max(160, 'Recording id must be 160 characters or fewer')
  .regex(
    /^[A-Za-z0-9_.:-]+$/,
    'Recording id may only contain letters, numbers, _, ., :, or -',
  );

export const RecordingIngestSchema = z.object({
  recordingId: z.string().min(1),
  camera: RequiredReferenceSchema,
  site: RequiredReferenceSchema.optional(),
  floor: RequiredReferenceSchema,
  zone: RequiredReferenceSchema,
  time: z.object({
    start: z.number().int(),
    end: z.number().int(),
  }),
  media: MediaObjectSchema,
  // `unknown`, not `any`: this is caller-supplied metadata the gateway only
  // forwards. `z.any()` would let a consumer index into it with no check.
  metadata: z.record(z.unknown()).optional(),
});

export type RecordingIngestInput = z.infer<typeof RecordingIngestSchema>;

export class RecordingIngestDto extends createZodDto(RecordingIngestSchema) {}

export const AlertIngestSchema = z.object({
  alertId: ExternalAlertIdSchema,
  type: z.string().min(1),
  severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  category: z.string().optional(),
  timestamp: z.number().int(),
  camera: RequiredReferenceSchema,
  floor: RequiredReferenceSchema,
  zone: RequiredReferenceSchema,
  snapshot: MediaObjectSchema,
  alertRecording: MediaObjectSchema.optional(),
  watchlistPerson: NamedReferenceSchema.optional(),
  // `unknown`, not `any`: this is caller-supplied metadata the gateway only
  // forwards. `z.any()` would let a consumer index into it with no check.
  metadata: z.record(z.unknown()).optional(),
});

export type AlertIngestInput = z.infer<typeof AlertIngestSchema>;

export class AlertIngestDto extends createZodDto(AlertIngestSchema) {}

const UploadContentTypeSchema = z.enum([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
]);

export const AlertMediaUploadUrlSchema = z.object({
  alertId: ExternalAlertIdSchema,
  kind: z.enum(['snapshot', 'alertRecording']).default('snapshot'),
  contentType: UploadContentTypeSchema,
  fileName: z.string().trim().min(1).max(180).optional(),
  ttlSeconds: z.number().int().min(60).max(900).optional(),
});

export type AlertMediaUploadUrlInput = z.infer<
  typeof AlertMediaUploadUrlSchema
>;

export class AlertMediaUploadUrlDto extends createZodDto(
  AlertMediaUploadUrlSchema,
) {}

export const RecordingMediaUploadUrlSchema = z.object({
  recordingId: ExternalRecordingIdSchema,
  camera: RequiredReferenceSchema.optional(),
  floor: RequiredReferenceSchema.optional(),
  contentType: z.literal('video/mp4').default('video/mp4'),
  fileName: z.string().trim().min(1).max(180).optional(),
  ttlSeconds: z.number().int().min(60).max(900).optional(),
});

export type RecordingMediaUploadUrlInput = z.infer<
  typeof RecordingMediaUploadUrlSchema
>;

export class RecordingMediaUploadUrlDto extends createZodDto(
  RecordingMediaUploadUrlSchema,
) {}

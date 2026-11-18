import { RecordingUploadRequestSchema, RecordingIngestUploadMediaSchema } from '@veyviz/contracts/dist/recording-upload-grant';
import { alertMediaUploadRequestSchema } from '@veyviz/contracts/dist/private-media';
import { AlertIngestBodySchema } from '@veyviz/contracts/dist/alert-ingest-camera-admission-v1';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const RequiredReferenceSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
});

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
  media: RecordingIngestUploadMediaSchema,
  captureKind: z.literal('continuous').optional(),
  // `unknown`, not `any`: this is caller-supplied metadata the gateway only
  // forwards. `z.any()` would let a consumer index into it with no check.
  metadata: z.record(z.unknown()).optional(),
});

export type RecordingIngestInput = z.infer<typeof RecordingIngestSchema>;

export class RecordingIngestDto extends createZodDto(RecordingIngestSchema) {}

export const AlertIngestSchema = AlertIngestBodySchema;

export type AlertIngestInput = z.infer<typeof AlertIngestSchema>;

export class AlertIngestDto extends createZodDto(AlertIngestSchema) {}

export const AlertMediaUploadUrlSchema = alertMediaUploadRequestSchema;

export type AlertMediaUploadUrlInput = z.infer<
  typeof AlertMediaUploadUrlSchema
>;

export class AlertMediaUploadUrlDto extends createZodDto(
  AlertMediaUploadUrlSchema,
) {}

export const RecordingMediaUploadUrlSchema = RecordingUploadRequestSchema;

export type RecordingMediaUploadUrlInput = z.infer<
  typeof RecordingMediaUploadUrlSchema
>;

export class RecordingMediaUploadUrlDto extends createZodDto(
  RecordingMediaUploadUrlSchema,
) {}

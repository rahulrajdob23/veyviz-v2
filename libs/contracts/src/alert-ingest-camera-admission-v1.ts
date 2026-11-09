import { z } from 'zod';
import { internalRpcEnvelopeSchema } from './rpc-envelope';
import { tenantIdSchema } from './tenant-context';

const NamedReferenceSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
});

const RequiredReferenceSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
});

const MediaObjectSchema = z.object({
  uploadGrantId: z.string().uuid().optional(),
  bucket: z.string().min(1).optional(),
  objectKey: z.string().min(1).optional(),
  publicUrl: z.string().url().optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  durationSeconds: z.number().nonnegative().optional(),
}).strict().refine(value => Boolean(value.bucket) === Boolean(value.objectKey), 'bucket and objectKey must be paired')
  .refine(value => Boolean(value.uploadGrantId) || Boolean(value.bucket && value.objectKey), 'an owner upload grant or legacy owner tuple is required');

const ExternalAlertIdSchema = z
  .string()
  .trim()
  .min(1, 'Alert id is required')
  .max(160, 'Alert id must be 160 characters or fewer')
  .regex(
    /^[A-Za-z0-9_.:-]+$/,
    'Alert id may only contain letters, numbers, _, ., :, or -',
  );

export const AlertIngestBodySchema = z.object({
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

export type AlertIngestBody = z.infer<typeof AlertIngestBodySchema>;

export const ALERT_INGEST_CAMERA_PREFLIGHT_COMMAND = 'alerts.ingest.camera.preflight.v1' as const;
export const AlertIngestCameraPreflightRequestSchema = internalRpcEnvelopeSchema.extend({
  body: AlertIngestBodySchema,
});
export const AlertIngestCameraPreflightResultSchema = z.object({
  version: z.literal(1),
  tenantId: tenantIdSchema,
  inputHash: z.string().regex(/^[a-f0-9]{64}$/),
  canonicalRegistryId: z.string().min(1),
  resolutionIdentityHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
// Server-created binding records observations; it is not an IAM or identity write fence.
export const AlertIngestCameraAdmissionSchema = AlertIngestCameraPreflightResultSchema.extend({
  principalType: z.literal('client'),
  principalId: z.string().min(1),
}).strict();
export const AlertIngestRequestSchema = internalRpcEnvelopeSchema.extend({
  body: AlertIngestBodySchema,
  cameraAdmission: AlertIngestCameraAdmissionSchema.optional(),
}).refine(value => !value.cameraAdmission || value.cameraAdmission.tenantId === value.tenantId, {
  message: 'alert_ingest_admission_tenant_mismatch',
});
export type AlertIngestCameraPreflightResult = z.infer<typeof AlertIngestCameraPreflightResultSchema>;
export type AlertIngestCameraAdmission = z.infer<typeof AlertIngestCameraAdmissionSchema>;
export type AlertIngestRequest = z.infer<typeof AlertIngestRequestSchema>;

import { z } from 'zod';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { IdSchema } from '@veyviz/shared/dist/domain/ids';
import { PaginationQuerySchema } from './common';

export const LprVisitSessionsQuerySchema = PaginationQuerySchema.extend({
  siteId: IdSchema.optional(),
  cameraId: IdSchema.optional(),
  agentId: IdSchema.optional(),
  from: z.coerce.number().int().optional(),
  to: z.coerce.number().int().optional(),
  plateText: z.string().trim().min(1).optional(),
}).superRefine((value, ctx) => {
  if (
    typeof value.from === 'number' &&
    typeof value.to === 'number' &&
    value.from > value.to
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: '`from` must be less than or equal to `to`',
      path: ['from'],
    });
  }
});

export type LprVisitSessionsQuery = z.infer<typeof LprVisitSessionsQuerySchema>;

export const LprVisitSummaryQuerySchema = z.object({
  siteId: IdSchema.optional(),
  cameraId: IdSchema.optional(),
  agentId: IdSchema.optional(),
  from: z.coerce.number().int().optional(),
  to: z.coerce.number().int().optional(),
});

export type LprVisitSummaryQuery = z.infer<typeof LprVisitSummaryQuerySchema>;

export const LprVehiclePolicyQuerySchema = z.object({
  q: z.string().trim().min(1).optional(),
  mode: z.enum(['log_only', 'monitor', 'restrict', 'auto_allow']).optional(),
  enabled: z.enum(['true', 'false']).optional(),
});

export type LprVehiclePolicyQuery = z.infer<typeof LprVehiclePolicyQuerySchema>;

const LprVehiclePolicyBaseSchema = z.object({
  plateText: z.string().trim().min(1),
  mode: z.enum(['log_only', 'monitor', 'restrict', 'auto_allow']).optional(),
  enabled: z.boolean().optional(),
  alertOnDetection: z.boolean().optional(),
  automateGateAccess: z.boolean().optional(),
  restrictEntry: z.boolean().optional(),
  alertTypeKey: z.string().trim().min(1).optional(),
  severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  notes: z.string().trim().max(1000).optional(),
  expiresAt: z.string().datetime().optional(),
});

const validateLprVehiclePolicyToggles = (
  value: {
    automateGateAccess?: boolean;
    restrictEntry?: boolean;
  },
  ctx: z.RefinementCtx,
) => {
  if (value.automateGateAccess === true && value.restrictEntry === true) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'automateGateAccess and restrictEntry cannot both be true',
      path: ['automateGateAccess'],
    });
  }
};

export const LprVehiclePolicyBodySchema =
  LprVehiclePolicyBaseSchema.superRefine(validateLprVehiclePolicyToggles);

export type LprVehiclePolicyBody = z.infer<typeof LprVehiclePolicyBodySchema>;

export const LprVehiclePolicyUpdateSchema =
  LprVehiclePolicyBaseSchema.partial().superRefine(
    validateLprVehiclePolicyToggles,
  );

export type LprVehiclePolicyUpdate = z.infer<
  typeof LprVehiclePolicyUpdateSchema
>;

export const LprPurposeItemSchema = z.object({
  label: z.string().trim().min(1),
  enabled: z.boolean().optional(),
  sortOrder: z.coerce.number().int().optional(),
});

export const LprPurposeReplaceSchema = z.object({
  items: z.array(LprPurposeItemSchema).default([]),
});

export type LprPurposeReplaceInput = z.infer<typeof LprPurposeReplaceSchema>;

export const LprVisitorLogCreateSchema = z.object({
  purpose: z.string().trim().min(1).optional(),
  destination: z.string().trim().min(1).optional(),
  passengerCount: z.coerce.number().int().min(1).optional(),
  expectedDuration: z.string().trim().min(1).optional(),
  contactName: z.string().trim().min(1).optional(),
  contactPhone: z.string().trim().min(1).optional(),
  badgeRef: z.string().trim().min(1).optional(),
  notes: z.string().trim().max(1000).optional(),
});

export type LprVisitorLogCreateInput = z.infer<
  typeof LprVisitorLogCreateSchema
>;

export const LprAuthorityFlagSchema = z.object({
  reason: z.string().trim().max(240).optional(),
  notes: z.string().trim().max(1000).optional(),
});

export type LprAuthorityFlagInput = z.infer<typeof LprAuthorityFlagSchema>;

export const LprVisitDecisionSchema = z.enum([
  'denied_entry',
  'authorized_once',
  'authorized_by_manager',
  'false_read',
  'escalated',
  'resolved',
]);

export const LprVisitDecisionCreateSchema = z.object({
  decision: LprVisitDecisionSchema,
  approvedByName: z.string().trim().min(1).max(160).optional(),
  approvedByRole: z.string().trim().min(1).max(160).optional(),
  approvalNote: z.string().trim().max(1000).optional(),
  approvalExpiresAt: z.string().datetime().optional(),
  notes: z.string().trim().max(1000).optional(),
});

export type LprVisitDecisionCreateInput = z.infer<
  typeof LprVisitDecisionCreateSchema
>;

export const LprVisitSessionRebuildSchema = z
  .object({
    siteId: IdSchema.optional(),
    cameraId: IdSchema.optional(),
    fromTs: z.coerce.number().int().optional(),
    toTs: z.coerce.number().int().optional(),
    clearExisting: z.boolean().optional(),
    batchSize: z.coerce.number().int().min(1).max(500).optional(),
    createDerivedAlerts: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (
      typeof value.fromTs === 'number' &&
      typeof value.toTs === 'number' &&
      value.fromTs > value.toTs
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '`fromTs` must be less than or equal to `toTs`',
        path: ['fromTs'],
      });
    }
    if (
      value.clearExisting === true &&
      !value.siteId &&
      !value.cameraId &&
      value.fromTs === undefined &&
      value.toTs === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          '`clearExisting` rebuilds require `siteId`, `cameraId`, or a `fromTs`/`toTs` scope',
        path: ['clearExisting'],
      });
    }
  });

export type LprVisitSessionRebuildInput = z.infer<
  typeof LprVisitSessionRebuildSchema
>;

const OptionalNamedReferenceSchema = z.object({
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).optional(),
});

const RequiredIdReferenceSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1).optional(),
});

const LprMediaPointerSchema = z.object({
  publicUrl: z.string().url(),
  bucket: z.string().trim().min(1).optional(),
  objectKey: z.string().trim().min(1).optional(),
  durationSeconds: z.number().nonnegative().optional(),
  mimeType: z.string().trim().min(1).optional(),
});

// BBox is normalized inside analytics so the HTTP contract can accept degraded
// evidence without rejecting a detection that is otherwise valid.
const LprRecognitionBboxSchema = z.unknown().optional();

export const LprRecognitionIngestSchema = z.object({
  timestamp: z.number().int(),
  camera: RequiredIdReferenceSchema,
  agent: RequiredIdReferenceSchema,
  zone: OptionalNamedReferenceSchema.optional(),
  plate: z.object({
    text: z.string().trim().min(1),
    confidence: z.number().min(0).max(1).optional(),
  }),
  snapshot: z
    .object({
      publicUrl: z.string().url().optional(),
      bucket: z.string().trim().min(1).optional(),
      objectKey: z.string().trim().min(1).optional(),
    })
    .refine(
      (media) => Boolean(media.publicUrl || (media.bucket && media.objectKey)),
      'A publicUrl or bucket and objectKey are required',
    ),
  bbox: LprRecognitionBboxSchema,
  recording: LprMediaPointerSchema.extend({
    id: z.string().trim().min(1).max(512).refine(
      (value) => !/^(?:https?|gs|s3):|[\\/]/i.test(value),
      'Opaque recording id is required',
    ).optional(),
  }).optional(),
});

export type LprRecognitionIngestInput = z.infer<
  typeof LprRecognitionIngestSchema
>;

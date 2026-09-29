import { z } from 'zod';
import {
  CameraCalibrationRuleObjectClassSchema,
  CameraCalibrationPointSchema,
} from './camera-calibration';
import { AiRuleCriteriaHashSchema } from './ai-rule-criteria';

const NonNegativeIntegerSchema = z.number().int().min(0);
const OpaqueEvidenceRefSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
  .refine((value) => !/\.(jpe?g|png|webp|gif|mp4|mov|m3u8)$/i.test(value), {
    message: 'Evidence references must be opaque Hub identifiers',
  });

export const AiRuleEvidenceRefsSchema = z
  .object({
    frameRefId: OpaqueEvidenceRefSchema.optional(),
    clipRefId: OpaqueEvidenceRefSchema.optional(),
    trackRefIds: z.array(OpaqueEvidenceRefSchema).max(128).optional(),
    snapshotRefId: OpaqueEvidenceRefSchema.optional(),
  })
  .strict();

export const AiRuleMeasurementBoundingBoxSchema = z
  .object({
    topLeft: CameraCalibrationPointSchema,
    bottomRight: CameraCalibrationPointSchema,
  })
  .strict()
  .superRefine((bbox, ctx) => {
    if (bbox.bottomRight.x <= bbox.topLeft.x) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'bottomRight.x must be greater than topLeft.x',
        path: ['bottomRight', 'x'],
      });
    }
    if (bbox.bottomRight.y <= bbox.topLeft.y) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'bottomRight.y must be greater than topLeft.y',
        path: ['bottomRight', 'y'],
      });
    }
  });

const AiRuleMeasurementCorrelationSchema = z
  .object({
    tenantId: z.string().min(1),
    siteId: z.string().min(1),
    cameraId: z.string().min(1),
    registryId: z.string().min(1),
    agentId: z.string().min(1),
    cameraName: z.string().min(1).optional(),
    zoneId: z.string().min(1).optional(),
    zoneName: z.string().min(1).optional(),
    calibrationVersion: z.number().int().positive(),
    topologyCursor: z.string().min(1),
    ruleId: z.string().min(1),
    geometryId: z.string().min(1),
    criteriaHash: AiRuleCriteriaHashSchema,
    criteriaRevisionId: z.string().min(1),
    eventId: z.string().min(1),
    observationId: z.string().trim().min(1).max(200).optional(),
    occurredAt: z.string().datetime({ offset: true }),
    sourceStreamName: z.string().min(1),
    sourceMessageId: z.string().min(1),
    evidenceRefs: AiRuleEvidenceRefsSchema.optional(),
  })
  .strict();

export const AiRuleQueueMeasurementSchema = AiRuleMeasurementCorrelationSchema.extend({
  kind: z.literal('queue_data'),
  intent: z.literal('queue_zone'),
  queueDepth: NonNegativeIntegerSchema,
  occupancy: NonNegativeIntegerSchema,
  subjectCount: NonNegativeIntegerSchema,
  objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
}).strict();

export const AiRuleCountMeasurementSchema = AiRuleMeasurementCorrelationSchema.extend({
  kind: z.literal('count_data'),
  intent: z.literal('count_zone'),
  occupancy: NonNegativeIntegerSchema,
  subjectCount: NonNegativeIntegerSchema,
  objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
}).strict();

export const AiRuleDwellMeasurementSchema = AiRuleMeasurementCorrelationSchema.extend({
  kind: z.literal('dwell_data'),
  intent: z.literal('dwell_zone'),
  dwellSeconds: z.number().finite().min(0),
  subjectCount: z.number().int().positive(),
  objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
}).strict();

export const AiRuleRestrictedPresenceMeasurementSchema = AiRuleMeasurementCorrelationSchema.extend({
  kind: z.literal('restricted_presence_data'),
  intent: z.literal('restricted_zone'),
  occupancy: NonNegativeIntegerSchema,
  dwellSeconds: z.number().finite().min(0).optional(),
  subjectCount: NonNegativeIntegerSchema,
  objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
}).strict();

export const AiRuleLprGateMeasurementSchema = AiRuleMeasurementCorrelationSchema.extend({
  kind: z.literal('lpr_gate_data'),
  intent: z.literal('lpr_gate'),
  plateText: z.string().min(1).max(32),
  confidence: z.number().min(0).max(1),
  direction: z.enum(['inbound', 'outbound', 'unknown']),
  bbox: AiRuleMeasurementBoundingBoxSchema.optional(),
  objectClass: z.literal('vehicle').default('vehicle'),
}).strict();

export const AiRuleMeasurementEventSchema = z.union([
  AiRuleQueueMeasurementSchema,
  AiRuleCountMeasurementSchema,
  AiRuleDwellMeasurementSchema,
  AiRuleRestrictedPresenceMeasurementSchema,
  AiRuleLprGateMeasurementSchema,
]);

export type AiRuleEvidenceRefs = z.infer<typeof AiRuleEvidenceRefsSchema>;
export type AiRuleMeasurementBoundingBox = z.infer<typeof AiRuleMeasurementBoundingBoxSchema>;
export type AiRuleQueueMeasurement = z.infer<typeof AiRuleQueueMeasurementSchema>;
export type AiRuleCountMeasurement = z.infer<typeof AiRuleCountMeasurementSchema>;
export type AiRuleDwellMeasurement = z.infer<typeof AiRuleDwellMeasurementSchema>;
export type AiRuleRestrictedPresenceMeasurement = z.infer<
  typeof AiRuleRestrictedPresenceMeasurementSchema
>;
export type AiRuleLprGateMeasurement = z.infer<typeof AiRuleLprGateMeasurementSchema>;
export type AiRuleMeasurementEvent = z.infer<typeof AiRuleMeasurementEventSchema>;

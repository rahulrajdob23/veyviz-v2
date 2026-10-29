import { z } from 'zod';

import { IanaTimezoneSchema } from './timezone';
declare const require: (path: './measurement-v2') => typeof import('./measurement-v2');

const NormalizedCoordinateSchema = z.number().finite().min(0).max(1);

export const CameraCalibrationPointSchema = z
  .object({
    x: NormalizedCoordinateSchema,
    y: NormalizedCoordinateSchema,
  })
  .strict();

export const CameraCalibrationCropSchema = z
  .object({
    x: NormalizedCoordinateSchema,
    y: NormalizedCoordinateSchema,
    width: NormalizedCoordinateSchema,
    height: NormalizedCoordinateSchema,
  })
  .strict();

export const CameraCalibrationLetterboxSchema = z
  .object({
    top: z.number().finite().min(0).default(0),
    right: z.number().finite().min(0).default(0),
    bottom: z.number().finite().min(0).default(0),
    left: z.number().finite().min(0).default(0),
  })
  .strict();

export const CameraCalibrationFrameSchema = z
  .object({
    sourceFrameId: z.string().min(1).optional(),
    streamVariant: z.enum(['sd', 'hd', 'hd_ai', 'viewer_hd']).default('hd_ai'),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    rotationDegrees: z
      .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
      .default(0),
    mirrored: z.boolean().default(false),
    crop: CameraCalibrationCropSchema.optional(),
    letterbox: CameraCalibrationLetterboxSchema.optional(),
    capturedAt: z.string().min(1).optional(),
    frameHash: z.string().min(1).optional(),
  })
  .strict();

export const CameraCalibrationFrameStatusSchema = z.enum(['active', 'superseded', 'deleted']);

export const CameraCalibrationFrameRecordSchema = z
  .object({
    frameId: z.string().min(1),
    tenantId: z.string().min(1),
    siteId: z.string().min(1),
    agentId: z.string().min(1),
    cameraId: z.string().min(1),
    registryId: z.string().min(1),
    streamVariant: z.enum(['sd', 'hd', 'hd_ai', 'viewer_hd']).default('hd_ai'),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    rotationDegrees: z
      .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
      .default(0),
    mirrored: z.boolean().default(false),
    crop: CameraCalibrationCropSchema.optional(),
    letterbox: CameraCalibrationLetterboxSchema.optional(),
    capturedAt: z.string().min(1),
    frameHash: z.string().min(1),
    mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    sizeBytes: z.number().int().positive(),
    createdAt: z.string().min(1),
    createdBy: z.string().min(1).optional(),
    source: z.literal('hub-ui').default('hub-ui'),
    status: CameraCalibrationFrameStatusSchema.default('active'),
  })
  .strict();

export const CameraCalibrationFrameCreateInputSchema = z
  .object({
    streamVariant: z.enum(['sd', 'hd', 'hd_ai', 'viewer_hd']).default('hd_ai'),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    rotationDegrees: z
      .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
      .default(0),
    mirrored: z.boolean().default(false),
    crop: CameraCalibrationCropSchema.optional(),
    letterbox: CameraCalibrationLetterboxSchema.optional(),
    capturedAt: z.string().min(1).optional(),
    mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    imageBase64: z.string().min(1).max(3_000_000),
  })
  .strict();

export const CameraCalibrationRuleIntentSchema = z.enum([
  'entry_line',
  'exit_line',
  'passage_line',
  'count_zone',
  'ignore_region',
  'queue_zone',
  'dwell_zone',
  'restricted_zone',
  'lpr_gate',
]);

export const CameraCalibrationRuleObjectClassSchema = z.enum(['person', 'vehicle', 'bag', 'any']);

export const CameraCalibrationRuleCountBehaviorSchema = z.enum([
  'count_in',
  'count_out',
  'count_net',
  'count_latest',
  'none',
]);

const CameraCalibrationLocalTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const CameraCalibrationDayOfWeekSchema = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
// A calibration rule's timezone is an IANA timezone like every other one in the
// workspace - same validator, so they cannot drift apart.
const CameraCalibrationTimezoneSchema = IanaTimezoneSchema;
export const CameraCalibrationLineRuleScheduleSchema = z.union([
  z
    .object({
      mode: z.literal('always_active'),
      timezone: CameraCalibrationTimezoneSchema,
    })
    .strict(),
  z
    .object({
      mode: z.literal('windows'),
      timezone: CameraCalibrationTimezoneSchema,
      windows: z
        .array(
          z
            .object({
              daysOfWeek: z.array(CameraCalibrationDayOfWeekSchema).min(1).max(7),
              startLocal: CameraCalibrationLocalTimeSchema,
              endLocal: CameraCalibrationLocalTimeSchema,
            })
            .strict()
            .superRefine((window, ctx) => {
              if (new Set(window.daysOfWeek).size !== window.daysOfWeek.length) {
                ctx.addIssue({
                  code: z.ZodIssueCode.custom,
                  message: 'daysOfWeek cannot contain duplicate days',
                  path: ['daysOfWeek'],
                });
              }
              if (window.startLocal === window.endLocal) {
                ctx.addIssue({
                  code: z.ZodIssueCode.custom,
                  message: 'Window startLocal and endLocal cannot be the same',
                  path: ['endLocal'],
                });
              }
            }),
        )
        .min(1)
        .max(16),
    })
    .strict(),
]);

export const CameraCalibrationLineRuleMetadataSchema = z
  .object({
    ruleId: z.string().min(1),
    alertTypeKey: z.string().trim().min(1).nullable().optional(),
    intent: z.enum(['entry_line', 'exit_line', 'passage_line']),
    objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
    countBehavior: z.enum(['count_in', 'count_out', 'count_net']).default('count_net'),
    schedule: CameraCalibrationLineRuleScheduleSchema.optional(),
  })
  .strict();

export const CameraCalibrationCountZoneRuleMetadataSchema = z
  .object({
    ruleId: z.string().min(1),
    alertTypeKey: z.string().trim().min(1).nullable().optional(),
    intent: z.literal('count_zone'),
    objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
    countBehavior: z.literal('count_latest').default('count_latest'),
  })
  .strict();

export const CameraCalibrationQueueZoneRuleMetadataSchema = z
  .object({
    ruleId: z.string().min(1),
    alertTypeKey: z.string().trim().min(1).nullable().optional(),
    intent: z.literal('queue_zone'),
    objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
    countBehavior: z.literal('count_latest').default('count_latest'),
  })
  .strict();

export const CameraCalibrationDwellZoneRuleMetadataSchema = z
  .object({
    ruleId: z.string().min(1),
    alertTypeKey: z.string().trim().min(1).nullable().optional(),
    intent: z.literal('dwell_zone'),
    objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
  })
  .strict();

export const CameraCalibrationRestrictedZoneRuleMetadataSchema = z
  .object({
    ruleId: z.string().min(1),
    alertTypeKey: z.string().trim().min(1).nullable().optional(),
    intent: z.literal('restricted_zone'),
    objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
  })
  .strict();

export const CameraCalibrationLprGateRuleMetadataSchema = z
  .object({
    ruleId: z.string().min(1),
    alertTypeKey: z.string().trim().min(1).nullable().optional(),
    intent: z.literal('lpr_gate'),
    objectClass: z.literal('vehicle').default('vehicle'),
    gateDirection: z.enum(['entry', 'exit', 'bidirectional']).default('bidirectional'),
  })
  .strict();

export const CameraCalibrationIgnoreRegionRuleMetadataSchema = z
  .object({
    ruleId: z.string().min(1),
    intent: z.literal('ignore_region'),
  })
  .strict();

export const CameraCalibrationLineGeometryRuleMetadataSchema = z.discriminatedUnion('intent', [
  CameraCalibrationLineRuleMetadataSchema,
  CameraCalibrationLprGateRuleMetadataSchema,
]);

export const CameraCalibrationPolygonRuleMetadataSchema = z.discriminatedUnion('intent', [
  CameraCalibrationCountZoneRuleMetadataSchema,
  CameraCalibrationQueueZoneRuleMetadataSchema,
  CameraCalibrationDwellZoneRuleMetadataSchema,
  CameraCalibrationRestrictedZoneRuleMetadataSchema,
]);

export const CameraCalibrationRuleMetadataSchema = z.discriminatedUnion('intent', [
  CameraCalibrationLineRuleMetadataSchema,
  CameraCalibrationCountZoneRuleMetadataSchema,
  CameraCalibrationQueueZoneRuleMetadataSchema,
  CameraCalibrationDwellZoneRuleMetadataSchema,
  CameraCalibrationRestrictedZoneRuleMetadataSchema,
  CameraCalibrationLprGateRuleMetadataSchema,
  CameraCalibrationIgnoreRegionRuleMetadataSchema,
]);

// References existing Topology places. The camera's mounting location is not the measured place.
export const CameraCalibrationMeasurementTargetSchema = z
  .object({
    floorId: z.string().trim().min(1).max(256),
    zoneId: z.string().trim().min(1).max(256).optional(),
  })
  .strict();

export const CameraCalibrationEntranceLineSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).optional(),
    enabled: z.boolean().default(true),
    lineType: z
      .enum(['entrance', 'exit', 'passage', 'generic_counter', 'lpr_gate', 'custom'])
      .default('custom'),
    enterFrom: z.enum(['left', 'right', 'top', 'bottom', 'unknown']).default('unknown'),
    isMallEntry: z.boolean().default(false),
    isFloorEntry: z.boolean().default(false),
    isPassage: z.boolean().default(false),
    isStallEntry: z.boolean().default(false),
    measurementTarget: CameraCalibrationMeasurementTargetSchema.optional(),
    points: z.tuple([CameraCalibrationPointSchema, CameraCalibrationPointSchema]),
    priority: z.number().int().min(0).optional(),
    rule: CameraCalibrationLineGeometryRuleMetadataSchema.optional(),
  })
  .strict();

export const CameraCalibrationPerimeterPolygonSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).optional(),
    enabled: z.boolean().default(true),
    areaType: z
      .enum(['perimeter', 'crowd', 'dwell', 'queue', 'restricted', 'generic_zone', 'custom'])
      .default('custom'),
    isStall: z.boolean().default(false),
    isCommonArea: z.boolean().default(true),
    measurementTarget: CameraCalibrationMeasurementTargetSchema.optional(),
    points: z.array(CameraCalibrationPointSchema).min(3),
    crowd: z
      .object({
        enabled: z.boolean().default(false),
        threshold: z.number().int().positive().optional(),
      })
      .strict()
      .optional(),
    dwellThresholdSeconds: z.number().int().positive().optional(),
    priority: z.number().int().min(0).optional(),
    rule: CameraCalibrationPolygonRuleMetadataSchema.optional(),
  })
  .strict()
  .superRefine((polygon, ctx) => {
    const intent = polygon.rule?.intent;
    if (intent !== 'queue_zone' && intent !== 'dwell_zone' && intent !== 'restricted_zone') {
      return;
    }

    if (polygon.crowd) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Advanced AI rule policy fields must be stored in criteria, not calibration',
        path: ['crowd'],
      });
    }

    if (polygon.dwellThresholdSeconds !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Advanced AI rule policy fields must be stored in criteria, not calibration',
        path: ['dwellThresholdSeconds'],
      });
    }
  });

export const CameraCalibrationIgnoreRegionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).optional(),
    enabled: z.boolean().default(true),
    points: z.array(CameraCalibrationPointSchema).min(3),
    rule: CameraCalibrationIgnoreRegionRuleMetadataSchema.optional(),
  })
  .strict();

export const CameraCalibrationDetectionGateSchema = z
  .object({
    enabled: z.boolean().default(false),
    minConfidence: z.number().finite().min(0).max(1).optional(),
    minTrackAgeMs: z.number().int().min(0).optional(),
    minBoxAreaNorm: NormalizedCoordinateSchema.optional(),
  })
  .strict();

export const CameraCalibrationValidationErrorSchema = z
  .object({
    code: z.string().min(1),
    message: z.string().min(1),
    path: z.array(z.string().min(1)).optional(),
    severity: z.enum(['warning', 'error']).default('error'),
  })
  .strict();

export const CameraCalibrationStatusSchema = z.enum([
  'draft',
  'published',
  'disabled',
  'deleted',
  'invalidated',
]);

export const CameraCalibrationAuditSchema = z
  .object({
    createdAt: z.string().min(1),
    createdBy: z.string().min(1).optional(),
    updatedAt: z.string().min(1),
    updatedBy: z.string().min(1).optional(),
    publishedAt: z.string().min(1).optional(),
    publishedBy: z.string().min(1).optional(),
    disabledAt: z.string().min(1).optional(),
    disabledBy: z.string().min(1).optional(),
    deletedAt: z.string().min(1).optional(),
    deletedBy: z.string().min(1).optional(),
    invalidatedAt: z.string().min(1).optional(),
    invalidatedBy: z.string().min(1).optional(),
    invalidatedReason: z.string().min(1).optional(),
  })
  .strict();

const CameraCalibrationDraftFieldsSchema = z
  .object({
    expectedDraftUpdatedAt: z.string().datetime({ offset: true }).nullable().optional(),
    schemaVersion: z.literal('1').default('1'),
    frame: CameraCalibrationFrameSchema,
    entranceLines: z.array(CameraCalibrationEntranceLineSchema).default([]),
    perimeterPolygons: z.array(CameraCalibrationPerimeterPolygonSchema).default([]),
    ignoreRegions: z.array(CameraCalibrationIgnoreRegionSchema).default([]),
    detectionGate: CameraCalibrationDetectionGateSchema.optional(),
    // V2 and its legacy evidence imports reuse these schemas. Load only when parsing.
    drawingRuleSet: z
      .lazy(() => require('./measurement-v2').DrawingRuleSetDraftSchema)
      .optional(),
    validationErrors: z.array(CameraCalibrationValidationErrorSchema).default([]),
  })
  .strict();

function validateDrawingReferences(
  draft: z.infer<typeof CameraCalibrationDraftFieldsSchema>,
  ctx: z.RefinementCtx,
) {
  if (!draft.drawingRuleSet) return;
  const geometries = [...draft.entranceLines, ...draft.perimeterPolygons, ...draft.ignoreRegions];
  const geometryIds = new Set<string>();
  geometries.forEach((geometry) => {
    if (geometryIds.has(geometry.id))
      ctx.addIssue({ code: 'custom', path: ['drawingRuleSet'], message: 'Duplicate geometry ID' });
    geometryIds.add(geometry.id);
  });
  for (const field of ['bindings', 'rules'] as const)
    draft.drawingRuleSet[field].forEach((entry, index) => {
      if (!geometryIds.has(entry.geometryId))
        ctx.addIssue({
          code: 'custom',
          path: ['drawingRuleSet', field, index, 'geometryId'],
          message: 'Dangling geometry reference',
        });
    });
}

export const CameraCalibrationDraftInputSchema =
  CameraCalibrationDraftFieldsSchema.superRefine(validateDrawingReferences);

export const CameraCalibrationPublishInputSchema = z
  .object({
    expectedDraftUpdatedAt: z.string().datetime({ offset: true }),
    publishRequestId: z.string().trim().min(1).max(180),
    changeReason: z.string().trim().max(500).optional(),
    legacyMigration: z.object({
      expectedCalibrationVersion: z.number().int().positive(),
      compatibilityHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    }).strict().optional(),
  })
  .strict();

export type CameraCalibrationPublishInput = z.infer<typeof CameraCalibrationPublishInputSchema>;

const CameraCalibrationModelFieldsSchema = CameraCalibrationDraftFieldsSchema.extend({
  id: z.string().min(1),
  tenantId: z.string().min(1),
  registryId: z.string().min(1),
  cameraId: z.string().min(1),
  agentId: z.string().min(1),
  siteId: z.string().min(1),
  zoneId: z.string().min(1).optional(),
  status: CameraCalibrationStatusSchema,
  calibrationVersion: z.number().int().positive().optional(),
  audit: CameraCalibrationAuditSchema,
}).strict();

export const CameraCalibrationSchema = CameraCalibrationModelFieldsSchema.superRefine(validateDrawingReferences);

// Opt-in machine response; the legacy model and draft remain strict and unchanged.
export const CameraCalibrationCompiledSchema = CameraCalibrationModelFieldsSchema.extend({
  measurementConfigProjection: z.lazy(() => require('./measurement-v2').MeasurementConfigProjectionV2Schema).optional(),
}).superRefine(validateDrawingReferences).superRefine((calibration, ctx) => {
  const projection=calibration.measurementConfigProjection;
  if (!projection) return;
  for (const key of ['tenantId','siteId','registryId','cameraId','calibrationVersion'] as const)
    if (projection[key] !== calibration[key]) ctx.addIssue({code:'custom',path:['measurementConfigProjection',key],message:'Compiled configuration scope does not match calibration'});
});

export const CameraCalibrationTombstoneSchema = z
  .object({
    id: z.string().min(1),
    registryId: z.string().min(1),
    cameraId: z.string().min(1),
    calibrationVersion: z.number().int().positive().optional(),
    status: z.enum(['disabled', 'deleted', 'invalidated']),
  })
  .strict();

export const CameraCalibrationReadinessStatusSchema = z.enum([
  'ready',
  'blocked',
  'stale',
  'error',
]);

export const CameraCalibrationReadinessIssueSchema = z
  .object({
    code: z.string().min(1),
    field: z.string().min(1).optional(),
    message: z.string().min(1),
  })
  .strict();

export const CameraCalibrationReadinessHashSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);

export const CameraCalibrationReadinessMetricKindSchema = z.enum([
  'line_crossing',
  'count',
  'queue_depth',
  'dwell_seconds',
  'restricted_presence',
  'lpr_gate',
]);

export const CameraCalibrationRuleReadinessSchema = z
  .object({
    ruleId: z.string().min(1).max(180),
    geometryId: z.string().min(1).max(180),
    intent: CameraCalibrationRuleIntentSchema,
    status: CameraCalibrationReadinessStatusSchema,
    criteriaRevisionId: z.string().min(1).max(180).optional(),
    criteriaHash: CameraCalibrationReadinessHashSchema.optional(),
    aiGeometryHash: CameraCalibrationReadinessHashSchema.optional(),
    supportedMetricKinds: z.array(CameraCalibrationReadinessMetricKindSchema).max(12).default([]),
    checkedAt: z.string().datetime({ offset: true }).optional(),
    errors: z.array(CameraCalibrationReadinessIssueSchema).default([]),
    warnings: z.array(CameraCalibrationReadinessIssueSchema).default([]),
  })
  .strict();

export const CameraCalibrationReadinessBaseSchema = z
  .object({
    tenantId: z.string().min(1).optional(),
    siteId: z.string().min(1),
    agentId: z.string().min(1),
    cameraId: z.string().min(1),
    registryId: z.string().min(1),
    status: CameraCalibrationReadinessStatusSchema,
    calibrationVersion: z.number().int().positive().nullable(),
    topologyCursor: z.string().min(1),
    streamVariant: z.enum(['sd', 'hd', 'hd_ai', 'viewer_hd']).default('hd_ai'),
    checkedAt: z.string().datetime({ offset: true }),
    // Optional for legacy readiness clients. Activation requires an explicit processor receipt.
    appliedAt: z.string().datetime({ offset: true }).optional(),
    processorGeneration: z.string().trim().min(1).max(180).optional(),
    errors: z.array(CameraCalibrationReadinessIssueSchema).default([]),
    warnings: z.array(CameraCalibrationReadinessIssueSchema).default([]),
    ruleReadiness: z.array(CameraCalibrationRuleReadinessSchema).max(500).default([]),
    workerId: z.string().min(1).optional(),
    sourceSystem: z.string().min(1).optional(),
    modelVersion: z.string().min(1).optional(),
  })
  .strict();

export const CameraCalibrationReadinessIngestSchema = CameraCalibrationReadinessBaseSchema;

export const CameraCalibrationReadinessSchema = CameraCalibrationReadinessBaseSchema.extend({
  tenantId: z.string().min(1),
  receivedAt: z.string().datetime({ offset: true }),
}).strict();

export type CameraCalibrationPoint = z.infer<typeof CameraCalibrationPointSchema>;
export type CameraCalibrationCrop = z.infer<typeof CameraCalibrationCropSchema>;
export type CameraCalibrationLetterbox = z.infer<typeof CameraCalibrationLetterboxSchema>;
export type CameraCalibrationFrame = z.infer<typeof CameraCalibrationFrameSchema>;
export type CameraCalibrationFrameStatus = z.infer<typeof CameraCalibrationFrameStatusSchema>;
export type CameraCalibrationFrameRecord = z.infer<typeof CameraCalibrationFrameRecordSchema>;
export type CameraCalibrationFrameCreateInput = z.infer<
  typeof CameraCalibrationFrameCreateInputSchema
>;
export type CameraCalibrationRuleIntent = z.infer<typeof CameraCalibrationRuleIntentSchema>;
export type CameraCalibrationRuleObjectClass = z.infer<
  typeof CameraCalibrationRuleObjectClassSchema
>;
export type CameraCalibrationRuleCountBehavior = z.infer<
  typeof CameraCalibrationRuleCountBehaviorSchema
>;
export type CameraCalibrationLineRuleSchedule = z.infer<
  typeof CameraCalibrationLineRuleScheduleSchema
>;
export type CameraCalibrationLineRuleMetadata = z.infer<
  typeof CameraCalibrationLineRuleMetadataSchema
>;
export type CameraCalibrationCountZoneRuleMetadata = z.infer<
  typeof CameraCalibrationCountZoneRuleMetadataSchema
>;
export type CameraCalibrationQueueZoneRuleMetadata = z.infer<
  typeof CameraCalibrationQueueZoneRuleMetadataSchema
>;
export type CameraCalibrationDwellZoneRuleMetadata = z.infer<
  typeof CameraCalibrationDwellZoneRuleMetadataSchema
>;
export type CameraCalibrationRestrictedZoneRuleMetadata = z.infer<
  typeof CameraCalibrationRestrictedZoneRuleMetadataSchema
>;
export type CameraCalibrationLprGateRuleMetadata = z.infer<
  typeof CameraCalibrationLprGateRuleMetadataSchema
>;
export type CameraCalibrationIgnoreRegionRuleMetadata = z.infer<
  typeof CameraCalibrationIgnoreRegionRuleMetadataSchema
>;
export type CameraCalibrationLineGeometryRuleMetadata = z.infer<
  typeof CameraCalibrationLineGeometryRuleMetadataSchema
>;
export type CameraCalibrationPolygonRuleMetadata = z.infer<
  typeof CameraCalibrationPolygonRuleMetadataSchema
>;
export type CameraCalibrationRuleMetadata = z.infer<typeof CameraCalibrationRuleMetadataSchema>;
export type CameraCalibrationEntranceLine = z.infer<typeof CameraCalibrationEntranceLineSchema>;
export type CameraCalibrationPerimeterPolygon = z.infer<
  typeof CameraCalibrationPerimeterPolygonSchema
>;
export type CameraCalibrationIgnoreRegion = z.infer<typeof CameraCalibrationIgnoreRegionSchema>;
export type CameraCalibrationDetectionGate = z.infer<typeof CameraCalibrationDetectionGateSchema>;
export type CameraCalibrationValidationError = z.infer<
  typeof CameraCalibrationValidationErrorSchema
>;
export type CameraCalibrationStatus = z.infer<typeof CameraCalibrationStatusSchema>;
export type CameraCalibrationAudit = z.infer<typeof CameraCalibrationAuditSchema>;
export type CameraCalibrationDraftInput = z.infer<typeof CameraCalibrationDraftInputSchema>;
export type CameraCalibrationModel = z.infer<typeof CameraCalibrationSchema>;
export type CameraCalibrationTombstone = z.infer<typeof CameraCalibrationTombstoneSchema>;
export type CameraCalibrationReadinessStatus = z.infer<
  typeof CameraCalibrationReadinessStatusSchema
>;
export type CameraCalibrationReadinessIssue = z.infer<typeof CameraCalibrationReadinessIssueSchema>;
export type CameraCalibrationReadinessMetricKind = z.infer<
  typeof CameraCalibrationReadinessMetricKindSchema
>;
export type CameraCalibrationRuleReadiness = z.infer<typeof CameraCalibrationRuleReadinessSchema>;
export type CameraCalibrationReadinessIngestInput = z.infer<
  typeof CameraCalibrationReadinessIngestSchema
>;
export type CameraCalibrationReadiness = z.infer<typeof CameraCalibrationReadinessSchema>;

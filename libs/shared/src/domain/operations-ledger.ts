import { z } from 'zod';

export const OperationsRulePackIdSchema = z.enum([
  'controlled_area_entry_outside_window',
  'controlled_area_entry_during_allowed_window',
  'restricted_area_presence',
  'dwell_beyond_threshold',
  'occupancy_above_limit',
  'occupancy_after_context_end',
  'active_context_restricted_presence',
  'selected_camera_identity_required',
  'petrol_pump_cash_office',
  'studio_room_booking',
  'restricted_area_dwell',
  'studio_active_shoot',
  'staff_coverage_uniform',
]);

export const OperationsLedgerSettingsSchema = z.object({
  tenantId: z.string().min(1).max(120),
  enabled: z.boolean(),
  enabledSiteIds: z.array(z.string().min(1).max(160)).default([]),
  rulePacks: z.array(OperationsRulePackIdSchema).default([]),
  identityEnabled: z.boolean().default(false),
  reportsEnabled: z.boolean().default(true),
  updatedAt: z.string().datetime(),
  updatedBy: z.string().min(1).max(160),
});

export const OperationsAreaTypeSchema = z.enum([
  'cash_office',
  'forecourt',
  'tank_area',
  'dubbing_room',
  'set_floor',
  'refresh_area',
  'lounge_reception',
  'custom',
]);

export const OperationsDrawingRefSchema = z.object({
  registryId: z.string().min(1).max(160),
  calibrationVersion: z.number().int().positive(),
  lineIds: z.array(z.string().min(1).max(160)).default([]),
  polygonIds: z.array(z.string().min(1).max(160)).default([]),
  ignoreRegionIds: z.array(z.string().min(1).max(160)).default([]),
});

export const OperationsObservationTypeSchema = z.enum([
  'line_crossing',
  'occupancy',
  'dwell',
  'tracking_count',
  'capability_audit',
  'identity_checkpoint',
]);

export const OperationsEvidenceRefsSchema = z.object({
  snapshotObjectId: z.string().max(240).optional(),
  clipObjectId: z.string().max(240).optional(),
  recordingId: z.string().max(180).optional(),
});

export const OperationsLedgerEventContractTypeSchema = z.enum([
  'analytics.queue_threshold_breached.v1',
  'analytics.restricted_zone_presence.v1',
  'lpr.plate_recognized.v1',
  'lpr.policy_matched.v1',
  'lpr.visit_decision_recorded.v1',
  'operations.ledger.decision_recorded.v1',
  'drawing.calibration_published.v1',
  'drawing.calibration_readiness_changed.v1',
]);

export const OperationsLedgerEventContractActionSchema = z.enum([
  'threshold_breached',
  'presence_detected',
  'plate_recognized',
  'policy_matched',
  'decision_recorded',
  'calibration_published',
  'calibration_readiness_changed',
  'event.review',
  'exception.decision',
]);

export const OperationsLedgerEventContractDecisionSchema = z.enum([
  'assigned_action',
  'authorized',
  'resolved',
  'false_alert',
  'false_positive',
  'incident_locked',
  'escalated',
  'reviewing',
]);

export const OperationsLedgerEventContractActorSchema = z
  .object({
    type: z.enum(['service', 'user', 'system']).default('service'),
    id: z.string().min(1).max(180),
    role: z.string().max(160).optional(),
    displayName: z.string().max(180).optional(),
  })
  .passthrough();

export const OperationsLedgerEventContractCorrelationSchema = z
  .object({
    correlationId: z.string().min(1).max(180).optional(),
    causationId: z.string().min(1).max(180).optional(),
    requestId: z.string().min(1).max(180).optional(),
    traceId: z.string().min(1).max(180).optional(),
    parentEventId: z.string().min(1).max(180).optional(),
  })
  .passthrough()
  .default({});

export const OperationsLedgerEventContractProvenanceSchema = z
  .object({
    tenantId: z.string().min(1).max(120).optional(),
    siteId: z.string().min(1).max(160).optional(),
    areaId: z.string().min(1).max(160).optional(),
    ruleId: z.string().min(1).max(160).optional(),
    rulePackId: OperationsRulePackIdSchema.optional(),
    cameraId: z.string().min(1).max(160).optional(),
    registryId: z.string().min(1).max(160).optional(),
    lineId: z.string().min(1).max(160).optional(),
    polygonId: z.string().min(1).max(160).optional(),
    calibrationVersion: z.number().int().positive().optional(),
    topologyCursor: z.string().min(1).max(180).optional(),
    criteriaHash: z.string().min(1).max(180).optional(),
    criteriaRevisionId: z.string().min(1).max(180).optional(),
    policyRef: z.string().min(1).max(240).optional(),
    scheduleRef: z.string().min(1).max(240).optional(),
  })
  .passthrough()
  .default({});

export const OperationsLedgerEventContractEvidenceSchema = z
  .object({
    refs: OperationsEvidenceRefsSchema.default({}),
    health: z.record(z.unknown()).optional(),
    lineage: z.array(z.string().min(1).max(240)).default([]),
  })
  .passthrough()
  .default({});

export const OperationsLedgerEventContractEnvelopeSchema = z
  .object({
    eventId: z.string().min(1).max(180),
    eventType: OperationsLedgerEventContractTypeSchema,
    tenantId: z.string().min(1).max(120),
    sourceService: z.string().min(1).max(120),
    occurredAt: z.string().datetime(),
    receivedAt: z.string().datetime().optional(),
    schemaVersion: z.literal(1),
    dedupeKey: z.string().min(1).max(360),
    idempotencyKey: z.string().min(1).max(360).optional(),
    replayKey: z.string().min(1).max(360).optional(),
    sourceEventId: z.string().min(1).max(180).optional(),
    sourceStreamName: z.string().min(1).max(180).optional(),
    sourceMessageId: z.string().min(1).max(180).optional(),
    payloadHash: z.string().min(1).max(180).optional(),
    actor: OperationsLedgerEventContractActorSchema.optional(),
    correlation: OperationsLedgerEventContractCorrelationSchema,
    action: OperationsLedgerEventContractActionSchema.optional(),
    decision: OperationsLedgerEventContractDecisionSchema.optional(),
    provenance: OperationsLedgerEventContractProvenanceSchema,
    measurement: z.record(z.unknown()).default({}),
    evidence: OperationsLedgerEventContractEvidenceSchema,
    payload: z.record(z.unknown()).default({}),
  })
  .passthrough();

export const OperationsLedgerOutboxStatusSchema = z.enum([
  'pending',
  'processing',
  'processed',
  'failed',
  'dead_lettered',
]);

export const OperationsLedgerOutboxEventSchema = z.object({
  id: z.string().min(1).max(180),
  tenantId: z.string().min(1).max(120),
  eventId: z.string().min(1).max(180),
  eventType: OperationsLedgerEventContractTypeSchema,
  sourceService: z.string().min(1).max(120),
  idempotencyKey: z.string().min(1).max(360),
  replayKey: z.string().min(1).max(360).optional(),
  status: OperationsLedgerOutboxStatusSchema.default('pending'),
  envelope: OperationsLedgerEventContractEnvelopeSchema,
  attempts: z.number().int().nonnegative().default(0),
  availableAt: z.date(),
  processingStartedAt: z.date().optional(),
  processedAt: z.date().optional(),
  deadLetteredAt: z.date().optional(),
  failedAt: z.date().optional(),
  lastErrorCode: z.string().max(120).optional(),
  lastErrorMessage: z.string().max(500).optional(),
});

function operationsLedgerEventContractRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function operationsLedgerEventContractOptionalRecord(value: unknown): Record<string, unknown> {
  const record = operationsLedgerEventContractRecord(value);
  return Object.fromEntries(
    Object.entries(record).filter(([, entry]) => entry !== null && entry !== undefined),
  );
}

function operationsLedgerEventContractString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function normalizeOperationsLedgerEventContract(
  input: unknown,
): OperationsLedgerEventContractEnvelope | null {
  const candidate = operationsLedgerEventContractRecord(input);
  const payload = operationsLedgerEventContractRecord(candidate.payload);
  const provenance = operationsLedgerEventContractOptionalRecord(candidate.provenance);
  const evidence = operationsLedgerEventContractOptionalRecord(candidate.evidence);
  const correlation = operationsLedgerEventContractOptionalRecord(candidate.correlation);

  const eventId =
    operationsLedgerEventContractString(candidate.eventId) ??
    operationsLedgerEventContractString(candidate.id);
  const eventType = operationsLedgerEventContractString(candidate.eventType);
  const tenantId =
    operationsLedgerEventContractString(candidate.tenantId) ??
    operationsLedgerEventContractString(provenance.tenantId) ??
    operationsLedgerEventContractString(payload.tenantId);
  const sourceService = operationsLedgerEventContractString(candidate.sourceService);
  const occurredAt =
    operationsLedgerEventContractString(candidate.occurredAt) ??
    operationsLedgerEventContractString(payload.occurredAt);
  const sourceStreamName =
    operationsLedgerEventContractString(candidate.sourceStreamName) ??
    operationsLedgerEventContractString(correlation.sourceStreamName) ??
    operationsLedgerEventContractString(payload.sourceStreamName);
  const sourceMessageId =
    operationsLedgerEventContractString(candidate.sourceMessageId) ??
    operationsLedgerEventContractString(correlation.sourceMessageId) ??
    operationsLedgerEventContractString(payload.sourceMessageId);
  const sourceEventId =
    operationsLedgerEventContractString(candidate.sourceEventId) ??
    operationsLedgerEventContractString(payload.eventId) ??
    operationsLedgerEventContractString(payload.sourceEventId);
  const fallbackDedupeKey =
    sourceStreamName && sourceMessageId
      ? `${sourceStreamName}:${sourceMessageId}`
      : (eventId ?? sourceEventId);
  const dedupeKey =
    operationsLedgerEventContractString(candidate.dedupeKey) ??
    operationsLedgerEventContractString(candidate.idempotencyKey) ??
    operationsLedgerEventContractString(candidate.replayKey) ??
    fallbackDedupeKey;

  if (!eventId || !eventType || !tenantId || !sourceService || !occurredAt || !dedupeKey) {
    return null;
  }

  const normalized = {
    ...candidate,
    eventId,
    eventType,
    tenantId,
    sourceService,
    occurredAt,
    schemaVersion: candidate.schemaVersion,
    dedupeKey,
    idempotencyKey: operationsLedgerEventContractString(candidate.idempotencyKey) ?? dedupeKey,
    replayKey: operationsLedgerEventContractString(candidate.replayKey) ?? dedupeKey,
    sourceEventId,
    sourceStreamName,
    sourceMessageId,
    correlation,
    provenance,
    measurement: operationsLedgerEventContractOptionalRecord(candidate.measurement),
    evidence,
    payload,
  };

  const parsed = OperationsLedgerEventContractEnvelopeSchema.safeParse(normalized);
  return parsed.success ? parsed.data : null;
}

export function isOperationsLedgerEventContractEnvelope(
  input: unknown,
): input is OperationsLedgerEventContractEnvelope {
  return normalizeOperationsLedgerEventContract(input) !== null;
}

export const OperationsObservationSchema = z.object({
  id: z.string().min(1).max(180),
  tenantId: z.string().min(1).max(120),
  siteId: z.string().min(1).max(160),
  cameraId: z.string().min(1).max(160),
  observedAt: z.string().datetime(),
  observationType: OperationsObservationTypeSchema,
  registryId: z.string().max(160).optional(),
  lineId: z.string().max(160).optional(),
  polygonId: z.string().max(160).optional(),
  calibrationVersion: z.number().int().positive().optional(),
  topologyCursor: z.string().max(180).optional(),
  measurement: z.record(z.unknown()).default({}),
  evidenceRefs: OperationsEvidenceRefsSchema.default({}),
  sourceEventId: z.string().max(180).optional(),
  sourceStreamName: z.string().max(180).optional(),
  sourceMessageId: z.string().max(180).optional(),
  idempotencyKey: z.string().max(360).optional(),
});

export const OperationsAreaSchema = z.object({
  id: z.string().min(1).max(160),
  tenantId: z.string().min(1).max(120),
  siteId: z.string().min(1).max(160),
  name: z.string().min(1).max(160),
  areaType: OperationsAreaTypeSchema,
  cameraIds: z.array(z.string().min(1).max(160)).default([]),
  drawingRefs: z.array(OperationsDrawingRefSchema).default([]),
  enabledRulePackIds: z.array(OperationsRulePackIdSchema).default([]),
  enabled: z.boolean().default(true),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const OperationsAreaCameraRoleSchema = z.enum([
  'entry_exit',
  'inside_area',
  'wide_context',
  'face_identity',
  'evidence_only',
]);

export const OperationsAreaCameraMappingSchema = z.object({
  id: z.string().min(1).max(180),
  tenantId: z.string().min(1).max(120),
  siteId: z.string().min(1).max(160),
  areaId: z.string().min(1).max(160),
  cameraId: z.string().min(1).max(160),
  drawingRef: OperationsDrawingRefSchema,
  role: OperationsAreaCameraRoleSchema,
  enabled: z.boolean().default(true),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const OperationsContextTypeSchema = z.enum([
  'cash_handover_window',
  'maintenance_override',
  'room_booking',
  'active_shoot',
  'shift',
]);

export const OperationsContextPrecedenceSchema = z.enum(['override', 'booking', 'shoot', 'shift']);

export const OperationsContextSchema = z.object({
  id: z.string().min(1).max(160),
  tenantId: z.string().min(1).max(120),
  siteId: z.string().min(1).max(160),
  areaIds: z.array(z.string().min(1).max(160)).default([]),
  type: OperationsContextTypeSchema,
  label: z.string().min(1).max(160),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  timezone: z.string().min(1).max(120),
  recurrence: z
    .object({
      type: z.enum(['none', 'daily', 'weekly']),
      daysOfWeek: z.array(z.number().int().min(0).max(6)).default([]),
    })
    .default({ type: 'none', daysOfWeek: [] }),
  version: z.number().int().positive().default(1),
  precedence: OperationsContextPrecedenceSchema.default('shift'),
  expectedPeopleMin: z.number().int().nonnegative().optional(),
  expectedPeopleMax: z.number().int().nonnegative().optional(),
  allowedOccupancy: z.number().int().positive().optional(),
  vendorName: z.string().max(160).optional(),
  escalationContact: z.string().max(160).optional(),
  approvedBy: z.string().max(160).optional(),
  notes: z.string().max(1000).optional(),
  enabled: z.boolean().default(true),
});

export const OperationsEvidenceHealthStatusSchema = z.enum(['strong', 'warning', 'weak']);

export const OperationsEvidenceHealthReasonSchema = z.enum([
  'camera_online',
  'stream_stable',
  'stream_unstable',
  'clip_available',
  'snapshot_available',
  'calibration_matched',
  'ai_worker_current',
  'timestamp_drift',
  'frame_dark',
  'frame_blurred',
  'lens_blocked',
  'camera_moved_after_calibration',
  'warning_period',
  'missing_snapshot',
  'missing_clip',
  'calibration_mismatch',
]);

export const OperationsEvidenceHealthSchema = z.object({
  status: OperationsEvidenceHealthStatusSchema,
  reasons: z.array(OperationsEvidenceHealthReasonSchema),
  message: z.string().min(1).max(240),
});

export const OperationsDeployabilityStatusSchema = z.enum([
  'ready',
  'needs_published_drawing',
  'needs_camera',
  'calibration_mismatch',
  'evidence_weak',
  'paused',
  'requires_dual_approval',
]);

export const OperationsFinancialBasisStatusSchema = z.enum([
  'not_configured',
  'rate_configured',
  'booking_configured',
  'pos_configured',
  'manual_formula_approved',
]);

export const OperationsFinancialBasisSchema = z.object({
  id: z.string().min(1).max(180),
  tenantId: z.string().min(1).max(120),
  siteId: z.string().min(1).max(160),
  ruleId: z.string().min(1).max(160),
  status: OperationsFinancialBasisStatusSchema,
  basisType: z.enum([
    'none',
    'hourly_rate',
    'booking_rate',
    'pos_reconciliation',
    'manual_formula',
  ]),
  currency: z.string().length(3).optional(),
  amountPerUnit: z.number().nonnegative().optional(),
  unit: z.enum(['minute', 'hour', 'day', 'event']).optional(),
  formulaLabel: z.string().max(160).optional(),
  approvedBy: z.string().max(160).optional(),
  approvedAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime(),
});

export const OperationsRuleSchema = z.object({
  id: z.string().min(1).max(160),
  tenantId: z.string().min(1).max(120),
  siteId: z.string().min(1).max(160),
  areaId: z.string().min(1).max(160),
  rulePackId: OperationsRulePackIdSchema,
  name: z.string().min(1).max(160),
  enabled: z.boolean(),
  deployabilityStatus: OperationsDeployabilityStatusSchema,
  financialBasisStatus: OperationsFinancialBasisStatusSchema,
  parameters: z.record(z.unknown()).default({}),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const OperationsCalibrationSyncStatusSchema = z.enum([
  'current',
  'pending_worker_update',
  'mismatch',
  'retired',
]);

export const OperationsCalibrationSyncSchema = z.object({
  tenantId: z.string().min(1).max(120),
  siteId: z.string().min(1).max(160),
  registryId: z.string().min(1).max(160),
  cameraId: z.string().min(1).max(160),
  publishedCalibrationVersion: z.number().int().positive(),
  aiWorkerLoadedCalibrationVersion: z.number().int().positive().optional(),
  lastWorkerAckAt: z.string().datetime().optional(),
  calibrationSyncStatus: OperationsCalibrationSyncStatusSchema,
});

export const OperationsCameraCapabilitySchema = z.object({
  id: z.string().min(1).max(180),
  tenantId: z.string().min(1).max(120),
  siteId: z.string().min(1).max(160),
  cameraId: z.string().min(1).max(160),
  detectionEnabled: z.boolean(),
  trackingEnabled: z.boolean(),
  faceDetectionEnabled: z.boolean(),
  faceRecognitionEnabled: z.boolean(),
  faceEligible: z.boolean(),
  faceEligibilityReason: z.string().max(240),
  evidenceHealth: OperationsEvidenceHealthSchema,
  usedByRuleIds: z.array(z.string().min(1).max(160)).default([]),
  updatedAt: z.string().datetime(),
});

export const OperationsLedgerEventStatusSchema = z.enum([
  'open',
  'acknowledged',
  'reviewing',
  'under_review',
  'authorized',
  'escalated',
  'snoozed',
  'incident_locked',
  'resolved',
  'assigned_action',
  'false_alert',
  'false_positive',
]);

export const OperationsLedgerEventPrioritySchema = z.enum(['low', 'medium', 'high']);

export const OperationsRuleLedgerEventSchema = z.object({
  id: z.string().min(1).max(180),
  tenantId: z.string().min(1).max(120),
  siteId: z.string().min(1).max(160),
  areaId: z.string().min(1).max(160),
  ruleId: z.string().min(1).max(160),
  rulePackId: OperationsRulePackIdSchema,
  title: z.string().min(1).max(180),
  plainLanguageIssue: z.string().min(1).max(240),
  limitation: z.string().min(1).max(240),
  status: OperationsLedgerEventStatusSchema,
  occurredAt: z.string().datetime(),
  cameraId: z.string().min(1).max(160),
  registryId: z.string().max(160).optional(),
  lineId: z.string().max(160).optional(),
  polygonId: z.string().max(160).optional(),
  calibrationVersion: z.number().int().positive().optional(),
  topologyCursor: z.string().max(180).optional(),
  measurement: z
    .object({
      count: z.number().int().optional(),
      countIn: z.number().int().optional(),
      countOut: z.number().int().optional(),
      dwellSeconds: z.number().int().nonnegative().optional(),
      occupancy: z.number().int().nonnegative().optional(),
      identityStatus: z.enum(['recognized', 'unknown', 'unmatched', 'not_applicable']).optional(),
      identitySubjectId: z.string().max(180).optional(),
      identityDisplayName: z.string().max(180).optional(),
    })
    .default({}),
  evidenceHealth: OperationsEvidenceHealthSchema,
  evidenceRefs: OperationsEvidenceRefsSchema.default({}),
  financialBasisStatus: OperationsFinancialBasisStatusSchema,
  sourceEventIds: z.array(z.string().min(1).max(180)).default([]),
  observationIds: z.array(z.string().min(1).max(180)).default([]),
  priority: OperationsLedgerEventPrioritySchema.default('medium'),
  version: z.number().int().positive().default(1),
  incidentLocked: z.boolean().default(false),
  lastUpdatedAt: z.string().datetime(),
  lastUpdatedBy: z.string().max(160).optional(),
  review: z
    .object({
      reviewedBy: z.string().max(160).optional(),
      reviewedAt: z.string().datetime().optional(),
      note: z.string().max(1000).optional(),
    })
    .default({}),
  sourceKind: z.literal('operations_rule').optional(),
  genericSource: z.never().optional(),
});

const genericSourceRef=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/u.test(value));
const genericSourceDigest=z.string().regex(/^[a-f0-9]{64}$/);
export const OperationsGenericAlertSourceSchema=z.object({incidentId:genericSourceRef,openingAlertId:genericSourceRef,
  sourceEventId:genericSourceRef,sourceActionableId:genericSourceRef,sourceActionableHash:genericSourceDigest,
  admissionDigest:genericSourceDigest,catalogBindingDigest:genericSourceDigest,
}).strict().refine(value=>value.openingAlertId===value.sourceEventId,'Committed Alert event identity required');
export const OperationsGenericLedgerEventSchema=OperationsRuleLedgerEventSchema.omit({areaId:true,ruleId:true,rulePackId:true,
  sourceKind:true,genericSource:true}).extend({sourceKind:z.literal('generic_alert'),genericSource:OperationsGenericAlertSourceSchema,
  registryId:z.string().min(1).max(160),areaId:z.never().optional(),ruleId:z.never().optional(),rulePackId:z.never().optional(),
  plainLanguageIssue:z.string().min(1).max(240).optional(),limitation:z.string().min(1).max(240).optional(),
  evidenceHealth:OperationsEvidenceHealthSchema.optional(),financialBasisStatus:OperationsFinancialBasisStatusSchema.optional(),
  sourceTimeAssurance:z.enum(['unverified','bounded']),sourceReceivedAt:z.string().datetime(),
}).refine(value=>value.registryId===value.cameraId&&value.sourceEventIds.includes(value.genericSource.sourceEventId),
  'Canonical camera and retained source event required');
export const OperationsLedgerEventSchema=z.union([OperationsRuleLedgerEventSchema,OperationsGenericLedgerEventSchema]);

export const OperationsEscalationSchema = z.object({
  id: z.string().min(1).max(180),
  tenantId: z.string().min(1).max(120),
  siteId: z.string().min(1).max(160),
  eventId: z.string().min(1).max(180),
  channel: z.enum(['in_app', 'email', 'webhook']),
  target: z.string().min(1).max(320),
  status: z.enum(['queued', 'sent', 'failed', 'suppressed']),
  reason: z.string().max(240).optional(),
  createdAt: z.string().datetime(),
});

export const OperationsIdentityEnableRequestSchema = z.object({
  id: z.string().min(1).max(180),
  tenantId: z.string().min(1).max(120),
  siteId: z.string().min(1).max(160),
  cameraId: z.string().min(1).max(160),
  requestedBy: z.string().min(1).max(160),
  requestedAt: z.string().datetime(),
  approvedBy: z.string().max(160).optional(),
  approvedAt: z.string().datetime().optional(),
  status: z.enum(['requested', 'approved', 'rejected', 'revoked']),
  reason: z.string().min(1).max(500),
});

export const OperationsRetentionPolicySchema = z.object({
  tenantId: z.string().min(1).max(120),
  observationRetentionDays: z.number().int().positive().default(30),
  resolvedEventRetentionDays: z.number().int().positive().default(180),
  evidenceMetadataRetentionDays: z.number().int().positive().default(90),
  auditLogRetentionDays: z.number().int().positive().default(365),
  incidentLockRetainsEvidence: z.boolean().default(true),
});

export const OperationsReportRequestSchema = z.object({
  module: z.literal('operations_ledger'),
  siteId: z.string().min(1).max(160),
  from: z.string().datetime(),
  to: z.string().datetime(),
  areaIds: z.array(z.string().min(1).max(160)).default([]),
  sections: z
    .array(
      z.enum(['exceptions', 'resolved', 'evidence_health', 'rule_performance', 'billing_pending']),
    )
    .min(1),
  delivery: z
    .object({
      email: z
        .object({
          enabled: z.boolean().optional(),
          recipients: z.array(z.string().email()).max(100).optional(),
          useConfiguredRecipients: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),
});

export type OperationsRulePackId = z.infer<typeof OperationsRulePackIdSchema>;
export type OperationsLedgerSettings = z.infer<typeof OperationsLedgerSettingsSchema>;
export type OperationsArea = z.infer<typeof OperationsAreaSchema>;
export type OperationsObservation = z.infer<typeof OperationsObservationSchema>;
export type OperationsAreaCameraMapping = z.infer<typeof OperationsAreaCameraMappingSchema>;
export type OperationsContext = z.infer<typeof OperationsContextSchema>;
export type OperationsRule = z.infer<typeof OperationsRuleSchema>;
export type OperationsCameraCapability = z.infer<typeof OperationsCameraCapabilitySchema>;
export type OperationsEvidenceHealth = z.infer<typeof OperationsEvidenceHealthSchema>;
export type OperationsEvidenceHealthReason = z.infer<typeof OperationsEvidenceHealthReasonSchema>;
export type OperationsLedgerEvent = z.infer<typeof OperationsLedgerEventSchema>;
export type OperationsLedgerEventStatus = z.infer<typeof OperationsLedgerEventStatusSchema>;
export type OperationsFinancialBasis = z.infer<typeof OperationsFinancialBasisSchema>;
export type OperationsReportRequest = z.infer<typeof OperationsReportRequestSchema>;
export type OperationsRetentionPolicy = z.infer<typeof OperationsRetentionPolicySchema>;
export type OperationsCalibrationSync = z.infer<typeof OperationsCalibrationSyncSchema>;
export type OperationsLedgerEventContractType = z.infer<
  typeof OperationsLedgerEventContractTypeSchema
>;
export type OperationsLedgerEventContractAction = z.infer<
  typeof OperationsLedgerEventContractActionSchema
>;
export type OperationsLedgerEventContractDecision = z.infer<
  typeof OperationsLedgerEventContractDecisionSchema
>;
export type OperationsLedgerEventContractEnvelope = z.infer<
  typeof OperationsLedgerEventContractEnvelopeSchema
>;
export type OperationsLedgerOutboxStatus = z.infer<typeof OperationsLedgerOutboxStatusSchema>;
export type OperationsLedgerOutboxEvent = z.infer<typeof OperationsLedgerOutboxEventSchema>;

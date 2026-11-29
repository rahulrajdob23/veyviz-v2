/**
 * Pack-14 V2 measurement, binding and rule contracts. Phase A: CONTRACT LOCK ONLY.
 *
 * Nothing in this file is wired to a route, a stream, a collection or a handler. It exists so that
 * Phase B (Topology models + Drawing UI) and Phase C (durable ingestion) build against one fixed
 * shape instead of each inventing their own. Decisions and their reasons live in
 * `docs/adr/ADR-009-drawing-measurement-v2-contract-lock.md`.
 *
 * V1 IS UNTOUCHED. `./ai-rule-measurements` and `./ai-rule-criteria` keep their shapes and their
 * readers for the whole programme; see ADR-009 decision 5.
 *
 * ONE DELIBERATE DEVIATION FROM THE PLAN BODY. Pack-14 §2.1 names the binding's stable key
 * `bindingId`. That identifier is already taken: `bindingId` means an IAM PRINCIPAL BINDING across
 * ten tracked files (`services/iam/src/domain/iam.service.ts`,
 * `services/api-gateway/src/api/iam/*`, `apps/web/components/iam/iam-page.tsx`). Reusing it would
 * make every future grep for either concept return both. The field is `measurementBindingId` here,
 * and the rule's reference list is `measurementBindingIds`.
 */
import { z } from 'zod';
import {
  CameraCalibrationPointSchema,
  CameraCalibrationRuleObjectClassSchema,
} from './camera-calibration';
import { AiRuleEvidenceRefsSchema } from './ai-rule-measurements';

const NonNegativeIntegerSchema = z.number().int().min(0);
const IdentifierSchema = z.string().min(1).max(128);
const IsoInstantSchema = z.string().datetime({ offset: true });

/**
 * Wire limits, pack-14 §2.2. Exported as values because the normalizer, the HTTP door and the
 * bridge must all refuse at the same numbers; three copies of "256 KiB" is three chances to
 * disagree.
 */
export const MEASUREMENT_V2_LIMITS = {
  maxFrameBytes: 256 * 1024,
  maxObservationsPerFrame: 128,
  maxHttpBatchFrames: 100,
  maxHttpBatchBytes: 5 * 1024 * 1024,
  maxFutureClockSkewSeconds: 120,
  maxReplayAgeSeconds: 24 * 60 * 60,
  maxRulePredicates: 16,
  /**
   * The cap on each of the projection's three arrays — and the number the ACTIVATION DOOR refuses
   * at, which is why it is a value rather than a literal on three `.max()` calls. Written as a
   * literal the door and the schema could disagree, and the failure that produces is not a
   * rejected save: a camera that has accumulated more than this can no longer be projected at all,
   * so every later edit of that camera fails inside the transaction that rebuilds it.
   */
  maxProjectionSetSize: 256,
} as const;

/**
 * What AI measures. Pack-14 §2.1's supported kinds, unchanged.
 *
 * `ignore_region` is deliberately absent and stays calibration-only: a detection mask can never
 * produce a measurement, a rule or an alert.
 */
export const MEASUREMENT_KINDS = [
  'occupancy',
  'queue_depth',
  'line_crossing',
  'dwell',
  'restricted_presence',
  'lpr_recognition',
] as const;
export const MeasurementKindSchema = z.enum(MEASUREMENT_KINDS);
export type MeasurementKind = z.infer<typeof MeasurementKindSchema>;

/**
 * Drawing intents that MAY carry an alerting rule.
 *
 * `count_zone` IS IN THIS LIST BY OWNER RULING (2026-08-19): a counting zone must be able to raise
 * an alert when the count crosses a threshold. It is dead end to end today — the backend enum
 * accepts it (`services/topology/src/models/ai-rule-criteria.model.ts:37`), the drawing toolbox
 * offers it (`apps/web/components/drawing/VideoCanvasOverlay.tsx:150`), the criteria panel excludes
 * it (`VideoCanvasOverlay.tsx:619-624`) and the evaluator has no branch for it
 * (`services/analytics/src/services/analytics.service.ts:1484-1513`). The measurement half already
 * works (`analytics.service.ts:1335` resolves it to `event.occupancy`); only the alerting half is
 * missing, and it lands in its own later phase. DO NOT DESIGN IT OUT of these contracts.
 *
 * `ignore_region` is absent for the reason above. `lpr_gate` is present because a rule may
 * reference it, but native LPR policy remains the authority for recognition outcomes.
 */
export const DRAWING_ALERTING_INTENTS = [
  'entry_line',
  'exit_line',
  'passage_line',
  'count_zone',
  'queue_zone',
  'dwell_zone',
  'restricted_zone',
  'lpr_gate',
] as const;
export const DrawingAlertingIntentSchema = z.enum(DRAWING_ALERTING_INTENTS);
export type DrawingAlertingIntent = z.infer<typeof DrawingAlertingIntentSchema>;

/** Which geometry each intent may be drawn as. A line intent can never bind a polygon-only kind. */
export const DRAWING_INTENT_GEOMETRY: Readonly<Record<DrawingAlertingIntent, 'line' | 'polygon'>> =
  {
    entry_line: 'line',
    exit_line: 'line',
    passage_line: 'line',
    lpr_gate: 'line',
    count_zone: 'polygon',
    queue_zone: 'polygon',
    dwell_zone: 'polygon',
    restricted_zone: 'polygon',
  };

/** Which measurement kinds each intent may bind. `count_zone` binds occupancy — its live path. */
export const DRAWING_INTENT_MEASUREMENT_KINDS: Readonly<
  Record<DrawingAlertingIntent, readonly MeasurementKind[]>
> = {
  entry_line: ['line_crossing'],
  exit_line: ['line_crossing'],
  passage_line: ['line_crossing'],
  lpr_gate: ['lpr_recognition'],
  count_zone: ['occupancy'],
  queue_zone: ['queue_depth', 'occupancy'],
  dwell_zone: ['dwell'],
  restricted_zone: ['restricted_presence', 'dwell'],
};

// ─── §2.1 Topology: measurement bindings and rule revisions ──────────────────

/** `DrawingMeasurementBindingV1`, pack-14 §2.1. `bindingId` renamed — see the file header. */
export const DrawingMeasurementBindingV1Schema = z
  .object({
    tenantId: IdentifierSchema,
    siteId: IdentifierSchema,
    registryId: IdentifierSchema,
    cameraId: IdentifierSchema,
    calibrationVersion: z.number().int().positive(),
    geometryId: IdentifierSchema,
    measurementBindingId: IdentifierSchema,
    measurementKind: MeasurementKindSchema,
    intent: DrawingAlertingIntentSchema,
    objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
    requiredCapabilities: z.array(IdentifierSchema).max(16).default([]),
    currentAnalyticsEnabled: z.boolean(),
    historyAnalyticsEnabled: z.boolean(),
    siteOccupancyContribution: z.boolean(),
    freshnessThresholdSeconds: z.number().int().positive().max(86_400),
    enabled: z.boolean(),
    bindingRevisionId: IdentifierSchema,
    bindingHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    createdBy: IdentifierSchema,
    createdAt: IsoInstantSchema,
    updatedBy: IdentifierSchema,
    updatedAt: IsoInstantSchema,
  })
  .strict()
  .superRefine((binding, ctx) => {
    const allowed = DRAWING_INTENT_MEASUREMENT_KINDS[binding.intent];
    if (!allowed.includes(binding.measurementKind)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `intent ${binding.intent} cannot bind measurement kind ${binding.measurementKind}`,
        path: ['measurementKind'],
      });
    }
  });
export type DrawingMeasurementBindingV1 = z.infer<typeof DrawingMeasurementBindingV1Schema>;

/**
 * Rule predicates, pack-14 §2.1. Deliberately a CLOSED union with no expression string anywhere:
 * "No arbitrary JavaScript, expression strings or nested executable scripts."
 *
 * Individual dwell is one composite predicate rather than three loose fields, because
 * `minimumSubjects` + `minimumDwellSeconds` together are what express "at least two people
 * INDIVIDUALLY present for at least 120 seconds" — aggregate dwell can never prove it (appendix 6).
 */
const ComparisonSchema = z.enum(['gte', 'gt', 'lte', 'lt', 'eq']);

export const DrawingRulePredicateSchema = z.discriminatedUnion('predicate', [
  z
    .object({
      predicate: z.literal('occupancy_count'),
      purpose: z.enum(['operational', 'security', 'health']).optional(),
      comparison: ComparisonSchema,
      value: NonNegativeIntegerSchema,
    })
    .strict(),
  z
    .object({
      predicate: z.literal('queue_depth'),
      purpose: z.enum(['operational', 'security', 'health']).optional(),
      comparison: ComparisonSchema,
      value: NonNegativeIntegerSchema,
    })
    .strict(),
  z
    .object({
      predicate: z.literal('line_crossing_count'),
      purpose: z.enum(['operational', 'security', 'health']).optional(),
      comparison: ComparisonSchema,
      value: NonNegativeIntegerSchema,
      direction: z.enum(['in', 'out', 'either']),
      rollingIntervalSeconds: z.number().int().positive().max(86_400),
    })
    .strict(),
  z
    .object({
      predicate: z.literal('presence_count'),
      purpose: z.enum(['operational', 'security', 'health']).optional(),
      comparison: ComparisonSchema,
      value: NonNegativeIntegerSchema,
    })
    .strict(),
  z
    .object({
      predicate: z.literal('individual_dwell'),
      purpose: z.enum(['operational', 'security', 'health']).optional(),
      minimumSubjects: z.number().int().positive(),
      minimumDwellSeconds: z.number().int().positive().max(86_400),
      minimumTrackConfidence: z.number().min(0).max(1).optional(),
    })
    .strict(),
  z
    .object({
      predicate: z.literal('detection_confidence'),
      purpose: z.enum(['operational', 'security', 'health']).optional(),
      minimumConfidence: z.number().min(0).max(1),
    })
    .strict(),
  z
    .object({
      predicate: z.literal('lpr_policy_outcome'),
      purpose: z.enum(['operational', 'security', 'health']).optional(),
      outcome: z.enum(['allowed', 'denied', 'unknown']),
      minimumConfidence: z.number().min(0).max(1).optional(),
    })
    .strict(),
]);
export type DrawingRulePredicate = z.infer<typeof DrawingRulePredicateSchema>;

export const DrawingRuleConditionGroupSchema = z
  .object({
    operator: z.enum(['all', 'any']),
    predicates: z
      .array(DrawingRulePredicateSchema)
      .min(1)
      .max(MEASUREMENT_V2_LIMITS.maxRulePredicates),
  })
  .strict();
export type DrawingRuleConditionGroup = z.infer<typeof DrawingRuleConditionGroupSchema>;

/** Rule schedule controls INCIDENT EXISTENCE only. Notification quiet hours are separate and
 * live on notification policy — pack-14 appendix 4 settled this as two schedules, not three. */
export const DrawingRuleScheduleSchema = z
  .object({
    mode: z.enum(['always_active', 'windows']),
    timezone: z.string().min(1).max(64).refine((timezone) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(0);
        return true;
      } catch {
        return false;
      }
    }, 'Rule schedule timezone must be supported'),
    windows: z
      .array(
        z
          .object({
            days: z
              .array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']))
              .min(1)
              .max(7),
            startMinuteOfDay: z.number().int().min(0).max(1439),
            endMinuteOfDay: z.number().int().min(0).max(1439),
          })
          .strict(),
      )
      .max(32)
      .default([]),
  })
  .strict();

export const DrawingRuleEpisodePolicySchema = z
  .object({
    clearDurationSeconds: z.number().int().min(0).max(86_400),
    cooldownSeconds: z.number().int().min(0).max(86_400),
    evidenceLossGraceSeconds: z.number().int().min(0).max(86_400),
  })
  .strict();

/** `DrawingRuleRevisionV2`, pack-14 §2.1. `alertTypeKey` is OPTIONAL and that is the whole
 * "one rule → zero or one Alert Type" rule (appendix 3): a rule with none is a rule that measures
 * without ever creating an incident. */
export const DrawingRuleEvaluationPolicyV1Schema = z.object({
  version: z.literal(1), mode: z.literal('configured_affected_rules'),
  maxAgeMs: z.number().int().positive().max(MEASUREMENT_V2_LIMITS.maxReplayAgeSeconds * 1000),
  maxSkewMs: z.number().int().positive().max(MEASUREMENT_V2_LIMITS.maxReplayAgeSeconds * 1000),
}).strict().refine(value => value.maxSkewMs <= value.maxAgeMs, 'maxSkewMs exceeds maxAgeMs');

export const DrawingRuleRevisionV2Schema = z
  .object({
    ruleId: IdentifierSchema,
    ruleRevisionId: IdentifierSchema,
    ruleHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    name: z.string().min(1).max(200),
    tenantId: IdentifierSchema,
    registryId: IdentifierSchema,
    cameraId: IdentifierSchema,
    calibrationVersion: z.number().int().positive(),
    geometryId: IdentifierSchema,
    measurementBindingIds: z.array(IdentifierSchema).min(1).max(16),
    condition: DrawingRuleConditionGroupSchema,
    evaluationPolicy: DrawingRuleEvaluationPolicyV1Schema.optional(),
    schedule: DrawingRuleScheduleSchema,
    severityOverride: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    alertTypeKey: IdentifierSchema.optional(),
    episodePolicy: DrawingRuleEpisodePolicySchema,
    enabled: z.boolean(),
    active: z.boolean(),
    reviewStatus: z.enum(['approved', 'review_required']),
    baseRevisionId: IdentifierSchema.optional(),
    updatedBy: IdentifierSchema,
    updatedAt: IsoInstantSchema,
  })
  .strict();
export type DrawingRuleRevisionV2 = z.infer<typeof DrawingRuleRevisionV2Schema>;

// ─── §2.2 Transport-neutral measurement frame ────────────────────────────────

/**
 * Footfall repair, pack-14 §2.4. Cumulative and epoch-stamped rather than a delta, because a delta
 * is replay-sensitive: the same message delivered twice adds twice. Same epoch with decreasing
 * totals is a rejection; a new epoch is a recorded discontinuity, never a silent reset.
 */
export const MeasurementCounterSchema = z
  .object({
    counterEpoch: IdentifierSchema,
    totalIn: NonNegativeIntegerSchema,
    totalOut: NonNegativeIntegerSchema,
  })
  .strict();

const ObservationBaseSchema = z.object({
  geometryId: IdentifierSchema,
  measurementBindingId: IdentifierSchema.optional(),
  bindingRevisionId: IdentifierSchema.optional(),
  bindingHash: z
    .string()
    .regex(/^sha256:[0-9a-f]{64}$/)
    .optional(),
  objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
});

/**
 * One variant per `MEASUREMENT_KINDS` entry, and NO OTHERS. The observation union's discriminator
 * set must stay exactly `MEASUREMENT_KINDS`, because a binding's `measurementKind` is typed from
 * that list: a variant here with no entry there is an observation no drawing can ever bind, and it
 * silently widens `MeasurementObservationV2['measurementKind']` past `MeasurementKind` so a reader
 * that assigns one to the other stops compiling. Pinned by a test — add to both lists or neither.
 *
 * Camera liveness deliberately does NOT live here: staleness is derived from the ABSENCE of
 * measurements against the binding's `freshnessThresholdSeconds`, not from a self-reported
 * availability observation a dead source cannot send anyway.
 */
export const MeasurementObservationV2Schema = z.discriminatedUnion('measurementKind', [
  ObservationBaseSchema.extend({
    measurementKind: z.literal('occupancy'),
    occupancy: NonNegativeIntegerSchema,
  }).strict(),
  ObservationBaseSchema.extend({
    measurementKind: z.literal('queue_depth'),
    queueDepth: NonNegativeIntegerSchema,
    occupancy: NonNegativeIntegerSchema.optional(),
  }).strict(),
  ObservationBaseSchema.extend({
    measurementKind: z.literal('line_crossing'),
    counter: MeasurementCounterSchema,
  }).strict(),
  ObservationBaseSchema.extend({
    measurementKind: z.literal('dwell'),
    /** FALSE means "we could not track individuals", and Product must then NOT infer dwell from
     * aggregate occupancy (appendix 6). An unmeasurable dwell is never an incident. */
    measurable: z.boolean(),
    subjectCount: NonNegativeIntegerSchema.optional(),
    qualifyingSubjectCount: NonNegativeIntegerSchema.optional(),
    maxDwellSeconds: z.number().finite().min(0).optional(),
  }).strict(),
  ObservationBaseSchema.extend({
    measurementKind: z.literal('restricted_presence'),
    occupancy: NonNegativeIntegerSchema,
    dwellSeconds: z.number().finite().min(0).optional(),
  }).strict(),
  ObservationBaseSchema.extend({
    measurementKind: z.literal('lpr_recognition'),
    recognitionRef: IdentifierSchema,
    confidence: z.number().min(0).max(1),
  }).strict(),
]);
export type MeasurementObservationV2 = z.infer<typeof MeasurementObservationV2Schema>;

/**
 * Optional evidence FOR a rule the publisher already evaluated. Product never trusts it as a
 * decision — Analytics evaluates independently and generates the canonical episode. AI does not
 * create a Product `episodeId` (appendix 10).
 */
export const MeasurementRuleEvidenceV2Schema = z
  .object({
    ruleId: IdentifierSchema,
    ruleRevisionId: IdentifierSchema,
    ruleHash: z
      .string()
      .regex(/^sha256:[0-9a-f]{64}$/)
      .optional(),
    thresholdEcho: z.number().finite().optional(),
    subjectCount: NonNegativeIntegerSchema.optional(),
    qualifyingSubjectCount: NonNegativeIntegerSchema.optional(),
    measurable: z.boolean(),
    evidenceRefs: AiRuleEvidenceRefsSchema.optional(),
  })
  .strict();

/**
 * `CanonicalCameraMeasurementFrameV2`, pack-14 §2.2. One frame is ONE camera sampling interval and
 * may carry observations for several drawings — it must not become one Redis entry per drawing.
 *
 * `tenantId` is OPTIONAL here on purpose. Tenant authority comes from the mTLS service client or
 * the tenant-scoped Redis key, never from the payload; when a payload does carry one it must MATCH
 * the authenticated authority, and that comparison belongs to the normalizer, not to this schema.
 * A required `tenantId` here would invite a reader to treat the payload as the authority.
 */
export const CanonicalCameraMeasurementFrameV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    eventId: IdentifierSchema,
    sourceInstanceId: IdentifierSchema,
    sequence: z.number().int().min(0),
    occurredAt: IsoInstantSchema,
    emittedAt: IsoInstantSchema,
    tenantId: IdentifierSchema.optional(),
    registryId: IdentifierSchema,
    calibrationVersion: z.number().int().positive(),
    // Additive execution correlation. Existing V2 transport fixtures can omit it;
    // activated canonical execution requires the complete tuple at the owner door.
    projectionSeq: z.number().int().positive().optional(),
    ruleTargets: z
      .array(
        z
          .object({
            ruleId: IdentifierSchema,
            ruleRevisionId: IdentifierSchema,
            ruleHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
          })
          .strict(),
      )
      .max(MEASUREMENT_V2_LIMITS.maxProjectionSetSize)
      .optional(),
    deliveryMode: z.enum(['live', 'replay']),
    observations: z
      .array(MeasurementObservationV2Schema)
      .min(1)
      .max(MEASUREMENT_V2_LIMITS.maxObservationsPerFrame),
    ruleEvidence: z.array(MeasurementRuleEvidenceV2Schema).max(16).optional(),
  })
  .strict()
  .superRefine((frame, ctx) => {
    const targets = new Set<string>();
    frame.ruleTargets?.forEach((target, index) => {
      if (targets.has(target.ruleId))
        ctx.addIssue({
          code: 'custom',
          path: ['ruleTargets', index, 'ruleId'],
          message: 'Duplicate explicit rule target',
        });
      targets.add(target.ruleId);
    });
    const bindings = new Set<string>();
    frame.observations.forEach((observation, index) => {
      if (observation.bindingRevisionId || observation.bindingHash) {
        if (
          !observation.measurementBindingId ||
          !observation.bindingRevisionId ||
          !observation.bindingHash
        )
          ctx.addIssue({
            code: 'custom',
            path: ['observations', index],
            message: 'Binding execution correlation requires ID, revision and hash together',
          });
      }
      if (observation.measurementBindingId) {
        if (bindings.has(observation.measurementBindingId))
          ctx.addIssue({
            code: 'custom',
            path: ['observations', index, 'measurementBindingId'],
            message: 'Duplicate measurement binding observation',
          });
        bindings.add(observation.measurementBindingId);
      }
    });
  });
export type CanonicalCameraMeasurementFrameV2 = z.infer<
  typeof CanonicalCameraMeasurementFrameV2Schema
>;

// ─── §2.3 Ingest result and stable reason codes ──────────────────────────────

/**
 * One response vocabulary for Redis and HTTP alike, pack-14 §2.3.
 *
 * `duplicate` and `conflict` are NOT the same outcome and must never be collapsed: same event ID
 * with the same payload hash is a harmless redelivery; same event ID with a DIFFERENT hash means a
 * publisher reused an ID for different facts, and that writes a dead letter and creates no
 * projection and no alert.
 */
export const MEASUREMENT_INGEST_RESULTS = [
  'accepted',
  'duplicate',
  'conflict',
  'rejected',
] as const;
export const MeasurementIngestResultSchema = z.enum(MEASUREMENT_INGEST_RESULTS);
export type MeasurementIngestResult = z.infer<typeof MeasurementIngestResultSchema>;

/**
 * Stable, machine-readable rejection reasons. Frozen here as an enum in `libs/shared` deliberately:
 * pack-08 WI-6 asks for exactly this and the bridge's own reasons are still a LOCAL union at
 * `services/redis-publisher-bridge/src/redis-publisher-bridge.ts:3-13`. These are the MEASUREMENT
 * reasons; unifying the bridge's transport reasons with them stays pack-08's work (see the R3
 * absorption map), so this list must not silently absorb them.
 */
export const MEASUREMENT_REJECT_REASONS = [
  'schema_invalid',
  'frame_too_large',
  'too_many_observations',
  'batch_too_large',
  'tenant_mismatch',
  'tenant_unknown',
  'camera_unknown',
  'calibration_unknown',
  'geometry_unknown',
  'binding_unknown',
  'binding_disabled',
  'incompatible_measurement_kind',
  'clock_skew_too_large',
  'replay_too_old',
  'counter_epoch_regressed',
  'configuration_unavailable',
  'configuration_stale',
  'execution_correlation_missing',
  'binding_revision_mismatch',
  'rule_unknown',
  'rule_disabled',
  'rule_revision_mismatch',
  'unsupported_evidence',
  'capability_disabled',
  'stale_replay',
  'source_handover_required',
] as const;
export const MeasurementRejectReasonSchema = z.enum(MEASUREMENT_REJECT_REASONS);
export type MeasurementRejectReason = z.infer<typeof MeasurementRejectReasonSchema>;

export const MeasurementIngestOutcomeSchema = z
  .object({
    eventId: IdentifierSchema,
    result: MeasurementIngestResultSchema,
    reason: MeasurementRejectReasonSchema.optional(),
  })
  .strict()
  .superRefine((outcome, ctx) => {
    if (outcome.result === 'rejected' && !outcome.reason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'a rejected frame must carry a stable reason code',
        path: ['reason'],
      });
    }
  });
export type MeasurementIngestOutcome = z.infer<typeof MeasurementIngestOutcomeSchema>;

/**
 * The nine Analytics-owned V2 collections, pack-14 §2.4.
 *
 * DECLARED HERE AND OWNED BY NOBODY YET, on purpose. R4 requires each to land in
 * `TENANT_PURGE_OWNED_COLLECTIONS` and the data-authority inventory IN THE SAME PR THAT CREATES
 * IT — and none of them is created in Phase A. Adding them to either registry now would declare an
 * owner for a collection that does not exist, which is the exact defect ADR-009 decision 7 removes
 * from `analyticsRollups`. This constant is the checklist Phase C works down, not a registration.
 *
 * THESE ARE THE PHYSICAL, snake_case NAMES. Both registries R4 sends them to hold camelCase
 * LOGICAL names — `runtime_config_topology_snapshots` is declared `'runtimeConfigTopologySnapshots'`
 * in both — and they are diffed against each other by string equality, so entering these strings
 * verbatim registers nothing and reddens the gate. Translate on the way in: `measurement_inbox`
 * becomes `'measurementInbox'`. ADR-009 decision 2 carries the worked example and the one measured
 * exception.
 */
export const MEASUREMENT_V2_ANALYTICS_COLLECTIONS = [
  'measurement_inbox',
  'measurement_current_state',
  'measurement_history',
  'measurement_minute_rollups',
  'measurement_long_rollups',
  'measurement_config_projections',
  'rule_episodes',
  'analytics_business_outbox',
  'measurement_dead_letters',
] as const;
export type MeasurementV2AnalyticsCollection =
  (typeof MEASUREMENT_V2_ANALYTICS_COLLECTIONS)[number];

// ─── Phase B: geometry revisions, activation requests, configuration projection ──
//
// ADDITIVE ONLY. Nothing above this line is edited. In particular the two Phase A shapes
// `DrawingMeasurementBindingV1Schema` and `DrawingRuleRevisionV2Schema` are `.strict()`, so a
// Phase B field cannot be `.extend()`ed onto them without re-declaring the whole object and
// leaving two definitions of one contract to drift apart. `geometryRevisionId` is therefore a
// STORAGE AND PROJECTION field, never a Phase A wire field: a binding and a rule name their
// geometry on the wire as `(calibrationVersion, geometryId)` exactly as Phase A locked it, and the
// projection resolves that pair to the immutable snapshot through one map (below).

/**
 * PURE GEOMETRY, and it is pure because of what is NOT here: no intent, no measurement kind, no
 * threshold, no schedule, no alert. Points and a type.
 *
 * That absence is the whole point of the three-model split. `count_zone` and `dwell_zone` on the
 * same polygon are two bindings and two rules over ONE geometry revision; if intent lived here they
 * would be two polygons, and moving the shape would mean moving it twice.
 *
 * The published calibration remains the authority for geometry (pack-14 §2.1). A geometry revision
 * is an immutable SNAPSHOT taken from it at activation, not a second drawing surface — so
 * republishing a calibration can never silently change what an already-active rule was measuring.
 * Identity is the content hash, so re-activating against unchanged points reuses the revision
 * rather than growing a new one per save.
 */
export const DrawingGeometryRevisionV2Schema = z
  .object({
    tenantId: IdentifierSchema,
    siteId: IdentifierSchema,
    registryId: IdentifierSchema,
    cameraId: IdentifierSchema,
    calibrationVersion: z.number().int().positive(),
    geometryId: IdentifierSchema,
    geometryRevisionId: IdentifierSchema,
    geometryHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    geometryType: z.enum(['line', 'polygon']),
    points: z.array(CameraCalibrationPointSchema).min(2).max(64),
    createdBy: IdentifierSchema,
    createdAt: IsoInstantSchema,
  })
  .strict()
  .superRefine((geometry, ctx) => {
    if (geometry.geometryType === 'polygon' && geometry.points.length < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'a polygon geometry needs at least three points',
        path: ['points'],
      });
    }
    if (geometry.geometryType === 'line' && geometry.points.length !== 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'a line geometry needs exactly two points',
        path: ['points'],
      });
    }
  });
export type DrawingGeometryRevisionV2 = z.infer<typeof DrawingGeometryRevisionV2Schema>;

/**
 * What a client sends. Server-assigned identity — revision ids, hashes, actor, timestamps, and the
 * tenant/site/camera the authenticated request already fixes — is never accepted from a body.
 *
 * `baseRevisionId` is the optimistic-concurrency token, absent on the first activation of a rule or
 * binding and required thereafter. Absent-when-one-exists is a 409, not a silent overwrite:
 * "I did not know there was one" and "I know and I am replacing it" are different intentions.
 */
export const DrawingGeometryActivationRequestSchema = z
  .object({
    calibrationVersion: z.number().int().positive(),
    geometryId: IdentifierSchema,
  })
  .strict();
export type DrawingGeometryActivationRequest = z.infer<
  typeof DrawingGeometryActivationRequestSchema
>;

export const DrawingMeasurementBindingActivationRequestSchema = z
  .object({
    measurementBindingId: IdentifierSchema.optional(),
    baseRevisionId: IdentifierSchema.optional(),
    calibrationVersion: z.number().int().positive(),
    geometryId: IdentifierSchema,
    measurementKind: MeasurementKindSchema,
    intent: DrawingAlertingIntentSchema,
    objectClass: CameraCalibrationRuleObjectClassSchema.default('person'),
    requiredCapabilities: z.array(IdentifierSchema).max(16).default([]),
    currentAnalyticsEnabled: z.boolean().default(true),
    historyAnalyticsEnabled: z.boolean().default(true),
    siteOccupancyContribution: z.boolean().default(false),
    freshnessThresholdSeconds: z.number().int().positive().max(86_400),
    enabled: z.boolean().default(true),
  })
  .strict();
export type DrawingMeasurementBindingActivationRequest = z.infer<
  typeof DrawingMeasurementBindingActivationRequestSchema
>;

export const DrawingRuleActivationRequestSchema = z
  .object({
    ruleId: IdentifierSchema.optional(),
    baseRevisionId: IdentifierSchema.optional(),
    name: z.string().min(1).max(200),
    calibrationVersion: z.number().int().positive(),
    geometryId: IdentifierSchema,
    measurementBindingIds: z.array(IdentifierSchema).min(1).max(16),
    condition: DrawingRuleConditionGroupSchema,
    evaluationPolicy: DrawingRuleEvaluationPolicyV1Schema.optional(),
    schedule: DrawingRuleScheduleSchema,
    severityOverride: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    alertTypeKey: IdentifierSchema.optional(),
    episodePolicy: DrawingRuleEpisodePolicySchema,
    enabled: z.boolean().default(true),
    reviewStatus: z.enum(['approved', 'review_required']).default('approved'),
  })
  .strict();
export type DrawingRuleActivationRequest = z.infer<typeof DrawingRuleActivationRequestSchema>;

// Draft IDs are stable before activation; revision/version/hash fields remain owner-created.
export const DrawingRuleSetDraftSchema = z
  .object({
    schemaVersion: z.literal('2'),
    bindings: z
      .array(
        DrawingMeasurementBindingActivationRequestSchema.omit({ calibrationVersion: true }).extend({
          measurementBindingId: IdentifierSchema,
        }),
      )
      .max(MEASUREMENT_V2_LIMITS.maxProjectionSetSize),
    rules: z
      .array(
        DrawingRuleActivationRequestSchema.omit({ calibrationVersion: true }).extend({
          ruleId: IdentifierSchema,
        }),
      )
      .max(MEASUREMENT_V2_LIMITS.maxProjectionSetSize),
  })
  .strict()
  .superRefine((draft, ctx) => {
    const bindingIds = new Set<string>(),
      ruleIds = new Set<string>();
    draft.bindings.forEach((binding, index) => {
      if (!DRAWING_INTENT_MEASUREMENT_KINDS[binding.intent].includes(binding.measurementKind))
        ctx.addIssue({
          code: 'custom',
          path: ['bindings', index, 'measurementKind'],
          message: 'Measurement kind is incompatible with intent',
        });
      if (bindingIds.has(binding.measurementBindingId))
        ctx.addIssue({
          code: 'custom',
          path: ['bindings', index, 'measurementBindingId'],
          message: 'Duplicate measurement binding ID',
        });
      bindingIds.add(binding.measurementBindingId);
    });
    draft.rules.forEach((rule, index) => {
      if (ruleIds.has(rule.ruleId))
        ctx.addIssue({
          code: 'custom',
          path: ['rules', index, 'ruleId'],
          message: 'Duplicate rule ID',
        });
      ruleIds.add(rule.ruleId);
      if (new Set(rule.measurementBindingIds).size !== rule.measurementBindingIds.length)
        ctx.addIssue({
          code: 'custom',
          path: ['rules', index, 'measurementBindingIds'],
          message: 'Duplicate binding reference',
        });
      rule.measurementBindingIds.forEach((id, bindingIndex) => {
        const binding = draft.bindings.find((entry) => entry.measurementBindingId === id);
        if (
          !binding ||
          binding.geometryId !== rule.geometryId ||
          (rule.enabled && !binding.enabled)
        )
          ctx.addIssue({
            code: 'custom',
            path: ['rules', index, 'measurementBindingIds', bindingIndex],
            message: 'Rule requires a compatible binding on its geometry',
          });
      });
    });
  });
export type DrawingRuleSetDraft = z.infer<typeof DrawingRuleSetDraftSchema>;

/**
 * The durable Topology → Analytics configuration projection, pack-14 §2.1 / ADR-009 decision 1.
 *
 * ONE CAMERA, ONE CALIBRATION VERSION, THE WHOLE ACTIVE SET — never a delta. A delta stream needs
 * the reader to have seen every earlier entry; a whole-set projection lets Analytics recover from
 * any gap by taking the newest row, which is the recovery property the whole thing exists for.
 * `projectionSeq` is per tenant and strictly increasing, so a reader can DETECT the gap it then
 * does not need to replay.
 *
 * The two `geometryRevisionIdBy…` maps are how a `.strict()` Phase A binding or rule reaches its
 * immutable geometry snapshot without either shape being re-declared — see the section header.
 *
 * THEY ARE KEYED ON THE BINDING AND THE RULE, NEVER ON `geometryId`, AND THAT IS THE FIX FOR A
 * MEASURED DEFECT. A `geometryId` names a shape in the published calibration and several geometry
 * REVISIONS can carry it: republish the calibration with the polygon moved and the old revision
 * stays behind for the rules already bound to it. A map keyed on `geometryId` then has one slot
 * for two answers, and last-write-wins silently rebinds an active rule to another rule's points.
 * `measurementBindingId` and `ruleId` are unique per active row by the partial unique indexes on
 * those collections, so keying on them cannot collide inside one projection. `geometries` is
 * resolved by `geometryRevisionId`, which is unique per tenant.
 */
export const MeasurementConfigProjectionV2Schema = z
  .object({
    tenantId: IdentifierSchema,
    siteId: IdentifierSchema,
    registryId: IdentifierSchema,
    cameraId: IdentifierSchema,
    calibrationVersion: z.number().int().positive(),
    projectionSeq: z.number().int().positive(),
    projectedAt: IsoInstantSchema,
    geometries: z
      .array(DrawingGeometryRevisionV2Schema)
      .max(MEASUREMENT_V2_LIMITS.maxProjectionSetSize),
    bindings: z
      .array(DrawingMeasurementBindingV1Schema)
      .max(MEASUREMENT_V2_LIMITS.maxProjectionSetSize),
    rules: z.array(DrawingRuleRevisionV2Schema).max(MEASUREMENT_V2_LIMITS.maxProjectionSetSize),
    geometryRevisionIdByMeasurementBindingId: z.record(IdentifierSchema, IdentifierSchema),
    geometryRevisionIdByRuleId: z.record(IdentifierSchema, IdentifierSchema),
  })
  .strict();
export type MeasurementConfigProjectionV2 = z.infer<typeof MeasurementConfigProjectionV2Schema>;

/** Authenticated runtime owner's current execution boundary, distinct from
 * worker application/readiness receipts. Expand only with reviewed evaluator support. */
export const DrawingRuntimeCapabilitiesV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    tenantId: IdentifierSchema,
    evaluatorVersion: z.literal('scalar-v2-1'),
    available: z.boolean(),
    // Legacy available retains evaluator readiness; acquisition can be independently enabled.
    acquisitionAvailable: z.boolean().optional(),
    ruleEvaluationAvailable: z.boolean().optional(),
    warnings: z.array(z.literal('count_only_evaluation_disabled')).max(1).optional(),
    configuredEvaluationGate: z.enum(['issued_configured_evaluation_authority_unavailable', 'requires_current_issued_camera_proof']).optional(),
    supportedPredicates: z.array(z.enum(['queue_depth', 'occupancy_count'])).max(2),
    supportedMeasurementKinds: z.array(MeasurementKindSchema).max(MEASUREMENT_KINDS.length),
  })
  .strict();
export type DrawingRuntimeCapabilitiesV2 = z.infer<typeof DrawingRuntimeCapabilitiesV2Schema>;

// Private capability response between the two owners. Public calibration keeps its existing shape.
export const DrawingRuntimeCommissioningV2Schema = DrawingRuntimeCapabilitiesV2Schema.extend({
  exactCrossingScope: z.object({
    registryId: IdentifierSchema,
    boundaryIds: z.array(IdentifierSchema).min(1).max(MEASUREMENT_V2_LIMITS.maxProjectionSetSize),
  }).strict().optional(),
});
export type DrawingRuntimeCommissioningV2 = z.infer<typeof DrawingRuntimeCommissioningV2Schema>;

export function isCountOnlyCrossingSet(
  set: {
    bindings: ReadonlyArray<Pick<DrawingRuleSetDraft['bindings'][number], 'measurementKind' | 'geometryId' | 'objectClass'>>;
    rules: ReadonlyArray<Pick<DrawingRuleSetDraft['rules'][number], 'enabled'>>;
  },
  boundaryIds: readonly string[],
) {
  return boundaryIds.length > 0 && set.rules.every(rule => !rule.enabled) &&
    set.bindings.every(binding => binding.measurementKind === 'line_crossing' &&
      binding.objectClass === 'person' && boundaryIds.includes(binding.geometryId));
}

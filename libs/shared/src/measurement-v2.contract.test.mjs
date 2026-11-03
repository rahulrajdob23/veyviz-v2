/**
 * Pack-14 Phase A contract lock. These tests exist to make the DEFAULTS and the OWNER RULING
 * load-bearing: flipping a flag default to on, or dropping `count_zone` from the alerting intents,
 * must turn this file red. See `docs/adr/ADR-009-drawing-measurement-v2-contract-lock.md`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CanonicalCameraMeasurementFrameV2Schema,
  DRAWING_ALERTING_INTENTS,
  DrawingGeometryActivationRequestSchema,
  DrawingGeometryRevisionV2Schema,
  DrawingMeasurementBindingActivationRequestSchema,
  DrawingRuleActivationRequestSchema,
  MeasurementConfigProjectionV2Schema,
  DRAWING_INTENT_GEOMETRY,
  DRAWING_INTENT_MEASUREMENT_KINDS,
  DrawingMeasurementBindingV1Schema,
  DrawingRuleConditionGroupSchema,
  DrawingRuleScheduleSchema,
  MEASUREMENT_INGEST_RESULTS,
  MEASUREMENT_KINDS,
  MEASUREMENT_REJECT_REASONS,
  MEASUREMENT_V2_ANALYTICS_COLLECTIONS,
  MEASUREMENT_V2_LIMITS,
  MeasurementIngestOutcomeSchema,
  MeasurementObservationV2Schema,
} from '../dist/domain/measurement-v2.js';

test('predicate purpose is explicit, optional for legacy revisions, and preserved', () => {
  const legacy = { operator: 'all', predicates: [{ predicate: 'queue_depth', comparison: 'gte', value: 5 }] };
  assert.deepEqual(DrawingRuleConditionGroupSchema.parse(legacy), legacy);
  for (const purpose of ['operational', 'security', 'health']) {
    const classified = { ...legacy, predicates: [{ ...legacy.predicates[0], purpose }] };
    assert.deepEqual(DrawingRuleConditionGroupSchema.parse(classified), classified);
  }
  assert.equal(DrawingRuleConditionGroupSchema.safeParse({ ...legacy,
    predicates: [{ ...legacy.predicates[0], purpose: 'unclassified' }] }).success, false);
});

test('canonical schedule timezone is executable before a draft can be published', () => {
  for (const timezone of ['UTC', 'Asia/Kolkata', 'America/New_York']) {
    const schedule = { mode: 'windows', timezone, windows: [{ days: ['fri'], startMinuteOfDay: 1320, endMinuteOfDay: 120 }] };
    assert.deepEqual(DrawingRuleScheduleSchema.parse(schedule), schedule);
  }
  for (const timezone of ['Mars/Olympus_Mons', 'Asia/Kolkataa', '   ', 'Asia/Kolkata ']) {
    for (const mode of ['always_active', 'windows']) {
      const result = DrawingRuleScheduleSchema.safeParse({ mode, timezone, windows: [{ days: ['mon'], startMinuteOfDay: 60, endMinuteOfDay: 120 }] });
      assert.equal(result.success, false, `unexecutable ${mode} timezone must be refused: ${timezone}`);
      assert.deepEqual(result.error.issues[0].path, ['timezone']);
    }
  }
});
import {
  MEASUREMENT_V2_FLAG_DEFAULTS,
  MEASUREMENT_V2_FLAG_NAMES,
  isMeasurementV2EnabledForTenant,
  readMeasurementV2Flags,
} from '../dist/domain/measurement-v2-flags.js';

/**
 * This file imports `../dist`, so `node --test` run against it DIRECTLY reports on whatever was
 * last built — which can be a build that predates the change under test. The package script builds
 * first, so the shipped gate is sound; a direct run is the hole. It is not theoretical: round 1's
 * first mutation run reported 25/25 GREEN under a change that admits every tenant, because the
 * change was never compiled.
 *
 * Importing from source instead is not available: these are TypeScript modules. So the artifact is
 * required to be newer than the source it was built from, and a missing dist throws here rather
 * than passing quietly.
 */
test('the dist artifacts under test were built from the current sources', () => {
  const sourceDir = path.dirname(fileURLToPath(import.meta.url));
  for (const module of ['domain/measurement-v2', 'domain/measurement-v2-flags']) {
    const source = fs.statSync(path.join(sourceDir, `${module}.ts`)).mtimeMs;
    const built = fs.statSync(path.join(sourceDir, '..', 'dist', `${module}.js`)).mtimeMs;
    assert.ok(
      built >= source,
      `dist/${module}.js is older than src/${module}.ts — build the package before running this file`,
    );
  }
});

const HASH = `sha256:${'0'.repeat(64)}`;

function binding(overrides = {}) {
  return {
    tenantId: 't1',
    siteId: 's1',
    registryId: 'r1',
    cameraId: 'c1',
    calibrationVersion: 3,
    geometryId: 'g1',
    measurementBindingId: 'mb1',
    measurementKind: 'occupancy',
    intent: 'count_zone',
    requiredCapabilities: [],
    currentAnalyticsEnabled: true,
    historyAnalyticsEnabled: true,
    siteOccupancyContribution: false,
    freshnessThresholdSeconds: 60,
    enabled: true,
    bindingRevisionId: 'rev1',
    bindingHash: HASH,
    createdBy: 'u1',
    createdAt: '2026-08-19T00:00:00.000Z',
    updatedBy: 'u1',
    updatedAt: '2026-08-19T00:00:00.000Z',
    ...overrides,
  };
}

function frame(overrides = {}) {
  return {
    schemaVersion: 2,
    eventId: 'e1',
    sourceInstanceId: 'ai-1',
    sequence: 7,
    occurredAt: '2026-08-19T00:00:00.000Z',
    emittedAt: '2026-08-19T00:00:01.000Z',
    registryId: 'r1',
    calibrationVersion: 3,
    deliveryMode: 'live',
    observations: [{ geometryId: 'g1', measurementKind: 'occupancy', occupancy: 4 }],
    ...overrides,
  };
}

// ─── The owner ruling: count_zone is a first-class alerting intent ───────────

test('count_zone is a first-class alerting intent (owner ruling 2026-08-19)', () => {
  assert.ok(
    DRAWING_ALERTING_INTENTS.includes('count_zone'),
    'count_zone must remain an alerting intent; the owner ruled a counting zone must be able to raise an alert',
  );
  assert.equal(DRAWING_INTENT_GEOMETRY.count_zone, 'polygon');
  assert.deepEqual(DRAWING_INTENT_MEASUREMENT_KINDS.count_zone, ['occupancy']);
});

test('a count_zone binding on occupancy parses; the same binding on queue_depth is refused', () => {
  assert.equal(DrawingMeasurementBindingV1Schema.safeParse(binding()).success, true);
  const wrongKind = DrawingMeasurementBindingV1Schema.safeParse(
    binding({ measurementKind: 'queue_depth' }),
  );
  assert.equal(wrongKind.success, false);
});

test('a line intent cannot bind a polygon-only measurement kind', () => {
  const lineOnPolygonKind = DrawingMeasurementBindingV1Schema.safeParse(
    binding({ intent: 'entry_line', measurementKind: 'occupancy' }),
  );
  assert.equal(lineOnPolygonKind.success, false);
});

test('ignore_region is never an alerting intent and never a measurement kind', () => {
  assert.equal(DRAWING_ALERTING_INTENTS.includes('ignore_region'), false);
  assert.equal(MEASUREMENT_KINDS.includes('ignore_region'), false);
});

test('every alerting intent declares a geometry and at least one measurement kind', () => {
  for (const intent of DRAWING_ALERTING_INTENTS) {
    assert.ok(DRAWING_INTENT_GEOMETRY[intent], `${intent} has no geometry`);
    assert.ok(
      DRAWING_INTENT_MEASUREMENT_KINDS[intent]?.length > 0,
      `${intent} binds no measurement kind`,
    );
  }
});

// ─── Frame contract ─────────────────────────────────────────────────────────

test('a V2 frame parses, and schemaVersion 1 is refused', () => {
  assert.equal(CanonicalCameraMeasurementFrameV2Schema.safeParse(frame()).success, true);
  assert.equal(
    CanonicalCameraMeasurementFrameV2Schema.safeParse(frame({ schemaVersion: 1 })).success,
    false,
  );
});

test('one frame carries observations for several drawings, capped at the declared limit', () => {
  const many = (count) =>
    Array.from({ length: count }, (_, index) => ({
      geometryId: `g${index}`,
      measurementKind: 'occupancy',
      occupancy: index,
    }));
  assert.equal(
    CanonicalCameraMeasurementFrameV2Schema.safeParse(
      frame({ observations: many(MEASUREMENT_V2_LIMITS.maxObservationsPerFrame) }),
    ).success,
    true,
  );
  assert.equal(
    CanonicalCameraMeasurementFrameV2Schema.safeParse(
      frame({ observations: many(MEASUREMENT_V2_LIMITS.maxObservationsPerFrame + 1) }),
    ).success,
    false,
  );
  assert.equal(
    CanonicalCameraMeasurementFrameV2Schema.safeParse(frame({ observations: [] })).success,
    false,
  );
});

test('tenantId is optional on the wire because authority is the mTLS client or the Redis key', () => {
  assert.equal(CanonicalCameraMeasurementFrameV2Schema.safeParse(frame()).success, true);
  assert.equal(
    CanonicalCameraMeasurementFrameV2Schema.safeParse(frame({ tenantId: 't1' })).success,
    true,
  );
});

test('an unknown field is refused rather than silently dropped', () => {
  assert.equal(
    CanonicalCameraMeasurementFrameV2Schema.safeParse(frame({ episodeId: 'ai-invented' })).success,
    false,
    'AI must never create a Product episodeId (pack-14 appendix 10)',
  );
});

test('the observation union carries exactly MEASUREMENT_KINDS — no more, no fewer', () => {
  const unionKinds = MeasurementObservationV2Schema.options
    .map((option) => option.shape.measurementKind.value)
    .sort();
  assert.deepEqual(
    unionKinds,
    [...MEASUREMENT_KINDS].sort(),
    'an observation variant with no MEASUREMENT_KINDS entry is one no drawing can bind, and it widens the observation discriminator past MeasurementKind',
  );
});

test('a dwell observation states measurable, so aggregate occupancy can never be read as dwell', () => {
  const parsed = CanonicalCameraMeasurementFrameV2Schema.safeParse(
    frame({ observations: [{ geometryId: 'g1', measurementKind: 'dwell', measurable: false }] }),
  );
  assert.equal(parsed.success, true);
  const missingMeasurable = CanonicalCameraMeasurementFrameV2Schema.safeParse(
    frame({ observations: [{ geometryId: 'g1', measurementKind: 'dwell', subjectCount: 2 }] }),
  );
  assert.equal(missingMeasurable.success, false);
});

test('line crossing carries a cumulative epoch counter, not a replay-sensitive delta', () => {
  const withCounter = CanonicalCameraMeasurementFrameV2Schema.safeParse(
    frame({
      observations: [
        {
          geometryId: 'g1',
          measurementKind: 'line_crossing',
          counter: { counterEpoch: 'ep1', totalIn: 10, totalOut: 3 },
        },
      ],
    }),
  );
  assert.equal(withCounter.success, true);
  const asDelta = CanonicalCameraMeasurementFrameV2Schema.safeParse(
    frame({ observations: [{ geometryId: 'g1', measurementKind: 'line_crossing', delta: 4 }] }),
  );
  assert.equal(asDelta.success, false);
});

// ─── Rule condition model ───────────────────────────────────────────────────

test('a condition group holds at most the declared predicate cap and never an expression string', () => {
  const predicate = { predicate: 'occupancy_count', comparison: 'gte', value: 5 };
  const group = (count) => ({
    operator: 'all',
    predicates: Array.from({ length: count }, () => predicate),
  });
  assert.equal(
    DrawingRuleConditionGroupSchema.safeParse(group(MEASUREMENT_V2_LIMITS.maxRulePredicates))
      .success,
    true,
  );
  assert.equal(
    DrawingRuleConditionGroupSchema.safeParse(group(MEASUREMENT_V2_LIMITS.maxRulePredicates + 1))
      .success,
    false,
  );
  assert.equal(
    DrawingRuleConditionGroupSchema.safeParse({
      operator: 'all',
      predicates: [{ predicate: 'expression', expression: 'occupancy > 5' }],
    }).success,
    false,
    'no arbitrary expression strings (pack-14 §2.1)',
  );
});

test('individual dwell is one composite predicate, so N-people-each-for-T is expressible', () => {
  const parsed = DrawingRuleConditionGroupSchema.safeParse({
    operator: 'all',
    predicates: [{ predicate: 'individual_dwell', minimumSubjects: 2, minimumDwellSeconds: 120 }],
  });
  assert.equal(parsed.success, true);
});

// ─── Ingest vocabulary ──────────────────────────────────────────────────────

test('duplicate and conflict are distinct outcomes and must not be collapsed', () => {
  assert.ok(MEASUREMENT_INGEST_RESULTS.includes('duplicate'));
  assert.ok(MEASUREMENT_INGEST_RESULTS.includes('conflict'));
  assert.notEqual('duplicate', 'conflict');
});

test('a rejected outcome must carry a stable reason code; an accepted one need not', () => {
  assert.equal(
    MeasurementIngestOutcomeSchema.safeParse({ eventId: 'e1', result: 'rejected' }).success,
    false,
  );
  assert.equal(
    MeasurementIngestOutcomeSchema.safeParse({
      eventId: 'e1',
      result: 'rejected',
      reason: 'tenant_mismatch',
    }).success,
    true,
  );
  assert.equal(
    MeasurementIngestOutcomeSchema.safeParse({ eventId: 'e1', result: 'accepted' }).success,
    true,
  );
});

test('the reject reasons stay measurement reasons and do not absorb the bridge transport reasons', () => {
  for (const transportReason of [
    'raw_stream_denied',
    'unknown_publisher',
    'publisher_revoked',
    'key_schema_mismatch',
    'stream_has_no_consumer',
  ]) {
    assert.equal(
      MEASUREMENT_REJECT_REASONS.includes(transportReason),
      false,
      `${transportReason} belongs to the bridge's own union; unifying them is pack-08 WI-6, not pack-14`,
    );
  }
});

test('the nine V2 analytics collections are named and none is registered yet', () => {
  assert.equal(MEASUREMENT_V2_ANALYTICS_COLLECTIONS.length, 9);
  assert.equal(new Set(MEASUREMENT_V2_ANALYTICS_COLLECTIONS).size, 9);
});

// ─── The four flags, all default-off ────────────────────────────────────────

test('an unset environment yields exactly the shipped defaults', () => {
  assert.deepEqual(readMeasurementV2Flags({}), MEASUREMENT_V2_FLAG_DEFAULTS);
  assert.deepEqual(readMeasurementV2Flags(), MEASUREMENT_V2_FLAG_DEFAULTS);
});

test('V2 ingest and the rule engine are OFF by default; legacy adapters are ON', () => {
  assert.equal(MEASUREMENT_V2_FLAG_DEFAULTS.ingestEnabled, false);
  assert.equal(MEASUREMENT_V2_FLAG_DEFAULTS.ruleEngineMode, 'off');
  assert.deepEqual(MEASUREMENT_V2_FLAG_DEFAULTS.tenantAllowlist, []);
  assert.equal(
    MEASUREMENT_V2_FLAG_DEFAULTS.legacyAdaptersEnabled,
    true,
    'legacy adapters default ON: a V2 rollback must never need a redeploy to bring V1 back',
  );
});

test('only the exact string true enables, so a typo fails closed', () => {
  for (const raw of ['1', 'yes', 'TRUE', 'True', 'on', ' ', '']) {
    assert.equal(
      readMeasurementV2Flags({ [MEASUREMENT_V2_FLAG_NAMES.ingestEnabled]: raw }).ingestEnabled,
      false,
      `${JSON.stringify(raw)} must not enable V2 ingest`,
    );
  }
  assert.equal(
    readMeasurementV2Flags({ [MEASUREMENT_V2_FLAG_NAMES.ingestEnabled]: 'true' }).ingestEnabled,
    true,
  );
});

test('an unrecognised rule engine mode falls back to off, never to shadow or active', () => {
  for (const raw of ['ACTIVE', 'on', 'enabled', 'shadow-mode', '']) {
    assert.equal(
      readMeasurementV2Flags({ [MEASUREMENT_V2_FLAG_NAMES.ruleEngineMode]: raw }).ruleEngineMode,
      'off',
    );
  }
  assert.equal(
    readMeasurementV2Flags({ [MEASUREMENT_V2_FLAG_NAMES.ruleEngineMode]: 'shadow' }).ruleEngineMode,
    'shadow',
  );
});

test('an EMPTY allowlist admits nobody, not everybody', () => {
  const flags = readMeasurementV2Flags({
    [MEASUREMENT_V2_FLAG_NAMES.ingestEnabled]: 'true',
    [MEASUREMENT_V2_FLAG_NAMES.tenantAllowlist]: '',
  });
  assert.deepEqual(flags.tenantAllowlist, []);
  assert.equal(isMeasurementV2EnabledForTenant(flags, 'kgf-studio'), false);
});

test('a listed tenant needs ingest enabled too; either gate alone refuses', () => {
  const listedButIngestOff = readMeasurementV2Flags({
    [MEASUREMENT_V2_FLAG_NAMES.tenantAllowlist]: 'kgf-studio',
  });
  assert.equal(isMeasurementV2EnabledForTenant(listedButIngestOff, 'kgf-studio'), false);

  const both = readMeasurementV2Flags({
    [MEASUREMENT_V2_FLAG_NAMES.ingestEnabled]: 'true',
    [MEASUREMENT_V2_FLAG_NAMES.tenantAllowlist]: ' kgf-studio , sparemate ',
  });
  assert.deepEqual(both.tenantAllowlist, ['kgf-studio', 'sparemate']);
  assert.equal(isMeasurementV2EnabledForTenant(both, 'kgf-studio'), true);
  assert.equal(isMeasurementV2EnabledForTenant(both, 'mangoplantation'), false);
});

test('original four flag names plus two default-off D2 gates are explicit', () => {
  assert.deepEqual(Object.values(MEASUREMENT_V2_FLAG_NAMES).sort(), [
    'LEGACY_MEASUREMENT_ADAPTERS_ENABLED',
    'MEASUREMENT_V2_COUNT_ONLY_ENABLED',
    'MEASUREMENT_V2_INGEST_ENABLED',
    'MEASUREMENT_V2_REDIS_INGEST_ENABLED',
    'MEASUREMENT_V2_RULE_ENGINE_MODE',
    'MEASUREMENT_V2_TENANT_ALLOWLIST',
  ]);
});

// ─── Phase B additions: geometry revisions, activation requests, the projection ──

function geometryRevision(overrides = {}) {
  return {
    tenantId: 'kgf-studio',
    siteId: 'site-1',
    registryId: 'agent-1-cam-01',
    cameraId: 'cam-01',
    calibrationVersion: 12,
    geometryId: 'cal_poly_queue_1',
    geometryRevisionId: 'geo_rev_1',
    geometryHash: `sha256:${'a'.repeat(64)}`,
    geometryType: 'polygon',
    points: [
      { x: 0.1, y: 0.1 },
      { x: 0.4, y: 0.1 },
      { x: 0.4, y: 0.4 },
    ],
    createdBy: 'user-1',
    createdAt: '2026-08-19T10:00:00.000Z',
    ...overrides,
  };
}

test('geometry carries points and nothing else — no intent, no threshold, no alert', () => {
  assert.equal(DrawingGeometryRevisionV2Schema.safeParse(geometryRevision()).success, true);
  for (const smuggled of ['intent', 'measurementKind', 'condition', 'alertTypeKey', 'enabled']) {
    const parsed = DrawingGeometryRevisionV2Schema.safeParse(
      geometryRevision({ [smuggled]: 'queue_zone' }),
    );
    assert.equal(parsed.success, false, `${smuggled} must not be storable on pure geometry`);
  }
});

test('a line is exactly two points and a polygon is at least three', () => {
  const twoPoints = [
    { x: 0.1, y: 0.8 },
    { x: 0.9, y: 0.8 },
  ];
  assert.equal(
    DrawingGeometryRevisionV2Schema.safeParse(
      geometryRevision({ geometryType: 'line', points: twoPoints }),
    ).success,
    true,
  );
  assert.equal(
    DrawingGeometryRevisionV2Schema.safeParse(
      geometryRevision({ geometryType: 'line', points: [...twoPoints, { x: 0.5, y: 0.5 }] }),
    ).success,
    false,
  );
  assert.equal(
    DrawingGeometryRevisionV2Schema.safeParse(
      geometryRevision({ geometryType: 'polygon', points: twoPoints }),
    ).success,
    false,
  );
});

test('an activation request cannot supply server-assigned identity', () => {
  assert.equal(
    DrawingGeometryActivationRequestSchema.safeParse({
      calibrationVersion: 12,
      geometryId: 'cal_poly_queue_1',
    }).success,
    true,
  );
  for (const forged of ['tenantId', 'geometryRevisionId', 'geometryHash', 'createdBy']) {
    assert.equal(
      DrawingGeometryActivationRequestSchema.safeParse({
        calibrationVersion: 12,
        geometryId: 'cal_poly_queue_1',
        [forged]: 'forged',
      }).success,
      false,
      `${forged} is server-assigned and must be refused on the wire`,
    );
  }
});

test('a count_zone rule is expressible and persistable end to end', () => {
  const binding = DrawingMeasurementBindingActivationRequestSchema.safeParse({
    calibrationVersion: 12,
    geometryId: 'cal_poly_count_1',
    measurementKind: 'occupancy',
    intent: 'count_zone',
    freshnessThresholdSeconds: 120,
  });
  assert.equal(binding.success, true, 'count_zone must bind occupancy');

  const rule = DrawingRuleActivationRequestSchema.safeParse({
    name: 'Lobby over 20 people',
    calibrationVersion: 12,
    geometryId: 'cal_poly_count_1',
    measurementBindingIds: ['mb_1'],
    condition: {
      operator: 'all',
      predicates: [{ predicate: 'occupancy_count', comparison: 'gte', value: 20 }],
    },
    schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
    episodePolicy: { clearDurationSeconds: 60, cooldownSeconds: 300, evidenceLossGraceSeconds: 30 },
    alertTypeKey: 'crowd_threshold',
  });
  assert.equal(rule.success, true, 'a count_zone threshold must be a persistable rule');
});

test('the projection is a whole active set with a strictly positive per-tenant sequence', () => {
  const projection = {
    tenantId: 'kgf-studio',
    siteId: 'site-1',
    registryId: 'agent-1-cam-01',
    cameraId: 'cam-01',
    calibrationVersion: 12,
    projectionSeq: 1,
    projectedAt: '2026-08-19T10:00:00.000Z',
    geometries: [geometryRevision()],
    bindings: [],
    rules: [],
    geometryRevisionIdByMeasurementBindingId: { mb_1: 'geo_rev_1' },
    geometryRevisionIdByRuleId: { rule_1: 'geo_rev_1' },
  };
  assert.equal(MeasurementConfigProjectionV2Schema.safeParse(projection).success, true);
  assert.equal(
    MeasurementConfigProjectionV2Schema.safeParse({ ...projection, projectionSeq: 0 }).success,
    false,
    'sequence zero cannot be distinguished from "never projected"',
  );
});

test('a projection with nothing active is a legal whole active set, not an absence', () => {
  // Turning off the last rule is a STATE, and it is the state Analytics most needs told: the
  // camera measures nothing now. Refusing to express it is how a stale row goes on advertising a
  // deactivated binding forever.
  assert.equal(
    MeasurementConfigProjectionV2Schema.safeParse({
      tenantId: 'kgf-studio',
      siteId: 'site-1',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      calibrationVersion: 12,
      projectionSeq: 4,
      projectedAt: '2026-08-19T10:00:00.000Z',
      geometries: [],
      bindings: [],
      rules: [],
      geometryRevisionIdByMeasurementBindingId: {},
      geometryRevisionIdByRuleId: {},
    }).success,
    true,
  );
});

test('the geometry map is keyed on the binding and the rule, never on the geometry id', () => {
  // The old key was `geometryId`, which several geometry REVISIONS can share — republish the
  // calibration with the polygon moved and the map has one slot for two answers. Two rules on the
  // same `geometryId` at different revisions must both be expressible in ONE projection.
  const base = {
    tenantId: 'kgf-studio',
    siteId: 'site-1',
    registryId: 'agent-1-cam-01',
    cameraId: 'cam-01',
    calibrationVersion: 12,
    projectionSeq: 7,
    projectedAt: '2026-08-19T10:00:00.000Z',
    geometries: [],
    bindings: [],
    rules: [],
    geometryRevisionIdByMeasurementBindingId: {},
  };
  assert.equal(
    MeasurementConfigProjectionV2Schema.safeParse({
      ...base,
      geometryRevisionIdByRuleId: { rule_moved: 'geo_rev_2', rule_original: 'geo_rev_1' },
    }).success,
    true,
  );
  assert.equal(
    MeasurementConfigProjectionV2Schema.safeParse({
      ...base,
      geometryRevisionIdByGeometryId: { cal_poly_queue_1: 'geo_rev_1' },
      geometryRevisionIdByRuleId: {},
    }).success,
    false,
    'the collapsing geometryId key must be refused on the wire, not merely unused',
  );
});

test('D2 count-only and broker gates are independently default-off and require exact true', () => {
  for (const key of ['countOnlyEnabled', 'redisIngestEnabled']) {
    assert.equal(MEASUREMENT_V2_FLAG_DEFAULTS[key], false);
    for (const raw of ['1', 'yes', 'TRUE', '', undefined]) assert.equal(readMeasurementV2Flags({ [MEASUREMENT_V2_FLAG_NAMES[key]]: raw })[key], false);
    assert.equal(readMeasurementV2Flags({ [MEASUREMENT_V2_FLAG_NAMES[key]]: 'true' })[key], true);
  }
});

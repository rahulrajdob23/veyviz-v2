import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  CameraCalibrationPublishInputSchema,
  CameraCalibrationDraftInputSchema,
} = require('../dist/domain/camera-calibration.js');
const { CanonicalCameraMeasurementFrameV2Schema } = require('../dist/domain/measurement-v2.js');

test('canonical execution correlation is strict and explicit without widening legacy-shaped V2 transport fixtures', () => {
  const transport = { schemaVersion: 2, eventId: 'frame-1', sourceInstanceId: 'source-1', sequence: 1, occurredAt: '2026-10-02T00:00:00.000Z', emittedAt: '2026-10-02T00:00:00.000Z', registryId: 'camera-1', calibrationVersion: 1, deliveryMode: 'live', observations: [{ geometryId: 'shared-1', measurementKind: 'queue_depth', queueDepth: 11 }] };
  assert.equal(CanonicalCameraMeasurementFrameV2Schema.safeParse(transport).success, true);
  const hash = `sha256:${'a'.repeat(64)}`;
  const correlated = { ...transport, projectionSeq: 3, ruleTargets: [{ ruleId: 'queue-1', ruleRevisionId: 'rr-1', ruleHash: hash }], observations: [{ ...transport.observations[0], measurementBindingId: 'mb-1', bindingRevisionId: 'mbr-1', bindingHash: hash }] };
  const parsed = CanonicalCameraMeasurementFrameV2Schema.parse(correlated);
  assert.deepEqual(parsed.ruleTargets, correlated.ruleTargets);
  assert.equal(parsed.observations[0].bindingRevisionId, 'mbr-1');
  for (const invalid of [
    { ...correlated, ruleTargets: [...correlated.ruleTargets, ...correlated.ruleTargets] },
    { ...correlated, observations: [...correlated.observations, ...correlated.observations] },
    { ...correlated, observations: [{ ...correlated.observations[0], bindingHash: undefined }] },
    { ...correlated, ruleTargets: [{ ...correlated.ruleTargets[0], geometryRevisionId: 'wire-extra' }] },
    { ...correlated, projectionSeq: 0 },
  ]) assert.equal(CanonicalCameraMeasurementFrameV2Schema.safeParse(invalid).success, false);
});

test('publication requires an exact reviewed timestamp and stable request identity', () => {
  const reviewed = {
    expectedDraftUpdatedAt: '2026-10-01T10:00:00.000Z',
    publishRequestId: 'publication-1',
  };
  assert.equal(CameraCalibrationPublishInputSchema.safeParse(reviewed).success, true);
  for (const invalid of [
    {},
    { ...reviewed, expectedDraftUpdatedAt: null },
    { ...reviewed, expectedDraftUpdatedAt: 'latest' },
    { ...reviewed, publishRequestId: '' },
    { ...reviewed, expectedDraftVersion: 1 },
  ]) {
    assert.equal(CameraCalibrationPublishInputSchema.safeParse(invalid).success, false);
  }
});

test('complete rule-set drafts retain independent rules on one geometry and reject invalid references', () => {
  const binding = (id, kind) => ({
    measurementBindingId: id,
    geometryId: 'shared-area',
    measurementKind: kind,
    intent: 'queue_zone',
    objectClass: 'person',
    requiredCapabilities: [],
    currentAnalyticsEnabled: true,
    historyAnalyticsEnabled: false,
    siteOccupancyContribution: false,
    freshnessThresholdSeconds: 30,
    enabled: true,
  });
  const rule = (id, bindingId, predicate) => ({
    ruleId: id,
    geometryId: 'shared-area',
    name: id,
    measurementBindingIds: [bindingId],
    condition: { operator: 'all', predicates: [{ predicate, comparison: 'gte', value: 12 }] },
    schedule: { mode: 'always_active', timezone: 'Asia/Kolkata', windows: [] },
    episodePolicy: { clearDurationSeconds: 10, cooldownSeconds: 30, evidenceLossGraceSeconds: 5 },
    enabled: true,
    reviewStatus: 'review_required',
    alertTypeKey: `type-${id}`,
    severityOverride: 'high',
  });
  const draft = {
    schemaVersion: '1',
    frame: { streamVariant: 'hd_ai', width: 640, height: 360 },
    entranceLines: [],
    perimeterPolygons: [
      {
        id: 'shared-area',
        name: 'Shared area',
        enabled: true,
        areaType: 'queue',
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.8, y: 0.1 },
          { x: 0.8, y: 0.8 },
        ],
      },
    ],
    ignoreRegions: [],
    validationErrors: [],
    drawingRuleSet: {
      schemaVersion: '2',
      bindings: [binding('queue-binding', 'queue_depth'), binding('crowd-binding', 'occupancy')],
      rules: [
        rule('queue-rule', 'queue-binding', 'queue_depth'),
        rule('crowd-rule', 'crowd-binding', 'occupancy_count'),
      ],
    },
  };
  assert.deepEqual(
    CameraCalibrationDraftInputSchema.parse(draft).drawingRuleSet,
    draft.drawingRuleSet,
  );
  const invalid = (mutate) => {
    const copy = structuredClone(draft);
    mutate(copy);
    assert.equal(CameraCalibrationDraftInputSchema.safeParse(copy).success, false);
  };
  invalid((copy) => {
    copy.drawingRuleSet.rules[1].ruleId = 'queue-rule';
  });
  invalid((copy) => {
    copy.drawingRuleSet.bindings[1].measurementBindingId = 'queue-binding';
  });
  invalid((copy) => {
    copy.drawingRuleSet.rules[1].geometryId = 'missing-area';
  });
  invalid((copy) => {
    copy.drawingRuleSet.rules[1].measurementBindingIds = ['missing-binding'];
  });
  invalid((copy) => {
    copy.drawingRuleSet.bindings[1].enabled = false;
  });
  invalid((copy) => {
    copy.drawingRuleSet.rules[1].condition.predicates[0].value = -1;
  });
  invalid((copy) => {
    copy.drawingRuleSet.rules[1].calibrationVersion = 10;
  });
  invalid((copy) => {
    copy.drawingRuleSet.rules[1].ruleId = undefined;
  });
  assert.equal(
    CameraCalibrationDraftInputSchema.safeParse({ ...draft, drawingRuleSet: undefined }).success,
    true,
  );
});

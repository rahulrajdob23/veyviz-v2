import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planMeasurementSourceReview } from './measurement-source-review.mjs';

test('dry run is repeatable, preserves exact identities, and never trusts legacy entrance defaults', () => {
  const input = { calibrations: [{ tenantId: 'a', siteId: 'site', registryId: 'camera', calibrationVersion: 2, entranceLines: [{ id: 'Mixed/Case-ID', isMallEntry: true }], perimeterPolygons: [{ id: 'area', measurementTarget: { floorId: 'floor' } }] }], manualConfigurations: [{ tenantId: 'a', siteId: 'site', directAreas: [{ cameraId: 'camera', areaId: 'area' }], boundarySets: [{ assignments: [{ cameraId: 'wrong-source-key', boundaryId: 'Mixed/Case-ID' }] }] }] };
  const original = structuredClone(input);
  const first = planMeasurementSourceReview(input);
  assert.deepEqual(first, planMeasurementSourceReview(input));
  assert.deepEqual(input, original);
  assert.equal(first.classifications[0].geometryId, 'Mixed/Case-ID');
  assert.deepEqual(first.classifications[0].reasons, ['legacy_mall_flag_may_be_mapper_default']);
  assert.equal(first.associations[0].action, 'retain_identity');
  assert.equal(first.associations[1].action, 'review');
  assert.ok(first.associations.every(item => item.activate === false));
});

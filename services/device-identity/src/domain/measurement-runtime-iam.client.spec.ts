import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { measurementIamAllows } from './measurement-runtime-iam.client';

test('measurement authorization requires both exact permission and camera', () => {
  const permission = { data: ['topology.ai_rule_measurements.ingest'] };
  assert.equal(measurementIamAllows(permission, { data: ['camera-a'] }, 'camera-a'), true);
  assert.equal(measurementIamAllows(permission, { data: ['camera-b'] }, 'camera-a'), false);
  assert.equal(measurementIamAllows({ data: ['ai_jobs'] }, { data: ['camera-a'] }, 'camera-a'), false);
  assert.equal(measurementIamAllows(permission, { data: ['camera-a', null] }, 'camera-a'), false);
  assert.equal(measurementIamAllows(permission, null, 'camera-a'), false);
});

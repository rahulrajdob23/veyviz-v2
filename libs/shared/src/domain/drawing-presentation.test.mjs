import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DrawingPresentationRequestSchema, DrawingPresentationResponseSchema } =
  require('../../dist/domain/drawing-presentation.js');
const { alertPresentationSchema } = require('../../dist/schemas/alert.js');

test('drawing presentation batches have an explicit bounded tenant scope', () => {
  const request = { tenantId: 'tenant-a', registryIds: Array.from({ length: 100 }, (_, i) => `camera-${i}`) };
  assert.equal(DrawingPresentationRequestSchema.parse(request).registryIds.length, 100);
  for (const registryIds of [[], [...request.registryIds, 'camera-101'], [' '], [' camera-a']]) {
    assert.equal(DrawingPresentationRequestSchema.safeParse({ ...request, registryIds }).success, false);
  }
  assert.equal(DrawingPresentationRequestSchema.safeParse({ registryIds: ['camera-a'] }).success, false);
  assert.equal(DrawingPresentationRequestSchema.safeParse({ ...request, unrestricted: true }).success, false);
});

test('drawing names retain configured text and remain distinct from inventory zones', () => {
  const response = { tenantId: 'tenant-a', items: [{
    registryId: 'camera-a', siteId: 'site-a',
    rules: [{ ruleId: 'rule-a', name: '  rule_code-like  ', geometryId: 'area-a' }],
    geometries: [{ geometryId: 'area-a', name: 'Parking-North-1' }],
  }] };
  assert.deepEqual(DrawingPresentationResponseSchema.parse(response), response);
  const presentation = { zoneName: 'Inventory zone', ruleName: 'rule_code', drawingAreaName: 'Parking-North-1' };
  assert.deepEqual(alertPresentationSchema.parse(presentation), presentation);
});

test('missing drawing names and legacy presentation remain compatible', () => {
  const response = { tenantId: 'tenant-a', items: [{ registryId: 'camera-a', siteId: 'site-a', rules: [], geometries: [] }] };
  assert.deepEqual(DrawingPresentationResponseSchema.parse(response), response);
  assert.deepEqual(alertPresentationSchema.parse({ cameraName: 'Camera A' }), { cameraName: 'Camera A' });
});

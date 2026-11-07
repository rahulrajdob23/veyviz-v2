import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
const require = createRequire(import.meta.url);
const { AlertIngestBodySchema, AlertIngestCameraPreflightResultSchema, AlertIngestCameraAdmissionSchema, AlertIngestRequestSchema } = require('../../libs/contracts/dist/alert-ingest-camera-admission-v1');
const body = { alertId: '  event-1  ', type: 'entry', timestamp: 1,
  camera: { id: 'camera-alias' }, floor: { id: 'floor-a' }, zone: { id: 'zone-a' },
  snapshot: { bucket: 'test-bucket', objectKey: 'test.jpg' },
  metadata: { aiRule: { sourceCameraId: 'source-a', siteId: 'site-a' }, nested: [1, true, null] } };
const result = { version: 1, tenantId: 'tenant-a', inputHash: 'a'.repeat(64), canonicalRegistryId: 'registry-a', resolutionIdentityHash: 'b'.repeat(64) };
test('shared ingest body preserves aliases and full metadata while retaining existing validation', () => {
  const parsed = AlertIngestBodySchema.parse(body);
  assert.equal(parsed.alertId, 'event-1');
  assert.deepEqual(parsed.metadata, body.metadata);
  assert.equal(parsed.camera.id, 'camera-alias');
  for (const invalid of [{ ...body, alertId: 'bad/id' }, { ...body, camera: { id: '' } }, { ...body, timestamp: 1.5 }]) assert.equal(AlertIngestBodySchema.safeParse(invalid).success, false);
});
test('camera binding accepts valid observations and refuses malformed or caller-extended admission', () => {
  assert.deepEqual(AlertIngestCameraPreflightResultSchema.parse(result), result);
  const binding = { ...result, principalType: 'client', principalId: 'client-a' };
  assert.deepEqual(AlertIngestCameraAdmissionSchema.parse(binding), binding);
  for (const invalid of [{ ...binding, version: 2 }, { ...binding, principalType: 'user' }, { ...binding, principalId: '' }, { ...binding, inputHash: 'changed' }, { ...binding, canonicalRegistryId: '' }, { ...binding, permissions: ['*'] }]) assert.equal(AlertIngestCameraAdmissionSchema.safeParse(invalid).success, false);
  assert.equal(AlertIngestCameraPreflightResultSchema.safeParse({ ...result, principalId: 'caller' }).success, false);
});
test('trusted internal legacy envelope remains valid and machine binding stays outside the parsed body', () => {
  const legacy = AlertIngestRequestSchema.parse({ tenantId: 'tenant-a', body });
  assert.equal(legacy.cameraAdmission, undefined);
  const binding = { ...result, principalType: 'client', principalId: 'client-a' };
  const parsed = AlertIngestRequestSchema.parse({ tenantId: 'tenant-a', body: { ...body, cameraAdmission: binding }, cameraAdmission: binding });
  assert.equal(AlertIngestRequestSchema.safeParse({ tenantId: 'tenant-b', body, cameraAdmission: binding }).success, false);
  assert.equal(parsed.cameraAdmission.principalId, 'client-a');
  assert.equal(Object.hasOwn(parsed.body, 'cameraAdmission'), false);
});
test('RPC parser preserves legacy callers and fully validates the new machine envelope', () => {
  const { parseApiGatewayCommandPayload } = require('../../libs/contracts/dist/api-gateway-commands');
  const legacy = { tenantId: 'tenant-a', body: { alertId: 'legacy-test' } };
  assert.deepEqual(parseApiGatewayCommandPayload('alerts.ingest', legacy), legacy);
  const binding = { ...result, principalType: 'client', principalId: 'client-a' };
  const parsed = parseApiGatewayCommandPayload('alerts.ingest', { tenantId: 'tenant-a', body, cameraAdmission: binding });
  assert.deepEqual(parsed.cameraAdmission, binding);
  const preflight = parseApiGatewayCommandPayload('alerts.ingest.camera.preflight.v1', { tenantId: 'tenant-a', body });
  assert.equal(preflight.body.camera.id, 'camera-alias');
  for (const invalid of [{ ...parsed, cameraAdmission: null }, { ...parsed, cameraAdmission: {} }, { ...parsed, body: legacy.body }, { ...parsed, tenantId: 'tenant-b' }]) assert.throws(() => parseApiGatewayCommandPayload('alerts.ingest', invalid));
});

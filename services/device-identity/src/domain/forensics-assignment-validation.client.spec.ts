import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import { ClientProxyFactory } from '@nestjs/microservices';
import { of } from 'rxjs';
import { ForensicsAssignmentValidationClient } from './forensics-assignment-validation.client';

const request = { tenantId: 'tenant-a', serviceClientId: 'worker-a', connectorDeviceId: 'device-a',
  connectorAgentId: 'agent-a', cameraRefs: ['camera-a'], scopeRefs: ['site-a'],
  requestedCapabilityVersions: { 'forensics.face_search.v1': '1' }, kinds: ['read_investigation' as const] };
const profile = { data: { validationRevision: 'forensics-face-search-v1-config-2',
  capabilityVersions: { 'forensics.face_search.v1': '1' },
  capabilityLimits: { 'forensics.face_search.v1': 1 }, kinds: ['read_investigation'] } };
async function fixture(action: (client: ForensicsAssignmentValidationClient, calls: unknown[]) => Promise<void>,
  references: unknown = { data: [{ id: 'registry-a', cameraId: 'camera-a', siteId: 'site-a' }] },
  response: unknown = profile, scope: unknown = { valid: true, aiScopeValid: true }) {
  const originalCreate = ClientProxyFactory.create;
  const env = Object.fromEntries(['INTERNAL_SERVICE_TLS_ENABLED', 'FORENSICS_SERVICE_TLS_ENABLED',
    'DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET', 'DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE']
    .map(key => [key, process.env[key]]));
  process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false'; process.env.FORENSICS_SERVICE_TLS_ENABLED = 'false';
  process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET = 'owned-focused-secret-at-least-thirty-two-bytes';
  delete process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE;
  const calls: unknown[] = [];
  (ClientProxyFactory as unknown as { create: (value: unknown) => unknown }).create = () => ({
    send: (command: unknown, payload: unknown) => { calls.push([command, payload]); return of(response); },
    close: async () => undefined,
  });
  const topology = { listCameraReferences: async (tenant: string) => { calls.push(['references', tenant]); return references; },
    validateMappings: async (...args: unknown[]) => { calls.push(['scope', ...args]); return scope; } };
  const client = new ForensicsAssignmentValidationClient(topology as never);
  try { await action(client, calls); }
  finally { await client.onModuleDestroy(); (ClientProxyFactory as unknown as { create: typeof originalCreate }).create = originalCreate;
    for (const [key, value] of Object.entries(env)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
}
test('own identity signs a short purpose-pinned token and only native camera/site relations enter grant', async () => {
  await fixture(async (client, calls) => {
    const reply = await client.validate(request);
    assert.deepEqual(reply, { ...profile.data, scopeCameraRelations: [{ cameraRef: 'camera-a', scopeRef: 'site-a' }] });
    const [command, envelope] = calls[0] as [{ cmd: string }, { tenantId: string; internalToken: string; body: unknown }];
    assert.equal(command.cmd, 'forensics.ai-assignment.validate');
    assert.equal(envelope.tenantId, 'tenant-a');
    const [header, payload, signature] = envelope.internalToken.split('.');
    assert.equal(signature, createHmac('sha256', process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET!)
      .update(`${header}.${payload}`).digest('base64url'));
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    assert.equal(claims.iss, 'veyviz-device-identity'); assert.equal(claims.sub, 'device-identity');
    assert.equal(claims.aud, 'veyviz-forensics-assignment-validation');
    assert.equal(claims.purpose, 'forensics.ai-assignment.validate'); assert.equal(claims.tenantId, 'tenant-a');
    assert.equal(claims.exp - claims.iat, 60);
    assert.deepEqual(calls[2], ['scope', 'tenant-a', ['agent-a'], [{ cameraId: 'camera-a', agentId: 'agent-a' }],
      { cameraRef: 'camera-a', connectorAgentId: 'agent-a', scopeKind: 'site', scopeRef: 'site-a' }]);
  });
});
test('unselected, ambiguous and malformed native reference replies cannot grant', async () => {
  for (const references of [{ data: [] }, { data: [{ id: 'registry-a', cameraId: 'camera-a', siteId: 'site-b' }] },
    { data: [{ id: 'registry-a', cameraId: 'camera-a', siteId: 'site-a' }, { id: 'registry-b', cameraId: 'camera-a', siteId: 'site-a' }] },
    { data: [{ id: 'registry-a', cameraId: 'camera-a', siteId: 'site-a', zoneId: 'site-a' }] },
    { data: [{ id: 'registry-a', cameraId: 'camera-a', siteId: 'site-a', untrusted: true }] }])
    await fixture(async client => { await assert.rejects(client.validate(request)); }, references);
});
test('strict source owner metadata and failed scope validation fail closed', async () => {
  await fixture(async client => { await assert.rejects(client.validate(request), (error: any) => error.getStatus() === 503); },
    undefined, { data: { ...profile.data, capabilityLimits: { 'forensics.face_search.v1': 32 } } });
  await fixture(async client => { await assert.rejects(client.validate(request), (error: any) => error.getStatus() === 403); },
    undefined, undefined, { valid: true, aiScopeValid: false });
  await fixture(async (client, calls) => {
    delete process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET;
    await assert.rejects(client.validate(request), (error: any) => error.getStatus() === 503);
    assert.equal(calls.length, 0);
  });
});

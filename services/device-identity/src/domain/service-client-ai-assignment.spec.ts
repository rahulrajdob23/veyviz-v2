/* eslint-disable @typescript-eslint/no-explicit-any -- Test doubles deliberately accept malformed persisted and transport payloads. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DeviceIdentityAuthorityService } from './device-identity-authority.service';
import {
  parseAssignmentChange,
  prepareAssignment,
  auditAssignment,
  type AssignmentValidation,
} from './service-client-ai-assignment';
const selection = (overrides: Record<string, unknown> = {}) =>
  parseAssignmentChange({
    expectedAssociationVersion: 0,
    action: 'save_disabled',
    connectorDeviceId: 'device-1',
    connectorAgentId: 'agent-1',
    cameraRefs: ['camera-1'],
    scopeRefs: ['scope-1'],
    requestedCapabilityVersions: { fixture_capability: '1' },
    kinds: ['observation_analysis'],
    ...overrides,
  });
const client = () => ({
  tenantId: 'tenant-a',
  clientId: 'ai-1',
  adminStatus: 'active',
  requestedPurposes: ['ai_jobs'],
});
const cert = () => ({
  tenantId: 'tenant-a',
  clientId: 'ai-1',
  validFrom: new Date(Date.now() - 10000).toISOString(),
  validTo: new Date(Date.now() + 60000).toISOString(),
});
function fixture() {
  const device: any = {
    tenantId: 'tenant-a',
    deviceId: 'device-1',
    status: 'active',
    cameras: [{ cameraId: 'camera-1', agentId: 'agent-1', siteId: 'site-1' }],
  };
  const reads: unknown[] = [];
  const deps: any = {
    getDevice: async (...args: unknown[]) => {
      reads.push(args);
      return device;
    },
    getActiveCertificate: async () => cert(),
    validateMappings: async (...args: unknown[]) => {
      reads.push(args);
      return { valid: true };
    },
  };
  return { device, deps, reads };
}
const verified = (): AssignmentValidation => ({
  validationRevision: 'owner-revision-4',
  capabilityVersions: { fixture_capability: '1' },
  capabilityLimits: { fixture_capability: 1 },
  scopeCameraRelations: [{ scopeRef: 'scope-1', cameraRef: 'camera-1' }],
  kinds: ['observation_analysis'],
});

test('disabled selections validate exact mappings, save desires without a grant, and rotate session', async () => {
  const f = fixture();
  const saved = await prepareAssignment('tenant-a', 'ai-1', client(), selection(), f.deps);
  assert.equal(saved.state, 'disabled');
  assert.equal(saved.validationStatus, 'pending');
  assert.equal(saved.grant, undefined);
  assert.equal(saved.associationVersion, 1);
  assert.equal(saved.sessionEpoch, 1);
  assert.match(String(saved.installationRef), /^[a-z0-9-]+$/);
  assert.deepEqual(f.reads[0], ['tenant-a', 'device-1']);
  assert.deepEqual(f.reads[1], [
    'tenant-a',
    ['agent-1'],
    [{ cameraId: 'camera-1', agentId: 'agent-1', siteId: 'site-1' }],
  ]);
  const next = await prepareAssignment(
    'tenant-a',
    'ai-1',
    { ...client(), aiWorkerAssignment: saved },
    selection({ expectedAssociationVersion: 1 }),
    f.deps,
  );
  assert.equal(next.associationVersion, 2);
  assert.equal(next.sessionEpoch, 2);
  assert.equal(next.installationRef, saved.installationRef);
});
for (const mutation of [
  { tenantId: 'tenant-b' },
  { deviceId: 'other' },
  { status: 'disabled' },
  { cameras: [{ cameraId: 'camera-1', agentId: 'other' }] },
  { cameras: [] },
]) {
  test(`rejects unavailable or cross-tenant Connector mapping ${JSON.stringify(mutation)}`, async () => {
    const f = fixture();
    Object.assign(f.device, mutation);
    await assert.rejects(
      prepareAssignment('tenant-a', 'ai-1', client(), selection(), f.deps),
      (e: any) => e.getStatus() === 403,
    );
  });
}
test('missing topology validation fails closed even for pending selections', async () => {
  const f = fixture();
  f.deps.validateMappings = async () => ({ valid: false });
  await assert.rejects(
    prepareAssignment('tenant-a', 'ai-1', client(), selection(), f.deps),
    (e: any) => e.getStatus() === 403,
  );
});
test('enable refuses missing actual capability/scope validator with 503', async () => {
  const f = fixture();
  await assert.rejects(
    prepareAssignment('tenant-a', 'ai-1', client(), selection({ action: 'enable' }), f.deps),
    (e: any) => e.getStatus() === 503,
  );
});
for (const state of ['purpose', 'certificate', 'revoked', 'expired']) {
  test(`enable requires own active identity: ${state}`, async () => {
    const f = fixture();
    const c = client();
    if (state === 'purpose') c.requestedPurposes = [];
    if (state === 'certificate') f.deps.getActiveCertificate = async () => null;
    if (state === 'revoked')
      f.deps.getActiveCertificate = async () => ({
        ...cert(),
        revokedAt: new Date().toISOString(),
      });
    if (state === 'expired')
      f.deps.getActiveCertificate = async () => ({ ...cert(), validTo: '2020-01-01T00:00:00Z' });
    await assert.rejects(
      prepareAssignment('tenant-a', 'ai-1', c, selection({ action: 'enable' }), f.deps),
      (e: any) => e.getStatus() === 403,
    );
  });
}
test('controlled owner fixture grants only the validated version, capacity and exact scope relation', async () => {
  const f = fixture();
  const calls: unknown[] = [];
  f.deps.validator = {
    validate: async (request: unknown) => {
      calls.push(request);
      return verified();
    },
  };
  const saved: any = await prepareAssignment(
    'tenant-a',
    'ai-1',
    client(),
    selection({ action: 'enable' }),
    f.deps,
  );
  assert.equal(saved.state, 'active');
  assert.equal(saved.validationRevision, 'owner-revision-4');
  assert.deepEqual(saved.grant.capabilities, { fixture_capability: 1 });
  assert.equal(saved.grant.association.tenantId, 'tenant-a');
  assert.deepEqual(saved.scopeCameraRelations, [{ scopeRef: 'scope-1', cameraRef: 'camera-1' }]);
  assert.equal((calls[0] as any).tenantId, 'tenant-a');
  assert.equal((calls[0] as any).serviceClientId, 'ai-1');
});
for (const bad of [
  { capabilityVersions: { fixture_capability: '2' } },
  { capabilityLimits: { fixture_capability: 33 } },
  { scopeCameraRelations: [{ scopeRef: 'foreign', cameraRef: 'camera-1' }] },
  { scopeCameraRelations: [] },
  { kinds: [] },
]) {
  test(`rejects incomplete owner validation ${JSON.stringify(bad)}`, async () => {
    const f = fixture();
    f.deps.validator = { validate: async () => ({ ...verified(), ...bad }) };
    await assert.rejects(
      prepareAssignment('tenant-a', 'ai-1', client(), selection({ action: 'enable' }), f.deps),
      (e: any) => e.getStatus() === 503,
    );
  });
}
test('strict unlink advances both revisions and removes all routing authority', async () => {
  const result = await prepareAssignment(
    'tenant-a',
    'ai-1',
    {
      ...client(),
      aiWorkerAssignment: { associationVersion: 5, sessionEpoch: 8, grant: { unexpected: 'old' } },
    },
    parseAssignmentChange({ action: 'unlink', expectedAssociationVersion: 5 }),
    {} as never,
  );
  assert.deepEqual(result, { state: 'unlinked', associationVersion: 6, sessionEpoch: 9 });
});
for (const extra of [
  { grant: {} },
  { callbackUrl: 'https://untrusted.test' },
  { installationRef: 'attacker' },
  { sessionEpoch: 1 },
  { requestedCapabilityVersions: { arbitrary: 'http://x' } },
  { cameraRefs: ['camera-1', 'camera-1'] },
  { scopeRefs: ['../../secret'] },
]) {
  test(`rejects untrusted assignment input ${JSON.stringify(extra)}`, () =>
    assert.throws(() => selection(extra)));
}
test('audit snapshot excludes raw client secrets and unknown assignment fields', () => {
  const snapshot = auditAssignment({
    state: 'disabled',
    associationVersion: 1,
    sessionEpoch: 1,
    connectorDeviceId: 'device-1',
    password: 'hidden',
    callbackUrl: 'https://x',
    requestedCapabilityVersions: { fixture_capability: '1' },
    scopeCameraRelations: [{ scopeRef: 'scope-1', cameraRef: 'camera-1', secret: 'hidden' }],
  });
  assert.doesNotMatch(JSON.stringify(snapshot), /password|hidden|callback|secret/);
});
test('existing registration/create and independent GET retain pending assignment; stale save cannot write', async () => {
  const f = fixture();
  let row: any;
  let writes = 0;
  const store: any = {
    getDevice: f.deps.getDevice,
    getActiveCertificate: async () => null,
    listCertificates: async () => [],
    requireServiceClient: async () => row,
    saveServiceClientAssignment: async (
      _t: string,
      _c: string,
      patch: any,
      _v: number,
      assignment: any,
    ) => {
      writes++;
      row = { ...row, ...patch, aiWorkerAssignment: assignment };
    },
  };
  const service = new DeviceIdentityAuthorityService(
    store,
    {} as never,
    { validateMappings: f.deps.validateMappings } as never,
    { isWatchlistSyncEnabled: async () => false } as never,
    {} as never,
  );
  const first: any = await service.serviceClientCreate(
    'tenant-a',
    {
      clientId: 'ai-1',
      displayName: 'AI worker',
      requestedPurposes: ['ai_jobs'],
      aiWorkerAssignment: selection(),
    },
    'admin-1',
  );
  assert.equal(first.data.aiWorkerAssignment.state, 'disabled');
  assert.equal(first.data.aiWorkerAssignment.grant, undefined);
  const loaded: any = await service.serviceClientGet('tenant-a', 'ai-1');
  assert.deepEqual(loaded.data.aiWorkerAssignment, first.data.aiWorkerAssignment);
  await assert.rejects(
    service.serviceClientUpdate('tenant-a', 'ai-1', { aiWorkerAssignment: selection() }, 'admin-1'),
    (e: any) => e.getStatus() === 409,
  );
  assert.equal(writes, 1);
  await service.serviceClientUpdate(
    'tenant-a',
    'ai-1',
    { aiWorkerAssignment: { action: 'unlink', expectedAssociationVersion: 1 } },
    'admin-1',
  );
  assert.equal(row.aiWorkerAssignment.state, 'unlinked');
  assert.equal(row.aiWorkerAssignment.sessionEpoch, 2);
});

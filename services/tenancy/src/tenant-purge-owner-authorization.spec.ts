import { newRemovalClock, TENANT_REMOVAL_POLICY, TENANT_REMOVAL_RETENTION_MS } from './tenant-removal-retention';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { BadRequestException, ServiceUnavailableException, type ExecutionContext } from '@nestjs/common';
import type { TenancyPurgeOwnerAuthorizationRequest } from '@veyviz/contracts';
import { TenancyService } from './tenancy.service';
import { TenancyCommandController } from './tenancy-command.controller';
import { PlatformCommandGuard } from './platform-command.guard';
import { TENANCY_OPERATION_STATES, TENANCY_OPERATION_TYPES, TENANCY_STEP_STATES } from './tenant-operation.engine';
import type { TenantOperationStepResultEntity } from './models/tenant-operation.model';
import { createRequestCollection, fakeModel, operationCollection, tenantCollection } from './testing/fake-mongo';

const TARGET = '11111111-1111-4111-8111-111111111111';
const input: TenancyPurgeOwnerAuthorizationRequest = {
  tenantId: 'platform', targetTenantId: 'acme-corp', purgeId: 'filled-by-harness', owner: 'recordings', internalToken: 'synthetic-mesh-token',
};
const envKeys = ['PLATFORM_OPERATOR_REALM', 'INTERNAL_SERVICE_TOKEN', 'INTERNAL_SERVICE_TOKEN_FILE'] as const;
const previous = new Map(envKeys.map(key => [key, process.env[key]]));
beforeEach(() => {
  envKeys.forEach(key => delete process.env[key]);
  process.env.PLATFORM_OPERATOR_REALM = 'operators';
  process.env.INTERNAL_SERVICE_TOKEN = input.internalToken;
});
afterEach(() => previous.forEach((value, key) => {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}));

async function harness() {
  const tenants = tenantCollection();
  const operations = operationCollection();
  tenants.insert({ id: TARGET, slug: input.targetTenantId, displayName: 'Acme Corp', lifecycleState: 'DELETION_REQUESTED', retentionPolicy: TENANT_REMOVAL_POLICY, createdBy: 'operator-a' });
  operations.insert({ ...newRemovalClock(TENANT_REMOVAL_POLICY, new Date(Date.now() - TENANT_REMOVAL_RETENTION_MS - 60_000)), operationId: 'delete-1', tenantId: TARGET, operationType: TENANCY_OPERATION_TYPES.tenantDelete, idempotencyKey: 'delete-1', actorId: 'operator-a', state: TENANCY_OPERATION_STATES.succeeded });
  const calls: Array<[string, string]> = [];
  const iam: { grant: boolean; duringResolve: () => Promise<void> } = { grant: true, duringResolve: async () => undefined };
  const service = new TenancyService(
    fakeModel(tenants) as never, fakeModel(operations) as never, fakeModel(createRequestCollection()) as never,
    undefined,
    { resolvePurgeOperatorPermission: async (realm: string, actor: string) => {
      calls.push([realm, actor]);
      await iam.duringResolve();
      return iam.grant;
    } } as never,
  );
  const accepted = await service.purgeTenant(TARGET, { actorId: 'operator-b', idempotencyKey: 'purge-1', confirmSlug: input.targetTenantId, reason: 'customer requested erasure' });
  const stepResults: TenantOperationStepResultEntity[] = [
    { step: 'record-purge-approval', state: TENANCY_STEP_STATES.succeeded, startedAt: new Date(), completedAt: new Date() },
    { step: 'purge-recordings', state: TENANCY_STEP_STATES.running, startedAt: new Date() },
  ];
  const operation = Object.assign(operations.documents.find(row => row.operationId === accepted.operationId)!, { stepResults });
  operation.state = TENANCY_OPERATION_STATES.running;
  operation.currentStep = 'purge-recordings';
  operation.claimOwner = 'tenancy-worker-1';
  operation.claimExpiresAt = new Date(Date.now() + 60_000);
  tenants.documents[0].lifecycleState = 'PURGING';
  const request = { ...input, purgeId: accepted.operationId };
  return { service, operation, operations, tenants, calls, iam, request };
}

test('owner admission binds the realm slug to the active aggregate operation and a fresh approving actor grant', async () => {
  const h = await harness();
  assert.equal(h.operation.purgeApprovalPermission, 'platform.tenants.purge');
  assert.equal(h.operation.purgeApprovalPrincipalType, 'user');
  const started = Date.now();
  const result = await h.service.authorizeOwnerPurge(h.request);
  assert.equal(result.allowed, true);
  assert.ok(Number.isSafeInteger(result.authorizedUntil));
  assert.ok(result.authorizedUntil! > started && result.authorizedUntil! <= Date.now() + 30_000);
  assert.ok(result.authorizedUntil! <= (h.operation.claimExpiresAt as Date).getTime());
  assert.deepEqual(h.calls, [['operators', 'operator-b']]);
  h.iam.grant = false;
  assert.equal((await h.service.authorizeOwnerPurge(h.request)).allowed, false);
  assert.equal(h.calls.length, 2);
});

for (const [label, mutate] of [
  ['pending operation', (h: Awaited<ReturnType<typeof harness>>) => { h.operation.state = TENANCY_OPERATION_STATES.pending; }],
  ['settled operation', (h: Awaited<ReturnType<typeof harness>>) => { h.operation.state = TENANCY_OPERATION_STATES.succeeded; }],
  ['expired lease', (h: Awaited<ReturnType<typeof harness>>) => { h.operation.claimExpiresAt = new Date(Date.now() - 1); }],
  ['missing lease owner', (h: Awaited<ReturnType<typeof harness>>) => { delete h.operation.claimOwner; }],
  ['wrong phase', (h: Awaited<ReturnType<typeof harness>>) => { h.operation.currentStep = 'purge-reports'; }],
  ['completed owner work', (h: Awaited<ReturnType<typeof harness>>) => { h.operation.stepResults[1].completedAt = new Date(); }],
  ['unrecorded approval step', (h: Awaited<ReturnType<typeof harness>>) => { h.operation.stepResults = h.operation.stepResults.slice(1); }],
  ['missing retention approval timestamp', (h: Awaited<ReturnType<typeof harness>>) => { delete h.operation.purgeApprovedAt; }],
  ['old operation without confirmed slug proof', (h: Awaited<ReturnType<typeof harness>>) => { delete h.operation.purgeConfirmedSlugHash; }],
  ['delete-only approval', (h: Awaited<ReturnType<typeof harness>>) => { h.operation.purgeApprovalPermission = 'platform.tenants.delete'; }],
  ['machine approval', (h: Awaited<ReturnType<typeof harness>>) => { h.operation.purgeApprovalPrincipalType = 'client'; }],
  ['wrong approval realm', (h: Awaited<ReturnType<typeof harness>>) => { h.operation.purgeApprovalRealm = 'customer-a'; }],
  ['blank reason', (h: Awaited<ReturnType<typeof harness>>) => { h.operation.reason = ' '; }],
  ['same-person approval', (h: Awaited<ReturnType<typeof harness>>) => { h.operation.actorId = 'operator-a'; }],
  ['serving target', (h: Awaited<ReturnType<typeof harness>>) => { h.tenants.documents[0].lifecycleState = 'ACTIVE'; }],
] as const) {
  test(`owner admission denies ${label} before IAM can authorize anything`, async () => {
    const h = await harness();
    mutate(h);
    assert.equal((await h.service.authorizeOwnerPurge(h.request)).allowed, false);
    assert.deepEqual(h.calls, []);
  });
}

test('an internal token and caller-claimed approval cannot authorize another target or unknown operation', async () => {
  const h = await harness();
  const controller = new TenancyCommandController(h.service, {} as never);
  const payload = { ...h.request, purgeId: 'unknown-operation', allowed: true, actorId: 'operator-b', permission: 'platform.tenants.purge' };
  const context = { switchToRpc: () => ({ getData: () => payload }) } as unknown as ExecutionContext;
  assert.equal(new PlatformCommandGuard().canActivate(context), true);
  assert.equal((await controller.tenantPurgeAuthorizeOwner(payload)).allowed, false);
  assert.equal((await h.service.authorizeOwnerPurge({ ...h.request, targetTenantId: 'other-corp' })).allowed, false);
  assert.equal((await h.service.authorizeOwnerPurge({ ...h.request, purgeId: TARGET })).allowed, false);
  assert.deepEqual(h.calls, []);
  delete h.operation.purgeConfirmedSlugHash;
  assert.equal((await controller.tenantPurgeAuthorizeOwner({ ...h.request, allowed: true, permission: 'platform.tenants.purge', purgeConfirmedSlugHash: 'caller-proof' })).allowed, false);
});

test('a deliberate typed reconfirmation can recover legacy proof without changing the operation', async () => {
  const h = await harness();
  delete h.operation.purgeConfirmedSlugHash;
  assert.equal((await h.service.authorizeOwnerPurge(h.request)).allowed, false);
  const refreshed = await h.service.purgeTenant(TARGET, { actorId: 'operator-b', idempotencyKey: 'purge-1', confirmSlug: input.targetTenantId, reason: 'customer requested erasure' });
  assert.equal(refreshed.operationId, h.request.purgeId);
  assert.equal((await h.service.authorizeOwnerPurge(h.request)).allowed, true);
  assert.equal(h.operations.documents.filter(row => row.operationType === TENANCY_OPERATION_TYPES.tenantPurge).length, 1);
});

test('owner admission rechecks operation phase, lease and approving actor after IAM responds', async () => {
  for (const mutate of [
    (h: Awaited<ReturnType<typeof harness>>) => { h.operation.claimExpiresAt = new Date(Date.now() - 1); },
    (h: Awaited<ReturnType<typeof harness>>) => { h.operation.currentStep = 'purge-reports'; },
    (h: Awaited<ReturnType<typeof harness>>) => { h.operation.actorId = 'operator-c'; },
  ]) {
    const h = await harness();
    h.iam.duringResolve = async () => mutate(h);
    assert.equal((await h.service.authorizeOwnerPurge(h.request)).allowed, false);
  }
});

test('IAM and configuration outages remain unavailable, not durable permission denials', async () => {
  const h = await harness();
  h.iam.duringResolve = async () => { throw new Error('IAM unavailable'); };
  await assert.rejects(() => h.service.authorizeOwnerPurge(h.request), ServiceUnavailableException);
  delete process.env.PLATFORM_OPERATOR_REALM;
  await assert.rejects(() => h.service.authorizeOwnerPurge(h.request), ServiceUnavailableException);
});

test('owner admission validates realm slugs, opaque operation ids and owner without normalizing identity', async () => {
  const h = await harness();
  const controller = new TenancyCommandController(h.service, {} as never);
  for (const override of [{ targetTenantId: `${h.request.targetTenantId} ` }, { targetTenantId: TARGET.toUpperCase() + '-' }, { purgeId: '../purge' }, { owner: 'iam' }, { tenantId: 'customer-a' }]) {
    await assert.rejects(() => controller.tenantPurgeAuthorizeOwner({ ...h.request, ...override }), BadRequestException);
  }
});

test('recording write eligibility uses only the current aggregate ACTIVE state and cannot revive a purged realm', async () => {
  const h = await harness();
  const controller = new TenancyCommandController(h.service, {} as never);
  const request = { tenantId: 'platform', targetTenantId: input.targetTenantId, internalToken: input.internalToken };
  for (const state of ['DELETION_REQUESTED', 'FROZEN', 'RETENTION_HOLD', 'PURGE_APPROVED', 'PURGING', 'DELETED', 'SUSPENDED', 'PROVISIONING', 'unknown']) {
    h.tenants.documents[0].lifecycleState = state;
    assert.equal((await controller.tenantRecordingWriteAuthorize({ ...request, state: 'ACTIVE', allowed: true })).allowed, false);
  }
  h.tenants.documents[0].lifecycleState = 'ACTIVE';
  const started = Date.now();
  const allowed = await controller.tenantRecordingWriteAuthorize(request);
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.state, 'ACTIVE');
  assert.ok(allowed.authorizedUntil! > started && allowed.authorizedUntil! <= Date.now() + 30_000);
  assert.equal((await controller.tenantRecordingWriteAuthorize({ ...request, targetTenantId: 'missing-corp' })).allowed, false);
  await assert.rejects(() => controller.tenantRecordingWriteAuthorize({ ...request, targetTenantId: 'acme-corp ' }), BadRequestException);
});


test('each physical media owner is authorized only in its own active phase with fresh operator proof', async () => {
  for (const owner of ['recordings', 'alerts', 'forensics'] as const) {
    const h = await harness();
    const phase = owner === 'recordings' ? 'purge-recordings' : owner === 'alerts' ? 'purge-alerts' : 'purge-forensics';
    h.operation.currentStep = phase;
    h.operation.stepResults![1].step = phase;
    const request = { ...h.request, owner };
    const controller = new TenancyCommandController(h.service, {} as never);
    assert.equal((await controller.tenantPurgeAuthorizeOwner(request)).allowed, true);
    assert.deepEqual(h.calls, [['operators', 'operator-b']]);
    const other = owner === 'recordings' ? 'alerts' : 'recordings';
    assert.equal((await controller.tenantPurgeAuthorizeOwner({ ...request, owner: other })).allowed, false);
    assert.equal(h.calls.length, 1);
    h.iam.grant = false;
    assert.equal((await controller.tenantPurgeAuthorizeOwner(request)).allowed, false);
    assert.equal(h.calls.length, 2);
  }
});

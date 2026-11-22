import { newRemovalClock, TENANT_REMOVAL_POLICY, TENANT_REMOVAL_RETENTION_MS } from './tenant-removal-retention';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, test } from 'node:test';
import type { Model } from 'mongoose';
import { PLATFORM_TENANT_ID } from '@veyviz/contracts';
import { TenancyCommandController } from './tenancy-command.controller';
import { TENANCY_ERROR_CODES, TenancyService } from './tenancy.service';
import { TENANCY_OPERATION_STATES, TENANCY_OPERATION_TYPES } from './tenant-operation.engine';
import type { TenantCatalogService } from './catalog/tenant-catalog.service';
import type { TenantEntity } from './models/tenant.model';
import type { TenantOperationEntity } from './models/tenant-operation.model';
import { createRequestCollection, fakeModel, operationCollection, tenantCollection } from './testing/fake-mongo';

const TARGET = '11111111-1111-4111-8111-111111111111';
const OTHER_TARGET = '22222222-2222-4222-8222-222222222222';
const SECRET = 'purge-permission-owner-test-signing-secret';
const PURGE = 'platform.tenants.purge';
const BODY = { tenantId: PLATFORM_TENANT_ID, id: TARGET, idempotencyKey: 'purge-1', confirmSlug: 'acme-corp', reason: 'customer requested erasure' };
const envKeys = ['TENANCY_OPERATOR_ASSERTION_SECRET', 'TENANCY_OPERATOR_ASSERTION_SECRETS', 'TENANCY_OPERATOR_ASSERTION_MAX_TTL_SEC', 'TENANCY_OPERATOR_ASSERTION_CLOCK_SKEW_SEC'] as const;
const previous = new Map(envKeys.map(key => [key, process.env[key]]));

beforeEach(() => {
  envKeys.forEach(key => delete process.env[key]);
  process.env.TENANCY_OPERATOR_ASSERTION_SECRET = SECRET;
});
afterEach(() => {
  previous.forEach((value, key) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  });
});

function sign(overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = {
    tokenUse: 'internal_service', purpose: 'tenancy.tenant.purge', permission: PURGE,
    tenantId: PLATFORM_TENANT_ID, targetTenantId: TARGET,
    requestedBy: { sub: 'operator-b', principalType: 'user' },
    iss: 'veyviz-api-gateway', aud: 'veyviz-tenancy-service', sub: 'api-gateway',
    iat: now, exp: now + 120, ...overrides,
  };
  const input = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}`;
  return `${input}.${createHmac('sha256', SECRET).update(input).digest('base64url')}`;
}

function harness() {
  const tenants = tenantCollection();
  const operations = operationCollection();
  tenants.insert({ id: TARGET, slug: 'acme-corp', displayName: 'Acme Corp', lifecycleState: 'DELETION_REQUESTED', planId: 'premium-shared', adminEmail: 'admin@acme.example', dataRegion: 'asia-south1', isolationTier: 'shared-cell', supportAccessPolicy: 'approval-required', retentionPolicy: 'standard-30d', createdBy: 'operator-a', provisioningEpoch: 0, desiredConfigurationRevision: 0, observedConfigurationRevision: 0 });
  operations.insert({ ...newRemovalClock(TENANT_REMOVAL_POLICY, new Date(Date.now() - TENANT_REMOVAL_RETENTION_MS - 60_000)), operationId: 'delete-operation', tenantId: TARGET, idempotencyKey: 'delete-1', requestFingerprint: 'original-delete', operationType: TENANCY_OPERATION_TYPES.tenantDelete, state: TENANCY_OPERATION_STATES.succeeded, actorId: 'operator-a', attemptCount: 1, createdAt: new Date(Date.now() - 3_600_000), stepResults: [] });
  const service = new TenancyService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    fakeModel(createRequestCollection()) as unknown as ConstructorParameters<typeof TenancyService>[2],
  );
  const controller = new TenancyCommandController(service, {} as TenantCatalogService);
  return { controller, tenants, operations };
}

function errorCode(code: string) {
  return (error: unknown) => {
    assert.equal((error as { response?: { code?: string } }).response?.code, code);
    return true;
  };
}

for (const [label, claims] of [
  ['delete permission on purge command', { permission: 'platform.tenants.delete' }],
  ['delete command ticket', { purpose: 'tenancy.tenant.delete', permission: 'platform.tenants.delete' }],
  ['other command with purge permission', { purpose: 'tenancy.tenant.approve' }],
  ['other target tenant', { targetTenantId: OTHER_TARGET }],
  ['customer RPC scope', { tenantId: 'customer-a' }],
  ['machine actor', { requestedBy: { sub: 'operator-b', principalType: 'client' } }],
  ['absent actor', { requestedBy: { principalType: 'user' } }],
] as Array<[string, Record<string, unknown>]>) {
  test(`purge admission refuses ${label} without opening an operation`, async () => {
    const h = harness();
    await assert.rejects(() => h.controller.tenantPurge({ ...BODY, operatorAssertion: sign(claims) }), errorCode(TENANCY_ERROR_CODES.operatorAssertionInvalid));
    assert.equal(h.operations.documents.length, 1);
    assert.equal(h.tenants.documents[0].lifecycleState, 'DELETION_REQUESTED');
  });
}

test('purge admission rejects expired tickets and changed signed actor claims', async () => {
  const h = harness();
  const now = Math.floor(Date.now() / 1000);
  const expired = sign({ iat: now - 121, exp: now - 1 });
  await assert.rejects(() => h.controller.tenantPurge({ ...BODY, operatorAssertion: expired }), errorCode(TENANCY_ERROR_CODES.operatorAssertionInvalid));
  const [header, encoded, signature] = sign().split('.');
  const changed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<string, unknown>;
  changed.requestedBy = { sub: 'operator-c', principalType: 'user' };
  const tampered = `${header}.${Buffer.from(JSON.stringify(changed)).toString('base64url')}.${signature}`;
  await assert.rejects(() => h.controller.tenantPurge({ ...BODY, operatorAssertion: tampered }), errorCode(TENANCY_ERROR_CODES.operatorAssertionInvalid));
  assert.equal(h.operations.documents.length, 1);
});

test('explicit purge approval records the verified second person and replay stays idempotent', async () => {
  const h = harness();
  const payload = { ...BODY, operatorAssertion: sign(), actorId: 'forged-body-actor' };
  const accepted = await h.controller.tenantPurge(payload);
  const replay = await h.controller.tenantPurge(payload);
  assert.ok(accepted !== null && typeof accepted === 'object' && 'operationId' in accepted);
  assert.ok(replay !== null && typeof replay === 'object' && 'operationId' in replay);
  assert.equal(typeof accepted.operationId, 'string');
  assert.equal(typeof replay.operationId, 'string');
  assert.equal(accepted.operationId, replay.operationId);
  const purges = h.operations.documents.filter(row => row.operationType === TENANCY_OPERATION_TYPES.tenantPurge);
  assert.equal(purges.length, 1);
  assert.equal(purges[0].actorId, 'operator-b');
  assert.equal(purges[0].reason, BODY.reason);
  assert.equal(purges[0].idempotencyKey, BODY.idempotencyKey);
  await assert.rejects(() => h.controller.tenantPurge({ ...payload, reason: 'different decision' }), errorCode(TENANCY_ERROR_CODES.idempotencyKeyConflict));
});

test('explicit purge permission does not waive second-person approval', async () => {
  const h = harness();
  await assert.rejects(() => h.controller.tenantPurge({ ...BODY, actorId: 'operator-b', operatorAssertion: sign({ requestedBy: { sub: 'operator-a', principalType: 'user' } }) }), errorCode(TENANCY_ERROR_CODES.purgeSecondPersonRequired));
  assert.equal(h.operations.documents.length, 1);
});

test('explicit purge permission does not waive the target slug confirmation', async () => {
  const h = harness();
  await assert.rejects(() => h.controller.tenantPurge({ ...BODY, confirmSlug: 'another-customer', operatorAssertion: sign() }), errorCode(TENANCY_ERROR_CODES.deletionConfirmationMismatch));
  assert.equal(h.operations.documents.length, 1);
});

for (const field of ['confirmSlug', 'reason', 'idempotencyKey'] as const) {
  test(`explicit purge permission still requires ${field}`, async () => {
    const h = harness();
    await assert.rejects(() => h.controller.tenantPurge({ ...BODY, [field]: '   ', operatorAssertion: sign() }), errorCode(TENANCY_ERROR_CODES.invalidRequest));
    assert.equal(h.operations.documents.length, 1);
  });
}

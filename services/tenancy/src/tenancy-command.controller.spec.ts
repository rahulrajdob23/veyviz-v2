import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import type { ExecutionContext } from '@nestjs/common';
import type { Model } from 'mongoose';
import { PLATFORM_TENANT_ID } from '@veyviz/contracts';
import type { TenantCreateRequestEntity } from './models/tenant-create-request.model';
import type { TenantOperationEntity } from './models/tenant-operation.model';
import type { TenantEntity } from './models/tenant.model';
import { PlatformCommandGuard } from './platform-command.guard';
import { TenancyCommandController } from './tenancy-command.controller';
import { TENANCY_ERROR_CODES, TenancyService } from './tenancy.service';
import {
  createRequestCollection,
  fakeModel,
  operationCollection,
  tenantCollection,
} from './testing/fake-mongo';

const INTERNAL_TOKEN = 'expected-token';
const ASSERTION_SECRET = 'operator-assertion-signing-secret';
const APPROVABLE_ID = '22222222-2222-4222-8222-222222222222';
/** Carries hex LETTERS deliberately, so the uppercase-spelling case below is a different string. */
const SUSPENDABLE_ID = 'abcdabcd-4444-4abc-8abc-abcdabcdabcd';
const OTHER_TENANT_ID = '55555555-5555-4555-8555-555555555555';

/**
 * The gateway's half of the operator assertion, reproduced with `node:crypto` so the spec signs
 * exactly what production verifies — the same HMAC over the same `header.payload` string. A stub
 * that returned a canned "valid" verdict would prove nothing about the verifier.
 */
function sign(
  claims: Record<string, unknown>,
  options: { secret?: string; header?: Record<string, unknown> } = {},
) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const signingInput = `${encode({ alg: 'HS256', typ: 'JWT', ...options.header })}.${encode(claims)}`;
  const signature = createHmac('sha256', options.secret ?? ASSERTION_SECRET)
    .update(signingInput)
    .digest('base64url');
  return `${signingInput}.${signature}`;
}

/** A well-formed approval assertion for `APPROVABLE_ID`, with one field swapped per test. */
function assertionFor(
  overrides: Record<string, unknown> = {},
  options: { secret?: string; header?: Record<string, unknown> } = {},
) {
  const now = Math.floor(Date.now() / 1000);
  return sign(
    {
      tokenUse: 'internal_service',
      purpose: 'tenancy.tenant.approve',
      permission: 'platform.tenants.approve',
      tenantId: PLATFORM_TENANT_ID,
      targetTenantId: APPROVABLE_ID,
      requestedBy: { sub: 'operator-b', principalType: 'user' },
      iss: 'veyviz-api-gateway',
      aud: 'veyviz-tenancy-service',
      sub: 'api-gateway',
      iat: now,
      exp: now + 120,
      ...overrides,
    },
    options,
  );
}

function createController(
  overrides: Partial<{
    listTenants: () => Promise<unknown>;
    getTenant: (id: string) => Promise<unknown>;
    createTenant: (input: unknown) => Promise<unknown>;
    approveTenant: (id: string, actorId: string) => Promise<unknown>;
    getOperation: (operationId: string) => Promise<unknown>;
    listOperations: (forTenantId?: string) => Promise<unknown>;
    current: () => Promise<unknown>;
    openMeasurementPlanOperation: (id:string,input:any) => Promise<unknown>;
  }> = {},
) {
  process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_TOKEN;
  process.env.TENANCY_OPERATOR_ASSERTION_SECRET = ASSERTION_SECRET;
  const calls: Array<{ method: string; input?: unknown }> = [];
  const service = {
    readCurrentCapabilities: async (realm: string) => {
      calls.push({ method: 'readCurrentCapabilities', input: realm });
      return { realm, moduleRevision: 4, capabilities: ['reports'] };
    },
    approveTenant: async (id: string, actorId: string) => {
      calls.push({ method: 'approveTenant', input: { id, actorId } });
      return { id, slug: 'kgf-studio', approvedBy: actorId };
    },
    listTenants: async () => {
      calls.push({ method: 'listTenants' });
      return [{ id: 'tenant-1', slug: 'kgf-studio' }];
    },
    getTenant: async (id: string) => {
      calls.push({ method: 'getTenant', input: id });
      return { id, slug: 'kgf-studio' };
    },
    createTenant: async (input: unknown) => {
      calls.push({ method: 'createTenant', input });
      return { tenantId: 'tenant-1', operationId: 'op-1', state: 'PENDING' };
    },
    getOperation: async (operationId: string) => {
      calls.push({ method: 'getOperation', input: operationId });
      return {
        operationId,
        idempotencyKey: 'idem-1',
        operationType: 'tenant.create',
        desiredRevision: 0,
        state: 'pending',
        stepResults: [],
        attemptCount: 0,
        actorId: 'operator-a',
      };
    },
    listOperations: async (forTenantId?: string) => {
      calls.push({ method: 'listOperations', input: forTenantId });
      return [];
    },
    ...overrides,
  };
  const catalog = {
    current: async () => {
      calls.push({ method: 'catalogCurrent' });
      return overrides.current ? await overrides.current() : null;
    },
  };
  return {
    controller: new TenancyCommandController(
      service as unknown as ConstructorParameters<typeof TenancyCommandController>[0],
      catalog as unknown as ConstructorParameters<typeof TenancyCommandController>[1],
    ),
    calls,
  };
}

/** The only part of an ExecutionContext an RPC guard reads. */
function rpcContext(data: unknown): ExecutionContext {
  return {
    switchToRpc: () => ({ getData: () => data }),
  } as unknown as ExecutionContext;
}

function guardWith(data: unknown) {
  process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_TOKEN;
  return () => new PlatformCommandGuard().canActivate(rpcContext(data));
}

function errorBody(error: unknown) {
  return (error as { response?: unknown }).response as { code?: string } | undefined;
}

test('current capabilities requires platform authentication and a bounded realm', async () => {
  const { controller, calls } = createController();
  const payload = { tenantId: PLATFORM_TENANT_ID, realm: 'acme-corp', internalToken: INTERNAL_TOKEN };

  assert.throws(guardWith({ tenantId: PLATFORM_TENANT_ID, realm: 'acme-corp' }), /invalid internal token/);
  assert.throws(guardWith({ ...payload, tenantId: 'acme-corp' }));
  assert.equal(guardWith(payload)(), true);
  for (const realm of [undefined, 'acme corp', 'a'.repeat(129)]) {
    await assert.rejects(controller.currentCapabilities({ ...payload, realm }), /bounded realm/);
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(await controller.currentCapabilities(payload), {
    realm: 'acme-corp',
    moduleRevision: 4,
    capabilities: ['reports'],
  });
  assert.deepEqual(calls, [{ method: 'readCurrentCapabilities', input: 'acme-corp' }]);
});

test('tenancy.tenant.list returns the tenants the service reports', async () => {
  const { controller, calls } = createController();

  const result = await controller.tenantList();

  assert.deepEqual(result, [{ id: 'tenant-1', slug: 'kgf-studio' }]);
  assert.deepEqual(calls, [{ method: 'listTenants' }]);
});

test('tenancy.tenant.get passes the aggregate id through to the service', async () => {
  const { controller, calls } = createController();

  const result = await controller.tenantGet({
    tenantId: PLATFORM_TENANT_ID,
    id: 'tenant-1',
  });

  assert.deepEqual(result, { id: 'tenant-1', slug: 'kgf-studio' });
  assert.deepEqual(calls, [{ method: 'getTenant', input: 'tenant-1' }]);
});

test('tenancy.tenant.create answers the 202 body and nothing else', async () => {
  const { controller, calls } = createController();

  const payload = {
    tenantId: PLATFORM_TENANT_ID,
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    planId: 'premium-shared',
    idempotencyKey: 'key-1',
    actorId: 'operator-a',
  };
  const result = await controller.tenantCreate(payload);

  assert.deepEqual(result, { tenantId: 'tenant-1', operationId: 'op-1', state: 'PENDING' });
  assert.deepEqual(calls, [{ method: 'createTenant', input: payload }]);
});

/* ---------------------------------------------------------------------------------------------
 * tenancy.operation.get / tenancy.operation.list — pack 01 WI-3's observability gap: `202`d a
 * `tenantId`/`operationId`/`state` at create time and nothing since could read it back.
 * ------------------------------------------------------------------------------------------- */

const OPERATION_ID = '55555555-5555-4555-8555-555555555555';

test('tenancy.operation.get passes the operation id through to the service', async () => {
  const { controller, calls } = createController();

  const result = await controller.operationGet({
    tenantId: PLATFORM_TENANT_ID,
    operationId: OPERATION_ID,
  });

  assert.equal((result as { operationId: string }).operationId, OPERATION_ID);
  assert.deepEqual(calls, [{ method: 'getOperation', input: OPERATION_ID }]);
});

// The operation id is checked against the same canonical grammar as a tenant aggregate id, for the
// same reason: it is minted via `randomUUID()` (`tenancy.service.ts#createTenant`), so anything
// outside `TENANT_ID_PATTERN` cannot name an operation that exists and has no business reaching Mongo.
test('an operation id outside the canonical UUID grammar never reaches the service', async () => {
  const ids = [
    'op-1',
    '55555555-5555-4555-8555-55555555555',
    'AABBCCDD-5555-4555-8555-555555555555',
    '../../etc/passwd',
    '',
  ];

  for (const operationId of ids) {
    const { controller, calls } = createController();
    await assert.rejects(
      () => controller.operationGet({ tenantId: PLATFORM_TENANT_ID, operationId }),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.invalidRequest, operationId);
        return true;
      },
      `${JSON.stringify(operationId)} must be refused`,
    );
    assert.deepEqual(calls, [], `${JSON.stringify(operationId)} must never reach the service`);
  }
});

test('tenancy.operation.get refuses a request with no operation id', async () => {
  for (const payload of [
    { tenantId: PLATFORM_TENANT_ID },
    { tenantId: PLATFORM_TENANT_ID, operationId: '   ' },
    { tenantId: PLATFORM_TENANT_ID, operationId: 42 },
  ]) {
    const { controller, calls } = createController();
    await assert.rejects(
      () => controller.operationGet(payload as Record<string, unknown>),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.invalidRequest);
        return true;
      },
      `${JSON.stringify(payload)} must be refused`,
    );
    assert.deepEqual(calls, [], 'a malformed operation id must never reach the service');
  }
});

test('tenancy.operation.list returns the platform-wide timeline when forTenantId is absent', async () => {
  const { controller, calls } = createController();

  const result = await controller.operationList({ tenantId: PLATFORM_TENANT_ID });

  assert.deepEqual(result, []);
  assert.deepEqual(calls, [{ method: 'listOperations', input: undefined }]);
});

// forTenantId is a FILTER on the platform-wide timeline, never the calling tenant — the envelope
// tenantId stays pinned to PLATFORM_TENANT_ID by the class guard regardless of this field.
test('tenancy.operation.list passes forTenantId through to the service as a narrowing filter', async () => {
  const { controller, calls } = createController();

  await controller.operationList({
    tenantId: PLATFORM_TENANT_ID,
    forTenantId: '11111111-1111-4111-8111-111111111111',
  });

  assert.deepEqual(calls, [
    { method: 'listOperations', input: '11111111-1111-4111-8111-111111111111' },
  ]);
});

// A NON-BLANK filter that cannot name a tenant is the dangerous one, and it used to be accepted:
// `not-a-tenant` reached Mongo, matched nothing, and came back as a successful empty timeline. So
// "the id you gave me is not an id" and "this tenant has genuinely done nothing" were the same
// answer, and a console showing an empty list could not tell which one it was looking at
// (delivery/03 class 2). The grammar is the same `TENANT_ID_PATTERN` every other id is held to.
test('tenancy.operation.list refuses a malformed forTenantId before it reaches the service', async () => {
  for (const payload of [
    { tenantId: PLATFORM_TENANT_ID, forTenantId: '   ' },
    { tenantId: PLATFORM_TENANT_ID, forTenantId: 42 },
    { tenantId: PLATFORM_TENANT_ID, forTenantId: 'not-a-tenant' },
    // An uppercase spelling of a real id is a SECOND name for one tenant, never a synonym.
    { tenantId: PLATFORM_TENANT_ID, forTenantId: '11111111-1111-4111-8111-11111111111A' },
    { tenantId: PLATFORM_TENANT_ID, forTenantId: '11111111-1111-4111-8111-11111111111' },
    // Unbounded caller-controlled input has no business reaching a Mongo query.
    { tenantId: PLATFORM_TENANT_ID, forTenantId: 'a'.repeat(10_000) },
  ]) {
    const { controller, calls } = createController();
    await assert.rejects(
      () => controller.operationList(payload as Record<string, unknown>),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.invalidRequest);
        return true;
      },
      `${JSON.stringify(payload)} must be refused`,
    );
    assert.deepEqual(calls, [], 'a malformed forTenantId must never reach the service');
  }
});

/* ---------------------------------------------------------------------------------------------
 * APPROVAL AUTHORIZATION.
 *
 * The class guard proves the CALLER SERVICE (one shared secret) and nothing more. Before the
 * operator assertion, that was the whole of the check: anything across the internal boundary
 * holding that secret — a gateway bug, a compromised gateway pod, a cell deployed without the
 * intended NetworkPolicy — could approve any tenant and name any approver. The block below is the
 * closure, and every refusal case is driven over a REAL `TenancyService` on a real fake-mongo
 * collection so "no write happened" is asserted against the stored document rather than inferred
 * from a stub never being called.
 * ------------------------------------------------------------------------------------------- */

function approvalController() {
  process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_TOKEN;
  process.env.TENANCY_OPERATOR_ASSERTION_SECRET = ASSERTION_SECRET;
  const tenants = tenantCollection();
  tenants.insert({
    id: APPROVABLE_ID,
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    lifecycleState: 'PENDING_APPROVAL',
    planId: 'premium-shared',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
  });
  const forbidden = (label: string) =>
    new Proxy(
      {},
      {
        get() {
          throw new Error(`tenancy.tenant.approve must not touch ${label}`);
        },
      },
    );
  const service = new TenancyService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    forbidden('tenant_operations') as unknown as Model<TenantOperationEntity>,
    forbidden('tenant_create_requests') as unknown as Model<TenantCreateRequestEntity>,
  );
  return {
    controller: new TenancyCommandController(
      service,
      forbidden('tenant_catalog_state') as unknown as ConstructorParameters<
        typeof TenancyCommandController
      >[1],
    ),
    tenants,
  };
}

test('tenancy.tenant.approve records the operator the VERIFIED assertion names', async () => {
  const { controller, tenants } = approvalController();

  const result = await controller.tenantApprove({
    tenantId: PLATFORM_TENANT_ID,
    id: APPROVABLE_ID,
    operatorAssertion: assertionFor(),
  });

  assert.equal((result as { approvedBy?: string }).approvedBy, 'operator-b');
  assert.equal(tenants.documents[0].approvedBy, 'operator-b');
});

// THE FINDING, stated as a test. The payload names one operator and the signed assertion names
// another; only the assertion is authenticated, so only the assertion may reach `approvedBy`.
//
// MUTATION PROOF: read `payload.actorId` in `tenantApprove` instead of the verified `actorId` and
// this goes red with 'forged-operator' stored as the human who authorised the provision.
test('a caller-supplied actorId cannot become approvedBy', async () => {
  const { controller, tenants } = approvalController();

  await controller.tenantApprove({
    tenantId: PLATFORM_TENANT_ID,
    id: APPROVABLE_ID,
    actorId: 'forged-operator',
    operatorAssertion: assertionFor(),
  });

  assert.equal(tenants.documents[0].approvedBy, 'operator-b');
});

test('an approval carrying no operator assertion is refused, and writes nothing', async () => {
  for (const operatorAssertion of [undefined, '', '   ', 42, { sub: 'operator-b' }, ['a.b.c']]) {
    const { controller, tenants } = approvalController();
    await assert.rejects(
      () =>
        controller.tenantApprove({
          tenantId: PLATFORM_TENANT_ID,
          id: APPROVABLE_ID,
          ...(operatorAssertion === undefined ? {} : { operatorAssertion }),
        }),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid);
        return true;
      },
      `assertion ${JSON.stringify(operatorAssertion)} must be refused`,
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(tenants.documents[0], 'approvedBy'),
      false,
      'a refused approval must leave the tenant document untouched',
    );
  }
});

/**
 * Every way a signed assertion can still be the wrong one. Each case swaps exactly ONE claim, so a
 * failure names the check that stopped enforcing.
 *
 * MUTATION PROOF: delete any single comparison in `assertClaims` / `assertFreshness` and exactly one
 * of these goes red.
 */
test('a signed assertion that is not for THIS approval is refused, and writes nothing', async () => {
  const now = Math.floor(Date.now() / 1000);
  const cases: Array<[string, string]> = [
    // Minted for a different command. A ticket for one platform command must not drive another.
    ['a different command', assertionFor({ purpose: 'tenancy.tenant.create' })],
    ['no command at all', assertionFor({ purpose: undefined })],
    // Minted for a different tenant. This is the replay case: an operator legitimately approves
    // tenant A, and the assertion is re-sent naming tenant B.
    [
      'a different target tenant',
      assertionFor({ targetTenantId: '33333333-3333-4333-8333-333333333333' }),
    ],
    ['no target tenant', assertionFor({ targetTenantId: undefined })],
    // The gateway's statement that it enforced the permission. Without it the assertion proves only
    // that somebody signed in, not that they may approve tenants.
    ['a different permission', assertionFor({ permission: 'platform.tenants.view' })],
    ['no permission', assertionFor({ permission: undefined })],
    ['a customer tenant scope', assertionFor({ tenantId: 'kgf-studio' })],
    // Expiry, both ways round.
    ['an expired assertion', assertionFor({ iat: now - 600, exp: now - 300 })],
    ['an assertion that never expires', assertionFor({ exp: undefined })],
    ['an assertion issued in the future', assertionFor({ iat: now + 600, exp: now + 900 })],
    ['a lifetime longer than allowed', assertionFor({ iat: now, exp: now + 86_400 })],
    ['a not-before in the future', assertionFor({ nbf: now + 600 })],
    // Issuer, audience and subject: a token minted for another service must not be replayable here.
    ['another issuer', assertionFor({ iss: 'somebody-else' })],
    ['another audience', assertionFor({ aud: 'veyviz-forensics-service' })],
    ['another subject', assertionFor({ sub: 'some-other-service' })],
    ['the wrong token use', assertionFor({ tokenUse: 'access' })],
    // Identity.
    ['no operator', assertionFor({ requestedBy: undefined })],
    ['an empty operator', assertionFor({ requestedBy: { sub: '  ', principalType: 'user' } })],
    // A machine identity must never stand in for a human approving a tenant.
    ['a service client', assertionFor({ requestedBy: { sub: 'svc-1', principalType: 'client' } })],
    ['a device', assertionFor({ requestedBy: { sub: 'dev-1', principalType: 'device' } })],
    ['an unstated principal type', assertionFor({ requestedBy: { sub: 'operator-b' } })],
    // Signature and algorithm. `alg: none` and RS256->HS256 confusion have nowhere to land because
    // the algorithm is hardcoded, but the refusal is pinned so a future edit cannot open it.
    ['a signature from another key', assertionFor({}, { secret: 'not-the-signing-secret' })],
    ['an unsigned assertion', assertionFor({}, { header: { alg: 'none' } })],
    ['a non-HS256 algorithm', assertionFor({}, { header: { alg: 'RS256' } })],
    ['an unknown key id', assertionFor({}, { header: { kid: 'no-such-key' } })],
    ['a non-JWT string', 'not-a-jwt'],
    ['a two-segment token', 'aGVhZGVy.cGF5bG9hZA'],
  ];

  for (const [label, operatorAssertion] of cases) {
    const { controller, tenants } = approvalController();
    await assert.rejects(
      () =>
        controller.tenantApprove({
          tenantId: PLATFORM_TENANT_ID,
          id: APPROVABLE_ID,
          operatorAssertion,
        }),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid, label);
        return true;
      },
      `${label} must be refused`,
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(tenants.documents[0], 'approvedBy'),
      false,
      `${label} must leave the tenant document untouched`,
    );
  }
});

// A cell whose values file has no assertion secret cannot approve tenants at all. That is the
// correct direction to fail in: the alternative is a cell where the check silently degrades to
// "the shared internal token is enough", which is the hole this whole mechanism closes.
test('an unconfigured signing secret refuses every approval rather than degrading', async () => {
  const { controller, tenants } = approvalController();
  delete process.env.TENANCY_OPERATOR_ASSERTION_SECRET;

  await assert.rejects(
    () =>
      controller.tenantApprove({
        tenantId: PLATFORM_TENANT_ID,
        id: APPROVABLE_ID,
        operatorAssertion: assertionFor(),
      }),
    (error: unknown) => {
      assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid);
      return true;
    },
  );
  assert.equal(Object.prototype.hasOwnProperty.call(tenants.documents[0], 'approvedBy'), false);
  process.env.TENANCY_OPERATOR_ASSERTION_SECRET = ASSERTION_SECRET;
});

// A rotation publishes the new key before the gateway starts signing with it, so both must verify.
test('a key ring verifies every configured key, so a rotation is not an outage', async () => {
  const { controller, tenants } = approvalController();
  process.env.TENANCY_OPERATOR_ASSERTION_SECRETS = `old=${ASSERTION_SECRET},new=next-secret`;
  delete process.env.TENANCY_OPERATOR_ASSERTION_SECRET;

  await controller.tenantApprove({
    tenantId: PLATFORM_TENANT_ID,
    id: APPROVABLE_ID,
    operatorAssertion: assertionFor({}, { secret: 'next-secret', header: { kid: 'new' } }),
  });

  assert.equal(tenants.documents[0].approvedBy, 'operator-b');
  delete process.env.TENANCY_OPERATOR_ASSERTION_SECRETS;
  process.env.TENANCY_OPERATOR_ASSERTION_SECRET = ASSERTION_SECRET;
});

/* ---------------------------------------------------------------------------------------------
 * KEY ROTATION, THE FAILURE MODE THAT LOOKS LIKE SUCCESS.
 *
 * The key file is how a rotation lands: the new secret is projected as a CSI mount and the old one
 * is retired. If reading that mount can fall through to whatever `TENANCY_OPERATOR_ASSERTION_SECRET`
 * still holds from the last deployment, then a mount that is missing, empty or half-written keeps
 * the RETIRED key valid — so a holder of the compromised old key goes on forging tenant approvals,
 * approvals keep working, and nothing anywhere reports a problem. Fail-closed is the only reading
 * of a broken mount that an operator can act on.
 * ------------------------------------------------------------------------------------------- */

function keyFile(name: string, contents: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'veyviz-tenancy-assertion-')), name);
  writeFileSync(path, contents, 'utf8');
  return path;
}

test('a configured key file is authoritative: a broken mount never falls back to a stale secret', async () => {
  const missing = join(mkdtempSync(join(tmpdir(), 'veyviz-tenancy-assertion-')), 'never-projected');
  const cases: Array<[string, string]> = [
    ['a mount that was never projected', missing],
    ['a mount that exists and is empty', keyFile('ring', '')],
    ['a mount holding only whitespace', keyFile('ring', '   \n\t')],
    // Half-written ring forms. Each one is a rotation caught mid-flight, and none of them may be
    // silently reduced to "the entries I could read".
    ['a ring entry with no secret', keyFile('ring', 'new=')],
    ['a ring entry with no kid', keyFile('ring', `=${ASSERTION_SECRET}`)],
    ['an empty ring entry beside a good one', keyFile('ring', `old=${ASSERTION_SECRET},`)],
    ['two secrets answering to one kid', keyFile('ring', `dup=${ASSERTION_SECRET},dup=other`)],
  ];

  for (const [label, path] of cases) {
    const { controller, tenants } = approvalController();
    // The stale environment secret is deliberately still set — that is the whole point.
    process.env.TENANCY_OPERATOR_ASSERTION_SECRETS_FILE = path;

    await assert.rejects(
      () =>
        controller.tenantApprove({
          tenantId: PLATFORM_TENANT_ID,
          id: APPROVABLE_ID,
          operatorAssertion: assertionFor(),
        }),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid, label);
        return true;
      },
      `${label} must refuse an assertion signed with the stale environment key`,
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(tenants.documents[0], 'approvedBy'),
      false,
      `${label} must leave the tenant document untouched`,
    );
    delete process.env.TENANCY_OPERATOR_ASSERTION_SECRETS_FILE;
  }
});

// The other half of the rule, without which the test above would pass on a verifier that simply
// refused everything: a mount that IS readable is the key that verifies, and the environment secret
// beside it is not consulted at all.
test('a readable key file is the key that verifies, and the environment secret is ignored', async () => {
  const { controller, tenants } = approvalController();
  process.env.TENANCY_OPERATOR_ASSERTION_SECRETS_FILE = keyFile('ring', 'mounted=file-secret\n');

  await controller.tenantApprove({
    tenantId: PLATFORM_TENANT_ID,
    id: APPROVABLE_ID,
    operatorAssertion: assertionFor({}, { secret: 'file-secret', header: { kid: 'mounted' } }),
  });
  assert.equal(tenants.documents[0].approvedBy, 'operator-b');

  const stale = approvalController();
  await assert.rejects(
    () =>
      stale.controller.tenantApprove({
        tenantId: PLATFORM_TENANT_ID,
        id: APPROVABLE_ID,
        // Signed with the environment secret, which is still set and must no longer be reachable.
        operatorAssertion: assertionFor(),
      }),
    (error: unknown) => {
      assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid);
      return true;
    },
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(stale.tenants.documents[0], 'approvedBy'),
    false,
  );

  delete process.env.TENANCY_OPERATOR_ASSERTION_SECRETS_FILE;
});

/* ---------------------------------------------------------------------------------------------
 * ONE RING GRAMMAR, NOT TWO — the verifier half.
 *
 * These four strings are the same table the GATEWAY asserts against its own signer
 * (`services/api-gateway/src/api/platform/platform-tenants.service.spec.ts`, "refuses to mint
 * under %s"). The gateway's permissive parser used to accept every one of them, so a cell
 * configured with any of these deployed healthy, signed happily, and failed on the first approval
 * an operator attempted. The two sides are held equal by both suites asserting the same strings
 * against their own parser — accept-accept or refuse-refuse, never a split (delivery/03 class 4).
 *
 * The `_SECRETS_FILE` form of these cases is covered above; this is the plain `_SECRETS` env form
 * the finding actually names.
 * ------------------------------------------------------------------------------------------- */

/** Restores the env whether the body passed or threw — a failing test must not poison the next. */
function withRing(ring: string, run: () => Promise<void>): Promise<void> {
  delete process.env.TENANCY_OPERATOR_ASSERTION_SECRET;
  process.env.TENANCY_OPERATOR_ASSERTION_SECRETS = ring;
  return run().finally(() => {
    delete process.env.TENANCY_OPERATOR_ASSERTION_SECRETS;
    process.env.TENANCY_OPERATOR_ASSERTION_SECRET = ASSERTION_SECRET;
  });
}

test('the ring grammar is the same one the gateway signs under', async () => {
  const refused: Array<[string, string]> = [
    ['a bare secret with no kid', 'bare-secret-with-no-kid'],
    ['an entry whose kid is empty', '=secret-with-empty-kid'],
    ['an empty entry beside a good one', 'old=first-secret,'],
    ['two secrets answering to one kid', 'dup=first-secret,dup=second-secret'],
  ];

  for (const [label, ring] of refused) {
    const { controller, tenants } = approvalController();
    await withRing(ring, async () => {
      await assert.rejects(
        () =>
          controller.tenantApprove({
            tenantId: PLATFORM_TENANT_ID,
            id: APPROVABLE_ID,
            operatorAssertion: assertionFor({}, { secret: 'first-secret' }),
          }),
        (error: unknown) => {
          assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid, label);
          return true;
        },
        `${label} must refuse the whole ring`,
      );
      assert.equal(
        Object.prototype.hasOwnProperty.call(tenants.documents[0], 'approvedBy'),
        false,
        `${label} must leave the tenant document untouched`,
      );
    });
  }
});

// The accept half. Without it the test above would pass on a verifier that refused every ring.
test('a well-formed ring verifies — strict is not "refuse everything"', async () => {
  const { controller, tenants } = approvalController();

  await withRing(`old=${ASSERTION_SECRET},new=next-secret`, async () => {
    await controller.tenantApprove({
      tenantId: PLATFORM_TENANT_ID,
      id: APPROVABLE_ID,
      operatorAssertion: assertionFor({}, { header: { kid: 'old' } }),
    });
  });

  assert.equal(tenants.documents[0].approvedBy, 'operator-b');
});

/* ---------------------------------------------------------------------------------------------
 * ISSUER, AUDIENCE AND SUBJECT ARE CONSTANTS ON BOTH SIDES.
 *
 * They used to be overridable here (`_ISSUER`, `_AUDIENCE`, `_SUBJECT`) while the gateway stated
 * all three as literals, so setting any one of them refused EVERY approval — a documented knob
 * whose only reachable effect was to break the feature (delivery/03 class 4). Nothing in `deploy/`
 * ever set one. This pins the removal: setting them changes nothing.
 * ------------------------------------------------------------------------------------------- */

test('an environment cannot reconfigure the issuer, audience or subject into disagreement', async () => {
  const keys = [
    'TENANCY_OPERATOR_ASSERTION_ISSUER',
    'TENANCY_OPERATOR_ASSERTION_AUDIENCE',
    'TENANCY_OPERATOR_ASSERTION_SUBJECT',
  ];
  for (const key of keys) process.env[key] = 'something-else-entirely';

  const { controller, tenants } = approvalController();
  try {
    await controller.tenantApprove({
      tenantId: PLATFORM_TENANT_ID,
      id: APPROVABLE_ID,
      // Minted with the gateway's constants, exactly as `platform-tenants.service.ts` does.
      operatorAssertion: assertionFor(),
    });
    assert.equal(tenants.documents[0].approvedBy, 'operator-b');
  } finally {
    for (const key of keys) delete process.env[key];
  }
});

/* ---------------------------------------------------------------------------------------------
 * LIFETIME, MEASURED BY THIS SERVICE'S CLOCK.
 *
 * A previous report of this file claimed a "<=300s lifetime clamped against the verifier's clock".
 * It was not true. The lifetime was `exp - iat` — two numbers the ISSUER chooses — and expiry was
 * forgiven by the clock skew on top, so with the configuration maxima the file itself permits
 * (`_MAX_TTL_SEC=900`, `_CLOCK_SKEW_SEC=120`) an assertion minted at `now + 120` and expiring 900
 * seconds later stayed acceptable for roughly 1,140 seconds.
 *
 * These tests set exactly those maxima and pin the real rule: 300 seconds forward of OUR clock, and
 * not one second past `exp`.
 * ------------------------------------------------------------------------------------------- */

function withLifetimeMaxima(run: () => Promise<void>): Promise<void> {
  process.env.TENANCY_OPERATOR_ASSERTION_MAX_TTL_SEC = '900';
  process.env.TENANCY_OPERATOR_ASSERTION_CLOCK_SKEW_SEC = '120';
  return run().finally(() => {
    delete process.env.TENANCY_OPERATOR_ASSERTION_MAX_TTL_SEC;
    delete process.env.TENANCY_OPERATOR_ASSERTION_CLOCK_SKEW_SEC;
  });
}

test('the 300-second ceiling holds even at the configuration maxima', async () => {
  // Read once and shared by every row, so the whole table is judged against one instant. The
  // margins below are hundreds of seconds wide, so a second of real time passing changes nothing.
  const now = Math.floor(Date.now() / 1000);
  await withLifetimeMaxima(async () => {
    const refused: Array<[string, Record<string, unknown>]> = [
      // THE FINDING, exactly: future-dated inside the skew allowance, then the old 900s ceiling.
      ['the 1,140-second assertion', { iat: now + 120, exp: now + 120 + 900 }],
      // `_MAX_TTL_SEC=900` is clamped to 300, so a 900-second ticket is refused whatever it says.
      ['a lifetime the deployment tried to raise', { iat: now, exp: now + 900 }],
      ['one second past the ceiling', { iat: now, exp: now + 301 }],
      // Skew must not buy time past `exp`. This one was accepted before.
      ['expired, inside the skew allowance', { iat: now - 200, exp: now - 60 }],
      ['expired by a single second', { iat: now - 120, exp: now - 1 }],
      // Incoherent: it expires before it was issued. A broken issuer, refused loudly.
      ['an expiry before the issue time', { iat: now + 200, exp: now + 100 }],
      // A `nbf` we cannot read is not an absent one.
      ['a string not-before', { nbf: `${now + 600}` }],
      ['an object not-before', { nbf: { seconds: now + 600 } }],
      ['an array not-before', { nbf: [now + 600] }],
      ['a null not-before', { nbf: null }],
      ['a not-before past the skew allowance', { nbf: now + 600 }],
    ];

    for (const [label, claims] of refused) {
      const { controller, tenants } = approvalController();
      await assert.rejects(
        () =>
          controller.tenantApprove({
            tenantId: PLATFORM_TENANT_ID,
            id: APPROVABLE_ID,
            operatorAssertion: assertionFor(claims),
          }),
        (error: unknown) => {
          assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid, label);
          return true;
        },
        `${label} must be refused`,
      );
      assert.equal(
        Object.prototype.hasOwnProperty.call(tenants.documents[0], 'approvedBy'),
        false,
        `${label} must leave the tenant document untouched`,
      );
    }

    // And the ceiling does not break the assertions the gateway actually mints (`l1-3.md` part 2
    // signs a 120-second ticket), including one whose `nbf` is inside the skew allowance.
    const accepted = approvalController();
    await accepted.controller.tenantApprove({
      tenantId: PLATFORM_TENANT_ID,
      id: APPROVABLE_ID,
      operatorAssertion: assertionFor({ iat: now, nbf: now + 60, exp: now + 299 }),
    });
    assert.equal(accepted.tenants.documents[0].approvedBy, 'operator-b');
  });
});

/* ---------------------------------------------------------------------------------------------
 * SIZE AND ENCODING, BEFORE ANY DECODING.
 *
 * The adversary this whole mechanism is written against already holds the shared internal token, so
 * it can reach this verifier at will. It cannot forge an approval — but decoding and JSON-parsing
 * an unbounded string on its say-so is an availability attack on the control plane that runs every
 * tenant saga, so the bound has to come before the parse rather than after it.
 * ------------------------------------------------------------------------------------------- */

test('an oversized assertion is refused before its claims are parsed, and writes nothing', async () => {
  const { controller, tenants } = approvalController();
  // Correctly signed, every claim right, and nothing wrong with it but its size: so size is the
  // only thing that can be refusing it.
  const oversized = assertionFor({ requestedBy: { sub: 'operator-b', principalType: 'user' } });
  const padded = assertionFor({ note: 'x'.repeat(8192) });

  for (const [label, token] of [
    ['a 4 KB claims segment', padded],
    ['a long trailing signature', `${oversized}${'A'.repeat(5000)}`],
  ] as Array<[string, string]>) {
    await assert.rejects(
      () =>
        controller.tenantApprove({
          tenantId: PLATFORM_TENANT_ID,
          id: APPROVABLE_ID,
          operatorAssertion: token,
        }),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid, label);
        return true;
      },
      `${label} must be refused`,
    );
  }
  assert.equal(Object.prototype.hasOwnProperty.call(tenants.documents[0], 'approvedBy'), false);
});

// ORDER, pinned rather than assumed. With no signing key configured at all, an oversized assertion
// must still be refused for its SIZE — proving the bound is applied before key resolution, and so
// before any base64 decode or JSON parse.
test('the size bound is applied before the signing keys are even read', async () => {
  const { controller } = approvalController();
  delete process.env.TENANCY_OPERATOR_ASSERTION_SECRET;

  await assert.rejects(
    () =>
      controller.tenantApprove({
        tenantId: PLATFORM_TENANT_ID,
        id: APPROVABLE_ID,
        operatorAssertion: assertionFor({ note: 'x'.repeat(8192) }),
      }),
    /malformed/,
  );

  process.env.TENANCY_OPERATOR_ASSERTION_SECRET = ASSERTION_SECRET;
});

/**
 * ONE SPELLING PER ASSERTION.
 *
 * `Buffer.from(s, 'base64url')` takes padding, the standard `+`/`/` alphabet, embedded whitespace
 * and non-canonical trailing bits, so several different strings decode to identical bytes and
 * verify against the same MAC. No authorization is bypassed by that — but it means one assertion
 * has many texts, and anything that ever keys on the token text (a replay cache, a log dedupe, an
 * audit comparison) would count them as different tickets.
 *
 * The last row is the interesting one: HMAC-SHA256 is 32 bytes, which base64url spells in 43
 * characters carrying two spare bits, so flipping those bits produces a DIFFERENT STRING WITH AN
 * IDENTICAL SIGNATURE. The test asserts that identity before asserting the refusal, so a reader can
 * see the refusal is about the spelling and not about a broken MAC.
 */
test('non-canonical encodings of a valid assertion are refused', async () => {
  const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const valid = assertionFor();
  const [header, claims, signature] = valid.split('.');
  const spareBitsFlipped = `${signature.slice(0, -1)}${
    BASE64URL_ALPHABET[BASE64URL_ALPHABET.indexOf(signature.slice(-1)) ^ 1]
  }`;
  assert.deepEqual(
    Buffer.from(spareBitsFlipped, 'base64url'),
    Buffer.from(signature, 'base64url'),
    'the spare-bits variant must decode to the very same signature bytes',
  );

  const cases: Array<[string, string]> = [
    ['a padded signature', `${header}.${claims}.${signature}=`],
    ['a padded claims segment', `${header}.${claims}==.${signature}`],
    // These bytes are `++++` in the standard alphabet and `----` in base64url: the same bytes,
    // spelled the way a standard-base64 encoder spells them.
    [
      'the standard base64 alphabet',
      `${header}.${Buffer.from([0xfb, 0xef, 0xbe]).toString('base64')}.${signature}`,
    ],
    ['whitespace inside a segment', `${header}. ${claims}.${signature}`],
    ['a character outside the alphabet', `${header}.${claims}.${signature.slice(0, -1)}*`],
    ['spare bits set', `${header}.${claims}.${spareBitsFlipped}`],
  ];

  for (const [label, token] of cases) {
    const { controller, tenants } = approvalController();
    await assert.rejects(
      () =>
        controller.tenantApprove({
          tenantId: PLATFORM_TENANT_ID,
          id: APPROVABLE_ID,
          operatorAssertion: token,
        }),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid, label);
        return true;
      },
      `${label} must be refused`,
    );
    assert.equal(
      Object.prototype.hasOwnProperty.call(tenants.documents[0], 'approvedBy'),
      false,
      `${label} must leave the tenant document untouched`,
    );
  }
});

// The aggregate id is checked against the canonical grammar (`TENANT_ID_PATTERN`), not merely for
// being non-blank. An id outside it cannot name a tenant that exists, so it has no business
// reaching Mongo — and an uppercase spelling of a real id would be a second name for it.
test('an id outside the canonical UUID grammar never reaches the service', async () => {
  const ids = [
    'tenant-1',
    '22222222-2222-4222-8222-22222222222',
    '22222222222242228222222222222222',
    // A legal UUID in every respect but its case. The store holds lowercase and nothing else, so
    // this is a second spelling of an id rather than an id — and the assertion would be bound to
    // the spelling, not to the tenant.
    'AABBCCDD-2222-4222-8222-222222222222',
    'aabbccdd-2222-4222-8222-22222222222E',
    `${APPROVABLE_ID} `.repeat(400),
    '22222222-2222-0222-8222-222222222222',
    '22222222-2222-4222-c222-222222222222',
    '../../etc/passwd',
  ];

  for (const id of ids) {
    const { controller, calls } = createController();
    await assert.rejects(
      () =>
        controller.tenantApprove({
          tenantId: PLATFORM_TENANT_ID,
          id,
          operatorAssertion: assertionFor({ targetTenantId: id }),
        }),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.invalidRequest, id);
        return true;
      },
      `${id} must be refused`,
    );
    assert.deepEqual(calls, [], `${id} must never reach the service`);
  }
});

// The id is parsed BEFORE the assertion is verified, because the assertion is verified against it.
// A missing id is therefore still a plain bad request, and still writes nothing.
test('tenancy.tenant.approve refuses a request with no tenant aggregate id', async () => {
  for (const payload of [
    { tenantId: PLATFORM_TENANT_ID },
    { tenantId: PLATFORM_TENANT_ID, id: '   ' },
    { tenantId: PLATFORM_TENANT_ID, id: 42 },
  ]) {
    const { controller, calls } = createController();
    await assert.rejects(
      () => controller.tenantApprove(payload as Record<string, unknown>),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.invalidRequest);
        return true;
      },
      `${JSON.stringify(payload)} must be refused`,
    );
    assert.deepEqual(calls, [], 'a malformed approval must never reach the service');
  }
});

// THE SELF-APPROVAL CASE. A tenant approving its own provisioning defeats step 2 entirely, and the
// defence is that the tenant being approved is named by `id` while `tenantId` is pinned to the
// platform literal — so the only tenant string a customer caller can put on the wire is the one the
// guard refuses, before any handler runs.
//
// MUTATION PROOF: drop `requirePlatformScope` from PlatformCommandGuard and this goes red.
test('a customer tenant cannot approve itself: the guard refuses before the handler exists', () => {
  for (const impostor of ['kgf-studio', 'pukalakkatt-builders', 'PLATFORM', '']) {
    assert.throws(
      guardWith({ internalToken: INTERNAL_TOKEN, tenantId: impostor, id: 'tenant-1' }),
      (error) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.platformScopeRequired);
        return true;
      },
      `tenantId '${impostor}' must not reach an approval handler`,
    );
  }
});

test('an approval with no scope and no token is refused on the token, fail-closed', () => {
  // Unscoped and unauthenticated: the token failure is the one reported, so a caller with no
  // credential cannot learn which tenantId the approval command accepts by probing it.
  assert.throws(guardWith({ id: 'tenant-1', actorId: 'operator-b' }), /invalid internal token/);
  assert.throws(
    guardWith({ internalToken: 'wrong-token', tenantId: PLATFORM_TENANT_ID, id: 'tenant-1' }),
    /invalid internal token/,
  );
});

test('a create failure propagates rather than answering an accepted-looking body', async () => {
  const { controller } = createController({
    createTenant: async () => {
      throw new Error('MongoServerError: connection refused');
    },
  });

  await assert.rejects(
    () => controller.tenantCreate({ tenantId: PLATFORM_TENANT_ID }),
    /connection refused/,
  );
});

// The D5 runtime enforcement the contract set deferred to this lane. The payload type pins
// tenantId to the platform literal at compile time; these prove the same thing is refused on the
// wire, where a non-TypeScript caller lives — and refused by the guard, before any handler runs.
//
// MUTATION PROOF: delete `@UseGuards(PlatformCommandGuard)` from the controller and the
// registration-coverage test below goes red (as does the tenant-isolation source gate).
test('the guard admits an authenticated platform caller', () => {
  assert.equal(guardWith({ internalToken: INTERNAL_TOKEN, tenantId: PLATFORM_TENANT_ID })(), true);
});

test('the guard refuses a customer tenantId', () => {
  assert.throws(guardWith({ internalToken: INTERNAL_TOKEN, tenantId: 'kgf-studio' }), (error) => {
    assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.platformScopeRequired);
    return true;
  });
});

test('a missing tenantId is refused exactly like a wrong one', () => {
  assert.throws(guardWith({ internalToken: INTERNAL_TOKEN }), (error) => {
    assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.platformScopeRequired);
    return true;
  });
});

test('an absent payload is refused rather than read as an empty platform request', () => {
  assert.throws(guardWith(undefined), /invalid internal token/);
});

test('the internal token is checked before the platform scope is', () => {
  // Platform tenantId, wrong token: must fail on the token, not fall through to the scope check.
  assert.throws(
    guardWith({ internalToken: 'wrong-token', tenantId: PLATFORM_TENANT_ID }),
    /invalid internal token/,
  );
  // Wrong token AND wrong tenant: the token failure is the one reported, so a caller with no
  // token cannot probe which tenantId the platform commands accept.
  assert.throws(
    guardWith({ internalToken: 'wrong-token', tenantId: 'kgf-studio' }),
    /invalid internal token/,
  );
});

/**
 * REGISTRATION COVERAGE — every `@MessagePattern` in this service is carried by a class whose
 * class-level `@UseGuards` resolves to one of the two guard classes the service declares, or is one
 * of the three pinned health commands.
 *
 * THIS USED TO BE A HAND-COPY, and the copy is what round 7 deleted. Roughly a thousand lines here
 * re-implemented the reader in `tools/security/check-tenant-isolation-source.mjs` and then tested
 * the COPY. That is the worst possible arrangement for a rule whose whole subject is a bypass: for
 * five rounds each new bypass was reproduced against the shipped gate binary while the mirror's own
 * tests stayed green, because both sides were patched together and neither side was the thing that
 * runs.
 *
 * The rule now lives once, in `tools/security/tenancy-guard-provenance.mjs`, where the TypeScript
 * checker resolves the identifier inside `@UseGuards(...)` to the declaration the compiler binds it
 * to and compares that declaration to the module that declares the real guard. Its regression is
 * `tools/security/tenancy-guard-provenance.test.mjs`, whose first case scans THIS service's real
 * tree — so a new unguarded controller reddens this suite, which is the property the mirror
 * existed for. It is spawned rather than imported because this spec compiles to CommonJS and the
 * rule is an ES module; spawning is the boring way to reach the real code instead of a copy of it.
 *
 * MUTATION PROOF: add an unguarded `@MessagePattern` anywhere under `src/`, or point a controller's
 * `@UseGuards` at a locally declared class of the guard's name, and this goes red carrying the
 * child's own output. Delete the spawn and nothing in this suite notices either.
 */
test('every @MessagePattern in the tenancy service is class-level guarded or a pinned health command', () => {
  const repoRoot = resolve(process.cwd(), '..', '..');
  // `NODE_TEST_CONTEXT` is set by the runner THIS spec is running under, and a nested `node --test`
  // that sees it switches to the serialized child reporter — the child then exits 0 with an empty
  // stdout, so the pass-count floor below reads as a failure while nothing is actually wrong.
  // Dropping it and pinning TAP makes the child's output the child's own.
  const environment = { ...process.env };
  delete environment.NODE_TEST_CONTEXT;
  const result = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', 'tools/security/tenancy-guard-provenance.test.mjs'],
    { cwd: repoRoot, encoding: 'utf8', env: environment },
  );

  assert.equal(
    result.status,
    0,
    `tenancy guard provenance regression failed:\n${result.stdout}${result.stderr}`,
  );
  // A runner that matched no test file can still exit 0. The pass count is what proves the
  // regression ran at all — the same liveness floor the rule itself carries.
  assert.match(result.stdout, /# pass (?!0\b)\d+/);
});

test('tenancy.tenant.get refuses a blank aggregate id instead of querying for one', async () => {
  const { controller, calls } = createController();

  await assert.rejects(
    () =>
      controller.tenantGet({
        tenantId: PLATFORM_TENANT_ID,
        id: '   ',
      }),
    (error: unknown) => {
      assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.invalidRequest);
      return true;
    },
  );

  assert.deepEqual(calls, []);
});

// RCA class 2, at the controller seam: a store failure must surface as a failure, not as an
// ordinary empty list the operator portal would render as "this platform has no tenants".
test('a store failure propagates out of the handler rather than becoming an empty list', async () => {
  const { controller } = createController({
    listTenants: async () => {
      throw new Error('MongoServerError: connection refused');
    },
  });

  await assert.rejects(() => controller.tenantList(), /connection refused/);
});

/* -------------------------------------------------------------------------------------------
 * `tenancy.catalog.get` — the READ half of the runtime catalog (T1-1, contract request l1-8).
 *
 * This handler carries the class-level `PlatformCommandGuard`, exactly as every other handler on
 * this controller does. The registration-coverage test above proves that for the handlers the
 * SOURCE GATE can statically recognise — it reads decorators as written, and it says so itself:
 * runtime metadata enumeration was never implemented, and a decorator applied across two statements
 * registers a real handler the gate cannot see (`tools/security/tenancy-guard-provenance.mjs`).
 * That gap is a known accepted item under GUARD-001 and is not reopened here; the claim is narrowed
 * to what the gate actually checks rather than left asserting coverage of every registration.
 *
 * What is left to pin here is the handler's own two properties: it answers with the catalog
 * service's document unchanged, and "never published" survives the hop as `null`.
 * ------------------------------------------------------------------------------------------- */

test('tenancy.catalog.get returns the published catalog document unchanged', async () => {
  const document = {
    revision: 7,
    generatedAt: '2026-08-12T00:00:00.000Z',
    discovery: { tenants: [] },
    workspaceCatalog: {},
    reportCatalog: {},
    operationsLedgerConfig: {},
    allowlists: {
      keycloakAllowedTenants: [],
      mobileApiV1AllowedTenants: [],
      mobileNativeCredentialLoginAllowedTenants: [],
    },
    lifecycle: {},
  };
  const { controller, calls } = createController({ current: async () => document });

  assert.deepEqual(await controller.catalogGet(), document);
  assert.deepEqual(calls, [{ method: 'catalogCurrent' }]);
});

// A cell that has never published must not look like a cell whose catalog is empty: a consumer
// reads `null` as "keep your bootstrap fallback" and an empty document as "this platform serves
// nobody". Collapsing them silently deletes every tenant from the consumer that switched.
//
// MUTATION PROOF: answer `?? {}` in the handler and this goes red on `null`.
test('tenancy.catalog.get answers null when nothing has been published yet', async () => {
  const { controller } = createController();
  assert.equal(await controller.catalogGet(), null);
});

/* ---------------------------------------------------------------------------------------------
 * LIFECYCLE AUTHORIZATION — `tenancy.tenant.suspend` and `tenancy.tenant.reactivate`.
 *
 * THIS BLOCK EXISTS BECAUSE IT DID NOT. The two lifecycle handlers landed with ZERO cases in this
 * file, and a mutation sweep run one line at a time against the real tenancy suite measured what
 * that cost: every single safety property of "stop this customer's service" could be deleted with
 * the suite at 443 pass / 0 fail. Reproduced verbatim below as the list this block must turn red,
 * because a claim in a report that a check exists is not the same as a check that is held:
 *
 *   T1  hardcode `command: 'tenancy.tenant.suspend'` in `lifecycleCommand` — a suspend ticket then
 *       drives a REACTIVATE. This is the lane's own headline claim ("THE ASSERTION IS BOUND TO THE
 *       COMMAND"), and it was true of the code and held there by nothing.
 *   T2  let the caller name the assertion's `targetTenantId` — a ticket for tenant A suspends B.
 *   T3  take `actorId` from the payload — the audit row naming the human who stopped a paying
 *       customer becomes caller-supplied.
 *   T4  accept `platform.tenants.approve` in place of `.suspend`.
 *   T5  drop the 200-character idempotency-key bound — an unbounded caller string reaches a Mongo
 *       query.
 *   T6  drop the 1000-character reason bound.
 *   T7  replace the whole `requireOperatorAssertion(...)` call with `actorId` off the payload —
 *       anything holding the shared internal mesh token suspends any customer under any name.
 *
 * Every refusal is driven over a REAL `TenancyService` on real fake-mongo collections, so "nothing
 * was written" is asserted against the operations collection rather than inferred from a stub that
 * was not called.
 * ------------------------------------------------------------------------------------------- */

/** A well-formed lifecycle assertion for `SUSPENDABLE_ID`, with one field swapped per test. */
function lifecycleAssertionFor(
  command: 'tenancy.tenant.suspend' | 'tenancy.tenant.reactivate',
  overrides: Record<string, unknown> = {},
) {
  const now = Math.floor(Date.now() / 1000);
  return sign({
    tokenUse: 'internal_service',
    purpose: command,
    // ONE permission for both directions. `CANONICAL_PERMISSION_CATALOG` has no `reactivate`
    // action, so the controller names `platform.tenants.suspend` on both — pinned here so a later
    // edit that invents a key nothing seeds turns this red rather than 403ing every operator.
    permission: 'platform.tenants.suspend',
    tenantId: PLATFORM_TENANT_ID,
    targetTenantId: SUSPENDABLE_ID,
    requestedBy: { sub: 'operator-b', principalType: 'user' },
    iss: 'veyviz-api-gateway',
    aud: 'veyviz-tenancy-service',
    sub: 'api-gateway',
    iat: now,
    exp: now + 120,
    ...overrides,
  });
}

function lifecycleController(lifecycleState = 'ACTIVE') {
  process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_TOKEN;
  process.env.TENANCY_OPERATOR_ASSERTION_SECRET = ASSERTION_SECRET;
  const tenants = tenantCollection();
  tenants.insert({
    id: SUSPENDABLE_ID,
    slug: 'acme-corp',
    displayName: 'Acme Corp',
    lifecycleState,
    planId: 'premium-shared',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
  });
  const operations = operationCollection();
  const service = new TenancyService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    fakeModel(createRequestCollection()) as unknown as Model<TenantCreateRequestEntity>,
  );
  return {
    controller: new TenancyCommandController(
      service,
      {} as unknown as ConstructorParameters<typeof TenancyCommandController>[1],
    ),
    operations,
    tenants,
  };
}

const LIFECYCLE_HANDLERS = [
  ['tenancy.tenant.suspend', 'ACTIVE'],
  ['tenancy.tenant.reactivate', 'SUSPENDED'],
] as const;

function callLifecycle(
  controller: TenancyCommandController,
  command: (typeof LIFECYCLE_HANDLERS)[number][0],
  payload: Record<string, unknown>,
) {
  return command === 'tenancy.tenant.suspend'
    ? controller.tenantSuspend(payload)
    : controller.tenantReactivate(payload);
}

test('a lifecycle command records the operator the VERIFIED assertion names', async () => {
  for (const [command, lifecycleState] of LIFECYCLE_HANDLERS) {
    const { controller, operations } = lifecycleController(lifecycleState);

    const accepted = await callLifecycle(controller, command, {
      tenantId: PLATFORM_TENANT_ID,
      id: SUSPENDABLE_ID,
      idempotencyKey: 'stop-1',
      reason: 'subscription lapsed',
      operatorAssertion: lifecycleAssertionFor(command),
    });

    assert.equal((accepted as { state?: string }).state, 'PENDING', command);
    assert.equal(operations.documents.length, 1, command);
    assert.equal(operations.documents[0].actorId, 'operator-b', command);
    assert.equal(operations.documents[0].reason, 'subscription lapsed', command);
  }
});

// T3 and T7, stated as a test. The payload names one operator and the signed assertion names
// another; only the assertion is authenticated, so only the assertion may reach the audit row that
// says who stopped a paying customer.
test('a caller-supplied actorId cannot become the lifecycle audit row', async () => {
  for (const [command, lifecycleState] of LIFECYCLE_HANDLERS) {
    const { controller, operations } = lifecycleController(lifecycleState);

    await callLifecycle(controller, command, {
      tenantId: PLATFORM_TENANT_ID,
      id: SUSPENDABLE_ID,
      idempotencyKey: 'stop-1',
      actorId: 'forged-operator',
      operatorAssertion: lifecycleAssertionFor(command),
    });

    assert.equal(operations.documents[0].actorId, 'operator-b', command);
  }
});

// T7. Anything across the internal boundary holding the shared mesh secret — a gateway bug, a
// compromised gateway pod, a cell deployed without the intended NetworkPolicy — must not be able to
// stop a customer's service.
test('a lifecycle command carrying no operator assertion is refused, and writes nothing', async () => {
  for (const [command, lifecycleState] of LIFECYCLE_HANDLERS) {
    for (const operatorAssertion of [undefined, '', '   ', 42, { sub: 'operator-b' }, ['a.b.c']]) {
      const { controller, operations } = lifecycleController(lifecycleState);
      await assert.rejects(
        () =>
          callLifecycle(controller, command, {
            tenantId: PLATFORM_TENANT_ID,
            id: SUSPENDABLE_ID,
            idempotencyKey: 'stop-1',
            ...(operatorAssertion === undefined ? {} : { operatorAssertion }),
          }),
        (error: unknown) => {
          assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid);
          return true;
        },
        `${command} with assertion ${JSON.stringify(operatorAssertion)} must be refused`,
      );
      assert.deepEqual(operations.documents, [], `${command} must have enqueued nothing`);
    }
  }
});

// T1, T2 and T4 — the three claims that make a signed ticket THIS ticket. The cross-command case is
// the one the lane's own report called confirmed-good from the source: a suspend ticket must not
// drive a reactivate, and vice versa.
test('a signed assertion that is not for THIS lifecycle command is refused, and writes nothing', async () => {
  const other = (command: string) =>
    command === 'tenancy.tenant.suspend' ? 'tenancy.tenant.reactivate' : 'tenancy.tenant.suspend';
  for (const [command, lifecycleState] of LIFECYCLE_HANDLERS) {
    const cases: Array<[string, string]> = [
      // T1. The other lifecycle direction's ticket.
      ['the other lifecycle command', lifecycleAssertionFor(command, { purpose: other(command) })],
      ['a create ticket', lifecycleAssertionFor(command, { purpose: 'tenancy.tenant.create' })],
      ['no command at all', lifecycleAssertionFor(command, { purpose: undefined })],
      // T2. Minted for a different customer and replayed at this one.
      [
        'a different target tenant',
        lifecycleAssertionFor(command, { targetTenantId: OTHER_TENANT_ID }),
      ],
      ['no target tenant', lifecycleAssertionFor(command, { targetTenantId: undefined })],
      // T4. The gateway's statement of WHICH permission it enforced. `approve` is a real operator
      // permission and a strictly different one: being allowed to turn a customer on is not being
      // allowed to turn them off.
      [
        'the approve permission',
        lifecycleAssertionFor(command, { permission: 'platform.tenants.approve' }),
      ],
      [
        'the view permission',
        lifecycleAssertionFor(command, { permission: 'platform.tenants.view' }),
      ],
      ['no permission', lifecycleAssertionFor(command, { permission: undefined })],
      ['a customer tenant scope', lifecycleAssertionFor(command, { tenantId: 'kgf-studio' })],
      // A machine identity must never stand in for a human stopping a paying customer.
      [
        'a service client',
        lifecycleAssertionFor(command, { requestedBy: { sub: 'svc-1', principalType: 'client' } }),
      ],
      [
        'a device',
        lifecycleAssertionFor(command, { requestedBy: { sub: 'dev-1', principalType: 'device' } }),
      ],
      ['no operator', lifecycleAssertionFor(command, { requestedBy: undefined })],
      // Freshness, so a captured ticket is not reusable tomorrow.
      [
        'an expired assertion',
        lifecycleAssertionFor(command, {
          iat: Math.floor(Date.now() / 1000) - 600,
          exp: Math.floor(Date.now() / 1000) - 300,
        }),
      ],
      ['an assertion that never expires', lifecycleAssertionFor(command, { exp: undefined })],
      ['a non-JWT string', 'not-a-jwt'],
    ];

    for (const [label, operatorAssertion] of cases) {
      const { controller, operations } = lifecycleController(lifecycleState);
      await assert.rejects(
        () =>
          callLifecycle(controller, command, {
            tenantId: PLATFORM_TENANT_ID,
            id: SUSPENDABLE_ID,
            idempotencyKey: 'stop-1',
            operatorAssertion,
          }),
        (error: unknown) => {
          assert.equal(
            errorBody(error)?.code,
            TENANCY_ERROR_CODES.operatorAssertionInvalid,
            `${command}: ${label}`,
          );
          return true;
        },
        `${command}: ${label} must be refused`,
      );
      assert.deepEqual(operations.documents, [], `${command}: ${label} must have enqueued nothing`);
    }
  }
});

// A signature from another key, and an unsigned one. `alg: none` has nowhere to land because the
// algorithm is hardcoded, but the refusal is pinned so a future edit cannot open it.
test('a lifecycle assertion this cell cannot verify is refused, and writes nothing', async () => {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    tokenUse: 'internal_service',
    purpose: 'tenancy.tenant.suspend',
    permission: 'platform.tenants.suspend',
    tenantId: PLATFORM_TENANT_ID,
    targetTenantId: SUSPENDABLE_ID,
    requestedBy: { sub: 'operator-b', principalType: 'user' },
    iss: 'veyviz-api-gateway',
    aud: 'veyviz-tenancy-service',
    sub: 'api-gateway',
    iat: now,
    exp: now + 120,
  };
  const cases: Array<[string, string]> = [
    ['a signature from another key', sign(claims, { secret: 'not-the-signing-secret' })],
    ['an unsigned assertion', sign(claims, { header: { alg: 'none' } })],
    ['an unknown key id', sign(claims, { header: { kid: 'no-such-key' } })],
  ];
  for (const [label, operatorAssertion] of cases) {
    const { controller, operations } = lifecycleController();
    await assert.rejects(
      () =>
        controller.tenantSuspend({
          tenantId: PLATFORM_TENANT_ID,
          id: SUSPENDABLE_ID,
          idempotencyKey: 'stop-1',
          operatorAssertion,
        }),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid, label);
        return true;
      },
      `${label} must be refused`,
    );
    assert.deepEqual(operations.documents, [], `${label} must have enqueued nothing`);
  }
});

// A cell whose values file has no assertion secret cannot suspend anybody at all, which is the
// correct direction to fail in: the alternative is a cell where the check silently degrades to
// "the shared internal token is enough".
test('an unconfigured signing secret refuses every lifecycle command rather than degrading', async () => {
  const { controller, operations } = lifecycleController();
  const assertion = lifecycleAssertionFor('tenancy.tenant.suspend');
  delete process.env.TENANCY_OPERATOR_ASSERTION_SECRET;

  await assert.rejects(
    () =>
      controller.tenantSuspend({
        tenantId: PLATFORM_TENANT_ID,
        id: SUSPENDABLE_ID,
        idempotencyKey: 'stop-1',
        operatorAssertion: assertion,
      }),
    (error: unknown) => {
      assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid);
      return true;
    },
  );
  assert.deepEqual(operations.documents, []);
  process.env.TENANCY_OPERATOR_ASSERTION_SECRET = ASSERTION_SECRET;
});

// T5 and T6 — the two caller-authored strings, bounded at THIS door and not only at the gateway's.
// The key bound is the load-bearing one: it reaches a Mongo query. The reason bound is what keeps
// an operator's own words a sentence rather than a payload on a cross-tenant row.
//
// THE ID IS CHECKED BEFORE EITHER, AND BOTH BEFORE THE ASSERTION, so a refused request performs no
// read and no write — asserted here rather than described, by passing a VALID assertion and still
// requiring an empty store.
test('the two caller-authored strings are bounded, and a refusal enqueues nothing', async () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ['a 201-character idempotency key', { idempotencyKey: 'k'.repeat(201) }],
    ['an empty idempotency key', { idempotencyKey: '   ' }],
    ['no idempotency key at all', { idempotencyKey: undefined }],
    ['a 1001-character reason', { idempotencyKey: 'stop-1', reason: 'r'.repeat(1001) }],
    ['an id that is not a tenant id', { idempotencyKey: 'stop-1', id: 'not-a-tenant' }],
    [
      'an uppercase spelling of the id',
      { idempotencyKey: 'stop-1', id: SUSPENDABLE_ID.toUpperCase() },
    ],
  ];
  for (const [command, lifecycleState] of LIFECYCLE_HANDLERS) {
    for (const [label, overrides] of cases) {
      const { controller, operations } = lifecycleController(lifecycleState);
      await assert.rejects(
        () =>
          callLifecycle(controller, command, {
            tenantId: PLATFORM_TENANT_ID,
            id: SUSPENDABLE_ID,
            operatorAssertion: lifecycleAssertionFor(command),
            ...overrides,
          }),
        (error: unknown) => {
          assert.equal(
            errorBody(error)?.code,
            TENANCY_ERROR_CODES.invalidRequest,
            `${command}: ${label}`,
          );
          return true;
        },
        `${command}: ${label} must be refused`,
      );
      assert.deepEqual(operations.documents, [], `${command}: ${label} must have enqueued nothing`);
    }
  }
});

// The bounds are bounds, not a ban: the longest legal key and the longest legal reason are accepted,
// so a mutation that tightens them to nothing cannot pass by refusing everything.
test('the longest legal idempotency key and reason are accepted', async () => {
  const { controller, operations } = lifecycleController();

  await controller.tenantSuspend({
    tenantId: PLATFORM_TENANT_ID,
    id: SUSPENDABLE_ID,
    idempotencyKey: 'k'.repeat(200),
    reason: 'r'.repeat(1000),
    operatorAssertion: lifecycleAssertionFor('tenancy.tenant.suspend'),
  });

  assert.equal(operations.documents.length, 1);
  assert.equal((operations.documents[0].idempotencyKey as string).length, 200);
  assert.equal((operations.documents[0].reason as string).length, 1000);
});

// T2, AS THE ATTACK RATHER THAN AS A FIELD SWAP, and the distinction is why the first version of
// this test passed the mutation it was written for. Swapping the assertion's `targetTenantId` alone
// is refused even by a controller that reads the target off the PAYLOAD, because the payload has no
// such field to read and it falls back to the route's id. The real shape is an operator who holds a
// legitimate ticket for customer B and points it at customer A: the ticket is genuine, the signature
// verifies, and only the binding to the id THIS call names stops it.
//
// MUTATION PROOF: change `targetTenantId: id` in `lifecycleCommand` to
// `(payload?.targetTenantId as string) ?? id` and this goes red — B's ticket suspends A.
test('a genuine ticket for another customer cannot be pointed at this one', async () => {
  for (const [command, lifecycleState] of LIFECYCLE_HANDLERS) {
    const { controller, operations } = lifecycleController(lifecycleState);

    await assert.rejects(
      () =>
        callLifecycle(controller, command, {
          tenantId: PLATFORM_TENANT_ID,
          id: SUSPENDABLE_ID,
          idempotencyKey: 'stop-1',
          // The caller's attempt to say which tenant the ticket should be checked against.
          targetTenantId: OTHER_TENANT_ID,
          operatorAssertion: lifecycleAssertionFor(command, { targetTenantId: OTHER_TENANT_ID }),
        }),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid, command);
        return true;
      },
      `${command}: a ticket for another customer must not be usable here`,
    );
    assert.deepEqual(operations.documents, [], `${command} must have enqueued nothing`);
  }
});

/* ------------------------------------------------------------------------------------------- *
 * THE TWO DOORS OWNER DECISION D15 ADDED.
 *
 * NEITHER HAD A CONTROLLER-DOOR TEST AT ALL — a review `grep`ped both command names across every
 * spec in this service and found ZERO references — and one real mutation survived: defaulting
 * `expectedModuleRevision` to `0` left the whole suite green, which is the exact defect the handler's
 * own comment names four lines above the check ("a coin toss dressed as a concurrency check").
 *
 * NOT REACHABLE THROUGH THE PRODUCT TODAY: the gateway DTO and the BFF schema both make the field
 * required, so a browser cannot omit it. The RPC seam is reachable by anything holding the internal
 * mesh token, which is why the door checks exist at all — a check that is only in front of one of
 * two doors is not a check.
 * ------------------------------------------------------------------------------------------- */

const COMPOSABLE_ID = APPROVABLE_ID;

/** A well-formed compose assertion, with one field swapped per test. */
function composeAssertion(overrides: Record<string, unknown> = {}) {
  return assertionFor({
    purpose: 'tenancy.tenant.modules.compose',
    permission: 'platform.entitlements.manage',
    targetTenantId: COMPOSABLE_ID,
    ...overrides,
  });
}

function planFeaturesController() {
  const { controller, calls } = createController({
    readPlanFeatures: async (id: string) => {
      calls.push({ method: 'readPlanFeatures', input: id });
      return { tenantId: id, planId: 'business' };
    },
    composeModules: async (id: string, input: unknown) => {
      calls.push({ method: 'composeModules', input: { id, input } });
      return { tenantId: id, planId: 'business' };
    },
  } as never);
  return { controller, calls };
}

test('tenancy.tenant.plan-features.get answers for a well-formed id', async () => {
  const { controller, calls } = planFeaturesController();

  const result = await controller.tenantPlanFeaturesGet({
    tenantId: PLATFORM_TENANT_ID,
    id: COMPOSABLE_ID,
  });

  assert.equal((result as { tenantId?: string }).tenantId, COMPOSABLE_ID);
  assert.deepEqual(calls, [{ method: 'readPlanFeatures', input: COMPOSABLE_ID }]);
});

test('tenancy.tenant.plan-features.get refuses anything that is not a tenant id, and reads nothing', async () => {
  // RCA class 2: any other non-blank string reaches Mongo, matches nothing, and comes back as a
  // successful answer about a customer that does not exist.
  for (const id of [
    undefined,
    '',
    '   ',
    'not-a-tenant',
    SUSPENDABLE_ID.toUpperCase(),
    42,
    ['a'],
  ]) {
    const { controller, calls } = planFeaturesController();
    await assert.rejects(
      () =>
        controller.tenantPlanFeaturesGet({
          tenantId: PLATFORM_TENANT_ID,
          ...(id === undefined ? {} : { id }),
        } as Record<string, unknown>),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.invalidRequest);
        return true;
      },
    );
    assert.deepEqual(calls, [], `${String(id)} must not reach the service`);
  }
});

test('tenancy.tenant.modules.compose carries the verified operator, never the payload one', async () => {
  const { controller, calls } = planFeaturesController();

  await controller.tenantModulesCompose({
    tenantId: PLATFORM_TENANT_ID,
    id: COMPOSABLE_ID,
    moduleSet: ['analytics'],
    expectedModuleRevision: 4,
    actorId: 'forged-operator',
    operatorAssertion: composeAssertion(),
  });

  assert.deepEqual(calls, [
    {
      method: 'composeModules',
      input: {
        id: COMPOSABLE_ID,
        input: { moduleSet: ['analytics'], expectedModuleRevision: 4, actorId: 'operator-b' },
      },
    },
  ]);
});

test('the compose assertion must be bound to THIS command, THIS permission and THIS customer', async () => {
  // Each override alone must be refused, so a ticket minted for one authority cannot drive another.
  // `platform.tenants.approve` is the one that matters most: composing decides what a customer is
  // sold and, through D15a's fence, what their own administrator may hand out inside their tenant.
  const swaps: Record<string, unknown>[] = [
    { purpose: 'tenancy.tenant.approve' },
    { permission: 'platform.tenants.approve' },
    { permission: 'platform.tenants.suspend' },
    { targetTenantId: OTHER_TENANT_ID },
    { requestedBy: { sub: 'a-machine', principalType: 'service' } },
  ];
  for (const swap of swaps) {
    const { controller, calls } = planFeaturesController();
    await assert.rejects(
      () =>
        controller.tenantModulesCompose({
          tenantId: PLATFORM_TENANT_ID,
          id: COMPOSABLE_ID,
          moduleSet: ['analytics'],
          expectedModuleRevision: 4,
          operatorAssertion: composeAssertion(swap),
        }),
      () => true,
      `${JSON.stringify(swap)} must be refused`,
    );
    assert.deepEqual(calls, [], `${JSON.stringify(swap)} must write nothing`);
  }
});

test('a compose carrying no operator assertion is refused, and writes nothing', async () => {
  for (const operatorAssertion of [undefined, '', '   ', 42, { sub: 'operator-b' }, ['a.b.c']]) {
    const { controller, calls } = planFeaturesController();
    await assert.rejects(
      () =>
        controller.tenantModulesCompose({
          tenantId: PLATFORM_TENANT_ID,
          id: COMPOSABLE_ID,
          moduleSet: ['analytics'],
          expectedModuleRevision: 4,
          ...(operatorAssertion === undefined ? {} : { operatorAssertion }),
        }),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.operatorAssertionInvalid);
        return true;
      },
    );
    assert.deepEqual(calls, []);
  }
});

/**
 * THE MUTATION THIS EXISTS FOR: `const expectedModuleRevision = payload?.expectedModuleRevision ?? 0`
 * in `tenantModulesCompose`. It leaves the rest of this service's suite green, and it is a genuine
 * hole — a defaulted expectation passes the compare-and-set on every never-composed customer and
 * fails it on every composed one, which is not a concurrency check, it is a coin toss.
 */
test('a compose with no expectation is refused, whatever shape the omission takes', async () => {
  for (const expectedModuleRevision of [undefined, null, '4', 4.5, -1, Number.NaN, {}, [4], true]) {
    const { controller, calls } = planFeaturesController();
    await assert.rejects(
      () =>
        controller.tenantModulesCompose({
          tenantId: PLATFORM_TENANT_ID,
          id: COMPOSABLE_ID,
          moduleSet: ['analytics'],
          ...(expectedModuleRevision === undefined ? {} : { expectedModuleRevision }),
          operatorAssertion: composeAssertion(),
        } as Record<string, unknown>),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.invalidRequest);
        return true;
      },
      `${String(expectedModuleRevision)} must not be accepted as an expectation`,
    );
    assert.deepEqual(calls, [], `${String(expectedModuleRevision)} must not reach the service`);
  }
});

test('a revision of 0 IS a valid expectation — it is what a never-composed customer reads', async () => {
  const { controller, calls } = planFeaturesController();

  await controller.tenantModulesCompose({
    tenantId: PLATFORM_TENANT_ID,
    id: COMPOSABLE_ID,
    moduleSet: [],
    expectedModuleRevision: 0,
    operatorAssertion: composeAssertion(),
  });

  assert.equal(calls.length, 1, 'an empty composition at revision 0 is a real decision');
});

test('the module array is bounded and typed at the door, before it reaches a Set or a Mongo write', async () => {
  const oversized = Array.from({ length: 65 }, (_, index) => `module-${index}`);
  const tooLong = ['a'.repeat(129)];
  for (const moduleSet of [
    undefined,
    'analytics',
    {},
    oversized,
    tooLong,
    [''],
    [42],
    [null],
    [['analytics']],
    [{ module: 'analytics' }],
  ]) {
    const { controller, calls } = planFeaturesController();
    await assert.rejects(
      () =>
        controller.tenantModulesCompose({
          tenantId: PLATFORM_TENANT_ID,
          id: COMPOSABLE_ID,
          ...(moduleSet === undefined ? {} : { moduleSet }),
          expectedModuleRevision: 4,
          operatorAssertion: composeAssertion(),
        } as Record<string, unknown>),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.invalidRequest);
        return true;
      },
      `${JSON.stringify(moduleSet)} must be refused at the door`,
    );
    assert.deepEqual(calls, [], `${JSON.stringify(moduleSet)} must not reach the service`);
  }
});

test('exactly 64 modules is accepted and 65 is not, so the bound is the stated one', async () => {
  const { controller, calls } = planFeaturesController();

  await controller.tenantModulesCompose({
    tenantId: PLATFORM_TENANT_ID,
    id: COMPOSABLE_ID,
    moduleSet: Array.from({ length: 64 }, (_, index) => `module-${index}`),
    expectedModuleRevision: 4,
    operatorAssertion: composeAssertion(),
  });

  assert.equal(calls.length, 1);
});

test('the compose refuses anything that is not a tenant id, before it verifies an assertion', async () => {
  for (const id of [undefined, '', '   ', 'not-a-tenant', SUSPENDABLE_ID.toUpperCase(), 42]) {
    const { controller, calls } = planFeaturesController();
    await assert.rejects(
      () =>
        controller.tenantModulesCompose({
          tenantId: PLATFORM_TENANT_ID,
          ...(id === undefined ? {} : { id }),
          moduleSet: ['analytics'],
          expectedModuleRevision: 4,
          operatorAssertion: composeAssertion(),
        } as Record<string, unknown>),
      (error: unknown) => {
        assert.equal(errorBody(error)?.code, TENANCY_ERROR_CODES.invalidRequest);
        return true;
      },
    );
    assert.deepEqual(calls, [], `${String(id)} must not reach the service`);
  }
});

test('both new commands are refused outright by the platform guard without the internal token', () => {
  // The class guard is what keeps a customer-tenant caller off this controller entirely; the two new
  // commands inherit it because they are on this class, and this is what says so rather than
  // assuming it.
  assert.throws(guardWith({ tenantId: PLATFORM_TENANT_ID, id: COMPOSABLE_ID }));
  assert.throws(
    guardWith({ tenantId: 'kgf-studio', id: COMPOSABLE_ID, internalToken: INTERNAL_TOKEN }),
  );
});

test('measurement plan commands require purpose-bound platform assertion and never trust actor input',async()=>{
 const calls:any[]=[];const {controller}=createController({openMeasurementPlanOperation:async(id,input)=>{calls.push({id,input});return {operationId:'op'};}});
 const id=APPROVABLE_ID,command='tenancy.measurement-ai-plan.release-hold.v1';
 const payload={tenantId:PLATFORM_TENANT_ID,internalToken:INTERNAL_TOKEN,targetTenantId:id,idempotencyKey:'fixture-key',expectedWithdrawOperationId:'withdraw-1',expectedDisabledGeneration:4,operatorAssertion:assertionFor({purpose:command,permission:'platform.entitlements.manage',targetTenantId:id})};
 assert.doesNotThrow(guardWith(payload));assert.throws(guardWith({...payload,internalToken:'wrong'}));
 await controller.measurementPlanReleaseHold(payload);assert.equal(calls.length,1);assert.equal(calls[0].input.actorId,'operator-b');assert.deepEqual(calls[0].input.expectedHold,{withdrawOperationId:'withdraw-1',disabledGeneration:4});
 await assert.rejects(controller.measurementPlanReleaseHold({...payload,actorId:'spoof'}));
 await assert.rejects(controller.measurementPlanReleaseHold({...payload,operatorAssertion:assertionFor({purpose:'tenancy.measurement-ai-plan.withdraw.v1',permission:'platform.entitlements.manage',targetTenantId:id})}));
 await assert.rejects(controller.measurementPlanReleaseHold({...payload,expectedDisabledGeneration:0}));assert.equal(calls.length,1);
});

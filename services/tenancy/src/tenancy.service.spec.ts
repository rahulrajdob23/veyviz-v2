import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { measurementWorkCanonical } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import type { Model } from 'mongoose';
import {
  TENANCY_ERROR_CODES,
  TenancyService,
  toOperationRecord,
  toTenantDetailRecord,
  toTenantRecord,
} from './tenancy.service';
import type { TenantOperationEntity } from './models/tenant-operation.model';
import type { TenantEntity } from './models/tenant.model';
import {
  fakeModel,
  operationCollection,
  tenantCollection,
  type FakeDocument,
} from './testing/fake-mongo';

function tenantDocument(overrides: Partial<TenantEntity> = {}) {
  return {
    _id: 'mongo-object-id',
    schemaVersion: 1,
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'kgf-studio',
    displayName: 'KGF Studio',
    lifecycleState: 'ACTIVE',
    planId: 'premium-shared',
    planRevision: 3,
    entitlementRevision: 4,
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    desiredConfigurationRevision: 7,
    observedConfigurationRevision: 7,
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    createdAt: new Date('2026-08-05T00:00:00.000Z'),
    updatedAt: new Date('2026-08-05T00:00:00.000Z'),
    ...overrides,
  };
}

/**
 * Every method a mongoose Model offers that CHANGES something. Named one by one rather than derived,
 * because the list is the assertion.
 */
const MONGO_WRITE_METHODS = [
  'create',
  'insertMany',
  'updateOne',
  'updateMany',
  'replaceOne',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'deleteOne',
  'deleteMany',
  'bulkWrite',
  'save',
] as const;

/**
 * A model that answers reads and explodes on writes.
 *
 * RE-AIMED, NOT WEAKENED, and the distinction is the whole of this comment. It used to throw on ANY
 * property access, with the stated reason "if a read path grows a hidden write, these tests fail
 * rather than pass quietly". That reason is about WRITES; the mechanism was total, so it also banned
 * reads — and `listTenants` now deliberately makes one, to derive `currentOperationId` (the closure
 * of register item l3-2: without it, a customer parked on a deployment setting is invisible to every
 * operator except the one who created them, in that browser session).
 *
 * So the ban is now on the thing it says it is about, and it is STRICTER than before in the way that
 * matters: the write methods are enumerated by name, so a read path that grows a `updateOne` fails
 * with the method it called rather than with a generic access error. The old form could never have
 * told those two apart.
 */
function readOnlyModel(collection: string, reads: () => unknown[] = () => []) {
  const chain = (settle: () => unknown): Record<string, unknown> => ({
    sort: () => chain(settle),
    lean: () => chain(settle),
    exec: async () => settle(),
  });
  return new Proxy(
    {},
    {
      get(_target, property) {
        if (MONGO_WRITE_METHODS.includes(property as (typeof MONGO_WRITE_METHODS)[number])) {
          throw new Error(
            `the read paths must not write to ${collection} (called ${String(property)})`,
          );
        }
        if (property === 'find') return () => chain(() => reads());
        if (property === 'findOne') return () => chain(() => null);
        throw new Error(`the read paths must not touch ${collection}.${String(property)}`);
      },
    },
  );
}

/** Enough of a mongoose Model for the two read paths, and nothing more. */
function createService(behaviour: {
  find?: () => unknown[] | Promise<unknown[]>;
  findOne?: () => unknown;
  /** Operation rows the derived `currentOperationId` is folded from. Empty by default. */
  operations?: () => unknown[];
}) {
  const chain = (settle: () => unknown) => ({
    sort: () => chain(settle),
    lean: () => chain(settle),
    exec: async () => settle(),
  });
  const model = {
    find: () => chain(() => behaviour.find?.() ?? []),
    findOne: () => chain(() => behaviour.findOne?.() ?? null),
  };
  return new TenancyService(
    model as unknown as ConstructorParameters<typeof TenancyService>[0],
    readOnlyModel(
      'tenant_operations',
      behaviour.operations ?? (() => []),
    ) as unknown as ConstructorParameters<typeof TenancyService>[1],
    new Proxy(
      {},
      {
        get() {
          throw new Error('the read paths must not touch tenant_create_requests');
        },
      },
    ) as unknown as ConstructorParameters<typeof TenancyService>[2],
  );
}

test('listTenants maps stored documents onto the contract wire shape', async () => {
  const service = createService({ find: () => [tenantDocument()] });

  const tenants = await service.listTenants();

  assert.equal(tenants.length, 1);
  assert.deepEqual(tenants[0], {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'kgf-studio',
    displayName: 'KGF Studio',
    lifecycleState: 'ACTIVE',
    planId: 'premium-shared',
    planRevision: 3,
    entitlementRevision: 4,
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    desiredConfigurationRevision: 7,
    observedConfigurationRevision: 7,
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
  });
});

test('the wire record carries no storage internals', async () => {
  const service = createService({ find: () => [tenantDocument()] });

  const [tenant] = await service.listTenants();

  for (const leaked of ['_id', 'schemaVersion', 'createdAt', 'updatedAt']) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(tenant, leaked),
      false,
      `${leaked} must not cross the wire`,
    );
  }
});

test('optional fields are absent, not present-and-undefined', async () => {
  const withOptional = toTenantRecord(
    tenantDocument({ cellId: 'cell-1', approvedBy: 'operator-b' }) as Partial<TenantEntity>,
  );
  assert.equal(withOptional.cellId, 'cell-1');
  assert.equal(withOptional.approvedBy, 'operator-b');

  const withoutOptional = toTenantRecord(tenantDocument() as Partial<TenantEntity>);
  assert.equal(Object.prototype.hasOwnProperty.call(withoutOptional, 'cellId'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(withoutOptional, 'approvedBy'), false);
});

test('an empty store is a correct empty list', async () => {
  const service = createService({ find: () => [] });

  assert.deepEqual(await service.listTenants(), []);
});

// RCA class 2. Before the WI-2 import runs, "no rows" and "Mongo is down" look identical to
// anything that only reads the return value — so they must NOT look identical here.
//
// MUTATION PROOF: wrap the `find()` in listTenants in `try { ... } catch { return []; }` and
// this test goes red, while `an empty store is a correct empty list` stays green. That pair is
// the whole point: the swallow is invisible to the happy path.
test('a Mongo failure in listTenants throws instead of returning an empty list', async () => {
  const service = createService({
    find: () => {
      throw new Error('MongoServerError: not primary and secondaryOk=false');
    },
  });

  await assert.rejects(() => service.listTenants(), /not primary/);
});

test('a Mongo failure in getTenant throws instead of reporting the tenant missing', async () => {
  const service = createService({
    findOne: () => {
      throw new Error('MongoNetworkError: connection timed out');
    },
  });

  await assert.rejects(() => service.getTenant('any-id'), /connection timed out/);
});

test('getTenant returns the stored tenant', async () => {
  const service = createService({ findOne: () => tenantDocument() });

  const tenant = await service.getTenant('11111111-1111-4111-8111-111111111111');

  assert.equal(tenant.slug, 'kgf-studio');
});

/* -------------------------------------------------------------------------------------------- *
 * The two projections. `toTenantRecord` draws an inventory row; `toTenantDetailRecord` draws one
 * customer an operator has opened. The difference is the privacy boundary for the three contact
 * fields, so it is asserted from both sides rather than described in a comment.
 * -------------------------------------------------------------------------------------------- */

const CONTACT_FIELDS = ['adminEmail', 'contactPhone', 'businessAddress'] as const;

const CONTACTABLE = {
  adminEmail: 'owner@kgf-studio.example',
  contactPhone: '+91 98765 43210',
  businessAddress: '4th Floor, Prestige Tower\n12 MG Road\nBengaluru 560001',
} as const;

// THE OWNER'S OWN COMPLAINT, ANSWERED AT THE READ: the console could not name the address an
// invitation had gone to, because no read carried it.
//
// MUTATION PROOF: point `getTenant` back at `toTenantRecord` and this goes red on all three.
test('the detail read carries the address the invitation went to, and the contact details', async () => {
  const service = createService({ findOne: () => tenantDocument(CONTACTABLE) });

  const tenant = await service.getTenant('11111111-1111-4111-8111-111111111111');

  assert.equal(tenant.adminEmail, CONTACTABLE.adminEmail);
  assert.equal(tenant.contactPhone, CONTACTABLE.contactPhone);
  assert.equal(tenant.businessAddress, CONTACTABLE.businessAddress);
});

// THE OTHER HALF, AND IT IS THE HALF THAT IS EASY TO LOSE. `tenancy.tenant.list` returns every
// customer on the cell at once; an inventory grid draws a row without a phone number or a postal
// address, so it does not get them. The document HERE carries all three, so this test can only pass
// because the projection drops them — a fixture without them would prove nothing.
//
// MUTATION PROOF: point `listTenants` at `toTenantDetailRecord`, or spread the document in
// `toTenantRecord`, and this goes red naming the field that leaked.
test('the inventory row carries none of the three contact fields', async () => {
  const service = createService({ find: () => [tenantDocument(CONTACTABLE)] });

  const [tenant] = await service.listTenants();

  for (const field of CONTACT_FIELDS) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(tenant, field),
      false,
      `${field} must not cross the wire on a cross-tenant inventory read`,
    );
  }
});

// The approve reply is the second detail read, and it exists so the console can name the invited
// address in the same breath as "approved" — the moment an operator is told the invitation is on
// its way is the moment they need to see where it went.
//
// MUTATION PROOF: point any of `approveTenant`'s three returns back at `toTenantRecord` and this
// goes red — the first exit on a re-approval, the second on a fresh one.
test('the approve reply names the address it just invited', async () => {
  const { service, tenants } = createApprovalService({ ...CONTACTABLE });

  const approved = await service.approveTenant(APPROVABLE_ID, 'operator-b');
  assert.equal(approved.approvedBy, 'operator-b');
  assert.equal(approved.adminEmail, CONTACTABLE.adminEmail);
  assert.equal(approved.contactPhone, CONTACTABLE.contactPhone);

  // The idempotent second call leaves by the early return at the top, which is a DIFFERENT exit and
  // has to answer the same way. Same sequence as 'approving twice is idempotent' above.
  tenants.documents[0].lifecycleState = 'PROVISIONING';
  const again = await service.approveTenant(APPROVABLE_ID, 'operator-c');
  assert.equal(again.adminEmail, CONTACTABLE.adminEmail);
  assert.equal(again.businessAddress, CONTACTABLE.businessAddress);
});

// Absent is a real answer with a defined meaning — nobody recorded one — and every customer created
// before this lane is in exactly that state. A present-and-undefined key would make the detail
// screen render a blank line that looks like a failed read.
//
// MUTATION PROOF: make the three spreads in `toTenantDetailRecord` unconditional and this goes red.
test('a customer with no contact details recorded has the keys absent, not blank', () => {
  const record = toTenantDetailRecord(tenantDocument() as Partial<TenantEntity>);

  for (const field of CONTACT_FIELDS) {
    assert.equal(Object.prototype.hasOwnProperty.call(record, field), false, field);
  }
});

test('getTenant reports a genuinely absent tenant with a stable code', async () => {
  const service = createService({ findOne: () => null });

  await assert.rejects(
    () => service.getTenant('missing'),
    (error: unknown) => {
      const body = (error as { response?: { code?: string } }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.tenantNotFound);
      return true;
    },
  );
});

/* -------------------------------------------------------------------------------------------
 * approveTenant — the write the saga's `await-approval` step has always read and that nothing in
 * the repo could produce until now. Driven over the real fake-mongo collection rather than a canned
 * model, because the guarantees here are compare-and-set guarantees: a stubbed `updateOne` would
 * answer whatever the test said and a write-once field would look write-once without being one.
 * ------------------------------------------------------------------------------------------- */

const APPROVABLE_ID = '22222222-2222-4222-8222-222222222222';

function createApprovalService(overrides: FakeDocument = {}) {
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
    ...overrides,
  });
  const forbidden = (label: string) =>
    new Proxy(
      {},
      {
        get() {
          throw new Error(`approveTenant must not touch ${label}`);
        },
      },
    );
  const service = new TenancyService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    forbidden('tenant_operations') as unknown as ConstructorParameters<typeof TenancyService>[1],
    forbidden('tenant_create_requests') as unknown as ConstructorParameters<
      typeof TenancyService
    >[2],
  );
  return { service, tenants };
}

function conflictCode(error: unknown) {
  return (error as { response?: { code?: string } }).response?.code;
}

test('approving a tenant parked on a human records who approved it', async () => {
  const { service, tenants } = createApprovalService();

  const approved = await service.approveTenant(APPROVABLE_ID, 'operator-b');

  assert.equal(approved.approvedBy, 'operator-b');
  assert.equal(tenants.documents[0].approvedBy, 'operator-b');
  // The lifecycle state is the ENGINE's to move. An approval that also advanced the tenant would
  // put PENDING_APPROVAL -> PROVISIONING in two places and let an operator outrun the saga.
  assert.equal(tenants.documents[0].lifecycleState, 'PENDING_APPROVAL');
});

// MUTATION PROOF: move the `approvedBy` early-return below the lifecycle check in approveTenant and
// this goes red — which is the real-world case, because the engine moves an approved tenant to
// PROVISIONING within 30 s and every operator retry after that would then be answered with a 409.
test('approving twice is idempotent and does not rewrite who approved it', async () => {
  const { service, tenants } = createApprovalService();

  const first = await service.approveTenant(APPROVABLE_ID, 'operator-b');
  // Second approval arrives after the engine has already moved the tenant on, which is what
  // actually happens; it must still be answered, and it must not re-stamp the approver.
  tenants.documents[0].lifecycleState = 'PROVISIONING';
  const second = await service.approveTenant(APPROVABLE_ID, 'operator-c');

  assert.equal(first.approvedBy, 'operator-b');
  assert.equal(second.approvedBy, 'operator-b');
  assert.equal(tenants.documents[0].approvedBy, 'operator-b');
});

test('approval is refused in a state where it cannot mean anything, with the state on the body', async () => {
  for (const lifecycleState of ['DRAFT', 'VALIDATING', 'PROVISIONING', 'ACTIVE', 'DELETED']) {
    const { service, tenants } = createApprovalService({ lifecycleState });

    await assert.rejects(
      () => service.approveTenant(APPROVABLE_ID, 'operator-b'),
      (error: unknown) => {
        assert.equal(conflictCode(error), TENANCY_ERROR_CODES.approvalNotLegal);
        assert.equal(
          (error as { response?: { lifecycleState?: string } }).response?.lifecycleState,
          lifecycleState,
        );
        return true;
      },
      `approval from ${lifecycleState} must be refused`,
    );
    // RCA class 2: a refusal that quietly wrote the field anyway would read as a refusal and behave
    // as an approval, and the saga would start provisioning a tenant nobody authorised.
    assert.equal(
      Object.prototype.hasOwnProperty.call(tenants.documents[0], 'approvedBy'),
      false,
      `a refused approval must not write approvedBy (from ${lifecycleState})`,
    );
  }
});

test('approving a tenant that does not exist is a 404, never a silent success', async () => {
  const { service } = createApprovalService();

  await assert.rejects(
    () => service.approveTenant('33333333-3333-4333-8333-333333333333', 'operator-b'),
    (error: unknown) => {
      assert.equal(conflictCode(error), TENANCY_ERROR_CODES.tenantNotFound);
      return true;
    },
  );
});

// The compare-and-set is what makes "who approved" a write-once fact. Simulating the race directly:
// a second operator's approval lands between this one's read and its write.
test('a concurrent approval is answered with its result, not overwritten and not refused', async () => {
  const { service, tenants } = createApprovalService();
  const model = tenants as unknown as { findSync(filter: FakeDocument): FakeDocument[] };
  const original = model.findSync.bind(tenants);
  let reads = 0;
  model.findSync = (filter: FakeDocument) => {
    // Read 1 is approveTenant's own load; read 2 is the compare-and-set. Landing the rival between
    // them is exactly the window the CAS exists to close, so the CAS must MISS here.
    reads += 1;
    if (reads === 2) tenants.documents[0].approvedBy = 'operator-rival';
    return original(filter);
  };

  const result = await service.approveTenant(APPROVABLE_ID, 'operator-b');

  assert.equal(result.approvedBy, 'operator-rival');
  assert.equal(tenants.documents[0].approvedBy, 'operator-rival');
});

/* -------------------------------------------------------------------------------------------
 * getOperation / listOperations — tenancy.operation.get and tenancy.operation.list. Pack 01
 * WI-3's `202`d `{ tenantId, operationId, state }` and nothing since could read it back.
 * ------------------------------------------------------------------------------------------- */

function operationDocument(overrides: Partial<TenantOperationEntity> = {}) {
  return {
    _id: 'mongo-object-id',
    schemaVersion: 1,
    operationId: '44444444-4444-4444-8444-444444444444',
    tenantId: '11111111-1111-4111-8111-111111111111',
    idempotencyKey: 'idem-key-1',
    requestFingerprint: 'fingerprint-abc',
    operationType: 'tenant.create',
    desiredRevision: 0,
    state: 'pending',
    stepResults: [],
    attemptCount: 0,
    actorId: 'operator-a',
    claimOwner: 'worker-1',
    claimExpiresAt: new Date('2026-08-05T00:05:00.000Z'),
    createdAt: new Date('2026-08-05T00:00:00.000Z'),
    updatedAt: new Date('2026-08-05T00:00:00.000Z'),
    ...overrides,
  };
}

function forbidden(label: string) {
  return new Proxy(
    {},
    {
      get() {
        throw new Error(`must not touch ${label}`);
      },
    },
  );
}

/** Enough of a mongoose Model for the operation read paths, and nothing more. */
function createOperationService(behaviour: {
  find?: () => unknown[] | Promise<unknown[]>;
  findOne?: () => unknown;
}) {
  const chain = (settle: () => unknown) => ({
    sort: () => chain(settle),
    lean: () => chain(settle),
    exec: async () => settle(),
  });
  const model = {
    find: () => chain(() => behaviour.find?.() ?? []),
    findOne: () => chain(() => behaviour.findOne?.() ?? null),
  };
  return new TenancyService(
    forbidden('tenants') as unknown as ConstructorParameters<typeof TenancyService>[0],
    model as unknown as ConstructorParameters<typeof TenancyService>[1],
    forbidden('tenant_create_requests') as unknown as ConstructorParameters<
      typeof TenancyService
    >[2],
  );
}

test('getOperation maps the stored document onto the contract wire shape', async () => {
  const service = createOperationService({ findOne: () => operationDocument() });

  const operation = await service.getOperation('44444444-4444-4444-8444-444444444444');

  assert.deepEqual(operation, {
    operationId: '44444444-4444-4444-8444-444444444444',
    idempotencyKey: 'idem-key-1',
    operationType: 'tenant.create',
    desiredRevision: 0,
    state: 'pending',
    stepResults: [],
    attemptCount: 0,
    actorId: 'operator-a',
  });
});

test('the operation wire record carries no storage internals', async () => {
  const service = createOperationService({ findOne: () => operationDocument() });

  const operation = await service.getOperation('44444444-4444-4444-8444-444444444444');

  for (const leaked of [
    '_id',
    'schemaVersion',
    'tenantId',
    'requestFingerprint',
    'claimOwner',
    'claimExpiresAt',
    'createdAt',
    'updatedAt',
  ]) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(operation, leaked),
      false,
      `${leaked} must not cross the wire`,
    );
  }
});

test('optional operation fields are absent, not present-and-undefined, and evidenceRefs is sanitized like the engine', () => {
  const withOptional = toOperationRecord(
    operationDocument({
      currentStep: 'await-approval',
      nextAttemptAt: new Date('2026-08-05T00:10:00.000Z'),
      failureCode: 'tenancy_step_timeout',
      failureDetailSafe: 'operator_approval_pending',
      compensationState: 'none',
      reason: 'customer signup',
      traceId: 'trace-1',
      evidenceRefs: ['realm:acme'],
      stepResults: [
        {
          step: 'validate',
          startedAt: new Date('2026-08-05T00:01:00.000Z'),
          state: 'succeeded',
          completedAt: new Date('2026-08-05T00:02:00.000Z'),
          detailSafe: 'validated',
          evidenceRefs: ['hunter2'],
        },
      ],
    }) as Partial<TenantOperationEntity>,
  );

  assert.equal(withOptional.currentStep, 'await-approval');
  assert.equal(withOptional.nextAttemptAt, '2026-08-05T00:10:00.000Z');
  assert.equal(withOptional.failureCode, 'tenancy_step_timeout');
  assert.equal(withOptional.failureDetailSafe, 'operator_approval_pending');
  assert.equal(withOptional.compensationState, 'none');
  assert.equal(withOptional.reason, 'customer signup');
  assert.equal(withOptional.traceId, 'trace-1');
  assert.deepEqual(withOptional.evidenceRefs, ['realm:acme']);
  assert.equal(withOptional.stepResults[0]?.startedAt, '2026-08-05T00:01:00.000Z');
  assert.equal(withOptional.stepResults[0]?.completedAt, '2026-08-05T00:02:00.000Z');
  assert.deepEqual(
    withOptional.stepResults[0]?.evidenceRefs,
    ['evidence_withheld_unsafe'],
    'an undeclared evidence ref prefix is withheld, all-or-nothing, same discipline as the engine',
  );

  const withoutOptional = toOperationRecord(operationDocument() as Partial<TenantOperationEntity>);
  for (const optional of [
    'currentStep',
    'nextAttemptAt',
    'failureCode',
    'failureDetailSafe',
    'compensationState',
    'reason',
    'traceId',
    'evidenceRefs',
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(withoutOptional, optional), false);
  }
});

test('getOperation reports a genuinely absent operation with a stable code, never an empty record', async () => {
  const service = createOperationService({ findOne: () => null });

  await assert.rejects(
    () => service.getOperation('99999999-9999-4999-8999-999999999999'),
    (error: unknown) => {
      const body = (error as { response?: { code?: string } }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.operationNotFound);
      return true;
    },
  );
});

// RCA class 2. Before this import runs, "unknown operation" and "Mongo is down" look identical to
// anything that only reads the return value — so they must NOT look identical here.
//
// MUTATION PROOF: wrap the `findOne()` in getOperation in `try { ... } catch { document = null; }`
// and this test goes red — reporting the store outage as a plain 404 — while
// 'getOperation reports a genuinely absent operation with a stable code' stays green.
test('a Mongo failure in getOperation throws instead of reporting the operation missing', async () => {
  const service = createOperationService({
    findOne: () => {
      throw new Error('MongoNetworkError: connection timed out');
    },
  });

  await assert.rejects(() => service.getOperation('any-id'), /connection timed out/);
});

test('an empty operation store is a correct empty list', async () => {
  const service = createOperationService({ find: () => [] });

  assert.deepEqual(await service.listOperations(), []);
});

// RCA class 2, same discipline as listTenants above.
//
// MUTATION PROOF: wrap the `find()` in listOperations in `try { ... } catch { return []; }` and
// this test goes red, while 'an empty operation store is a correct empty list' stays green.
test('a Mongo failure in listOperations throws instead of returning an empty list', async () => {
  const service = createOperationService({
    find: () => {
      throw new Error('MongoServerError: not primary and secondaryOk=false');
    },
  });

  await assert.rejects(() => service.listOperations(), /not primary/);
});

test('listOperations without forTenantId returns the platform-wide timeline', async () => {
  const operations = operationCollection();
  operations.insert(operationDocument({ operationId: 'op-1', tenantId: 'tenant-a' }));
  operations.insert(operationDocument({ operationId: 'op-2', tenantId: 'tenant-b' }));
  const service = new TenancyService(
    forbidden('tenants') as unknown as ConstructorParameters<typeof TenancyService>[0],
    fakeModel(operations) as unknown as ConstructorParameters<typeof TenancyService>[1],
    forbidden('tenant_create_requests') as unknown as ConstructorParameters<
      typeof TenancyService
    >[2],
  );

  const result = await service.listOperations();

  assert.deepEqual(result.map((operation) => operation.operationId).sort(), ['op-1', 'op-2']);
});

// forTenantId is a FILTER, not the calling tenant — the envelope tenantId stays pinned to the
// platform literal at the controller/guard layer; this proves the service-level narrowing itself.
test('forTenantId narrows the timeline to one customer tenant', async () => {
  const operations = operationCollection();
  operations.insert(operationDocument({ operationId: 'op-1', tenantId: 'tenant-a' }));
  operations.insert(operationDocument({ operationId: 'op-2', tenantId: 'tenant-b' }));
  const service = new TenancyService(
    forbidden('tenants') as unknown as ConstructorParameters<typeof TenancyService>[0],
    fakeModel(operations) as unknown as ConstructorParameters<typeof TenancyService>[1],
    forbidden('tenant_create_requests') as unknown as ConstructorParameters<
      typeof TenancyService
    >[2],
  );

  const result = await service.listOperations('tenant-a');

  assert.deepEqual(
    result.map((operation) => operation.operationId),
    ['op-1'],
  );
});

test('AI hold operations are durable idempotent and bind release to the exact expected hold',async()=>{
 const tenants=tenantCollection(),operations=operationCollection();tenants.insert(tenantDocument());
 const service=new TenancyService(fakeModel(tenants) as never,fakeModel(operations) as never,forbidden('requests') as never);
 const id='11111111-1111-4111-8111-111111111111',input={idempotencyKey:'hold-1',actorId:'operator-a'};
 const first=await service.openMeasurementPlanOperation(id,input),retry=await service.openMeasurementPlanOperation(id,input);assert.equal(retry.operationId,first.operationId);assert.equal(operations.documents.length,1);
 await assert.rejects(service.openMeasurementPlanOperation(id,{...input,actorId:'operator-b'}));
 const release={idempotencyKey:'release-1',actorId:'operator-a',expectedHold:{withdrawOperationId:first.operationId,disabledGeneration:7}};
 await service.openMeasurementPlanOperation(id,release);assert.deepEqual(operations.documents[1].measurementExpectedHold,release.expectedHold);
 await assert.rejects(service.openMeasurementPlanOperation(id,{...release,expectedHold:{...release.expectedHold,disabledGeneration:8}}));
 assert.equal(tenants.documents[0].lifecycleState,'ACTIVE');
});

test('tenant detail exposes only exact completed disabled hold metadata; inventory omits it',()=>{
 const decision={version:1,tenantId:'kgf-studio',planId:'premium-shared',planRevision:3,entitlementRevision:4,status:'eligible',reason:'plan_includes_ai'};
 const payload={version:1,authorityEventId:'event-hold',expectedGeneration:2,fence:{tenantId:'kgf-studio',planGeneration:3,state:'disabled',decision,sourceOperationId:'withdraw-1',actorId:'operator-a'}};
 const desired={...payload,payloadHash:createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex')};const {expectedGeneration,...ack}=desired;
 const row=tenantDocument({measurementAIHold:{state:'held',withdrawOperationId:'withdraw-1'},measurementPlanControl:{desired,completedAck:{data:ack}}} as never);
 assert.deepEqual((toTenantDetailRecord(row as never) as any).measurementPlanHold,{withdrawOperationId:'withdraw-1',disabledGeneration:3,status:'held'});
 assert.equal((toTenantRecord(row as never) as any).measurementPlanHold,undefined);
 (row as any).measurementAIHold.withdrawOperationId='newer-hold';
 assert.equal((toTenantDetailRecord(row as never) as any).measurementPlanHold.disabledGeneration,null);
 (row as any).measurementAIHold.withdrawOperationId='withdraw-1';
 (row as any).measurementPlanControl.completedAck.data.payloadHash='0'.repeat(64);
 assert.equal((toTenantDetailRecord(row as never) as any).measurementPlanHold.disabledGeneration,null);
 (row as any).measurementAIHold={state:'release_pending',withdrawOperationId:'withdraw-1',releaseOperationId:'release-1'};
 assert.equal((toTenantDetailRecord(row as never) as any).measurementPlanHold.status,'release_pending');
});

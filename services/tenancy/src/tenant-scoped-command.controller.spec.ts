import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { PLATFORM_TENANT_ID } from '@veyviz/contracts';
import type { Model } from 'mongoose';
import { COMPONENT_STATUS_STATES, TenantCatalogService } from './catalog/tenant-catalog.service';
import { EntitlementResolutionService } from './entitlements/entitlement-resolution.service';
import { EMPTY_PLAN_CATALOGUE } from './entitlements/plan-catalogue';
import type { TenantCatalogStateEntity } from './models/tenant-catalog-state.model';
import type { TenantComponentStatusEntity } from './models/tenant-component-status.model';
import type { TenantOperationEntity } from './models/tenant-operation.model';
import type { TenantEntity } from './models/tenant.model';
import { PlatformCommandGuard } from './platform-command.guard';
import {
  FakeCollection,
  fakeModel,
  operationCollection,
  tenantCollection,
  type FakeDocument,
} from './testing/fake-mongo';
import { TenantScopedCommandController } from './tenant-scoped-command.controller';
import { TenantScopedCommandGuard } from './tenant-scoped-command.guard';
import { MeasurementAIPlanRpc } from './entitlements/measurement-ai-plan.rpc';
import type { MeasurementAIPlanService } from './entitlements/measurement-ai-plan.service';

const INTERNAL_TOKEN = 'internal-token-for-tests';
const T0 = new Date('2026-08-11T10:00:00.000Z');

/** The only part of an ExecutionContext an RPC guard reads. */
function rpcContext(data: unknown): ExecutionContext {
  return {
    switchToRpc: () => ({ getData: () => data }),
  } as unknown as ExecutionContext;
}

function errorBody(error: unknown) {
  return (error as { response?: unknown }).response as
    | { code?: string; message?: string }
    | undefined;
}

function seedTenant(collection: FakeCollection, slug: string) {
  return collection.insert({
    id: '11111111-1111-4111-8111-111111111111',
    slug,
    displayName: 'Acme Corp',
    lifecycleState: 'PROVISIONING',
    planId: 'premium-shared',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
  });
}

/**
 * `required: ['reports']` is not decoration. Since round 4 the writer refuses to store an
 * acknowledgement for a component nothing is required to hear from, so a harness built on the
 * PRODUCTION default (empty) would make every test below assert a refusal and prove nothing about
 * the five checks in front of it. This is the deployment that exists once l1-13 is answered.
 */
async function harness(required: readonly string[] = ['reports']) {
  const state = new FakeCollection([['key']], { schemaVersion: 1 });
  const status = new FakeCollection([['tenantId', 'component']], { schemaVersion: 1 });
  const tenants = tenantCollection();
  seedTenant(tenants, 'acme-corp');
  const catalog = new TenantCatalogService(
    fakeModel(state) as unknown as Model<TenantCatalogStateEntity>,
    fakeModel(status) as unknown as Model<TenantComponentStatusEntity>,
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    required,
  );
  // Publish once so there is a revision to acknowledge.
  assert.deepEqual(await catalog.publish(T0), { ok: true, revision: 1 });
  // The entitlement resolver is along for the constructor: nothing in this file reaches it, and its
  // own surface is covered in `entitlements/entitlement-resolution.spec.ts`.
  const entitlements = new EntitlementResolutionService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    fakeModel(operationCollection()) as unknown as Model<TenantOperationEntity>,
    EMPTY_PLAN_CATALOGUE,
  );
  return {
    controller: new TenantScopedCommandController(catalog, entitlements, undefined as unknown as MeasurementAIPlanRpc),
    status,
    catalog,
  };
}

function report(overrides: FakeDocument = {}) {
  return {
    tenantId: 'acme-corp',
    component: 'reports',
    observedRevision: 1,
    state: COMPONENT_STATUS_STATES.applied,
    reportedAt: T0.toISOString(),
    ...overrides,
  };
}

// T10. Each of the FIVE refuses, and each refusal is DISTINGUISHABLE. Accept-and-ignore is the
// failure mode this test exists to forbid: a caller told it succeeded, over a store that changed
// nothing, is worse than an error.
//
// The count said "four" and the `reportedAt` guard had no case at all — every other fixture trips
// an earlier guard and the well-formed fixture below carries a valid timestamp, so the guard could
// be deleted with the suite still green. An invalid `reportedAt` then becomes an Invalid Date
// handed to `recordComponentStatus`, which is a mongoose cast failure on a `required: true` Date
// prop: the caller gets a 500 where the handler was written to return a 400 naming the field.
//
// MUTATION PROOF, taken one at a time by deleting the matching guard in
// tenant-scoped-command.controller.ts:
//   - drop the component check   -> 'unknown component' assertion goes red (the row is stored)
//   - drop the state check       -> 'refuses state' assertion goes red
//   - drop the revision ceiling  -> 'the published catalog revision is 1' assertion goes red,
//                                   AND a caller can acknowledge revision 999 and fast-forward
//                                   the saga's exit condition past everything ever published
//   - drop the reportedAt check  -> red, but at 'Missing expected rejection.' rather than at an
//                                   ISO-specific message. The round-2 verdict corrected this line
//                                   and the correction is MEASURED here, not taken on trust: with
//                                   the guard gone the Invalid Date reaches `recordComponentStatus`
//                                   and `fake-mongo` stores it without complaint, so there is no
//                                   rejection at all to inspect the message of. Recorded as it
//                                   actually reads, because a mutation table that misreports its
//                                   own output is the thing a mutation table exists to prevent.
//   - drop the tenant check      -> 'unknown tenant realm' assertion goes red
test('component-status.report refuses five ways, each with its own message, and stores nothing', async () => {
  const { controller, status } = await harness();

  await assert.rejects(
    () => controller.componentStatusReport(report({ component: 'not-a-component' })),
    (error: unknown) => /unknown component/.test(errorBody(error)?.message ?? ''),
  );
  await assert.rejects(
    () => controller.componentStatusReport(report({ reportedAt: 'not-a-date' })),
    (error: unknown) => /ISO 8601/.test(errorBody(error)?.message ?? ''),
  );
  await assert.rejects(
    () => controller.componentStatusReport(report({ state: 'MAYBE' })),
    (error: unknown) => /refuses state 'MAYBE'/.test(errorBody(error)?.message ?? ''),
  );
  await assert.rejects(
    () => controller.componentStatusReport(report({ observedRevision: 0 })),
    (error: unknown) => /positive integer/.test(errorBody(error)?.message ?? ''),
  );
  await assert.rejects(
    () => controller.componentStatusReport(report({ tenantId: 'nobody-ltd' })),
    (error: unknown) => /unknown tenant realm 'nobody-ltd'/.test(errorBody(error)?.message ?? ''),
  );
  // THE ONE THAT MATTERS MOST. You cannot acknowledge a revision that was never published;
  // without this a caller fast-forwards the saga's exit condition by acking 999.
  await assert.rejects(
    () => controller.componentStatusReport(report({ observedRevision: 999 })),
    (error: unknown) => /the published catalog revision is 1/.test(errorBody(error)?.message ?? ''),
  );

  assert.equal(status.documents.length, 0, 'a refused report must not reach the store');
});

// Round-3 verdict LOW 4. The handler's message says ISO 8601 and the check was `new Date(v)` plus
// `isNaN`, which proves PARSEABILITY and nothing else: JavaScript's fallback parser reads `'1'` as
// the year 2001 and `'08/11/2026'` US-first. Those were ACCEPTED, so a caller sending a locale date
// got a stored operator timestamp nobody asked for — silently wrong beats loudly refused only if
// you never look at the row.
//
// MUTATION PROOF: delete `!ISO_8601_INSTANT.test(reportedAtRaw) ||` from the guard and the first
// two entries below go red with 'Missing expected rejection' — both are stored, `'1'` as
// 2001-01-01. Delete `Number.isNaN(reportedAt.getTime())` instead and `2026-13-45T99:99:99Z` goes
// red the same way: the regex proves shape, the constructor proves the components are real, and
// neither half alone makes the handler's own message true.
test('reportedAt is held to the ISO 8601 grammar, not merely to what Date will swallow', async () => {
  const { controller, status } = await harness();

  for (const notIso of ['1', '08/11/2026', 'Aug 11 2026', '2026-08-11', '2026-13-45T99:99:99Z']) {
    await assert.rejects(
      () => controller.componentStatusReport(report({ reportedAt: notIso })),
      (error: unknown) => /ISO 8601/.test(errorBody(error)?.message ?? ''),
      notIso,
    );
  }

  // Round-4 verdict LOW 1. These are the DANGEROUS ones, because neither existing half catches
  // them: they match the grammar AND `new Date` accepts them — by silently moving the day.
  // `2026-02-30T12:00:00Z` becomes `2026-03-02T12:00:00.000Z`, so a caller naming a day that does
  // not exist got an accepted report stamped two days later than anything it said.
  //
  // MUTATION PROOF: delete the `isRealCalendarDate(...)` limb from the guard and all five below go
  // red with 'Missing expected rejection' — every one is stored, at a normalised date the caller
  // never sent.
  for (const notADay of [
    '2026-02-30T12:00:00Z',
    '2026-04-31T12:00:00Z',
    '2025-02-29T12:00:00Z', // 2025 is not a leap year.
    '2026-00-10T12:00:00Z',
    '2026-01-00T12:00:00Z',
  ]) {
    await assert.rejects(
      () => controller.componentStatusReport(report({ reportedAt: notADay })),
      (error: unknown) => /ISO 8601/.test(errorBody(error)?.message ?? ''),
      notADay,
    );
  }
  assert.equal(status.documents.length, 0, 'nothing non-ISO may reach the store');

  // A REAL leap day is a real day and must survive, or the fix has replaced one wrong answer with
  // another. Asserted before the offset case so a blanket refusal cannot pass this test.
  await controller.componentStatusReport(report({ reportedAt: '2028-02-29T12:00:00Z' }));
  assert.equal(status.documents.length, 1, 'a real leap day is a real day');

  // A legitimate UTC offset is ISO 8601 and must still be accepted — refusing it would be a
  // different bug, and one only a positive case can catch.
  await controller.componentStatusReport(report({ reportedAt: '2026-08-11T15:30:00+05:30' }));
  assert.equal(status.documents.length, 1);
  assert.equal(
    (status.documents[0].reportedAt as Date).toISOString(),
    '2026-08-11T10:00:00.000Z',
    'an offset timestamp is normalised, not truncated',
  );
});

/**
 * Round-4 verdict MEDIUM 1: the boot interlock stops a forged acknowledgement being a convergence
 * DECISION today, and does nothing about the ROW. `publish` is content-idempotent, so an unchanged
 * tenant set keeps its revision forever; `acksFor` trusts any stored row at or above the revision
 * it asks for; and the row carries no caller identity and no trust marker. So a row any mesh-token
 * holder writes today is convergence evidence the day per-service identity lands and the interlock
 * is lifted — unless it was never written.
 *
 * WHAT FAILS AND FOR WHOM if this regresses: a tenant is recorded as fully configured, and its
 * operator is told setup finished, on the strength of an acknowledgement no service ever sent.
 *
 * The refusal is the WRITER's, because only the writer holds the required set — and because both
 * halves reading the same list is what stops them drifting: the list cannot be non-empty without
 * the pod refusing to boot, so there is no reachable deployment that stores a row for a component
 * `acksFor` does not already consult.
 *
 * MUTATION PROOF:
 *   - delete `if (!this.requiredComponents.includes(input.component)) return 'refused';` from
 *     `recordComponentStatus` -> red at 'a not-required acknowledgement must not be stored'
 *     Expected: 0 / Received: 1, and 'Missing expected rejection'.
 *   - keep the writer's refusal but drop the controller's `outcome === 'refused'` throw -> red at
 *     'Missing expected rejection (mustNotStore)': the caller gets a 200 carrying
 *     `outcome: 'refused'`, which is the accept-and-ignore the other five checks exist to forbid.
 */
test('an acknowledgement from a component nothing requires is refused, not stored', async () => {
  const { controller, status } = await harness();

  // `analytics` is a KNOWN component — it passes check 1 — and is not required here.
  await assert.rejects(
    () => controller.componentStatusReport(report({ component: 'analytics' })),
    (error: unknown) => /contract request l1-13/.test(errorBody(error)?.message ?? ''),
    'mustNotStore',
  );
  assert.equal(status.documents.length, 0, 'a not-required acknowledgement must not be stored');

  // AND THE PRODUCTION SHAPE: with the real (empty) default, every component is refused, so no
  // untrusted row can exist anywhere for a later interlock removal to trust.
  const today = await harness([]);
  await assert.rejects(
    () => today.controller.componentStatusReport(report()),
    (error: unknown) => /contract request l1-13/.test(errorBody(error)?.message ?? ''),
  );
  assert.equal(today.status.documents.length, 0, 'today, nothing may be stored at all');
});

test('component-status.report stores a well-formed report', async () => {
  const { controller, status } = await harness();
  const result = await controller.componentStatusReport(report());
  assert.deepEqual(result, {
    tenantId: 'acme-corp',
    component: 'reports',
    observedRevision: 1,
    state: 'APPLIED',
    outcome: 'stored',
  });
  assert.equal(status.documents.length, 1);
});

// T12. `detail` is status metadata a caller authored, and `tenant_component_status` is a
// cross-tenant collection — every operator who can read one tenant's rows can read every tenant's.
// This service has already stored `hunter2` through a filter that looked safe. So `detail` is
// accepted on the wire (refusing it would break a legitimate caller for no benefit) and dropped.
//
// MUTATION PROOF: add `detail` to the object passed to `recordComponentStatus` and this goes red at
//   'caller-authored free text must not reach a cross-tenant collection'
//   Expected: false / Received: true
test('detail is accepted on the wire and never persisted', async () => {
  const { controller, status } = await harness();
  await controller.componentStatusReport(report({ detail: 'hunter2' }));
  assert.equal(status.documents.length, 1);
  assert.equal(
    'detail' in status.documents[0],
    false,
    'caller-authored free text must not reach a cross-tenant collection',
  );
  assert.equal(JSON.stringify(status.documents[0]).includes('hunter2'), false);
});

// T11. The guard's whole reason to exist: `PlatformCommandGuard` refuses every one of these calls,
// because it pins `tenantId` to the platform literal and this command's `tenantId` is a CUSTOMER
// tenant. The two halves are asserted together so the pair cannot silently converge.
//
// MUTATION PROOF: remove `refusePlatformScope` from TenantScopedCommandGuard and the
// `platform` case is ACCEPTED -> red at 'a tenant-scoped command must refuse the platform literal'.
// Swap the guard for PlatformCommandGuard and the customer case is refused -> red.
test('TenantScopedCommandGuard accepts a customer tenant, refuses the platform literal, refuses a bad token', () => {
  process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_TOKEN;
  const guard = new TenantScopedCommandGuard();

  assert.equal(
    guard.canActivate(rpcContext({ internalToken: INTERNAL_TOKEN, tenantId: 'acme-corp' })),
    true,
  );

  assert.throws(
    () =>
      guard.canActivate(
        rpcContext({ internalToken: INTERNAL_TOKEN, tenantId: PLATFORM_TENANT_ID }),
      ),
    (error: unknown) => errorBody(error)?.code === 'tenancy_tenant_scope_required',
    'a tenant-scoped command must refuse the platform literal',
  );

  // Round-3 verdict MEDIUM 3, second limb: the refusal ran on the RAW value while every handler
  // behind it trims. `' platform '` therefore walked past the guard and the handler stored a row
  // under exactly the realm this guard exists to refuse.
  //
  // MUTATION PROOF: drop `.trim().toLowerCase()` from `refusePlatformScope` and this goes red at
  // 'a disguised platform literal must be refused too' for the very first spelling.
  for (const disguised of [' platform ', 'PLATFORM', 'Platform', '\tplatform\n']) {
    assert.throws(
      () => guard.canActivate(rpcContext({ internalToken: INTERNAL_TOKEN, tenantId: disguised })),
      (error: unknown) => errorBody(error)?.code === 'tenancy_tenant_scope_required',
      `a disguised platform literal must be refused too: ${JSON.stringify(disguised)}`,
    );
  }

  // AND THE ASYMMETRY IS DELIBERATE, so a later round does not "helpfully" normalise both sides.
  // Normalising a REFUSAL narrows what gets through; normalising an ACCEPTANCE widens it, and the
  // accepting guard is the one fronting every platform mutation.
  //
  // MUTATION PROOF: add the same `.trim().toLowerCase()` to `requirePlatformScope` and this goes
  // red — `' platform '` is accepted as platform scope.
  assert.throws(
    () =>
      new PlatformCommandGuard().canActivate(
        rpcContext({ internalToken: INTERNAL_TOKEN, tenantId: ' platform ' }),
      ),
    (error: unknown) => errorBody(error)?.code === 'tenancy_platform_scope_required',
    'the accepting guard stays on raw equality',
  );

  assert.throws(() => guard.canActivate(rpcContext({ tenantId: 'acme-corp' })), /internal token/);
  assert.throws(
    () => guard.canActivate(rpcContext({ internalToken: 'wrong', tenantId: 'acme-corp' })),
    /internal token/,
  );

  // And the reason a second controller class had to exist at all: the platform guard refuses the
  // exact payload the tenant-scoped guard accepts.
  assert.throws(
    () =>
      new PlatformCommandGuard().canActivate(
        rpcContext({ internalToken: INTERNAL_TOKEN, tenantId: 'acme-corp' }),
      ),
    (error: unknown) => errorBody(error)?.code === 'tenancy_platform_scope_required',
  );
});

// Order is load-bearing on both guards: an unauthenticated caller must not learn which tenantIds
// this service refuses by reading the scope refusal back.
test('the token is checked before the scope, so an unauthenticated caller learns nothing about scope', () => {
  process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_TOKEN;
  assert.throws(
    () => new TenantScopedCommandGuard().canActivate(rpcContext({ tenantId: PLATFORM_TENANT_ID })),
    /internal token/,
  );
});


test('current AI plan private command delegates the complete authenticated message to the owner adapter', async () => {
  const previous = process.env.INTERNAL_SERVICE_TOKEN;
  const previousFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  process.env.INTERNAL_SERVICE_TOKEN = INTERNAL_TOKEN;
  delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  try {
    const requests: unknown[] = [];
    const proof = { version: 1, tenantId: 'acme-corp', planId: 'ai-test-plan', planRevision: 7,
      entitlementRevision: 9, status: 'eligible', reason: 'plan_includes_ai' };
    const owner = { readCurrent: async (request: unknown) => { requests.push(request); return proof; } } as unknown as MeasurementAIPlanService;
    const controller = new TenantScopedCommandController(
      undefined as unknown as TenantCatalogService,
      undefined as unknown as EntitlementResolutionService,
      new MeasurementAIPlanRpc(owner),
    );
    await assert.rejects(controller.measurementAIPlanReadCurrent({ tenantId: 'acme-corp' }), ForbiddenException);
    assert.equal(requests.length, 0);
    assert.deepEqual(await controller.measurementAIPlanReadCurrent({
      tenantId: 'acme-corp', internalToken: INTERNAL_TOKEN,
    }), proof);
    assert.deepEqual(requests, [{ tenantId: 'acme-corp' }]);
  } finally {
    if (previous === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previous;
    if (previousFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousFile;
  }
});

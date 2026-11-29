import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException } from '@nestjs/common';
import type { Model } from 'mongoose';
import { planCatalogueSchema, TENANT_LIFECYCLE_STATES, type PlanCatalogue } from '@veyviz/contracts';
import { MeasurementAIPlanCurrentProofSchema } from '@veyviz/contracts/dist/measurement-ai-plan-v1';
import type { TenantEntity } from '../models/tenant.model';
import { MeasurementAIPlanService } from './measurement-ai-plan.service';

const tenantId = 'ai-plan-fixture';
const row = (overrides: Record<string, unknown> = {}) => ({ slug: tenantId, planId: 'ai-test-plan', planRevision: 7,
  entitlementRevision: 9, lifecycleState: 'ACTIVE', moduleSet: [], ...overrides });
function plan(aiIncluded: boolean | undefined, overrides: Record<string, unknown> = {}) {
  // Synthetic schema data only: never a shipped/seeded plan or a price/entitlement issued to a customer.
  const cameraHours = { kind: 'capped', hours: 0, window: { unit: 'month', count: 1 } };
  return { planId: 'ai-test-plan', catalogueRevision: 7, displayName: 'AI plan unit fixture',
    ...(aiIncluded === undefined ? {} : { aiIncluded }), entitlements: { capabilities: [], cameraHours },
    commercialTerms: { billingCadence: 'none', amountMinor: 0, currency: 'INR', gstInvoicing: {
      treatment: 'not_applicable', rateBasisPoints: 0, invoicePolicyRef: 'fixture-only' } },
    renewalFailurePolicy: { resolution: 'captured_for_later_billing_lifecycle_lane', gracePeriodHours: 0,
      degradationWindowHours: 0, degradedEntitlements: { capabilities: [], cameraHours } }, ...overrides };
}
function fixture(plans: PlanCatalogue, initial: unknown = row()) {
  const state = { current: initial, failed: false, queryError: undefined as Error | undefined }, reads: { filter: unknown; projection: unknown; maxTimeMS?: number }[] = [];
  const model = { findOne: (filter: unknown, projection: unknown) => {
    const read = { filter, projection, maxTimeMS: undefined as number | undefined };
    reads.push(read);
    return { maxTimeMS: (milliseconds: number) => {
      read.maxTimeMS = milliseconds;
      return { lean: () => ({ exec: async () => {
        assert.equal(read.maxTimeMS, 3_000, 'native deadline must be set before executing the owner query');
        if (state.queryError) throw state.queryError;
        if (state.failed) throw new Error('fixture private owner connection detail');
        return structuredClone(state.current);
      } }) };
    } };
  } } as unknown as Model<TenantEntity>;
  return { state, reads, service: new MeasurementAIPlanService(model, plans) };
}
const catalogue = (...entries: ReturnType<typeof plan>[]) => planCatalogueSchema.parse(entries);

test('current explicit AI plan covers the tenant without Analytics/human module prerequisites or any grant write', async () => {
  const f = fixture(catalogue(plan(true))), before = JSON.stringify(f.state.current);
  const proof = await f.service.readCurrent({ tenantId });
  assert.deepEqual(proof, { version: 1, tenantId, planId: 'ai-test-plan', planRevision: 7, entitlementRevision: 9,
    status: 'eligible', reason: 'plan_includes_ai' });
  assert.equal(MeasurementAIPlanCurrentProofSchema.safeParse(proof).success, true);
  assert.equal(JSON.stringify(f.state.current), before);
  assert.deepEqual(f.reads, [{ filter: { slug: tenantId }, projection: {
    _id: 0, slug: 1, planId: 1, planRevision: 1, entitlementRevision: 1, lifecycleState: 1, measurementAIHold: 1, measurementPlanControl: 1 }, maxTimeMS: 3_000 }]);
});

test('explicit false stays excluded despite Analytics/IAM-style module membership', async () => {
  const f = fixture(catalogue(plan(false)), row({ moduleSet: ['analytics', 'site-topology'], capabilities: ['analytics'], externalIngest: true }));
  assert.equal((await f.service.readCurrent({ tenantId })).status, 'ineligible');
});

test('unknown human-module composition does not change an explicitly included current plan decision', async () => {
  const f = fixture(catalogue(plan(true)), row({ moduleSet: ['unrelated-unknown-module'] }));
  assert.equal((await f.service.readCurrent({ tenantId })).status, 'eligible');
});

test('missing AI field remains unavailable and the compatible old plan still parses', async () => {
  const f = fixture(catalogue(plan(undefined)));
  assert.equal((await f.service.readCurrent({ tenantId })).reason, 'ai_plan_unconfigured');
});

test('empty catalogue and an unknown current plan remain unavailable instead of choosing another plan', async () => {
  for (const plans of [catalogue(), catalogue(plan(true, { planId: 'other-test-plan' }))]) {
    const f = fixture(plans);
    assert.equal((await f.service.readCurrent({ tenantId })).reason, 'plan_unavailable');
  }
});

test('stale catalogue revision refuses the current tenant selection', async () => {
  const f = fixture(catalogue(plan(true, { catalogueRevision: 8 })));
  assert.equal((await f.service.readCurrent({ tenantId })).reason, 'plan_revision_mismatch');
});

test('a missing or wrong-tenant owner row emits no foreign plan metadata', async () => {
  for (const current of [null, row({ slug: 'foreign-tenant', planId: 'foreign-plan' })]) {
    const f = fixture(catalogue(plan(true)), current);
    assert.deepEqual(await f.service.readCurrent({ tenantId }), { version: 1, tenantId, planId: null,
      planRevision: null, entitlementRevision: null, status: 'unavailable', reason: 'tenant_unavailable' });
  }
});

for (const lifecycleState of TENANT_LIFECYCLE_STATES.filter((state) => state !== 'ACTIVE')) {
  test('an included plan at actual owner lifecycle ' + lifecycleState + ' is not an active-customer proof', async () => {
    const f = fixture(catalogue(plan(true)), row({ lifecycleState }));
    const proof = await f.service.readCurrent({ tenantId });
    assert.equal(proof.status, 'unavailable'); assert.equal(proof.reason, 'tenant_not_active');
  });
}

test('uninitialised, malformed and unsafe plan or entitlement revisions never become eligible', async () => {
  for (const field of ['planRevision', 'entitlementRevision']) for (const value of [...(field === 'planRevision' ? [0] : []), -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '9']) {
    const f = fixture(catalogue(plan(true)), row({ [field]: value }));
    assert.equal((await f.service.readCurrent({ tenantId })).reason, 'tenant_metadata_invalid');
  }
  for (const planId of ['', ' AI-test-plan', 'AI-test-plan', 'ai-test-plan ', 'x'.repeat(65)]) {
    const f = fixture(catalogue(plan(true)), row({ planId }));
    assert.equal((await f.service.readCurrent({ tenantId })).reason, 'tenant_metadata_invalid');
  }
});

test('read failures expose a bounded unavailable reason and no private connection detail', async () => {
  const f = fixture(catalogue(plan(true))); f.state.failed = true;
  const proof = await f.service.readCurrent({ tenantId });
  assert.equal(proof.reason, 'owner_unavailable'); assert.equal(proof.status, 'unavailable');
  assert.equal(JSON.stringify(proof).includes('private'), false);
});

test('each read uses the current tenant plan selection, without caching a former inclusion', async () => {
  const f = fixture(catalogue(plan(true), plan(false, { planId: 'excluded-test-plan' })));
  assert.equal((await f.service.readCurrent({ tenantId })).status, 'eligible');
  f.state.current = row({ planId: 'excluded-test-plan' });
  assert.equal((await f.service.readCurrent({ tenantId })).status, 'ineligible');
  assert.equal(f.reads.length, 2);
});

test('strict requests reject supplied proof/entitlement fields and noncanonical tenant aliases before I/O', async () => {
  const f = fixture(catalogue(plan(true)));
  for (const input of [null, tenantId, {}, { tenantId: tenantId.toUpperCase() }, { tenantId: tenantId + ' ' },
    { tenantId, measurementEntitled: true }, { tenantId, planId: 'ai-test-plan' }, { tenantId, proof: { status: 'eligible' } }]) {
    await assert.rejects(f.service.readCurrent(input), BadRequestException);
  }
  assert.equal(f.reads.length, 0);
});

test('native Mongo execution deadline errors stay unavailable without a cached or invented eligible decision', async () => {
  const f = fixture(catalogue(plan(true)));
  f.state.queryError = Object.assign(new Error('private owner operation exceeded time limit'), { code: 50 });
  const proof = await f.service.readCurrent({ tenantId });
  assert.deepEqual(proof, { version: 1, tenantId, planId: null, planRevision: null, entitlementRevision: null,
    status: 'unavailable', reason: 'owner_unavailable' });
  assert.equal(f.reads[0].maxTimeMS, 3_000);
  f.state.queryError = undefined;
  assert.equal((await f.service.readCurrent({ tenantId })).status, 'eligible');
  assert.equal(f.reads.length, 2);
  assert.ok(f.reads.every(read => read.maxTimeMS === 3_000));
});


test('a held, release-pending or malformed hold never produces eligible plan proof', async () => {
  const f=fixture(catalogue(plan(true)));
  assert.equal((await f.service.readCurrent({tenantId})).status,'eligible');
  for (const hold of [{state:'held',withdrawOperationId:'withdraw-1'},
    {state:'release_pending',withdrawOperationId:'withdraw-1',releaseOperationId:'release-1'}, {}, null]) {
    f.state.current=row({measurementAIHold:hold});
    const proof=await f.service.readCurrent({tenantId});
    assert.equal(proof.status,'unavailable'); assert.equal(proof.reason,'plan_unavailable');
  }
  f.state.current=row(); assert.equal((await f.service.readCurrent({tenantId})).status,'eligible');
});


test('release-only read binds the current release operation while public proof stays held',async()=>{
 const hold={state:'release_pending',withdrawOperationId:'withdraw-1',releaseOperationId:'release-1'};
 const control={desired:{fence:{state:'disabled',sourceOperationId:'withdraw-1',planGeneration:2}}};
 const binding={releaseOperationId:'release-1',withdrawOperationId:'withdraw-1',disabledGeneration:2};
 const f=fixture(catalogue(plan(true)),row({measurementAIHold:hold,measurementPlanControl:control}));
 assert.equal((await f.service.readCurrent({tenantId})).reason,'plan_unavailable');
 assert.equal((await f.service.readCurrentForRelease({tenantId},binding)).status,'eligible');
 for(const bad of [{...binding,releaseOperationId:'stale-release'},{...binding,withdrawOperationId:'withdraw-2'},{...binding,disabledGeneration:1}])
   assert.equal((await f.service.readCurrentForRelease({tenantId},bad)).reason,'plan_unavailable');
 f.state.current=row({measurementAIHold:{state:'held',withdrawOperationId:'withdraw-1'},measurementPlanControl:control});
 assert.equal((await f.service.readCurrent({tenantId})).reason,'plan_unavailable');
 assert.equal((await f.service.readCurrentForRelease({tenantId},binding)).status,'eligible');
 f.state.current=row({measurementAIHold:{state:'held',withdrawOperationId:'withdraw-2'},measurementPlanControl:control});
 assert.equal((await f.service.readCurrentForRelease({tenantId},binding)).reason,'plan_unavailable');
 f.state.current=row(); assert.equal((await f.service.readCurrentForRelease({tenantId},binding)).reason,'plan_unavailable');
});

test('counting tenant status is independent of tier and fails closed for lifecycle, hold and scope', async () => {
  const f = fixture(catalogue(plan(false)));
  assert.deepEqual(await f.service.readCountingTenant({ tenantId }), { version: 1, tenantId, status: 'active' });
  for (const invalid of [row({ lifecycleState: 'SUSPENDED' }), row({ measurementAIHold: {} }), row({ slug: 'foreign' }), null]) {
    f.state.current = invalid;
    assert.equal((await f.service.readCountingTenant({ tenantId })).status, 'denied');
  }
  f.state.failed = true;
  await assert.rejects(f.service.readCountingTenant({ tenantId }));
});

test('explicit entitlement genesis revision zero is valid for an existing plan', async () => {
  const f = fixture(catalogue(plan(true)), row({ entitlementRevision: 0 }));
  const proof = await f.service.readCurrent({ tenantId });
  assert.equal(proof.status, 'eligible');
  assert.equal(proof.entitlementRevision, 0);
});

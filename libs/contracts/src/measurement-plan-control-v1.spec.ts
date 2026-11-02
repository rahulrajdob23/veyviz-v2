import assert from 'node:assert/strict';
import test from 'node:test';
import { MeasurementWorkClaimSchema } from './ai-measurement-work-v1';
import { MeasurementPlanControlInstallSchema, MeasurementCommercialAuthoritySchema } from './measurement-plan-control-v1';

const control = () => ({ version: 1, authorityEventId: 'owner-event', payloadHash: 'a'.repeat(64), expectedGeneration: 0,
  fence: { tenantId: 'tenant-a', planGeneration: 1, state: 'enabled', sourceOperationId: 'owner-operation', actorId: 'admin',
    decision: { version: 1, tenantId: 'tenant-a', status: 'eligible', reason: 'plan_includes_ai', planId: 'premium', planRevision: 1, entitlementRevision: 2 } } });
test('commercial control binds the exact tenant decision and monotonic independent generation', () => {
  assert.equal(MeasurementPlanControlInstallSchema.parse(control()).fence.planGeneration, 1);
  const mutations: Array<(value: ReturnType<typeof control> & Record<string, unknown>) => void> = [
    x => { x.fence.decision.tenantId = 'tenant-b'; }, x => { x.fence.planGeneration = 2; },
    x => { x.expectedGeneration = Number.MAX_SAFE_INTEGER; }, x => { x.fence.actorId = ' '; }, x => { x.extra = true; },
  ];
  for (const mutate of mutations) {
    const bad = control(); mutate(bad); assert.equal(MeasurementPlanControlInstallSchema.safeParse(bad).success, false);
  }
});
test('unavailable plan metadata permits safe closure but never enables commercial work', () => {
  const value: any = control(); value.fence.decision = { version: 1, tenantId: 'tenant-a', status: 'unavailable', reason: 'owner_unavailable',
    planId: null, planRevision: null, entitlementRevision: null };
  assert.equal(MeasurementPlanControlInstallSchema.safeParse(value).success, false);
  value.fence.state = 'disabled'; assert.equal(MeasurementPlanControlInstallSchema.safeParse(value).success, true);
});
test('commercial stamps cannot be smuggled into unchanged public six-field source claims', () => {
  const stamp = { version: 1, planGeneration: 1, authorityEventId: 'owner-event', payloadHash: 'a'.repeat(64) };
  assert.equal(MeasurementCommercialAuthoritySchema.safeParse(stamp).success, true);
  const claim = { version: 1, assignmentId: 'assignment', workGeneration: 1, installationRef: 'installation', sessionEpoch: 1, sourceInstanceId: 'source' };
  assert.equal(MeasurementWorkClaimSchema.safeParse(claim).success, true);
  assert.equal(MeasurementWorkClaimSchema.safeParse({ ...claim, commercialAuthority: stamp }).success, false);
});

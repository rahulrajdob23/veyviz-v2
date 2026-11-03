import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MeasurementWorkLifecycleAuthorityV2Schema } from './measurement-work-lifecycle-v2';

const actor = { version: 2, actorId: 'operator', principalType: 'user',
  permissionId: 'topology.service_identity.configure', reason: 'controlled work change', allowedRegistryIds: ['camera'] };
const planDecision = { version: 1, tenantId: 'tenant-a', status: 'eligible', reason: 'plan_includes_ai',
  planId: 'premium', planRevision: 1, entitlementRevision: 2 };

test('active work needs affirmative current eligibility as well as the scoped human authority', () => {
  for (const action of ['grant', 'renew', 'takeover']) {
    assert.equal(MeasurementWorkLifecycleAuthorityV2Schema.safeParse({ ...actor, action, measurementEntitled: true, planDecision }).success, true);
    for (const measurementEntitled of [false, undefined])
      assert.equal(MeasurementWorkLifecycleAuthorityV2Schema.safeParse({ ...actor, action, measurementEntitled, planDecision }).success, false);
    assert.equal(MeasurementWorkLifecycleAuthorityV2Schema.safeParse({ ...actor, action, measurementEntitled: true }).success, false);
    assert.equal(MeasurementWorkLifecycleAuthorityV2Schema.safeParse({ ...actor, action, measurementEntitled: true,
      planDecision: { ...planDecision, status: 'ineligible', reason: 'plan_excludes_ai' } }).success, false);
  }
});

test('withdrawal uses scoped human authority without inventing an eligibility assertion', () => {
  for (const action of ['revoke', 'expire']) {
    const input = { ...actor, action };
    assert.equal(MeasurementWorkLifecycleAuthorityV2Schema.safeParse(input).success, true);
    assert.equal(MeasurementWorkLifecycleAuthorityV2Schema.safeParse({ ...input, measurementEntitled: true }).success, false);
    assert.equal(MeasurementWorkLifecycleAuthorityV2Schema.safeParse({ ...input, planDecision }).success, false);
    assert.equal(MeasurementWorkLifecycleAuthorityV2Schema.safeParse({ ...input, principalType: 'machine' }).success, false);
    assert.equal(MeasurementWorkLifecycleAuthorityV2Schema.safeParse({ ...input, permissionId: 'forensics.searches.execute' }).success, false);
  }
});

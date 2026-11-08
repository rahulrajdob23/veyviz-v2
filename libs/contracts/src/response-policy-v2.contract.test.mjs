import test from 'node:test';
import assert from 'node:assert/strict';
import { ResponseConditionNodeV2Schema, ResponsePolicySchema, ResponsePolicyV2Schema,ResponsePolicySupportedSchemasSchema } from '../dist/response-policy-v2.js';
import { ResponsePolicyV1Schema } from '../dist/response-policy-v1.js';

const unrestricted = () => ({ kind: 'unrestricted' });
const occurrence = selectorId => ({ kind: 'occurrence', selectorId });
test('advertises only explicit distinct configuration schema versions',()=>{
  assert.deepEqual(ResponsePolicySupportedSchemasSchema.parse(['responsePolicyV1','responsePolicyV2']),['responsePolicyV1','responsePolicyV2']);
  for(const value of [[],['responsePolicyV2','responsePolicyV2'],['other']])assert.equal(ResponsePolicySupportedSchemasSchema.safeParse(value).success,false);
});
const policy = root => ({
  schemaVersion: 'responsePolicyV2', tenantId: 'tenant', policyId: 'custom-policy', revision: 2,
  state: 'draft', effectiveFrom: 0, location: { kind: 'camera', id: 'camera', siteId: 'site', revision: 'location-1' },
  selectors: ['customer-a', 'customer-b'].map(id => ({ id, kind: 'alert_type', sourceId: id, sourceRevision: 'a'.repeat(64), domainClass: 'operational', registryIds: ['camera'] })),
  stages: [{ id: 'stage', severity: 'medium', requires: [], condition: { kind: 'expression', version: 2, root }, routeRefs: [] }],
  freshnessMs: 180000, maxGapMs: 2000, maxClockErrorMs: 1000, allowedLatenessMs: 180000,
  maxSources: 64, crossClassReasons: [], clear: 'manual', acknowledgement: 'stop_reminders', cooldownMs: 0,
  inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only',
});

test('keeps custom catalog identities and explicit unrestricted ordered and unordered conditions', () => {
  for (const kind of ['all', 'sequence']) {
    const value = policy({ kind, timing: unrestricted(), children: [occurrence('customer-a'), occurrence('customer-b')] });
    assert.deepEqual(ResponsePolicyV2Schema.parse(value), value);
    assert.deepEqual(ResponsePolicySchema.parse(value), value);
    assert.equal(ResponsePolicyV1Schema.safeParse(value).success, false);
  }
});
test('keeps state overlap, point combination, minimum delay and active duration distinct', () => {
  const roots = [
    { kind: 'overlapping_states', selectorIds: ['customer-a', 'customer-b'], timing: unrestricted() },
    { kind: 'sequence', timing: { kind: 'after_at_least', durationMs: 90_000_000 }, children: [occurrence('customer-a'), occurrence('customer-b')] },
    { kind: 'duration', selectorId: 'customer-a', timing: { kind: 'active_for', durationMs: 300_000 } },
    { kind: 'recurrences', selectorId: 'customer-a', minimum: 2, timing: unrestricted() },
  ];
  for (const root of roots) assert.deepEqual(ResponsePolicyV2Schema.parse(policy(root)).stages[0].condition.root, root);
});
test('represents absence without a deadline and finite absence as different saved states', () => {
  for (const timing of [unrestricted(), { kind: 'within', durationMs: 420000 }]) {
    const value = policy({ kind: 'absence', triggerSelectorId: 'customer-a', missingSelectorId: 'customer-b', timing });
    assert.deepEqual(ResponsePolicyV2Schema.parse(value), value);
  }
});
test('round-trips supported nested ANY and absence and rejects hidden legacy windows', () => {
  const value = policy({ kind: 'any', children: [
    { kind: 'absence', triggerSelectorId: 'customer-a', missingSelectorId: 'customer-b', timing: unrestricted() },
    { kind: 'all', timing: { kind: 'within', durationMs: 120000 }, children: [occurrence('customer-a'), occurrence('customer-b')] },
  ] });
  assert.deepEqual(ResponsePolicyV2Schema.parse(value), value);
  assert.equal(ResponsePolicyV2Schema.safeParse({ ...value, windowMs: 300000 }).success, false);
});
test('rejects unknown references, confused timing operators and duplicate state operands', () => {
  const roots = [
    occurrence('missing'),
    { kind: 'absence', triggerSelectorId: 'missing', missingSelectorId: 'customer-b', timing: unrestricted() },
    { kind: 'all', timing: { kind: 'after_at_least', durationMs: 1 }, children: [occurrence('customer-a'), occurrence('customer-b')] },
    { kind: 'duration', selectorId: 'customer-a', timing: { kind: 'within', durationMs: 1 } },
    { kind: 'overlapping_states', selectorIds: ['customer-a', 'customer-a'], timing: unrestricted() },
  ];
  for (const root of roots) assert.equal(ResponsePolicyV2Schema.safeParse(policy(root)).success, false);
  const missingRevision = policy(occurrence('customer-a'));
  delete missingRevision.selectors[0].sourceRevision;
  assert.equal(ResponsePolicyV2Schema.safeParse(missingRevision).success, false);
});
test('bounds hostile recursion and does not invent nested absence anchors', () => {
  const circular = { kind: 'all', children: [], timing: unrestricted() };
  circular.children = [occurrence('customer-a'), circular];
  assert.equal(ResponseConditionNodeV2Schema.safeParse(circular).success, false);
  let root = occurrence('customer-a');
  for (let i = 0; i < 5; i++) root = { kind: 'any', children: [root, occurrence('customer-b')] };
  assert.equal(ResponseConditionNodeV2Schema.safeParse(root).success, false);
  assert.equal(ResponseConditionNodeV2Schema.safeParse({ kind: 'absence', trigger: occurrence('customer-a'), missingSelectorId: 'customer-b', timing: unrestricted() }).success, false);
});

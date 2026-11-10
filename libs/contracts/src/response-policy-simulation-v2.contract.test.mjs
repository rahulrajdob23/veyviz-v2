import test from 'node:test';
import assert from 'node:assert/strict';
import { ResponsePolicySimulationV2Schema } from '../dist/response-policy-simulation-v2.js';
const sample = { id: 'one', selectorId: 'a', registryId: 'camera', onsetMs: 1, kind: 'point' };
const input = { version: 'responsePolicySimulationV2', samples: [sample], coverage: [], ordering: [] };
test('accepts only an explicit versioned simulation', () => {
  assert.equal(ResponsePolicySimulationV2Schema.safeParse(input).success, true);
  assert.equal(ResponsePolicySimulationV2Schema.safeParse({ ...input, version: 'other' }).success, false);
});
test('rejects owner identities and duplicate or dangling samples', () => {
  for (const value of [{ ...input, samples: [{ ...sample, sourceId: 'forged' }] }, { ...input, samples: [sample, sample] },
    { ...input, ordering: [{ beforeId: 'one', afterId: 'missing' }] }])
    assert.equal(ResponsePolicySimulationV2Schema.safeParse(value).success, false);
});
test('bounds simulated state and coverage intervals', () => {
  for (const value of [{ ...input, samples: [{ ...sample, stateThroughMs: 2 }] },
    { ...input, samples: [{ ...sample, kind: 'state', onsetMs: 3, stateThroughMs: 2 }] },
    { ...input, coverage: [{ selectorId: 'a', registryId: 'camera', lowerMs: 5, upperMs: 4 }] }])
    assert.equal(ResponsePolicySimulationV2Schema.safeParse(value).success, false);
});

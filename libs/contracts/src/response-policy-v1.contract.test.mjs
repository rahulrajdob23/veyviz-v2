import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { ResponsePolicyV1Schema } from '../dist/response-policy-v1.js';

const policy = () => ({
  schemaVersion: 'responsePolicyV1', tenantId: 'tenant', policyId: 'east-policy', revision: 1,
  state: 'draft', effectiveFrom: 0, location: { kind: 'camera', id: 'camera-a', siteId: 'site', revision: 'topology-1' },
  selectors: [{ id: 'crowd', kind: 'rule', sourceId: 'crowd-rule', domainClass: 'operational', registryIds: ['camera-a'], predicateIndex: 0 }],
  stages: [{ id: 'medium', severity: 'medium', requires: [], condition: { kind: 'duration', selectorId: 'crowd', minimumMs: 300000 }, routeRefs: [] }],
  windowMs: 600000, freshnessMs: 180000, maxGapMs: 2000, maxClockErrorMs: 1000, allowedLatenessMs: 180000,
  maxSources: 64, crossClassReasons: [], clear: 'manual', acknowledgement: 'stop_reminders', cooldownMs: 0,
  inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only',
});

test('round-trips the frozen policy DTO without requiring Buffer', () => {
  const value = policy();
  assert.deepEqual(ResponsePolicyV1Schema.parse(value), value);
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    `delete globalThis.Buffer; const { ResponsePolicyV1Schema } = await import(${JSON.stringify(new URL('../dist/response-policy-v1.js', import.meta.url).href)}); ResponsePolicyV1Schema.parse(JSON.parse(process.argv[1]));`, JSON.stringify(value)], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('rejects unknown properties and invalid selector/stage references', () => {
  for (const change of [
    value => ({ ...value, trusted: true }),
    value => ({ ...value, selectors: [...value.selectors, value.selectors[0]] }),
    value => ({ ...value, stages: [{ ...value.stages[0], requires: ['medium'] }] }),
    value => ({ ...value, stages: [{ ...value.stages[0], condition: { kind: 'occurrence', selectorId: 'missing' } }] }),
    value => ({ ...value, maxGapMs: value.freshnessMs + 1 }),
    value => ({ ...value, effectiveUntil: value.effectiveFrom }),
  ]) assert.equal(ResponsePolicyV1Schema.safeParse(change(policy())).success, false);
});

test('retains recurrence and ordered independent corroboration controls', () => {
  const value = policy();
  value.selectors.push({ ...value.selectors[0], id: 'exit', sourceId: 'exit-rule' });
  value.stages[0].condition = { kind: 'recurrences', selectorId: 'crowd', minimum: 4 };
  value.stages.push({ ...value.stages[0], id: 'high', severity: 'high', requires: ['medium'],
    condition: { kind: 'corroboration', selectorIds: ['crowd', 'exit'], ordered: true, independent: true, withinMs: 60000 } });
  assert.deepEqual(ResponsePolicyV1Schema.parse(value), value);
});

test('enforces the 64 KiB limit using UTF-8 bytes', () => {
  const value = policy();
  value.selectors = Array.from({ length: 8 }, (_, index) => ({ ...value.selectors[0], id: index ? `source-${index}` : 'crowd',
    registryIds: Array.from({ length: 24 }, (_, camera) => `${index}-${camera}-` + 'x'.repeat(190)) }));
  assert.equal(ResponsePolicyV1Schema.safeParse(value).success, true);
  for (const selector of value.selectors) selector.registryIds = selector.registryIds.map((_, index) => `${index}-` + '界'.repeat(190));
  assert.equal(JSON.stringify(value).length < 65536, true);
  assert.equal(ResponsePolicyV1Schema.safeParse(value).success, false);
});

test('accepts bounded versioned nested conditions and rejects invalid branches', () => {
  const value = policy();
  value.selectors = ['a', 'b', 'c', 'd'].map(id => ({ ...value.selectors[0], id, sourceId: id }));
  const occurrence = selectorId => ({ kind: 'occurrence', selectorId });
  const root = { kind: 'all', children: [
    { kind: 'any', children: [occurrence('a'), occurrence('b')] },
    { kind: 'any', children: [occurrence('c'), occurrence('d')] },
  ] };
  value.stages[0].condition = { kind: 'expression', version: 1, root };
  assert.deepEqual(ResponsePolicyV1Schema.parse(value), value);
  value.stages[0].condition = { kind: 'expression', version: 1, root: { kind: 'sequence', withinMs: 5000,
    children: [occurrence('a'), { kind: 'any', children: [occurrence('b'), occurrence('c')] }] } };
  assert.equal(ResponsePolicyV1Schema.safeParse(value).success, true);
  const baseline = structuredClone(value);
  const invalid = [
    v => { v.stages[0].condition.version = 2; },
    v => { v.stages[0].condition.root.children[0].selectorId = 'missing'; },
    v => { v.stages[0].condition.root.withinMs = v.windowMs + 1; },
    v => { v.stages[0].condition.root.children = [occurrence('a')]; },
    v => { v.stages[0].condition.root = { kind: 'any', children: [root, root] }; },
    v => { v.stages[0].condition.root = { kind: 'all', children: Array.from({ length: 8 }, () => ({ kind: 'all', children: Array.from({ length: 8 }, () => occurrence('a')) })) }; },
  ];
  for (const mutate of invalid) { const candidate = structuredClone(baseline); mutate(candidate); assert.equal(ResponsePolicyV1Schema.safeParse(candidate).success, false); }
  assert.equal(ResponsePolicyV1Schema.safeParse(baseline).success, true);
});

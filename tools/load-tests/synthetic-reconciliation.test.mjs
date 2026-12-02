import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { reconcileSynthetic } from './synthetic-reconciliation.mjs';

const fixture = () => JSON.parse(readFileSync(new URL('./synthetic-reconciliation.sample.json', import.meta.url)));

test('reconciles expected identities, exact replay and independent isolation boundaries', () => {
  const result = reconcileSynthetic(fixture());
  assert.equal(result.ok, true);
  assert.deepEqual(result.counts, {
    missing: 0, applied: 4, exactReplays: 1, missingReplays: 0, unexpectedReplays: 0,
    conflicts: 0, delayed: 0, rejected: 0, unexpected: 0,
  });
  assert.equal(result.isolation.length, 5);
  assert.equal(result.overloadPassed, true);
});

test('detects missing, delayed, rejected, conflicting and unexpected records separately', () => {
  const input = fixture();
  input.observed = [
    { ...input.observed[0], atMs: 1001 },
    { ...input.observed[1], digest: 'c'.repeat(64) },
    { ...input.observed[2], status: 'rejected' },
    { ...input.observed[0], id: 'synthetic-unexpected' },
  ];
  const result = reconcileSynthetic(input);
  assert.equal(result.ok, false);
  assert.deepEqual(result.counts, {
    missing: 3, applied: 1, exactReplays: 0, missingReplays: 1, unexpectedReplays: 0,
    conflicts: 1, delayed: 1, rejected: 1, unexpected: 1,
  });
});

test('distinguishes replay from duplicate application and does not depend on input order', () => {
  const input = fixture();
  input.observed.reverse();
  assert.equal(reconcileSynthetic(input).counts.exactReplays, 1);
  input.observed.find(row => row.status === 'replayed').status = 'applied';
  const result = reconcileSynthetic(input);
  assert.equal(result.counts.conflicts, 1);
  assert.equal(result.ok, false);
});

test('requires the independently expected replay count and a positive control for the denied target', () => {
  const input = fixture();
  input.observed = input.observed.filter(row => row.status !== 'replayed');
  const result = reconcileSynthetic(input);
  assert.equal(result.counts.missingReplays, 1);
  assert.equal(result.ok, false);
  const noControl = fixture();
  noControl.isolation[3].targetControl.result.status = 'denied';
  assert.equal(reconcileSynthetic(noControl).isolation[3].passed, false);
});

test('fails denied disclosure and overloaded customer interference', () => {
  const input = fixture();
  input.isolation.find(item => item.kind === 'wrong-customer').negative.result.disclosed = ['synthetic-observation-a'];
  input.overload.quietDuring = [];
  const result = reconcileSynthetic(input);
  assert.equal(result.ok, false);
  assert.equal(result.isolation.find(item => item.kind === 'wrong-customer').passed, false);
  assert.equal(result.overloadPassed, false);
});

test('rejects fixtures with extra private fields or unrelated boundary changes', () => {
  const extra = fixture();
  extra.expected[0].payload = 'not-allowed';
  assert.throws(() => reconcileSynthetic(extra), /Unexpected or missing field/);
  const boundary = fixture();
  boundary.isolation[0].negative.target.camera = 'synthetic-another-camera';
  assert.throws(() => reconcileSynthetic(boundary), /only its named boundary/);
  const nonsynthetic = fixture();
  nonsynthetic.expected[0].customer = 'customer-a';
  assert.throws(() => reconcileSynthetic(nonsynthetic), /synthetic customer/);
});

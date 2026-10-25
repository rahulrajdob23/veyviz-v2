'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TARGET, PUBLISHER, validatePlan, selectSetup, observations } = require('./rameez-dashboard-seed.cjs');
const plan = { version: 1, ...TARGET, seedId: 'dashboard-demo-test',
  from: '2026-10-25T06:00:00.000Z', to: '2026-10-25T06:30:00.000Z', points: 32 };
function fixture() {
  const pairs = [{ cameraId: 'entrance', boundaryId: 'door-1' }, { cameraId: 'gate', boundaryId: 'door-2' }];
  const snapshot = { authority: { ...TARGET, policy: { version: 1 }, boundarySets: [
    { id: 'site:Supermarket-UK', scope: { kind: 'site', id: TARGET.siteId }, assignments: pairs },
  ] }, approvals: [{ boundarySetId: 'site:Supermarket-UK', timePolicyVersion: 1,
    completeExteriorCoverage: true, nonOverlapping: true, openingBaseline: { value: 0, asOf: plan.from } }] };
  const config = { contractVersion: 2, assignments: pairs.map((pair, index) => ({ ...TARGET,
    canonicalCameraId: pair.cameraId, boundaryId: pair.boundaryId, publisherId: PUBLISHER,
    publisherGeneration: 'demo-1', sourceStream: 'tenant:rameez-supermarket:publisher:demo:analytics:footfall', itemKey: String(index) })) };
  return { snapshot, config };
}
test('live disabled/missing setup refuses seeding', () => {
  const snapshot = { authority: { ...TARGET, policy: { version: 1 }, boundarySets: [] }, approvals: [] };
  const setup = selectSetup(snapshot, null);
  assert.equal(setup.blockers.length, 3);
  assert.throws(() => observations(plan, setup));
});
test('tenant, site, real publisher and stale approval fail closed', () => {
  const { snapshot, config } = fixture();
  assert.throws(() => selectSetup({ ...snapshot, authority: { ...snapshot.authority, tenantId: 'foreign' } }, config));
  assert.throws(() => validatePlan({ ...plan, siteId: 'foreign' }));
  config.assignments[0].publisherId = 'real-ai-worker';
  assert.ok(selectSetup(snapshot, config).blockers.length);
  snapshot.approvals[0].timePolicyVersion = 2;
  assert.ok(selectSetup(snapshot, config).blockers.some(reason => reason.includes('administrator')));
});
test('fixed plan gives stable IDs, exact balances, contiguous progress and zero door heartbeats', () => {
  const { snapshot, config } = fixture(), setup = selectSetup(snapshot, config);
  const first = observations(plan, setup), replay = observations(plan, setup);
  assert.deepEqual(first, replay);
  assert.equal(first.rows.length, 64);
  assert.equal(new Set(first.rows.map(row => row.item.sourceEventId)).size, 64);
  let balance = 0;
  for (const source of config.assignments) {
    const rows = first.rows.filter(row => row.cameraId === source.canonicalCameraId);
    assert.equal(rows[0].item.progress.processedFrom, plan.from);
    assert.equal(rows.at(-1).item.progress.completeThrough, plan.to);
    rows.forEach((row, index) => {
      assert.equal(row.item.observationSequence, index + 1);
      assert.ok(row.timestamp >= Date.parse(row.item.progress.processedFrom));
      assert.ok(row.timestamp < Date.parse(row.item.progress.completeThrough));
      assert.equal(row.item.progress.processedFrom, plan.from);
      if (index) assert.equal(row.timestamp, Date.parse(rows[index - 1].item.progress.completeThrough));
      balance += row.item.in - row.item.out;
      assert.ok(balance >= 0);
      if (source.canonicalCameraId === 'gate') assert.equal(row.item.in + row.item.out, 0);
    });
  }
  assert.equal(first.expectedFinalValue, balance);
  assert.equal(balance, 16);
});
test('missing baseline coverage, malformed date, oversized range, unsafe count and point limits reject', () => {
  const { snapshot, config } = fixture(), setup = selectSetup(snapshot, config);
  assert.throws(() => observations({ ...plan, from: '2026-10-25T06:01:00.000Z' }, setup));
  for (const bad of [{ points: 2 }, { points: 121 }, { to: '2026-10-27T06:30:00.000Z' },
    { from: 'bad' }, { tenantId: 'foreign' }]) assert.throws(() => validatePlan({ ...plan, ...bad }));
  setup.approval.openingBaseline.value = Number.MAX_SAFE_INTEGER;
  assert.throws(() => observations(plan, setup));
});

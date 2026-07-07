import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRefreshHealth } from './health.mjs';

test('buildRefreshHealth reports missing state as unhealthy', () => {
  const result = buildRefreshHealth(null, { nowMs: Date.UTC(2026, 3, 9) });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'state-missing');
  assert.deepEqual(result.pendingTargets, []);
});

test('buildRefreshHealth stays healthy for recent pending refreshes', () => {
  const now = Date.UTC(2026, 3, 9, 12, 0, 30);
  const requestedAt = new Date(now - 15_000).toISOString();
  const result = buildRefreshHealth(
    {
      aclPending: true,
      requestedAt,
      generation: 4,
      appliedGeneration: 3,
    },
    { nowMs: now, maxPendingMs: 60_000 },
  );

  assert.equal(result.ok, true);
  assert.equal(result.reason, '');
  assert.deepEqual(result.pendingTargets, ['acl']);
  assert.equal(result.pendingAgeMs, 15_000);
  assert.equal(result.lagGenerations, 1);
});

test('buildRefreshHealth reports stale pending refreshes as unhealthy', () => {
  const now = Date.UTC(2026, 3, 9, 12, 5, 0);
  const requestedAt = new Date(now - 90_000).toISOString();
  const result = buildRefreshHealth(
    {
      aclPending: true,
      transcoderPending: true,
      requestedAt,
      generation: 7,
      appliedGeneration: 5,
    },
    { nowMs: now, maxPendingMs: 60_000 },
  );

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'pending-refresh-stale');
  assert.deepEqual(result.pendingTargets, ['acl', 'transcoder']);
  assert.equal(result.pendingAgeMs, 90_000);
});

test('buildRefreshHealth reports last failure as unhealthy', () => {
  const result = buildRefreshHealth({
    requestedAt: new Date(Date.UTC(2026, 3, 9, 12, 10, 0)).toISOString(),
    generation: 8,
    appliedGeneration: 8,
    lastFailureReason: 'mqtt restart failed',
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'last-failure');
  assert.equal(result.lastFailureReason, 'mqtt restart failed');
});

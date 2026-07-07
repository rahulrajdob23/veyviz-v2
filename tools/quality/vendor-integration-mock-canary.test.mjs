import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runMockCanary } from './vendor-integration-mock-canary.mjs';

test('vendor integration mock canary proves signed tenant-scoped watchlist and topology webhook shape', () => {
  const result = runMockCanary();

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.equal(result.failed.length, 0);
  assert.ok(result.checks.some((check) => check.name === 'watchlist request accepted'));
  assert.ok(result.checks.some((check) => check.name === 'topology request accepted'));
  assert.ok(result.checks.some((check) => check.name === 'watchlist tenant header'));
  assert.ok(result.checks.some((check) => check.name === 'topology tenant header'));
  assert.ok(result.checks.some((check) => check.name === 'watchlist signature verified'));
  assert.ok(result.checks.some((check) => check.name === 'topology signature verified'));
});

test('vendor integration mock canary fails when expected tenant changes without matching payloads', () => {
  const result = runMockCanary({ tenantId: 'wrong-tenant' });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'watchlist tenant header'));
  assert.ok(result.failed.some((check) => check.name === 'topology body tenant'));
});

test('vendor integration mock canary fails closed for out-of-allowlist webhook destinations', () => {
  const result = runMockCanary({
    watchlistWebhookUrl: 'https://not-approved.example.test/api/watchlist/webhook',
  });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'watchlist request accepted'));
  assert.ok(result.failed.some((check) => /not in the configured allowlist/iu.test(check.detail)));
});

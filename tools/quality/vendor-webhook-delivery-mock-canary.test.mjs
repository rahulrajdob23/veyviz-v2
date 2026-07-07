import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runWebhookDeliveryMockCanary } from './vendor-webhook-delivery-mock-canary.mjs';

test('webhook delivery mock canary proves receiver-side watchlist and topology verification', async () => {
  const result = await runWebhookDeliveryMockCanary();

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.equal(result.failed.length, 0);
  assert.ok(result.checks.some((check) => check.name === 'watchlist delivery accepted'));
  assert.ok(result.checks.some((check) => check.name === 'topology delivery accepted'));
  assert.ok(result.checks.some((check) => check.name === 'watchlist receiver signature verified'));
  assert.ok(result.checks.some((check) => check.name === 'topology receiver tenant matched'));
  assert.ok(result.checks.some((check) => check.name === 'receiver secret not leaked'));
});

test('webhook delivery mock canary fails when receiver expects a different tenant', async () => {
  const result = await runWebhookDeliveryMockCanary({ receiverTenantId: 'wrong-tenant' });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'watchlist receiver tenant matched'));
  assert.ok(result.failed.some((check) => check.name === 'topology receiver tenant matched'));
});

test('webhook delivery mock canary fails closed when the receiver rejects signatures', async () => {
  const result = await runWebhookDeliveryMockCanary({
    receiverSigningSecret: 'wrong-receiver-secret',
  });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'watchlist receiver signature verified'));
  assert.ok(result.failed.some((check) => check.name === 'topology receiver signature verified'));
});

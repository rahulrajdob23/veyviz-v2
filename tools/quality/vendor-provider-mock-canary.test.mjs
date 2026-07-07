import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runProviderMockCanary } from './vendor-provider-mock-canary.mjs';

test('vendor provider mock canary proves alert email, alert WhatsApp, and report email envelopes', () => {
  const result = runProviderMockCanary();

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.equal(result.failed.length, 0);
  assert.ok(result.checks.some((check) => check.name === 'alert email tenant'));
  assert.ok(result.checks.some((check) => check.name === 'alert whatsapp recipient normalized'));
  assert.ok(result.checks.some((check) => check.name === 'report email tenant'));
  assert.ok(result.checks.some((check) => check.name === 'provider secrets not leaked'));
});

test('vendor provider mock canary fails when a tenantless alert delivery envelope is built', () => {
  const result = runProviderMockCanary({ alertTenantId: '' });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'alert email tenant'));
  assert.ok(result.failed.some((check) => check.name === 'alert whatsapp tenant'));
});

test('vendor provider mock canary fails when report recipients rely on fallback delivery', () => {
  const result = runProviderMockCanary({ reportRecipients: undefined });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'report email explicit recipients'));
});

test('vendor provider mock canary fails when invalid WhatsApp recipients are accepted', () => {
  const result = runProviderMockCanary({
    whatsappRecipients: ['+919999999999', 'not-a-phone-number'],
    acceptInvalidWhatsappRecipients: true,
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.failed.some((check) => check.name === 'alert whatsapp invalid recipients skipped'),
  );
});

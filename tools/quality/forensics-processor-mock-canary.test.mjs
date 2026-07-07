import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runForensicsProcessorMockCanary } from './forensics-processor-mock-canary.mjs';

test('forensics processor mock canary proves outbound processor and callback contracts', () => {
  const result = runForensicsProcessorMockCanary();

  assert.equal(result.ok, true, JSON.stringify(result.failed));
  assert.equal(result.failed.length, 0);
  assert.ok(result.checks.some((check) => check.name === 'processor request tenant header'));
  assert.ok(result.checks.some((check) => check.name === 'processor request callback URL'));
  assert.ok(
    result.checks.some((check) => check.name === 'callback receiver client principal guard'),
  );
  assert.ok(result.checks.some((check) => check.name === 'processor bearer token not leaked'));
});

test('forensics processor mock canary fails when processor URL is outside allowlist', () => {
  const result = runForensicsProcessorMockCanary({
    processorBaseUrl: 'https://evil.example.com/api',
  });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'processor base URL allowlisted'));
});

test('forensics processor mock canary fails when callback URL is not on ingest edge', () => {
  const result = runForensicsProcessorMockCanary({
    callbackBaseUrl: 'https://app.veyviz.com',
  });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'processor request callback URL'));
});

test('forensics processor mock canary fails when tenant context is missing', () => {
  const result = runForensicsProcessorMockCanary({ tenantId: '' });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'processor request tenant header'));
  assert.ok(result.failed.some((check) => check.name === 'processor request body tenant'));
});

test('forensics processor mock canary fails when callback client id is a placeholder', () => {
  const result = runForensicsProcessorMockCanary({
    callbackClientId: 'pending-forensics-processor',
  });

  assert.equal(result.ok, false);
  assert.ok(result.failed.some((check) => check.name === 'callback client id concrete'));
});

import test from 'node:test';
import assert from 'node:assert/strict';

import { runMobileV1SchemaFoundationCheck } from './mobile-v1-schema-foundation-check.mjs';

test('mobile v1 schema foundation gate passes', () => {
  const result = runMobileV1SchemaFoundationCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 60);
});

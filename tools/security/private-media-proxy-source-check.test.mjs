import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPrivateMediaProxySource } from './private-media-proxy-source-check.mjs';

test('human UI source does not expose direct GCS signed read URLs for alert or recording media', () => {
  const result = checkPrivateMediaProxySource();
  assert.deepEqual(result.violations, []);
});

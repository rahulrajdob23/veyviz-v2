import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { parseApiGatewayCommandPayload } = require('../dist/api-gateway-commands.js');

test('REPORT-WEBGPU-001 additive template command retains bound prepare/commit', () => {
  const base = { tenantId: 'tenant-a', internalToken: 'fixture-token', idempotencyKey: 'browser-report-001',
    windowMs: 60_000, site: 'site-a', timezone: 'UTC', locale: 'en' };
  for (const browserSummary of [{ phase: 'prepare' }, { phase: 'commit', reportRunId: 'prepared-run', factIds: ['C-001', 'C-002'] }]) {
    assert.deepEqual(parseApiGatewayCommandPayload('reports.template_data', { ...base, browserSummary }).browserSummary, browserSummary);
  }
  for (const browserSummary of [
    { phase: 'commit', factIds: ['C-001', 'C-002'] },
    { phase: 'commit', reportRunId: 'prepared-run', factIds: ['C-001', 'C-002'], text: 'Invented summary' },
    { phase: 'prepare', metrics: { count: 99 } },
  ]) assert.throws(() => parseApiGatewayCommandPayload('reports.template_data', { ...base, browserSummary }));
  assert.throws(() => parseApiGatewayCommandPayload('reports.template_data', { ...base, idempotencyKey: undefined, browserSummary: { phase: 'prepare' } }));
});

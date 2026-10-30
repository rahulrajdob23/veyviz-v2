import assert from 'node:assert/strict';
import test from 'node:test';
import { reportBrowserSummaryRequestSchema } from '../dist/report-browser-summary.js';

const receipt = { reportRunId: 'RPT-tenant-20261030', factIds: ['C-001'], modelId: 'lfm3',
  processedFactIds: ['C-001', 'C-002'], snapshotHash: 'a'.repeat(64) };

test('browser summary accepts preparation and complete commit/compare receipts', () => {
  assert.deepEqual(reportBrowserSummaryRequestSchema.parse({ phase: 'prepare' }), { phase: 'prepare' });
  for (const phase of ['commit', 'compare']) {
    const input = { phase, ...receipt };
    assert.deepEqual(reportBrowserSummaryRequestSchema.parse(input), input);
    assert.equal(reportBrowserSummaryRequestSchema.safeParse({ ...input, modelId: 'qwen3.5-2b' }).success, true);
  }
});

test('receipt-free commit remains structurally readable for legacy snapshots', () => {
  const input = { phase: 'commit', reportRunId: receipt.reportRunId, factIds: [] };
  assert.deepEqual(reportBrowserSummaryRequestSchema.parse(input), input);
});

for (const field of ['modelId', 'processedFactIds', 'snapshotHash']) {
  test(`comparison exports require ${field}`, () => {
    const input = { phase: 'compare', ...receipt };
    delete input[field];
    assert.equal(reportBrowserSummaryRequestSchema.safeParse(input).success, false);
  });
}

for (const [name, override] of [
  ['unknown model', { modelId: 'unapproved-model' }],
  ['uppercase hash', { snapshotHash: 'A'.repeat(64) }],
  ['short hash', { snapshotHash: 'a'.repeat(63) }],
  ['empty processing receipt', { processedFactIds: [] }],
  ['duplicate processing receipt', { processedFactIds: ['C-001', 'C-001'] }],
  ['oversized processing receipt', { processedFactIds: Array.from({ length: 2049 }, (_, index) => `C-${index}`) }],
  ['empty selection', { factIds: [] }],
  ['duplicate selection', { factIds: ['C-001', 'C-001'] }],
  ['oversized selection', { factIds: Array.from({ length: 17 }, (_, index) => `C-${index}`) }],
  ['oversized identifier', { factIds: ['x'.repeat(129)] }],
  ['invalid report identity', { reportRunId: '../another-report' }],
  ['client prose', { summary: 'Arbitrary prose' }],
  ['forged tenant', { tenantId: 'forged-tenant' }],
  ['unknown phase', { phase: 'publish' }],
]) {
  test(`comparison rejects ${name}`, () => {
    assert.equal(reportBrowserSummaryRequestSchema.safeParse({ phase: 'compare', ...receipt, ...override }).success, false);
  });
}

test('commit rejects duplicate processing evidence and unknown fields', () => {
  assert.equal(reportBrowserSummaryRequestSchema.safeParse({ phase: 'commit', ...receipt,
    processedFactIds: ['C-001', 'C-001'] }).success, false);
  assert.equal(reportBrowserSummaryRequestSchema.safeParse({ phase: 'commit', ...receipt, text: 'Client prose' }).success, false);
  assert.equal(reportBrowserSummaryRequestSchema.safeParse({ phase: 'prepare', reportRunId: receipt.reportRunId }).success, false);
});

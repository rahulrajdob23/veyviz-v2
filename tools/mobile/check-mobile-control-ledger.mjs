import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const registryPath = path.join(root, 'apps/mobile/src/stitch/screenRegistry.ts');
const ledgerPath = path.join(root, 'docs/mobile-v1/mobile-control-ledger.json');
const registry = fs.readFileSync(registryPath, 'utf8');
const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));

const registryIds = [...registry.matchAll(/^\s*'([^']+)': screen\(/gm)].map((match) => match[1]);
const ledgerIds = ledger.screens.map((row) => row.screenId);
assert.equal(registryIds.length, 47, 'the repository registry must retain all 47 design screens');
assert.equal(new Set(ledgerIds).size, ledgerIds.length, 'ledger screen ids must be unique');
assert.deepEqual(
  [...ledgerIds].sort(),
  [...registryIds].sort(),
  'ledger must cover every registry screen exactly once',
);

const statuses = new Set(['implemented', 'partial', 'missing']);
const verdicts = new Set(['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN']);
for (const row of ledger.screens) {
  assert.ok(statuses.has(row.implementationStatus), `invalid status for ${row.screenId}`);
  assert.ok(verdicts.has(row.consolidatedVerdict), `invalid verdict for ${row.screenId}`);
  for (const verdict of Object.values(row.reviewerVerdicts)) {
    assert.ok(verdicts.has(verdict), `invalid reviewer verdict for ${row.screenId}`);
  }
  assert.ok(Array.isArray(row.blockingGaps), `blockingGaps missing for ${row.screenId}`);
}
const mandatoryRows = ledger.screens.filter(
  (row) =>
    row.consolidatedVerdict !== 'PASS' ||
    Object.values(row.reviewerVerdicts).some((verdict) => verdict !== 'PASS'),
);
assert.equal(
  ledger.releaseVerdictCeiling,
  mandatoryRows.length ? 'NOT_READY' : 'READY_EXCEPT_EXEMPT_GATES',
  'release ceiling must fail closed while any screen or reviewer is unproven',
);
console.log(`mobile control ledger valid: ${ledgerIds.length} repository screens covered`);

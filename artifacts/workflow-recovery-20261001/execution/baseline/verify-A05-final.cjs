const fs = require('node:fs');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const dir = 'artifacts/workflow-recovery-20261001/execution/analytics/';
const load = file => JSON.parse(fs.readFileSync(file));
const raw = reference => fs.readFileSync(dir + reference, 'utf8');
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const handoff = load(dir + 'A05-native-tail-handoff.json');
const main = load(dir + handoff.main.path), cold = load(dir + handoff.cold.path);
const prior = load(dir + handoff.original.receipt);
const report = { status: 'running', checks: [], scope: 'Local native correction and immutable source ledger; no invented public range/deletion route or Redis delivery proof' };
function check(name, fn) { fn(); report.checks.push({ name, passed: true }); }
try {
  check('literal_retained_supported_correction_and_new_native_tail', () => {
    assert.equal(prior.checks.length, 11);
    assert.ok(prior.checks.every(check => check.passed));
    assert.equal(main.completed, true);
    assert.equal(main.checks.length, 9);
    assert.ok(main.checks.every(check => check.pass));
    assert.deepEqual(main.frozenTotals, { acceptedEvents: 2, entryCrossings: 10, exitCrossings: 2 });
    assert.equal(main.cleanup.connectionsClosed, true);
    assert.equal(main.cleanup.noListenersOrChildren, true);
  });
  check('independent_cold_and_original_graph_exact', () => {
    assert.equal(cold.completed, true);
    assert.equal(cold.checks.length, 5);
    assert.ok(cold.checks.every(check => check.pass));
    assert.equal(raw(main.originalBeforeRaw), raw(main.originalAfterRaw));
    assert.equal(raw(cold.originalBeforeRaw), raw(cold.originalAfterRaw));
    assert.equal(raw(main.originalAfterRaw), raw(cold.originalAfterRaw));
    assert.equal(raw(main.afterRaw), raw(cold.cloneBeforeRaw));
    assert.equal(raw(cold.cloneBeforeRaw), raw(cold.cloneAfterRaw));
    assert.equal(cold.cleanup.connectionsClosed, true);
    assert.match(main.dbName, /^workflow_a05_clone_[a-f0-9]{32}$/);
    assert.notEqual(main.dbName, main.originalDbName);
  });
  check('exact_receipt_and_current_loaded_source_custody', () => {
    assert.equal(sha(dir + handoff.main.path), handoff.main.SHA);
    assert.equal(sha(dir + handoff.cold.path), handoff.cold.SHA);
    assert.equal(cold.mainSHA, handoff.main.SHA);
    assert.equal(sha(dir + handoff.original.receipt), handoff.original.receiptSHA);
    assert.deepEqual(main.sourceBefore, main.sourceAfter);
    for (const [file, digest] of Object.entries(cold.currentPins)) assert.equal(sha(file), digest, file);
    assert.equal(Object.keys(cold.currentPins).length, 13);
  });
  report.status = 'pass';
} catch (error) { report.status = 'fail'; report.error = { message: error.message, stack: error.stack }; process.exitCode = 1; }
report.main = handoff.main; report.cold = handoff.cold; report.original = handoff.original;
fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/A05-final-independent-verification.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify({ status: report.status, checks: report.checks, error: report.error?.message }));

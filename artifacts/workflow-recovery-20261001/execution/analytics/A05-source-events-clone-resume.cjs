'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const base = require('./A05-source-events-clone-tail.cjs');
const root = path.resolve(__dirname, '../../../..');
const { ExactCrossingBridgeAdapter } = require(path.join(root, 'services/analytics/dist/operator-first/exact-crossing-bridge-adapter.js'));
const failedPath = path.join(__dirname, 'A05-source-events-clone-tail-2026-10-03T19-29-50.319Z-f55a28f5-b09c-4999-ad4b-bf1c6e5431e0.json');
const failed = JSON.parse(fs.readFileSync(failedPath));
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const config = failed.config;
const messages = { newer: '1-0', late: '2-0' };
const fields = event => ['publisher_id', config.assignments[0].publisherId, 'publisher_generation', '1',
  'source_stream', config.assignments[0].sourceStream, 'source_message_id', event.sourceEventId === failed.inputs.newer.sourceEventId ? messages.newer : messages.late];
function admission() {
  const parser = Object.create(ExactCrossingBridgeAdapter.prototype); parser.config = config;
  assert.equal(parser.stamps(fields(failed.inputs.newer)).source_message_id, messages.newer);
  assert.equal(parser.stamps(fields(failed.inputs.late)).source_message_id, messages.late);
  assert.throws(() => parser.stamps(fields(failed.inputs.newer).slice(0, -1).concat(failed.inputs.newer.sourceEventId)), error => error.code === 'invalid_stamps');
  assert.equal(failed.completed, false); assert.equal(failed.checks.length, 4);
  assert.equal(failed.failure.code, 'invalid_stamps'); assert(/^workflow_a05_clone_[a-f0-9]{32}$/.test(failed.dbName));
  return { nativeStampsChecks: 3, oldFailureRetained: true, sourceMessageIds: messages,
    qualification: 'Controlled synthetic adapter inputs in native required Redis-ID format; no Redis delivery or acknowledgement claim.',
    source: base.pins(), helperSHA: sha(fs.readFileSync(__filename)), failedReceiptSHA: sha(fs.readFileSync(failedPath)),
    database: failed.dbName, networkStarted: false };
}
async function main() {
  const proof = admission();
  const prefix = path.join(__dirname, `A05-source-events-clone-resume-${new Date().toISOString().replace(/:/g, '-')}-${crypto.randomUUID()}`);
  const receipt = { schemaVersion: 1, completed: false, stage: 'retained-clone-admission', checks: [],
    failedReceipt: path.basename(failedPath), failedReceiptSHA: proof.failedReceiptSHA, admission: proof,
    dbName: failed.dbName, originalDbName: failed.originalDbName, tenantId: failed.tenantId,
    config, inputs: failed.inputs, range: failed.range, sourceBefore: proof.source,
    helperSHA: proof.helperSHA, sourceMessageIds: messages,
    qualifications: ['Resumes only unexecuted event steps in the exact retained isolated clone; no fixture or owner-index replay.',
      'Original shared database read-only; clone/native-bridge/frozen-ledger layer only.',
      'Retained PASS11 supplies original genuine Gateway/IAM and supported verified-empty correction proof.',
      'Unsupported event correction/deletion refused by actual native immutable owner contract; no invented deletion endpoint.',
      'Collecting finite fixture only, no fabricated publisher fence/drain or complete coverage.'] };
  let connection, original;
  const save = () => fs.writeFileSync(`${prefix}.json`, JSON.stringify(receipt, null, 2));
  const check = async (name, action) => { receipt.stage = name; save(); const result = await action();
    receipt.checks.push({ name, pass: true, result }); save(); console.log(JSON.stringify({ check: name, pass: true })); };
  try {
    base.setCloneDatabase(failed.dbName); connection = await base.connect(); original = await base.connectOriginalReadonly();
    const originalBefore = await base.snapshot(original);
    const expectedOriginal = fs.readFileSync(path.join(__dirname, failed.originalBeforeRaw), 'utf8');
    const expectedClone = fs.readFileSync(path.join(__dirname, failed.beforeRaw), 'utf8');
    await check('same-retained-clone-empty-ledger-and-original-raw-custody', async () => {
      assert.equal(base.raw(originalBefore), expectedOriginal);
      const clone = await base.snapshot(connection); assert.deepEqual(clone.operator_first_exact_crossings, []);
      const remaining = { ...clone }; delete remaining.operator_first_exact_crossings;
      assert.equal(base.raw(remaining), expectedClone);
      receipt.originalBeforeSHA = sha(expectedOriginal);
      fs.writeFileSync(`${prefix}-original-before.ejson`, expectedOriginal);
      receipt.originalBeforeRaw = `${path.basename(prefix)}-original-before.ejson`;
      fs.writeFileSync(`${prefix}-before.ejson`, base.raw(clone)); receipt.beforeRaw = `${path.basename(prefix)}-before.ejson`;
      receipt.beforeSHA = sha(base.raw(clone));
      return { cloneOwnedInputsUnchanged: true, sourceEventRows: 0, originalWholeSHA: receipt.originalBeforeSHA };
    });
    let ledger = base.ExactCrossingLedger.fromConnection(connection, failed.dbName, base.limits);
    let bridge = await ExactCrossingBridgeAdapter.initialize(config, connection);
    const owner = config.assignments[0];
    const access = { tenantId: failed.tenantId, publisherId: owner.publisherId, activeProducerGeneration: '1',
      allowedContractVersions: [1], cameraId: failed.cameraId, boundaryId: failed.boundaryId };
    const append = async event => { await bridge.acceptFootfallItems(fields(event),
      { tenantId: failed.tenantId, canonicalCameraId: failed.cameraId, siteId: failed.siteId },
      [{ line_entrance_id: failed.boundaryId, sourceEventId: event.sourceEventId, in: event.entryDelta, out: event.exitDelta }], Date.parse(event.observedAt));
      const accepted = await ledger.readReceipt(access, event); assert(accepted); return accepted; };
    const rows = () => connection.db.collection('operator_first_exact_crossings').find({}, { promoteLongs: false, promoteValues: false }).sort({ _id: 1 }).toArray();
    await check('native-newer-event-accepted-once', async () => { receipt.newerReceipt = await append(failed.inputs.newer); return receipt.newerReceipt; });
    await check('native-late-arrival-observed-at-frozen-range-totals', async () => {
      receipt.lateReceipt = await append(failed.inputs.late);
      const current = await rows(); assert.equal(current.length, 2);
      const a = current.find(row => row.sourceEventId === failed.inputs.newer.sourceEventId), b = current.find(row => row.sourceEventId === failed.inputs.late.sourceEventId);
      assert(b.acceptedAt >= a.acceptedAt && b.observedAt < a.observedAt);
      receipt.frozenTotals = await ledger.totals(base.readerAccess, base.range);
      assert.deepEqual(receipt.frozenTotals, { acceptedEvents: 2, entryCrossings: 10, exitCrossings: 2 });
      return { totals: receipt.frozenTotals, newerAcceptedAt: a.acceptedAt, lateAcceptedAt: b.acceptedAt };
    });
    const acceptedRaw = base.raw(await rows()); receipt.acceptedRowsSHA = sha(acceptedRaw);
    await check('native-duplicate-exact-replay-without-data-change', async () => {
      assert.deepEqual(await append(failed.inputs.late), receipt.lateReceipt); assert.equal(base.raw(await rows()), acceptedRaw);
      return { rows: 2, SHA: receipt.acceptedRowsSHA };
    });
    await check('native-corrected-source-event-content-conflict-no-write', async () => {
      let refusal; try { await append({ ...failed.inputs.late, entryDelta: 4 }); } catch (e) { refusal = { name: e.name, code: e.code, message: e.message }; }
      assert.equal(refusal?.code, 'content_conflict'); assert.equal(base.raw(await rows()), acceptedRaw); return refusal;
    });
    await check('native-deletion-shaped-operation-invalid-input-no-write', async () => {
      let refusal; try { await ledger.accept(access, { ...failed.inputs.late, eventFamily: 'deletion' }); } catch (e) { refusal = { name: e.name, code: e.code, message: e.message }; }
      assert.equal(refusal?.code, 'invalid_input'); assert.equal(base.raw(await rows()), acceptedRaw); return refusal;
    });
    await connection.close(); connection = await base.connect();
    ledger = base.ExactCrossingLedger.fromConnection(connection, failed.dbName, base.limits);
    bridge = await ExactCrossingBridgeAdapter.initialize(config, connection);
    await check('recreated-native-owner-frozen-range-and-receipts-exact', async () => {
      assert.deepEqual(await ledger.totals(base.readerAccess, base.range), receipt.frozenTotals);
      assert.deepEqual(await ledger.readReceipt(access, failed.inputs.newer), receipt.newerReceipt);
      assert.deepEqual(await ledger.readReceipt(access, failed.inputs.late), receipt.lateReceipt);
      assert.equal(base.raw(await rows()), acceptedRaw); return { totals: receipt.frozenTotals, SHA: receipt.acceptedRowsSHA };
    });
    const after = await base.snapshot(connection); fs.writeFileSync(`${prefix}-after.ejson`, base.raw(after));
    receipt.afterRaw = `${path.basename(prefix)}-after.ejson`; receipt.afterSHA = sha(base.raw(after));
    await check('whole-isolated-clone-only-two-declared-event-additions', async () => {
      const remaining = { ...after }; delete remaining.operator_first_exact_crossings;
      assert.equal(base.raw(remaining), expectedClone); assert.equal(after.operator_first_exact_crossings.length, 2);
      assert(after.operator_first_exact_crossings.every(row => row.tenantId === failed.tenantId)); return { additions: 2 };
    });
    await check('whole-original-shared-database-readonly-byte-exact', async () => {
      const afterOriginal = base.raw(await base.snapshot(original)); assert.equal(afterOriginal, expectedOriginal);
      fs.writeFileSync(`${prefix}-original-after.ejson`, afterOriginal);
      receipt.originalAfterRaw = `${path.basename(prefix)}-original-after.ejson`; receipt.originalAfterSHA = sha(afterOriginal);
      return { SHA: receipt.originalAfterSHA, originalRowsChanged: 0 };
    });
    receipt.sourceAfter = base.pins(); assert.deepEqual(receipt.sourceAfter, receipt.sourceBefore);
    assert.equal(sha(fs.readFileSync(__filename)), receipt.helperSHA);
    receipt.completed = true; receipt.stage = 'complete';
  } catch (error) { receipt.failure = { name: error.name, code: error.code, message: String(error.message).slice(0, 240) }; process.exitCode = 1; }
  finally { await connection?.close(); await original?.close(); receipt.cleanup = { connectionsClosed: true, noListenersOrChildren: true };
    save(); console.log(JSON.stringify({ completed: receipt.completed, checks: receipt.checks.length, stage: receipt.stage, failure: receipt.failure, receipt: `${prefix}.json` })); }
}
if (require.main === module) {
  if (process.argv.includes('--admit')) { const proof = admission(); fs.writeFileSync(path.join(__dirname, 'A05-resume-native-stamps-admission.json'), JSON.stringify(proof, null, 2));
    console.log(JSON.stringify({ nativeStampsChecks: proof.nativeStampsChecks, passed: true, networkStarted: false, database: proof.database })); }
  else main();
}

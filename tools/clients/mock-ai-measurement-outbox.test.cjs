'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, rmdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { openMeasurementOutbox, deliverMeasurement } = require('./mock-ai-measurement-outbox.cjs');
const { crossingBinding, reserveCrossing, deliverCrossing } = require('./mock-ai-crossing.cjs');

test('recovers exact bytes across process termination and retains uncertain or conflicting batches', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'veyviz-mock-ai-'));
  const path = join(dir, 'test.sqlite');
  const instance = 'test-sender';
  let outbox;
  try {
    const child = spawnSync(process.execPath, ['-e', `
      const {openMeasurementOutbox} = require(process.argv[1]);
      const outbox = openMeasurementOutbox(process.argv[2], process.argv[3]);
      const payload = outbox.reserve(sequence => ({version:1,items:[
        {frame:{eventId:'first',sequence}},{frame:{eventId:'second',sequence:sequence+1}}
      ]}));
      require('node:fs').writeSync(1, payload);
      process.exit(86);
    `, require.resolve('./mock-ai-measurement-outbox.cjs'), path, instance], { encoding: 'utf8' });
    assert.equal(child.status, 86, child.stderr || child.error?.message);
    outbox = openMeasurementOutbox(path, instance);
    assert.equal(outbox.pending(), child.stdout);
    assert.throws(() => outbox.reserve(() => assert.fail()), /PENDING_MEASUREMENT_REQUIRES_RESUME/);
    const firstSequence = JSON.parse(child.stdout).items[0].frame.sequence;
    const replay = (first, second) => async (_, endpoint, bytes) => {
      assert.equal(endpoint, 'topology/measurement-frames/v2/batch');
      assert.ok(Buffer.isBuffer(bytes));
      assert.equal(bytes.toString(), child.stdout);
      return { data: { results: [first, second].map(([disposition, result], index) => ({
        eventId: ['first', 'second'][index], outcome: { disposition, receipt: { result } },
      })) } };
    };
    await assert.rejects(deliverMeasurement(async () => { throw new Error('response_lost'); }, outbox.pending(), { retry: true }), /response_lost/);
    const duplicate = ['duplicate-committed', 'duplicate'];
    await assert.rejects(deliverMeasurement(replay(duplicate, ['conflict', 'conflict']), outbox.pending(), { retry: true }), /MEASUREMENT_RESUME_REQUIRED/);
    assert.equal(outbox.pending(), child.stdout);
    assert.deepEqual(await deliverMeasurement(replay(duplicate, ['committed', 'accepted']), outbox.pending(), { retry: true }), {
      eventIds: ['first', 'second'], committed: 1, duplicates: 1, duplicateReplay: 0,
    });
    outbox.complete(child.stdout);
    assert.equal(outbox.pending(), null);
    const next = outbox.reserve(sequence => ({ items: [{ frame: { sequence } }] }));
    assert.ok(JSON.parse(next).items[0].frame.sequence > firstSequence + 1);
    outbox.complete(child.stdout);
    assert.equal(outbox.pending(), next);
  } finally {
    outbox?.close();
    for (const file of [path, `${path}-journal`]) rmSync(file, { force: true });
    rmdirSync(dir);
  }
});

test('crossing resume uses its dedicated path and demands exact published binding and receipt', async () => {
  const projection = { tenantId: 'tenant', registryId: 'camera', calibrationVersion: 4, projectionSeq: 9,
    bindings: [{ measurementBindingId: 'binding', geometryId: 'line', bindingRevisionId: 'binding-4', bindingHash: 'hash',
      enabled: true, measurementKind: 'line_crossing', objectClass: 'person' }],
    geometryRevisionIdByMeasurementBindingId: { binding: 'line-4' },
    geometries: [{ geometryId: 'line', geometryRevisionId: 'line-4', geometryType: 'line' }], rules: [] };
  const binding = crossingBinding(projection, 'binding');
  const outbox = openMeasurementOutbox(':memory:', 'sender');
  try {
    const payload = reserveCrossing(outbox, projection, binding, 'boundary', 1, 0, 'publisher');
    const stored = JSON.parse(payload).items[0];
    const body = JSON.parse(stored);
    const send = async (_, path, bytes) => {
      assert.equal(path, 'topology/crossing-observations/v1');
      assert.equal(bytes.toString(), stored);
      return { data: { ...body, contractVersion: 'analytics.crossing-observation.receipt.v1', status: 'accepted',
        completeThrough: body.progress.completeThrough } };
    };
    await assert.rejects(deliverCrossing(send, payload, { ...projection, projectionSeq: 10 }, 'publisher'), /PENDING_CROSSING_SCOPE_CHANGED/);
    await assert.rejects(deliverCrossing(send, payload, projection, 'different-publisher'), /PENDING_CROSSING_SCOPE_CHANGED/);
    await assert.rejects(deliverCrossing(async () => ({ data: { sourceEventId: 'other' } }), payload, projection, 'publisher'), /CROSSING_ACCEPTANCE_UNCONFIRMED/);
    assert.equal((await deliverCrossing(send, payload, projection, 'publisher')).eventId, body.sourceEventId);
  } finally { outbox.close(); }
});

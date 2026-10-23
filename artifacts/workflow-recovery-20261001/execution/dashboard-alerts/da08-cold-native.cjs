'use strict';
require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const mongoose = require('mongoose');

const [dbName, tenantId, baselinePath, workflowReceiptPath, outPath] = process.argv.slice(2);
const root = path.resolve(__dirname, '../../../..');
const sha = value => createHash('sha256').update(value).digest('hex');
const plain = value => JSON.parse(JSON.stringify(value));
let stage = 'preflight';

async function main() {
  assert(dbName && tenantId && baselinePath && workflowReceiptPath && outPath, 'usage: node da08-cold-native.cjs <dbName> <tenantId> <baseline.json> <workflow-receipt.json> <out.json>');
  const baseline = JSON.parse(fs.readFileSync(path.resolve(baselinePath), 'utf8'));
  const receipt = JSON.parse(fs.readFileSync(path.resolve(workflowReceiptPath), 'utf8'));
  stage = 'workflow-receipt';
  assert.equal(receipt.completed, true, 'connected workflow must have completed before independent cold read');
  assert.equal(receipt.recordingAuthorityRead?.getById?.cameraId, 'navigation-registry');
  const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 5000, autoIndex: false, autoCreate: false, maxPoolSize: 2 }).asPromise();
  let result;
  try {
    stage = 'exact-whole-fixture';
    const after = plain({
      alerts: await connection.collection('alerts').find({ tenantId }).sort({ id: 1 }).toArray(),
      incidents: await connection.collection('alert_incidents').find({ tenantId }).sort({ id: 1 }).toArray(),
      recordings: await connection.collection('recordings').find({ tenantId }).sort({ id: 1 }).toArray(),
    });
    assert.deepEqual(after, baseline, 'independent cold Mongo read matches exact corrected pre-browser whole-fixture baseline');
    const recording = after.recordings.find(row => row.id === receipt.recordingAuthorityRead?.getById?.recordingId);
    assert(recording, 'same owned recording remains present');
    assert.equal(recording.identityVersion, 1); assert.equal(recording.cameraId, 'navigation-registry');
    assert.equal(recording.meta?.inputClipSha256, receipt.recordingAuthorityRead.getById.inputClipSha256);
    stage = 'source-dist-custody';
    const pins = receipt.pins.filter(pin => ['services/recordings/src/services/recordings.service.ts', 'services/recordings/src/models/recording.model.ts', 'services/alerts/src/models/alert.model.ts', 'services/alerts/src/models/alert-incident.model.ts'].includes(pin.source.replaceAll('\\', '/')));
    assert(pins.some(pin => pin.source.endsWith('recordings.service.ts')), 'recordings owner source pin retained');
    for (const pin of pins) {
      assert.equal(sha(fs.readFileSync(path.join(root, pin.source))), pin.sourceSha, `source custody: ${pin.source}`);
      assert.equal(sha(fs.readFileSync(path.join(root, pin.dist))), pin.distSha, `dist custody: ${pin.dist}`);
    }
    process.env.GCS_PROJECT_ID = 'da08-local'; process.env.GCS_RECORDINGS_BUCKET = 'da08-local-media';
    const recordingServicePin = pins.find(pin => pin.source.endsWith('recordings.service.ts'));
    const recordingModelPin = pins.find(pin => pin.source.endsWith('recording.model.ts'));
    const { RecordingSchema } = require(path.join(root, recordingModelPin.dist));
    const { StorageService } = require(path.join(root, 'services/recordings/dist/services/storage.service.js'));
    const { RecordingsMediaOwnerService } = require(path.join(root, 'services/recordings/dist/services/media-owner.service.js'));
    const { RecordingsService } = require(path.join(root, recordingServicePin.dist));
    const recordingModel = connection.model('da08_independent_cold_recordings', RecordingSchema);
    const storage = new StorageService();
    const nativeOwner = new RecordingsService(recordingModel, undefined, storage, new RecordingsMediaOwnerService(storage));
    const query = receipt.recordingAuthorityRead.list.query;
    stage = 'native-list-owner-read';
    const list = await nativeOwner.list({ page: 1, limit: 50, ...query }, tenantId);
    const apiIds = receipt.browserTail.observed.recordingResponses.find(response => response.status === 200)?.ids ?? [];
    const nativeIds = list.data.map(row => row.id);
    stage = 'browser-native-list-identity';
    assert.deepEqual(nativeIds, apiIds, 'independent cold native list IDs match the actual browser response');
    stage = 'returned-row-scope';
    const listRows = list.data.map(row => {
      const raw = after.recordings.find(item => item.id === row.id);
      assert(raw, `returned recording exists in raw cold snapshot: ${row.id}`);
      assert.equal(row.cameraId, query.cameraResourceId);
      assert.equal(raw.cameraId, query.cameraResourceId); assert.equal(raw.siteId, query.siteId);
      assert(raw.tEnd >= query.from, `returned row overlaps requested from bound: ${row.id}`);
      assert(raw.tStart <= query.to, `returned row overlaps requested to bound: ${row.id}`);
      assert.equal(row.tStart, raw.tStart); assert.equal(row.tEnd, raw.tEnd);
      return { id: row.id, cameraId: row.cameraId, siteId: raw.siteId, tStart: row.tStart, tEnd: row.tEnd, hasMedia: row.hasMedia };
    });
    const baselineText = JSON.stringify(baseline), afterText = JSON.stringify(after);
    stage = 'write-cold-receipt';
    result = { completed: true, independentProcess: true, dbName, tenantId, counts: { alerts: after.alerts.length, incidents: after.incidents.length, recordings: after.recordings.length }, baselineSha256: sha(baselineText), afterSha256: sha(afterText), exactEqual: true, listScope: { query, browserResponseIds: apiIds, nativeOwnerReturnedIds: nativeIds, returnedRows: listRows }, recordingId: recording.id, cameraId: recording.cameraId, siteId: recording.siteId, start: recording.tStart, end: recording.tEnd, identityVersion: recording.identityVersion, inputClipSha256: recording.meta.inputClipSha256, verifiedSourceAndDistPins: pins.map(pin => ({ source: pin.source, sourceSha: pin.sourceSha, distSha: pin.distSha })), listenerState: 'mongoose connection closed after read' };
  } finally { await connection.close(); }
  fs.writeFileSync(path.resolve(outPath), JSON.stringify(result, null, 2), { flag: 'wx' });
  process.stdout.write(JSON.stringify({ completed: result.completed, exactEqual: result.exactEqual, counts: result.counts, receipt: path.basename(path.resolve(outPath)) }) + '\n');
}
main().catch(error => { process.stderr.write(JSON.stringify({ completed: false, stage: error.stage ?? 'uncaptured', name: error?.name, code: error?.code, firstLine: String(error?.message ?? error).split(/\r?\n/, 1)[0], stack: String(error?.stack ?? '').split(/\r?\n/).slice(0, 5) }) + '\n'); process.exitCode = 1; });

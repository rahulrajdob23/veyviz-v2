'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const out = __dirname, expected = JSON.parse(fs.readFileSync(path.join(out, 'qualification.json'), 'utf8'));
const receiptName = process.argv[2] ?? 'export-receipt.json';
if (!/^export-receipt[a-zA-Z0-9-]*\.json$/.test(receiptName)) throw new Error('Owned receipt filename required');
const initialRss = process.memoryUsage().rss;
const {MongoClient} = require('mongodb');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const proof = {startedAt: new Date().toISOString(), status: 'not_connected', familyAccepted: [], queries: [],
  dataWrites: 0, serviceStarts: 0, reportGeneration: 0, maxClientRssDeltaBytes: 0, maxProcessRssBytes: 0, maxHeapUsedBytes: 0};
let client;
function gate() {
  const memory = process.memoryUsage(), free = os.freemem();
  proof.maxClientRssDeltaBytes = Math.max(proof.maxClientRssDeltaBytes, memory.rss - initialRss);
  proof.maxProcessRssBytes = Math.max(proof.maxProcessRssBytes, memory.rss);
  proof.maxHeapUsedBytes = Math.max(proof.maxHeapUsedBytes, memory.heapUsed);
  proof.minimumFreeBytes = Math.min(proof.minimumFreeBytes ?? free, free);
  if (free < 2300 * 1048576 || memory.rss - initialRss > 50 * 1048576 || memory.heapUsed > 128 * 1048576)
    throw Object.assign(new Error('Read-only memory gate refused'), {safeCode: 'memory_gate'});
}
(async () => {
  try {
    gate();
    // Same existing native local URI used by retained W06; no credentials in URI or output.
    client = new MongoClient('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', {
      directConnection: true, maxPoolSize: 1, minPoolSize: 0, maxConnecting: 1, retryReads: false,
      serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000, socketTimeoutMS: 5000,
      appName: 'reports-pdf-readonly-20261007',
    });
    proof.clientCreated = true; proof.connectionAttempted = true;
    await client.connect(); proof.status = 'connected'; gate();
    const db = client.db(expected.byteStore.database);
    const objectFilter = {bucket: expected.metadata.bucket, objectKey: expected.metadata.objectKey};
    proof.queries.push({collection: 'w06_owned_media_objects', filter: objectFilter, limit: 1});
    const object = await db.collection('w06_owned_media_objects').findOne(objectFilter, {
      projection: {_id: 0, bucket: 1, objectKey: 1, generation: 1, bytes: 1}, maxTimeMS: 3000,
    });
    gate();
    const runFilter = {tenantId: 'f06-8c48a3cf', reportRunId: expected.artifactId};
    proof.queries.push({collection: 'reportRuns', filter: runFilter, limit: 1});
    const run = await db.collection('reportRuns').findOne(runFilter, {
      projection: {_id: 0, tenantId: 1, reportRunId: 1, snapshot: 1, artifact: 1, scope: 1, frozenAt: 1}, maxTimeMS: 3000,
    });
    gate();
    if (!object || !run) throw Object.assign(new Error('Exact retained object or run absent'), {safeCode: 'exact_record_absent'});
    const bytes = Buffer.isBuffer(object.bytes) ? object.bytes : Buffer.from(object.bytes.value());
    const snapshot = JSON.stringify(run.snapshot);
    proof.pdf = {bytes: bytes.length, sha256: sha(bytes), generation: String(object.generation)};
    proof.snapshot = {bytes: Buffer.byteLength(snapshot), sha256: sha(snapshot)};
    if (bytes.length !== 4837 || proof.pdf.sha256 !== expected.metadata.sha256 ||
      proof.snapshot.sha256 !== expected.snapshotSHA256 || run.artifact.sha256 !== proof.pdf.sha256)
      throw Object.assign(new Error('Native byte/snapshot custody mismatch'), {safeCode: 'custody_mismatch'});
    if (bytes.length + proof.snapshot.bytes > 50 * 1048576)
      throw Object.assign(new Error('Export payload exceeds read budget'), {safeCode: 'payload_budget'});
    if (/(Bearer\s+[A-Za-z0-9_-]{12,}|X-Goog-Signature=|[?&](?:token|signature|sig|access_token)=|eyJ[A-Za-z0-9_-]{20,}\.)/i.test(snapshot))
      throw Object.assign(new Error('Sensitive snapshot requires private export'), {safeCode: 'sensitive_snapshot'});
    gate();
    fs.writeFileSync(path.join(out, 'retained-W06.pdf'), bytes, {flag: 'wx'});
    fs.writeFileSync(path.join(out, 'frozen-snapshot.json'), snapshot, {flag: 'wx'});
    fs.writeFileSync(path.join(out, 'owner-metadata.json'), JSON.stringify({tenantId: run.tenantId,
      reportRunId: run.reportRunId, frozenAt: run.frozenAt, scope: run.scope, artifact: run.artifact}, null, 2), {flag: 'wx'});
    proof.status = 'exported_verified'; proof.pdf.output = 'retained-W06.pdf'; proof.snapshot.output = 'frozen-snapshot.json';
  } catch (error) {proof.status = 'stopped'; proof.failure = error.safeCode ?? 'exact_read_failed'; process.exitCode = 1;
  } finally {
    if (client) await client.close();
    proof.clientClosed = true; proof.completedAt = new Date().toISOString();
    proof.memoryBudget = {clientIncrementalRssMiB: 50, heapUsedMiB: 128, freeFloorMiB: 2300,
      meaning: 'client incremental RSS measured from process before Mongo SDK import; total RSS separately retained'};
    proof.clientCreated ??= false; proof.connectionAttempted ??= false;
    fs.writeFileSync(path.join(out, receiptName), JSON.stringify(proof, null, 2) + '\n', {flag: 'wx'});
    console.log(JSON.stringify({status: proof.status, failure: proof.failure, clientClosed: proof.clientClosed,
      pdf: proof.pdf, snapshot: proof.snapshot, clientDeltaMiB: Math.ceil(proof.maxClientRssDeltaBytes / 1048576),
      processRssMiB: Math.ceil(proof.maxProcessRssBytes / 1048576), heapUsedMiB: Math.ceil(proof.maxHeapUsedBytes / 1048576),
      minimumFreeMiB: Math.floor(proof.minimumFreeBytes / 1048576), familyAccepted: []}));
  }
})();

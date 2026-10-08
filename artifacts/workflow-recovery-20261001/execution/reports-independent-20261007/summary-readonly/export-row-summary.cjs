'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
assert.equal(process.argv[2], '--root-local-heavy-exclusive-lease-20261008', 'Current ROOT exclusive local-heavy lease required');
const out = __dirname, initialRss = process.memoryUsage().rss;
const expected = JSON.parse(fs.readFileSync(path.join(out, '../pdf-readonly/qualification.json'), 'utf8'));
const filter = {tenantId: 'f06-8c48a3cf', reportRunId: expected.artifactId};
const projection = {_id: 0, tenantId: 1, reportRunId: 1, summary: 1, 'artifact.sha256': 1, 'snapshot.summaryValidation': 1};
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const proof = {startedAt: new Date().toISOString(), status: 'not_connected', queries: [],
  dataWrites: 0, serviceStarts: 0, chromiumLaunches: 0, authActions: 0, deliveries: 0, familyAccepted: [],
  maxClientRssDeltaBytes: 0, maxProcessRssBytes: 0, maxHeapUsedBytes: 0,
  clientCreated: false, connectionAttempted: false, clientClosed: false};
let client;
function fail(safeCode) {throw Object.assign(new Error(safeCode), {safeCode});}
function gate() {
  const memory = process.memoryUsage(), free = os.freemem();
  proof.maxClientRssDeltaBytes = Math.max(proof.maxClientRssDeltaBytes, memory.rss - initialRss);
  proof.maxProcessRssBytes = Math.max(proof.maxProcessRssBytes, memory.rss);
  proof.maxHeapUsedBytes = Math.max(proof.maxHeapUsedBytes, memory.heapUsed);
  proof.minimumFreeBytes = Math.min(proof.minimumFreeBytes ?? free, free);
  if (free < 3072 * 1048576 || memory.rss - initialRss > 50 * 1048576 || memory.heapUsed > 128 * 1048576)
    fail('memory_gate');
}
(async () => {
  try {
    gate();
    const {MongoClient} = require('mongodb');
    gate();
    client = new MongoClient('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', {
      directConnection: true, maxPoolSize: 1, minPoolSize: 0, maxConnecting: 1, retryReads: false,
      serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000, socketTimeoutMS: 5000,
      appName: 'reports-row-summary-readonly-20261008',
    });
    proof.clientCreated = true; proof.connectionAttempted = true;
    await client.connect(); gate();
    proof.queries.push({database: expected.byteStore.database, collection: 'reportRuns', filter, projection, limit: 1, maxTimeMS: 3000});
    const row = await client.db(expected.byteStore.database).collection('reportRuns').findOne(filter, {projection, maxTimeMS: 3000});
    gate();
    if (!row || row.tenantId !== filter.tenantId || row.reportRunId !== filter.reportRunId || row.artifact?.sha256 !== expected.metadata.sha256)
      fail('exact_row_or_artifact_custody_mismatch');
    proof.owner = {tenantId: row.tenantId, reportRunId: row.reportRunId,
      artifactSHA256: row.artifact.sha256, summaryValidation: row.snapshot?.summaryValidation};
    proof.summaryFieldPresent = Object.hasOwn(row, 'summary');
    if (proof.summaryFieldPresent) {
      if (typeof row.summary !== 'string') fail('stored_summary_not_string');
      const bytes = Buffer.from(row.summary, 'utf8');
      if (bytes.length > 2 * 1048576) fail('summary_payload_budget');
      if (/(Bearer\s+[A-Za-z0-9_-]{12,}|X-Goog-Signature=|[?&](?:token|signature|sig|access_token)=|eyJ[A-Za-z0-9_-]{20,}\.)/i.test(row.summary))
        fail('sensitive_summary_requires_private_export');
      gate();
      fs.writeFileSync(path.join(out, 'retained-row-summary.txt'), bytes, {flag: 'wx'});
      proof.summary = {output: 'retained-row-summary.txt', encoding: 'utf8', bytes: bytes.length, sha256: sha(bytes)};
      proof.status = 'exported_exact_saved_summary';
    } else proof.status = 'exact_saved_summary_field_absent';
  } catch (error) {proof.status = 'stopped'; proof.failure = error.safeCode ?? 'exact_summary_read_failed'; process.exitCode = 1;
  } finally {
    try {if (client) await client.close(); proof.clientClosed = true;
    } catch {proof.clientClosed = false; proof.failure = 'native_client_close_failed'; process.exitCode = 1;}
    proof.completedAt = new Date().toISOString();
    proof.memoryBudget = {clientIncrementalRssMiB: 50, heapUsedMiB: 128, summaryPayloadMiB: 2, freeFloorMiB: 3072};
    fs.writeFileSync(path.join(out, 'summary-export-receipt.json'), JSON.stringify(proof, null, 2) + '\n', {flag: 'wx'});
    console.log(JSON.stringify({status: proof.status, failure: proof.failure, clientClosed: proof.clientClosed,
      queryCount: proof.queries.length, summaryFieldPresent: proof.summaryFieldPresent, summary: proof.summary,
      minimumFreeMiB: Math.floor(proof.minimumFreeBytes / 1048576), familyAccepted: []}));
  }
})();

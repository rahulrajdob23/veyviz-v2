'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto'), { Pool } = require('pg'), { createConnection } = require('mongoose');
const root = path.resolve(__dirname, '../../../..'), input = path.resolve(process.argv[2] ?? '');
assert.equal(path.dirname(input), __dirname); assert(path.basename(input).startsWith('AI06-AI07-isolated-worker-native-'));
const prior = JSON.parse(fs.readFileSync(input, 'utf8'));
assert.equal(prior.status, 'passed'); assert(prior.closedAt && prior.cleanupErrors.length === 0);
assert(/^wake_[0-9a-f]{32}$/.test(prior.database));
const hash = value => createHash('sha256').update(value).digest('hex');
const allowed = {
  clients: ['device_identity_service_clients', 'client_id'],
  deviceCertificates: ['device_identity_device_certificates', 'serial'],
  workerCertificates: ['device_identity_service_client_certificates', 'serial'],
  configuration: ['forensics_ai_execution_configurations', 'service_client_id,revision'],
  assignmentAudit: ['device_identity_ai_assignment_audit', 'client_id,association_version'],
};
const receipt = { capturedAt: new Date().toISOString(), priorReceipt: path.basename(input), priorSha256: hash(fs.readFileSync(input)),
  runId: prior.runId, tenantId: prior.tenantId, database: prior.database, checks: [], limits: ['Read-only fresh process, raw native whole-row digests only; no Applied inference/application claim.'] };
(async () => {
  let mongo, pg;
  try {
    for (const [source, pair] of Object.entries(prior.sourceDistAfter)) {
      assert.equal(hash(fs.readFileSync(path.join(root, source))), pair.sourceSha256, source);
      assert.equal(hash(fs.readFileSync(path.join(root, pair.dist))), pair.distSha256, pair.dist);
    }
    receipt.checks.push({ name: 'Every prior native source/dist fingerprint unchanged', passed: true, pairs: Object.keys(prior.sourceDistAfter).length });
    mongo = await createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: prior.database, serverSelectionTimeoutMS: 5000 }).asPromise();
    for (const [key, expected] of Object.entries(prior.finalColdExpected.mongo)) {
      assert(/^[a-zA-Z0-9_.-]+$/.test(expected.collection));
      const rows = await mongo.db.collection(expected.collection).find({ tenantId: prior.tenantId }).sort({ _id: 1 }).toArray();
      assert.equal(rows.length, expected.count); assert.equal(hash(JSON.stringify(rows)), expected.sha256);
      receipt.checks.push({ name: `Whole native Mongo ${key} unchanged`, passed: true, count: rows.length, sha256: expected.sha256 });
    }
    pg = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', database: prior.database,
      connectionTimeoutMillis: 5000, statement_timeout: 5000, options: '-c default_transaction_read_only=on' });
    for (const [key, expected] of Object.entries(prior.finalColdExpected.postgres)) {
      assert.deepEqual([expected.table, expected.order], allowed[key]);
      const rows = (await pg.query(`select * from ${expected.table} where tenant_id=$1 order by ${expected.order}`, [prior.tenantId])).rows;
      assert.equal(rows.length, expected.count); assert.equal(hash(JSON.stringify(rows)), expected.sha256);
      receipt.checks.push({ name: `Whole native PG ${key} unchanged`, passed: true, count: rows.length, sha256: expected.sha256 });
    }
    assert.equal(prior.finalColdExpected.mongo.events.count, 4);
    assert.equal(prior.finalColdExpected.postgres.assignmentAudit.count, 2);
    assert.equal(prior.finalColdExpected.postgres.configuration.count, 1);
    assert.equal(prior.finalColdExpected.postgres.workerCertificates.count, 2);
    assert.equal(prior.finalColdExpected.postgres.deviceCertificates.count, 1);
    receipt.status = 'passed';
  } catch (error) { receipt.status = 'failed'; receipt.error = { name: error.name, code: error.code, message: String(error.message).slice(0, 240) }; process.exitCode = 1; }
  finally {
    await pg?.end(); await mongo?.close(); receipt.closedAt = new Date().toISOString();
    const output = path.join(__dirname, `AI06-AI07-isolated-worker-independent-cold-${receipt.capturedAt.replaceAll(':', '-')}-${prior.runId}.json`);
    fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n'); console.log(JSON.stringify({ output, status: receipt.status, checks: receipt.checks.length, error: receipt.error }));
  }
})();

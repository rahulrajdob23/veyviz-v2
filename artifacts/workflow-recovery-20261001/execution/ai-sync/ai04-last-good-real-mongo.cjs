'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const { createConnection } = require('mongoose');
const { fs, path, product, hashes, deadline, safeError, randomUUID } = require('./runtime.cjs');
const { AiSyncReportEntity, AiSyncReportSchema } = product('topology', 'models/ai-sync-report.model.js');
const { TopologySyncEventEntity, TopologySyncEventSchema } = product('topology', 'models/topology-sync-event.model.js');
const { AiSyncReportService } = product('topology', 'services/ai-sync-report.service.js');
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const database = `workflow_ai04_${randomUUID().replaceAll('-', '')}`;
const receipt = { capturedAt: new Date().toISOString(), database, status: 'pending', checks: [], proofLimits: ['Actual compiled report owner and real Mongo persistence/cold read; cursors are controlled store fixtures.', 'No external worker implementation/application or HTTPS admission claim.', 'Latest report is mutable; this does not establish historical rejection audit.'] };
const output = path.join(__dirname, 'ai04-last-good-real-mongo.json');
let connection;
async function coldRead() {
  const cold = await deadline(createConnection(uri, { dbName: database, serverSelectionTimeoutMS: 8000 }).asPromise(), 'cold_connect');
  try { return await cold.model(AiSyncReportEntity.name, AiSyncReportSchema).findOne({ tenantId: 'tenant-ai04', serviceClientId: 'worker-ai04' }).lean(); } finally { await cold.close(); }
}
(async () => {
  try {
    process.env.INTERNAL_SERVICE_TOKEN = `owned-${randomUUID()}`; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    connection = await deadline(createConnection(uri, { dbName: database, serverSelectionTimeoutMS: 8000 }).asPromise(), 'mongo_connect');
    const reports = connection.model(AiSyncReportEntity.name, AiSyncReportSchema);
    const events = connection.model(TopologySyncEventEntity.name, TopologySyncEventSchema);
    await Promise.all([reports.init(), events.init()]);
    // Controlled retained cursor history, not a claimed owner publication workflow.
    await events.create([1, 2, 3].map((seq) => ({ tenantId: 'tenant-ai04', seq, eventId: randomUUID(), type: 'topology.cameraCalibration.upsert', entityType: 'cameraCalibration', entityId: 'camera-ai04', occurredAt: new Date(), schemaVersion: 1, entityVersion: seq })));
    const owner = new AiSyncReportService(reports, events);
    const base = { tenantId: 'tenant-ai04', connectorAgentId: 'connector-ai04', serviceClientId: 'worker-ai04', associationVersion: 1, family: 'topology' };
    const call = (report) => owner.record({ tenantId: base.tenantId, serviceClientId: base.serviceClientId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, reportType: 'applied', report });
    const good = { ...base, revision: 'revision_good', cursor: '1', status: 'applied' };
    assert.deepEqual(await call(good), { accepted: true, idempotent: false });
    const first = await coldRead(); assert.equal(first.appliedRevision, good.revision);
    assert.deepEqual(await call(good), { accepted: true, idempotent: true });
    const rejected = { ...base, revision: 'revision_bad', cursor: '2', status: 'rejected', reason: 'fixture_invalid_revision' };
    assert.deepEqual(await call(rejected), { accepted: true, idempotent: false });
    const second = await coldRead();
    assert.equal(second.report.status, 'rejected'); assert.equal(second.report.reason, rejected.reason); assert.equal(second.report.cursor, '2'); assert.equal(second.orderingValue, 2);
    const retained = second.appliedRevision === good.revision;
    receipt.observed = { initialAppliedRevision: first.appliedRevision, latestReceivedCursor: second.report.cursor, latestStatus: second.report.status, latestReason: second.report.reason, expectedLastGoodAppliedRevision: good.revision, actualAppliedRevisionAfterRejection: second.appliedRevision };
    receipt.checks.push({ name: 'received rejection advances cursor and remains diagnosable on cold read', passed: true }, { name: 'rejected revision retains last good appliedRevision', passed: retained });
    const before = JSON.stringify(second);
    await assert.rejects(call(good), (e) => e.getStatus?.() === 409);
    assert.equal(JSON.stringify(await coldRead()), before);
    const corrected = { ...base, revision: 'revision_corrected', cursor: '3', status: 'applied' };
    assert.deepEqual(await call(corrected), { accepted: true, idempotent: false });
    const last = await coldRead(); assert.equal(last.appliedRevision, corrected.revision); assert.equal(last.report.cursor, '3');
    receipt.checks.push({ name: 'stale old report refused unchanged; later correction accepted', passed: true });
    receipt.status = retained ? 'passed' : 'failed';
    if (!retained) { receipt.finding = 'Report owner overwrites appliedRevision with a rejected received revision.'; process.exitCode = 1; }
  } catch (e) { receipt.status = 'failed'; receipt.error = safeError(e); process.exitCode = 1; }
  finally {
    await connection?.close(); receipt.sourceHashes = hashes();
    fs.writeFileSync(path.join(__dirname, `${database}.json`), JSON.stringify(receipt, null, 2) + '\n');
    fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify({ status: receipt.status, database, checks: receipt.checks, error: receipt.error, artifact: path.basename(output) }));
  }
})();

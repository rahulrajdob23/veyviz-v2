'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const { createConnection } = require('mongoose');
const { fs, path, product, hashes, deadline, safeError, randomUUID } = require('./runtime.cjs');
const { prepare } = require('./publication.cjs');
const database = `workflow_ai05_${randomUUID().replaceAll('-', '')}`;
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const tenantId = 'tenant-ai05';
const cleanup = [];
const receipt = { capturedAt: new Date().toISOString(), database, status: 'pending', checks: [], proofLimits: ['Actual canonical two-rule publication/withdrawal owner, actual Analytics capability TCP handler, real Mongo transactions and cold TopologySyncService snapshot.', 'Initial camera/site rows and header-only PNG are controlled store/input fixtures; no camera onboarding/media decode/worker application claim.', 'No external wake/network/mTLS/certificate or full AI05 worker recovery claim.'] };
const output = path.join(__dirname, 'ai05-withdrawal-real-mongo.json');
function stage(name) { receipt.stage = name; fs.writeFileSync(path.join(__dirname, 'ai05-current-stage.json'), JSON.stringify({ database, stage: name, at: new Date().toISOString() }) + '\n'); }
(async () => {
  try {
    stage('isolated_environment');
    for (const key of Object.keys(process.env)) if (/^(INTERNAL_SERVICE|TOPOLOGY|ANALYTICS_SERVICE)/.test(key) && /TOKEN|TLS|CERT|KEY/.test(key)) delete process.env[key];
    Object.assign(process.env, { INTERNAL_SERVICE_TOKEN: `owned-${randomUUID()}`, INTERNAL_SERVICE_TLS_ENABLED: 'false', ANALYTICS_SERVICE_TLS_ENABLED: 'false', MEASUREMENT_V2_INGEST_ENABLED: 'true', MEASUREMENT_V2_RULE_ENGINE_MODE: 'active', MEASUREMENT_V2_TENANT_ALLOWLIST: tenantId, TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK: 'false', TOPOLOGY_SYNC_MQTT_ENABLED: 'false' });
    const connection = await deadline(createConnection(uri, { dbName: database, serverSelectionTimeoutMS: 8000 }).asPromise(), 'mongo_connect'); cleanup.push(() => connection.close());
    stage('actual_publication_owner_setup');
    const publication = await deadline(prepare(connection, tenantId, cleanup), 'publication_setup', 45000);
    stage('actual_publish_two_revisions');
    const first = await publication.publish(1); const second = await publication.publish(2);
    assert.equal(first.result.data.calibrationVersion, 1); assert.equal(second.result.data.calibrationVersion, 2);
    stage('actual_latest_withdrawal');
    const deleted = await publication.owner.deletePublished(tenantId, 'camera-sync', { actorId: 'owned-sync-fixture-operator' });
    assert.equal(deleted.data.calibrationVersion, 2); assert.equal(deleted.data.status, 'deleted');
    const rows = await publication.models.calibrations.find({ tenantId, registryId: 'camera-sync', status: { $ne: 'draft' } }).sort({ calibrationVersion: 1 }).lean();
    assert.equal(rows.find((r) => r.calibrationVersion === 2).status, 'deleted');
    const events = await publication.models.events.find({ tenantId }).sort({ seq: 1 }).lean();
    assert(events.some((e) => e.type === 'topology.cameraCalibration.delete' && e.tombstone.calibrationVersion === 2));
    assert.equal((await publication.owner.getForCamera(tenantId, 'camera-sync')).data.published, null);
    const beforeRepeatedDelete = JSON.stringify(rows);
    await assert.rejects(publication.owner.deletePublished(tenantId, 'camera-sync'), (error) => error.getStatus?.() === 404);
    assert.equal(JSON.stringify(await publication.models.calibrations.find({ tenantId, registryId: 'camera-sync', status: { $ne: 'draft' } }).sort({ calibrationVersion: 1 }).lean()), beforeRepeatedDelete);
    assert.equal(await publication.models.events.countDocuments({ tenantId }), events.length);
    receipt.checks.push({ name: 'Drawing read stays withdrawn and repeated delete refuses without changing old publications or events', passed: true });
    stage('cold_actual_snapshot');
    const cold = await deadline(createConnection(uri, { dbName: database, serverSelectionTimeoutMS: 8000 }).asPromise(), 'cold_connect');
    let snapshot;
    try {
      const keys = ['sites', 'zones', 'cameras', 'calibrations', 'agents', 'events', 'criteria'];
      const coldModels = keys.map((key) => cold.model(publication.models[key].modelName, publication.models[key].schema));
      const { TopologySyncService } = product('topology', 'services/topology-sync.service.js');
      snapshot = (await new TopologySyncService(...coldModels).getSnapshot(tenantId)).data;
    } finally { await cold.close(); }
    assert.equal(snapshot.nextCursor, String(events.at(-1).seq));
    const noResurrection = snapshot.cameraCalibrations.length === 0 && snapshot.aiRuleCriteria.length === 0;
    receipt.observed = { publishedVersions: [first.result.data.calibrationVersion, second.result.data.calibrationVersion], withdrawnVersion: deleted.data.calibrationVersion, retainedVersionStatuses: rows.map((r) => ({ calibrationVersion: r.calibrationVersion, status: r.status })), coldSnapshotVersions: snapshot.cameraCalibrations.map((r) => r.calibrationVersion), coldSnapshotCriteriaCount: snapshot.aiRuleCriteria.length, coldSnapshotCursor: snapshot.nextCursor, lastEventCursor: String(events.at(-1).seq) };
    receipt.checks.push({ name: 'actual latest withdrawal and tombstone committed', passed: true }, { name: 'cold snapshot watermark equals final retained owner event', passed: true }, { name: 'cold snapshot does not resurrect superseded publication after latest withdrawal', passed: noResurrection });
    receipt.status = noResurrection ? 'passed' : 'failed';
    if (!noResurrection) { receipt.finding = 'Cold snapshot exposes earlier published calibration after actual latest publication withdrawal.'; process.exitCode = 1; }
    if (noResurrection) {
      await assert.rejects(publication.publish(3), (error) => error.getStatus?.() === 409);
      const republished = await publication.publish(3, '-new');
      assert.equal(republished.result.data.calibrationVersion, 3);
      assert.equal((await publication.owner.getForCamera(tenantId, 'camera-sync')).data.published.calibrationVersion, 3);
      receipt.checks.push({ name: 'withdrawn identities refuse resurrection; new reviewed identities publish beyond the withdrawn version', passed: true });
    }
  } catch (e) { receipt.status = 'failed'; receipt.error = safeError(e); process.exitCode = 1; }
  finally {
    for (const close of cleanup.reverse()) { try { await deadline(Promise.resolve().then(close), 'cleanup', 15000); } catch (e) { (receipt.cleanupErrors ||= []).push(safeError(e)); process.exitCode = 1; } }
    receipt.sourceHashes = hashes(); receipt.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(__dirname, `${database}.json`), JSON.stringify(receipt, null, 2) + '\n'); fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify({ status: receipt.status, database, checks: receipt.checks, error: receipt.error, artifact: path.basename(output) }));
  }
})();

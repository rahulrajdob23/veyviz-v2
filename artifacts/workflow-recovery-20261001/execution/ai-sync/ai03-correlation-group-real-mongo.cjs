'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const { createConnection } = require('mongoose');
const { fs, path, root, product, hashes, deadline, safeError, randomUUID } = require('./runtime.cjs');
const database = `workflow_ai03_${randomUUID().replaceAll('-', '')}`;
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const tenantId = 'tenant-ai03';
const receipt = {
  capturedAt: new Date().toISOString(), database, status: 'pending', checks: [],
  proofLimits: [
    'Actual supported legacy calibration save/publish, criteria activation/rebind and TopologySyncService paging with real Mongo transactions and cold read.',
    'Initial site/camera rows are controlled real-store fixtures. Header-only PNG is an input-validation fixture, not media decode/inference evidence.',
    'No direct event seeding or direct outbox append success. Every topology event is emitted by actual owner operations.',
    'Canonical V2 is not used for this multi-event oracle; it carries the complete rule set in one cameraCalibration event.',
    'No Gateway/HTTPS/certificate, worker application, wake, staging mutation, deployment or notification acceptance claim.',
  ],
};
const output = path.join(__dirname, 'ai03-correlation-group-real-mongo.json');
const json = (value) => JSON.parse(JSON.stringify(value));
let connection;
function stage(name) {
  receipt.stage = name;
  fs.writeFileSync(path.join(__dirname, 'ai03-current-stage.json'), JSON.stringify({ database, stage: name, at: new Date().toISOString() }) + '\n');
}
(async () => {
  try {
    stage('isolated_store_fixture');
    process.env.TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK = 'false';
    process.env.TOPOLOGY_SYNC_MQTT_ENABLED = 'false';
    connection = await deadline(createConnection(uri, { dbName: database, serverSelectionTimeoutMS: 8000, socketTimeoutMS: 20000 }).asPromise(), 'mongo_connect');
    const models = {};
    for (const [key, file, entityName] of [
      ['sites', 'site', 'SiteEntity'], ['zones', 'zone', 'ZoneEntity'], ['cameras', 'camera', 'CameraEntity'],
      ['agents', 'agent', 'AgentEntity'], ['calibrations', 'camera-calibration', 'CameraCalibrationEntity'],
      ['frames', 'camera-calibration-frame', 'CameraCalibrationFrameEntity'], ['criteria', 'ai-rule-criteria', 'AiRuleCriteriaEntity'],
      ['events', 'topology-sync-event', 'TopologySyncEventEntity'], ['counters', 'sync-counter', 'SyncCounterEntity'],
    ]) {
      const exports = product('topology', `models/${file}.model.js`);
      models[key] = connection.model(exports[entityName].name, exports[entityName.replace(/Entity$/, 'Schema')]);
    }
    await Promise.all(Object.values(models).map((m) => m.init()));
    await models.sites.create({ tenantId, id: 'site-ai03', name: 'Owned legacy sync fixture' });
    await models.cameras.create({ id: 'camera-ai03', tenantId, siteId: 'site-ai03', agentId: 'floor-ai03', cameraId: 'video-ai03', name: 'AI03 owned camera', permitted: true, rtspUrl: 'rtsp://example.invalid/synthetic', enabledAiRuleIntents: ['queue_zone'] });
    const { TopologySyncOutboxService } = product('topology', 'services/topology-sync-outbox.service.js');
    const { CameraCalibrationFramesService } = product('topology', 'services/camera-calibration-frames.service.js');
    const { AiRuleCriteriaService } = product('topology', 'services/ai-rule-criteria.service.js');
    const { CameraCalibrationsService } = product('topology', 'services/camera-calibrations.service.js');
    const { TopologySyncService } = product('topology', 'services/topology-sync.service.js');
    const outbox = new TopologySyncOutboxService(models.events, models.counters, models.agents);
    const frames = new CameraCalibrationFramesService(models.frames, models.cameras);
    const criteria = new AiRuleCriteriaService(models.criteria, models.cameras, models.calibrations, outbox);
    // No canonical drawingRuleSet: no Drawing/Analytics capability adapter is substituted.
    const owner = new CameraCalibrationsService(models.calibrations, models.cameras, frames, outbox, criteria, models.agents, models.zones);
    const capture = await frames.create(tenantId, 'camera-ai03', { streamVariant: 'hd_ai', width: 640, height: 360, rotationDegrees: 0, mirrored: false, capturedAt: new Date().toISOString(), mimeType: 'image/png', imageBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString('base64') });
    const draft = {
      frame: { sourceFrameId: capture.data.frameId, frameHash: capture.data.frameHash, streamVariant: 'hd_ai', width: 640, height: 360, rotationDegrees: 0, mirrored: false },
      entranceLines: [], ignoreRegions: [],
      perimeterPolygons: [0, 1].map((i) => ({ id: `queue-geometry-${i}`, name: `Queue ${i}`, areaType: 'queue', enabled: true, points: [{ x: 0.1 + i * 0.4, y: 0.1 }, { x: 0.4 + i * 0.4, y: 0.1 }, { x: 0.4 + i * 0.4, y: 0.4 }], rule: { ruleId: `queue-rule-${i}`, intent: 'queue_zone', objectClass: 'person', countBehavior: 'count_latest' } })),
      expectedDraftUpdatedAt: null,
    };
    const actor = { actorId: 'owned-ai03-fixture-operator' };
    stage('first_supported_legacy_publication');
    const saved = await owner.saveDraft(tenantId, 'camera-ai03', draft, actor);
    const first = await owner.publishDraft(tenantId, 'camera-ai03', actor, {}, { expectedDraftUpdatedAt: saved.data.audit.updatedAt, publishRequestId: `ai03-first-${randomUUID()}` });
    assert.equal(first.data.calibrationVersion, 1);
    stage('actual_criteria_activation_for_two_rules');
    const activated = [];
    for (let i = 0; i < 2; i++) {
      // Schema requires an input hash; owner recomputes the authoritative committed hash.
      const active = await criteria.activateRevision(tenantId, 'camera-ai03', {
        calibrationVersion: first.data.calibrationVersion, geometryId: `queue-geometry-${i}`, ruleId: `queue-rule-${i}`,
        criteriaRevisionId: `criteria-initial-${i}-${randomUUID()}`, criteriaHash: `sha256:${'0'.repeat(64)}`,
        intent: 'queue_zone', objectClass: 'person', active: true, enabled: true, severity: 'medium', queueDepthThreshold: 10 + i,
        countBehavior: 'count_latest', schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
      }, actor);
      activated.push(active.data);
    }
    assert.equal(await models.criteria.countDocuments({ tenantId, active: true, calibrationVersion: 1 }), 2);
    const before = await models.events.findOne({ tenantId }).sort({ seq: -1 }).lean();
    const afterCursor = String(before.seq);
    stage('actual_legacy_republish_rebinds_criteria');
    const revisedDraft = json(draft); revisedDraft.expectedDraftUpdatedAt = saved.data.audit.updatedAt;
    revisedDraft.perimeterPolygons[0].points[2].y = 0.45;
    const revised = await owner.saveDraft(tenantId, 'camera-ai03', revisedDraft, actor);
    const second = await owner.publishDraft(tenantId, 'camera-ai03', actor, {}, { expectedDraftUpdatedAt: revised.data.audit.updatedAt, publishRequestId: `ai03-second-${randomUUID()}`, changeReason: 'supported legacy criteria rebind' });
    assert.equal(second.data.calibrationVersion, 2);
    // Independent cold owner/store reads prove the emitted batch and paging response.
    stage('cold_retained_batch_and_nominal_limit_one');
    const cold = await deadline(createConnection(uri, { dbName: database, serverSelectionTimeoutMS: 8000, socketTimeoutMS: 20000 }).asPromise(), 'cold_connect');
    try {
      const coldModels = Object.fromEntries(Object.entries(models).map(([key, model]) => [key, cold.model(model.modelName, model.schema)]));
      const batch = await coldModels.events.find({ tenantId, seq: { $gt: Number(afterCursor) } }).sort({ seq: 1 }).lean();
      assert(batch.length >= 2, 'supported owner workflow must emit a multi-event group');
      assert.equal(new Set(batch.map((event) => event.correlationId)).size, 1);
      assert(batch[0].correlationId, 'owner publication correlation must exist');
      assert.equal(batch.filter((event) => event.type === 'topology.aiRuleCriteria.delete').length, 2);
      assert.equal(batch.filter((event) => event.type === 'topology.aiRuleCriteria.upsert').length, 2);
      assert.equal(batch.filter((event) => event.type === 'topology.cameraCalibration.upsert').length, 1);
      assert.equal(await coldModels.criteria.countDocuments({ tenantId, active: true, calibrationVersion: 1 }), 0);
      assert.equal(await coldModels.criteria.countDocuments({ tenantId, active: true, calibrationVersion: 2 }), 2);
      const sync = new TopologySyncService(coldModels.sites, coldModels.zones, coldModels.cameras, coldModels.calibrations, coldModels.agents, coldModels.events, coldModels.criteria);
      const page = await sync.listChanges(tenantId, afterCursor, 1);
      const expected = batch.map((event) => ({ cursor: String(event.seq), eventId: event.eventId, publicationId: event.correlationId, type: event.type, entityType: event.entityType, entityId: event.entityId, occurredAt: event.occurredAt.toISOString(), schemaVersion: event.schemaVersion, entityVersion: event.entityVersion, payload: event.payload, tombstone: event.tombstone }));
      assert.deepEqual(json(page.data.changes), json(expected));
      assert.equal(page.data.nextCursor, String(batch.at(-1).seq));
      assert.deepEqual(await sync.listChanges(tenantId, afterCursor, 1), page);
      const next = await sync.listChanges(tenantId, page.data.nextCursor, 1); assert.deepEqual(next.data.changes, []); assert.equal(next.data.nextCursor, page.data.nextCursor);
      const upserts = page.data.changes.filter((event) => event.type === 'topology.aiRuleCriteria.upsert');
      assert.deepEqual(upserts.map((event) => event.payload.ruleId).sort(), activated.map((rule) => rule.ruleId).sort());
      assert(upserts.every((event) => event.payload.calibrationVersion === 2));
      receipt.observed = { afterCursor, nextCursor: page.data.nextCursor, publicationId: batch[0].correlationId, batchSize: batch.length, eventTypes: batch.map((event) => event.type), eventIds: batch.map((event) => event.eventId), reboundRules: upserts.map((event) => ({ ruleId: event.payload.ruleId, calibrationVersion: event.payload.calibrationVersion, criteriaHash: event.payload.criteriaHash })) };
      receipt.checks.push({ name: 'actual legacy republish commits two criterion tombstones, two rebound criteria and calibration in one correlation group', passed: true }, { name: 'nominal limit1 returns exact entire cold retained owner batch', passed: true }, { name: 'same cursor replays exact group and resumed tail is empty', passed: true });
    } finally { await cold.close(); }
    receipt.status = 'passed';
  } catch (error) { receipt.status = 'failed'; receipt.error = safeError(error); process.exitCode = 1; }
  finally {
    await connection?.close(); receipt.sourceHashes = hashes();
    for (const file of ['libs/shared/src/domain/ai-rule-criteria.ts', 'libs/shared/src/domain/camera-calibration.ts']) receipt.sourceHashes[file] = require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex');
    receipt.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(__dirname, `${database}.json`), JSON.stringify(receipt, null, 2) + '\n');
    fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify({ status: receipt.status, database, checks: receipt.checks.length, error: receipt.error, artifact: path.basename(output) }));
  }
})();

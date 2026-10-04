'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const { createConnection } = require('mongoose');
const { createHash } = require('node:crypto');
const { fs, path, root, product, hashes, deadline, safeError, randomUUID } = require('../ai-sync/runtime.cjs');
const { prepare } = require('../ai-sync/publication.cjs');
const database = `workflow_d17_${randomUUID().replaceAll('-', '')}`;
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const tenantId = 'tenant-d17';
const registryId = 'camera-sync';
const cleanup = [];
const json = (value) => JSON.parse(JSON.stringify(value));
const receipt = {
  capturedAt: new Date().toISOString(), database, family: 'D17', status: 'pending', checks: [],
  proofLimits: [
    'Actual compiled CameraCalibrationsService/DrawingRevisionsService, Mongo models, replica-set transactions and topology/projection outboxes. A/B use independent Mongo connections and owner instances.',
    'Existing publication helper uses an actual loopback Analytics capability TCP handler. It does not fabricate owner publication or capability success.',
    'Initial camera/site rows, header-only PNG and empty taxonomy resolution map are declared synthetic input leaves. No taxonomy mapping or taxonomy-disable race proof; D19 remains outside this check.',
    'Cold reads recreate the Topology owner/store connections; the capability-only Analytics fixture stays running until final cleanup. No full service/process restart claim.',
    'No browser/native session, recoverable unsaved UI edit, media decoding, worker apply, inference, staging, external notification or complete-family acceptance claim.',
  ],
};
const output = path.join(__dirname, 'reviewed-conflict-real-mongo.json');
const input = (draft) => Object.fromEntries(['schemaVersion', 'frame', 'entranceLines', 'perimeterPolygons', 'ignoreRegions', 'detectionGate', 'drawingRuleSet', 'validationErrors'].filter((key) => draft[key] !== undefined).map((key) => [key, json(draft[key])]));
const checked = (name) => receipt.checks.push({ name, passed: true });
let modelSchemas;
async function connect() {
  const connection = await deadline(createConnection(uri, { dbName: database, serverSelectionTimeoutMS: 8000, socketTimeoutMS: 20000 }).asPromise(), 'mongo_connect');
  cleanup.push(() => connection.close());
  return connection;
}
function ownerFor(connection) {
  const models = Object.fromEntries(Object.entries(modelSchemas).map(([key, model]) => [key, connection.model(model.modelName, model.schema)]));
  const { TopologySyncOutboxService } = product('topology', 'services/topology-sync-outbox.service.js');
  const { CameraCalibrationFramesService } = product('topology', 'services/camera-calibration-frames.service.js');
  const { AiRuleCriteriaService } = product('topology', 'services/ai-rule-criteria.service.js');
  const { DrawingRevisionsService } = product('topology', 'services/drawing-revisions.service.js');
  const { CameraCalibrationsService } = product('topology', 'services/camera-calibrations.service.js');
  const { MeasurementConfigDeliveryService } = product('topology', 'services/measurement-config-delivery.service.js');
  const outbox = new TopologySyncOutboxService(models.events, models.counters, models.agents);
  const frames = new CameraCalibrationFramesService(models.frames, models.cameras);
  const criteria = new AiRuleCriteriaService(models.criteria, models.cameras, models.calibrations, outbox);
  const delivery = new MeasurementConfigDeliveryService(models.projections); cleanup.push(() => delivery.onModuleDestroy());
  const drawing = new DrawingRevisionsService(models.geometries, models.bindings, models.rules, models.criteria, models.projections, models.cameras, models.calibrations, models.counters, outbox, delivery);
  return { models, owner: new CameraCalibrationsService(models.calibrations, models.cameras, frames, outbox, criteria, models.agents, models.zones, drawing) };
}
async function snapshot(models, includeDraft = false) {
  const keys = ['calibrations', 'geometries', 'bindings', 'rules', 'projections', 'criteria', 'events', 'counters'];
  return Object.fromEntries(await Promise.all(keys.map(async (key) => [key, json(await models[key].find({ tenantId, ...(key === 'calibrations' && !includeDraft ? { status: { $ne: 'draft' } } : {}) }).sort({ _id: 1 }).lean().maxTimeMS(10000))])));
}
async function conflict(operation, name) {
  let refusal;
  await assert.rejects(deadline(operation, name), (error) => {
    refusal = safeError(error);
    return error.getStatus?.() === 409 && /Drawing draft changed/.test(error.message);
  });
  (receipt.refusals ||= []).push({ name, ...refusal });
  checked(name);
}
async function execute() {
  receipt.stage = 'fail_closed_preflight';
  for (const service of ['topology', 'analytics']) {
    const names = service === 'topology' ? ['camera-calibrations', 'drawing-revisions', 'topology-sync-outbox'] : ['measurement-v2'];
    for (const name of names) {
      const source = path.join(root, 'services', service, 'src/services', `${name}.service.ts`);
      const compiled = path.join(root, 'services', service, 'dist/services', `${name}.service.js`);
      assert(fs.existsSync(compiled), `missing_compiled_owner:${service}/${name}`);
      assert(fs.statSync(compiled).mtimeMs >= fs.statSync(source).mtimeMs, `stale_compiled_owner:${service}/${name}`);
    }
  }
  for (const key of Object.keys(process.env)) if (/^(INTERNAL_SERVICE|TOPOLOGY|ANALYTICS_SERVICE)/.test(key) && /TOKEN|TLS|CERT|KEY/.test(key)) delete process.env[key];
  Object.assign(process.env, { INTERNAL_SERVICE_TOKEN: `owned-${randomUUID()}`, INTERNAL_SERVICE_TLS_ENABLED: 'false', ANALYTICS_SERVICE_TLS_ENABLED: 'false', MEASUREMENT_V2_INGEST_ENABLED: 'true', MEASUREMENT_V2_RULE_ENGINE_MODE: 'active', MEASUREMENT_V2_TENANT_ALLOWLIST: tenantId, TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK: 'false', TOPOLOGY_SYNC_MQTT_ENABLED: 'false' });
  const connectionA = await connect();
  const hello = await deadline(connectionA.db.admin().command({ hello: 1 }), 'mongo_replica_preflight');
  assert.equal(hello.setName, 'workflowRecoveryLocal'); assert.equal(hello.isWritablePrimary, true);
  assert.equal((await connectionA.db.listCollections({}, { nameOnly: true }).toArray()).length, 0, 'unique_fixture_database_must_be_empty');
  receipt.preflight = { replicaSet: hello.setName, writablePrimary: true, uniqueEmptyDatabase: true };
  receipt.stage = 'actual_canonical_baseline_publication';
  const a = await deadline(prepare(connectionA, tenantId, cleanup), 'actual_owner_setup', 45000);
  modelSchemas = a.models;
  const first = await deadline(a.publish(1), 'initial_owner_publication');
  assert.equal(first.result.data.calibrationVersion, 1);
  assert.equal(first.result.data.drawingRuleSet.rules.length, 2);
  const baseline = await snapshot(a.models);
  assert.equal(baseline.rules.length, 2); assert.equal(baseline.bindings.length, 2);
  assert.equal(baseline.events.filter((event) => event.type === 'topology.cameraCalibration.upsert').length, 1);
  checked('actual canonical complete two-rule baseline publication commits owner revisions and outbox');
  receipt.stage = 'two_owner_sessions_read_same_draft';
  const connectionB = await connect(); const b = ownerFor(connectionB);
  const [readA, readB] = await deadline(Promise.all([a.owner.getForCamera(tenantId, registryId), b.owner.getForCamera(tenantId, registryId)]), 'independent_owner_reads');
  assert.deepEqual(json(readA.data.draft), json(readB.data.draft));
  const draftA = input(readA.data.draft); draftA.perimeterPolygons[0].name = 'A reviewed queue';
  draftA.drawingRuleSet.rules[0].condition.predicates[0].value = 21;
  const savedA = await deadline(a.owner.saveDraft(tenantId, registryId, { ...draftA, expectedDraftUpdatedAt: readA.data.draft.audit.updatedAt }, { actorId: 'owned-d17-A' }), 'A_save');
  const reviewedA = { expectedDraftUpdatedAt: savedA.data.audit.updatedAt, publishRequestId: `d17-A-${randomUUID()}`, changeReason: 'A reviewed complete draft' };
  const draftB = input(readB.data.draft); draftB.perimeterPolygons[0].name = 'B unseen queue';
  draftB.drawingRuleSet.rules[1].condition.predicates[0].value = 77;
  const beforeStaleSave = await snapshot(a.models, true);
  await conflict(b.owner.saveDraft(tenantId, registryId, { ...draftB, expectedDraftUpdatedAt: readB.data.draft.audit.updatedAt }, { actorId: 'owned-d17-B' }), 'B_stale_save_returns_actual_409');
  assert.deepEqual(await snapshot(a.models, true), beforeStaleSave);
  const reloadedB = (await deadline(b.owner.getForCamera(tenantId, registryId), 'B_reload')).data.draft;
  const savedB = await deadline(b.owner.saveDraft(tenantId, registryId, { ...draftB, expectedDraftUpdatedAt: reloadedB.audit.updatedAt }, { actorId: 'owned-d17-B' }), 'B_save_after_reload');
  assert.notEqual(savedB.data.audit.updatedAt, reviewedA.expectedDraftUpdatedAt);
  receipt.stage = 'A_refuses_unseen_B_publication';
  const beforeStalePublish = await snapshot(a.models, true);
  await conflict(a.owner.publishDraft(tenantId, registryId, { actorId: 'owned-d17-A' }, {}, reviewedA), 'A_stale_publish_returns_actual_409');
  assert.deepEqual(await snapshot(a.models, true), beforeStalePublish);
  assert.deepEqual(await snapshot(a.models), baseline);
  assert.equal(await a.models.calibrations.countDocuments({ tenantId, 'reviewedPublication.publishRequestId': reviewedA.publishRequestId }), 0);
  checked('stale save and publication leave every stored canonical revision, draft and outbox unchanged; no unseen B publication');
  receipt.stage = 'cold_owner_preserves_B_draft_and_last_publication';
  await deadline(connectionA.close(), 'close_A'); await deadline(connectionB.close(), 'close_B');
  const cold = ownerFor(await connect());
  const coldRead = (await deadline(cold.owner.getForCamera(tenantId, registryId), 'cold_owner_read')).data;
  assert.deepEqual(json(coldRead.draft), json(savedB.data));
  assert.deepEqual(json(coldRead.published), json(first.result.data));
  assert.equal(coldRead.draft.audit.updatedBy, 'owned-d17-B');
  assert.equal(coldRead.draft.drawingRuleSet.rules[1].condition.predicates[0].value, 77);
  assert.deepEqual(await snapshot(cold.models), baseline);
  checked('new Mongo connection and owner retain exact B recoverable saved draft and previous complete publication');
  receipt.observed = { sameInitialToken: readA.data.draft.audit.updatedAt, reviewedAToken: reviewedA.expectedDraftUpdatedAt, retainedBToken: coldRead.draft.audit.updatedAt, retainedPublishedVersion: coldRead.published.calibrationVersion, unpublishedRequestId: reviewedA.publishRequestId, retainedRuleIds: baseline.rules.map((rule) => rule.ruleId), retainedOutboxEventIds: baseline.events.map((event) => event.eventId), retainedProjectionCount: baseline.projections.length };
  receipt.status = 'passed';
}
(async () => {
  try { await deadline(execute(), 'D17_scenario', 120000); }
  catch (error) { receipt.status = 'failed'; receipt.error = safeError(error); process.exitCode = 1; }
  finally {
    try { await deadline((async () => { for (const close of cleanup.reverse()) await deadline(Promise.resolve().then(close), 'cleanup_handle', 15000); })(), 'cleanup_all', 30000); }
    catch (error) { receipt.cleanupError = safeError(error); receipt.status = 'failed'; process.exitCode = 1; }
    try { receipt.sourceHashes = hashes(); } catch (error) { receipt.hashError = safeError(error); receipt.sourceHashes = {}; receipt.status = 'failed'; process.exitCode = 1; }
    for (const file of ['artifacts/workflow-recovery-20261001/execution/drawing/reviewed-conflict-real-mongo.cjs', 'libs/shared/src/domain/camera-calibration.ts', 'libs/shared/src/domain/measurement-v2.ts', 'libs/shared/dist/domain/camera-calibration.js', 'libs/shared/dist/domain/measurement-v2.js']) receipt.sourceHashes[file] = fs.existsSync(path.join(root, file)) ? createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex') : null;
    receipt.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(__dirname, `${database}.json`), JSON.stringify(receipt, null, 2) + '\n');
    fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify({ status: receipt.status, database, checks: receipt.checks.length, error: receipt.error, artifact: path.basename(output) }));
    if (process.exitCode) process.exit(process.exitCode);
  }
})();

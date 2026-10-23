'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const { createConnection } = require('mongoose');
const { createHash } = require('node:crypto');
const { defer, from, mergeMap } = require('rxjs');
const { fs, path, root, product, hashes, deadline, safeError, randomUUID, freePort, tcpOwner } = require('../ai-sync/runtime.cjs');
const { prepare } = require('../ai-sync/publication.cjs');
const database = `workflow_d19_${randomUUID().replaceAll('-', '')}`;
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const tenantId = 'tenant-d19';
const registryId = 'camera-sync';
const typeKey = 'owned_d19_queue';
const cleanup = [];
const json = (value) => JSON.parse(JSON.stringify(value));
const receipt = {
  capturedAt: new Date().toISOString(), database, family: 'D19', status: 'pending', checks: [], timeline: [],
  proofLimits: [
    'Actual compiled Gateway calibration publication and taxonomy controller/reference guard; actual Gateway AlertTypesService and DrawingRevisionsService TCP senders; actual Alerts/Topology controllers, domain services, owners, Mongo transactions and outboxes.',
    'Timing-only seam holds each real Gateway calibration publish TCP send after enabled mapping resolution and before Topology receives the publication. All validation, mutation, refusals and returned data are actual owner code.',
    'Synthetic tenant/operator authorization inputs and existing camera/site/header-only PNG fixtures; direct Gateway controller/service invocation does not prove HTTP authentication, IAM, Zod pipe dispatch or browser/native UI.',
    'Actual capability-only Analytics TCP fixture; Operations Ledger forwarding targets that fixture and its unsupported handler can refuse. No fabricated Ledger success or Ledger effect claim.',
    'Cold rows and fresh Alerts taxonomy owner read use a new Mongo connection. No full process restart, external worker application, inference, deployment or notifications. No complete D19 acceptance promotion.',
    'The repaired owner protocol is exercised through actual reciprocal TCP calls and durable receipts. Either defined consistent winner is valid; the pre-repair failing receipt is retained separately.',
  ],
};
const output = path.join(__dirname, 'taxonomy-publication-race-real-owner.json');
const mark = (stage) => { receipt.stage = stage; receipt.timeline.push({ stage, at: new Date().toISOString() }); };
const check = (name, passed) => receipt.checks.push({ name, passed });
const input = (draft) => Object.fromEntries(['schemaVersion', 'frame', 'entranceLines', 'perimeterPolygons', 'ignoreRegions', 'detectionGate', 'drawingRuleSet', 'validationErrors'].filter((key) => draft[key] !== undefined).map((key) => [key, json(draft[key])]));
async function connect() {
  const connection = await deadline(createConnection(uri, { dbName: database, serverSelectionTimeoutMS: 8000, socketTimeoutMS: 20000 }).asPromise(), 'mongo_connect');
  cleanup.push(() => connection.close()); return connection;
}
async function stored(models) {
  const keys = ['calibrations', 'geometries', 'bindings', 'rules', 'projections', 'criteria', 'events', 'counters'];
  return Object.fromEntries(await Promise.all(keys.map(async (key) => [key, json(await models[key].find({ tenantId }).sort({ _id: 1 }).lean().maxTimeMS(10000))])));
}
async function execute() {
  mark('fail_closed_preflight');
  for (const [service, file] of [
    ['topology', 'services/camera-calibrations.service'], ['topology', 'services/drawing-revisions.service'], ['topology', 'services/topology-sync-outbox.service'], ['topology', 'domains/topology/topology.service'], ['topology', 'domains/topology/topology.controller'],
    ['alerts', 'services/alert-types.service'], ['alerts', 'domains/alerts/alerts.service'], ['alerts', 'domains/alerts/alerts.controller'],
    ['topology', 'services/taxonomy-fence.service'], ['topology', 'models/taxonomy-fence.model'], ['alerts', 'services/taxonomy-operation.service'], ['alerts', 'models/taxonomy-operation.model'],
    ['api-gateway', 'api/topology/camera-calibrations.service'], ['api-gateway', 'api/topology/drawing-revisions.service'], ['api-gateway', 'services/alert-types.service'], ['api-gateway', 'api/alert-types/alert-types.controller'], ['analytics', 'services/measurement-v2.service'],
  ]) {
    const source = path.join(root, 'services', service, 'src', `${file}.ts`);
    const compiled = path.join(root, 'services', service, 'dist', `${file}.js`);
    assert(fs.existsSync(compiled), `missing_compiled_owner:${service}/${file}`);
    assert(fs.statSync(compiled).mtimeMs >= fs.statSync(source).mtimeMs, `stale_compiled_owner:${service}/${file}`);
  }
  for (const key of Object.keys(process.env)) if (/^(INTERNAL_SERVICE|TOPOLOGY|ANALYTICS_SERVICE|ALERTS_SERVICE|OPERATIONS_LEDGER)/.test(key) && /TOKEN|TLS|CERT|KEY/.test(key)) delete process.env[key];
  Object.assign(process.env, { INTERNAL_SERVICE_TOKEN: `owned-${randomUUID()}`, INTERNAL_SERVICE_TLS_ENABLED: 'false', TOPOLOGY_SERVICE_TLS_ENABLED: 'false', ALERTS_SERVICE_TLS_ENABLED: 'false', ANALYTICS_SERVICE_TLS_ENABLED: 'false', MEASUREMENT_V2_INGEST_ENABLED: 'true', MEASUREMENT_V2_RULE_ENGINE_MODE: 'active', MEASUREMENT_V2_TENANT_ALLOWLIST: tenantId, TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK: 'false', TOPOLOGY_SYNC_MQTT_ENABLED: 'false', ALERT_TYPES_INTERNAL_RPC_TIMEOUT_MS: '10000' });
  const connection = await connect();
  const hello = await deadline(connection.db.admin().command({ hello: 1 }), 'replica_preflight');
  assert.equal(hello.setName, 'workflowRecoveryLocal'); assert.equal(hello.isWritablePrimary, true);
  assert.equal((await connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0);
  receipt.preflight = { replicaSet: hello.setName, writablePrimary: true, uniqueEmptyDatabase: true };
  mark('actual_owner_setup_and_measure_only_baseline');
  const publication = await deadline(prepare(connection, tenantId, cleanup), 'publication_setup', 45000);
  const { models, owner } = publication;
  const baseline = await deadline(publication.publish(1), 'initial_measure_only_publication');
  assert.equal(baseline.result.data.calibrationVersion, 1);
  const { AlertTypeEntity, AlertTypeSchema } = product('alerts', 'models/alert-type.model.js');
  models.types = connection.model(AlertTypeEntity.name, AlertTypeSchema); await models.types.init();
  const { AlertTypesService: TaxonomyOwner } = product('alerts', 'services/alert-types.service.js');
  const { TaxonomyOperationEntity, TaxonomyOperationSchema } = product('alerts', 'models/taxonomy-operation.model.js');
  models.taxonomyOperations = connection.model(TaxonomyOperationEntity.name, TaxonomyOperationSchema); await models.taxonomyOperations.init();
  const { TaxonomyOperationService } = product('alerts', 'services/taxonomy-operation.service.js');
  const operations = new TaxonomyOperationService(models.taxonomyOperations, models.types);
  cleanup.push(() => operations.onModuleDestroy());
  const { AlertsDomainService } = product('alerts', 'domains/alerts/alerts.service.js');
  const { AlertsDomainController } = product('alerts', 'domains/alerts/alerts.controller.js');
  const { HttpRpcExceptionFilter: AlertsFilter } = product('alerts', 'http-rpc-exception.filter.js');
  // Only taxonomy handlers run; absent unrelated dependencies fail closed if accidentally used.
  const alertsDomain = new AlertsDomainService(undefined, new TaxonomyOwner(models.types, operations), undefined, undefined, undefined);
  const alertsPort = await freePort();
  const alertsApp = await tcpOwner([AlertsDomainController], [{ provide: AlertsDomainService, useValue: alertsDomain }], alertsPort, new AlertsFilter()); cleanup.push(() => alertsApp.close());
  const { TopologyDomainService } = product('topology', 'domains/topology/topology.service.js');
  const { TopologyDomainController } = product('topology', 'domains/topology/topology.controller.js');
  const { HttpRpcExceptionFilter: TopologyFilter } = product('topology', 'http-rpc-exception.filter.js');
  const topologyDependencies = Array(18).fill(undefined); topologyDependencies[5] = owner; topologyDependencies[13] = owner.drawingRevisions; topologyDependencies[17] = publication.taxonomy;
  assert(topologyDependencies[13], 'actual_DrawingRevisionsService_required');
  const topologyPort = await freePort();
  const topologyApp = await tcpOwner([TopologyDomainController], [{ provide: TopologyDomainService, useValue: new TopologyDomainService(...topologyDependencies) }], topologyPort, new TopologyFilter()); cleanup.push(() => topologyApp.close());
  Object.assign(process.env, { TOPOLOGY_SERVICE_HOST: '127.0.0.1', TOPOLOGY_SERVICE_PORT: String(topologyPort), ALERTS_SERVICE_HOST: '127.0.0.1', ALERTS_SERVICE_PORT: String(alertsPort), OPERATIONS_LEDGER_SERVICE_HOST: '127.0.0.1', OPERATIONS_LEDGER_SERVICE_PORT: process.env.ANALYTICS_SERVICE_PORT });
  const { AlertTypesService: GatewayTypes } = product('api-gateway', 'services/alert-types.service.js');
  const { DrawingRevisionsService: GatewayDrawing } = product('api-gateway', 'api/topology/drawing-revisions.service.js');
  const { CameraCalibrationsService: GatewayCalibration } = product('api-gateway', 'api/topology/camera-calibrations.service.js');
  const { AlertTypesController } = product('api-gateway', 'api/alert-types/alert-types.controller.js');
  const { AlertTypeCreateSchema, AlertTypeUpdateSchema } = product('api-gateway', 'dto/alert-types.dto.js');
  const gatewayTypes = new GatewayTypes(); const gatewayDrawing = new GatewayDrawing(gatewayTypes); cleanup.push(() => gatewayDrawing.topologyClient.close());
  const typeController = new AlertTypesController(gatewayTypes, gatewayDrawing);
  const gateways = [new GatewayCalibration(gatewayTypes), new GatewayCalibration(gatewayTypes)];
  for (const gateway of gateways) cleanup.push(async () => { await gateway.topologyClient.close(); await gateway.operationsLedgerClient.close(); });
  const type = await deadline(typeController.create(AlertTypeCreateSchema.parse({ key: typeKey, label: 'Owned D19 queue', category: 'operational', enabled: true, scope: { cameraIds: [registryId] }, notifications: { whatsapp: [], email: [], notifyOnSeverities: [] } }), tenantId), 'actual_type_create');
  assert.equal(type.enabled, true); assert.equal(type.key, typeKey);
  assert.deepEqual((await gatewayDrawing.alertTypeReferences(tenantId, typeKey)).data, []);
  // Begin the real disable while the draft has no mapping, then delay its owner mutation.
  const originalTypeUpdate = gatewayTypes.update.bind(gatewayTypes);
  let releaseDisable, reachedDisable;
  const disableGate = new Promise(resolve => { releaseDisable = resolve; });
  const disableEntered = new Promise(resolve => { reachedDisable = resolve; });
  let heldDisable = false;
  gatewayTypes.update = async (...args) => {
    if (!heldDisable && args[0] === type.id && args[1]?.enabled === false && args[2] === tenantId) {
      heldDisable = true; reachedDisable(); await disableGate;
    }
    return originalTypeUpdate(...args);
  };
  cleanup.push(() => releaseDisable());
  const pendingDisable = typeController.update({ id: type.id }, AlertTypeUpdateSchema.parse({ enabled: false }), tenantId)
    .then(value => ({ value }), error => ({ error }));
  await deadline(disableEntered, 'real_disable_guard_completed_on_unmapped_draft');
  check('actual disable begins with no mapped references and pauses only before its Alerts mutation', true);
  const draft = input((await deadline(gateways[0].get(tenantId, registryId), 'read_actual_draft')).data.draft);
  draft.perimeterPolygons[0].rule.alertTypeKey = typeKey;
  draft.drawingRuleSet.rules[0].alertTypeKey = typeKey;
  draft.drawingRuleSet.rules[0].condition.predicates[0].value = 23;
  const currentToken = (await gateways[0].get(tenantId, registryId)).data.draft.audit.updatedAt;
  const saved = await deadline(gateways[0].saveDraft(tenantId, registryId, { ...draft, expectedDraftUpdatedAt: currentToken }, 'owned-d19-operator'), 'actual_gateway_mapped_draft_save');
  const reviewed = { expectedDraftUpdatedAt: saved.data.audit.updatedAt, publishRequestId: `d19-race-${randomUUID()}`, changeReason: 'actual taxonomy disable publication race' };
  const prior = await stored(models);
  const mappedReferences = (await gatewayDrawing.alertTypeReferences(tenantId, typeKey)).data;
  assert(mappedReferences.some(row => row.ruleId === 'queue-sync' && row.status === 'draft'));
  let protectiveRefusal;
  try { await typeController.update({ id: type.id }, AlertTypeUpdateSchema.parse({ enabled: false }), tenantId); }
  catch (error) { protectiveRefusal = safeError(error); }
  assert.equal(protectiveRefusal?.status, 409);
  assert.equal((await models.types.findOne({ tenantId, key: typeKey }).lean()).enabled, true);
  assert.deepEqual(await stored(models), prior);
  receipt.protectiveRefusal = protectiveRefusal;
  check('ordinary disable after mapped draft save is refused409 with unchanged owner state', true);
  mark('pause_two_actual_publish_sends_after_enabled_taxonomy_resolution');
  let release; const gate = new Promise((resolve) => { release = resolve; });
  let bothPaused; const paused = new Promise((resolve) => { bothPaused = resolve; });
  const forwards = []; let released = false;
  cleanup.push(() => release());
  for (const [index, gateway] of gateways.entries()) {
    const originalSend = gateway.topologyClient.send.bind(gateway.topologyClient);
    gateway.topologyClient.send = (pattern, payload) => {
      if (pattern?.cmd !== 'camera-calibration.publish') return originalSend(pattern, payload);
      assert.equal(payload.resolvedAlertTypes[typeKey]?.enabled, true, 'pause_requires_actual_enabled_mapping');
      forwards.push({ gateway: index, publishRequestId: payload.body.publishRequestId, reviewedToken: payload.body.expectedDraftUpdatedAt, resolvedType: json(payload.resolvedAlertTypes[typeKey]), fetchedAt: new Date().toISOString() });
      if (forwards.length === 2) bothPaused();
      // Timing seam only; the original ClientProxy performs the actual TCP request/response.
      return defer(() => from(gate).pipe(mergeMap(() => { assert(released); return originalSend(pattern, payload); })));
    };
  }
  const outcomes = Promise.allSettled(gateways.map((gateway) => deadline(gateway.publish(tenantId, registryId, 'owned-d19-operator', reviewed), 'actual_publish_request', 45000)));
  await deadline(paused, 'both_publications_paused', 15000);
  assert.equal(forwards.length, 2); assert.deepEqual(await stored(models), prior);
  receipt.resolvedSnapshots = forwards;
  check('both actual Gateway requests pause after enabled Alerts TCP resolution before any Topology publication mutation', true);
  mark('actual_gateway_reference_guard_and_alerts_owner_disable_commit');
  releaseDisable();
  const disabledOutcome = await deadline(pendingDisable, 'actual_previously_started_type_disable');
  const disableRefusal = disabledOutcome.error ? safeError(disabledOutcome.error) : null;
  if (disableRefusal && disableRefusal.status !== 409) throw disabledOutcome.error;
  if (!disableRefusal) assert.equal(disabledOutcome.value.enabled, false);
  const disabledRow = await models.types.findOne({ tenantId, key: typeKey }).lean().maxTimeMS(10000);
  assert.equal(disabledRow.enabled, !!disableRefusal);
  receipt.disableOutcome = disableRefusal ? { refused: disableRefusal } : { enabled: disabledOutcome.value.enabled };
  assert((await gatewayDrawing.alertTypeReferences(tenantId, typeKey)).data.some(row => row.ruleId === 'queue-sync'));
  assert.deepEqual(await stored(models), prior);
  check('previously started disable either commits before release or owner refuses409 because mapped draft now exists', true);
  mark('release_both_requests_to_actual_topology_transaction'); released = true; release();
  const settled = await deadline(outcomes, 'released_publication_outcomes', 50000);
  receipt.outcomes = settled.map((outcome) => outcome.status === 'fulfilled' ? { status: 'fulfilled', calibrationVersion: outcome.value?.data?.calibrationVersion, result: json(outcome.value) } : { status: 'rejected', error: safeError(outcome.reason) });
  mark('cold_owner_and_published_rows_readback');
  const coldConnection = await connect();
  const coldModels = Object.fromEntries(Object.entries(models).map(([key, model]) => [key, coldConnection.model(model.modelName, model.schema)]));
  const after = await stored(coldModels);
  const coldTypes = await new TaxonomyOwner(coldModels.types).list(tenantId);
  const coldTypeEnabled = coldTypes.find((row) => row.key === typeKey)?.enabled;
  assert.equal(coldTypeEnabled, !!disableRefusal);
  const committed = after.calibrations.filter((row) => row.reviewedPublication?.publishRequestId === reviewed.publishRequestId);
  const activeMapped = after.rules.filter((row) => row.active === true && row.withdrawn === false && row.rule?.alertTypeKey === typeKey);
  const eventDelta = after.events.filter((event) => !prior.events.some((old) => old.eventId === event.eventId));
  const projectionDelta = after.projections.filter((row) => !prior.projections.some((old) => old.projectionSeq === row.projectionSeq));
  const safeRefusal = settled.every((row) => row.status === 'rejected' && [400, 409, 422].includes(row.reason?.getStatus?.() || row.reason?.statusCode || row.reason?.status)) && committed.length === 0 && activeMapped.length === 0 && JSON.stringify(after) === JSON.stringify(prior);
  const successful = settled.filter((row) => row.status === 'fulfilled');
  const dedup = successful.length === 2 && JSON.stringify(successful[0].value) === JSON.stringify(successful[1].value) && committed.length === 1 && committed[0].calibrationVersion === 2 && eventDelta.filter((event) => event.type === 'topology.cameraCalibration.upsert').length === 1 && projectionDelta.length === 1;
  check('concurrent identical reviewed publication has one immutable receipt, one new calibration event and one complete projection, or both safely refuse without mutation', dedup || safeRefusal);
  const consistentWinner = disableRefusal ? coldTypeEnabled === true && dedup : coldTypeEnabled === false && safeRefusal;
  check('raced owner winner is consistent: enabled type and deduplicated publication, or disabled type and unchanged refusal', consistentWinner);
  receipt.observed = { disabledType: { key: typeKey, enabled: false }, reviewedRequest: reviewed, committedPublications: committed.map((row) => ({ calibrationVersion: row.calibrationVersion, reviewedPublication: row.reviewedPublication, mappedRules: row.drawingRuleSet.rules.filter((rule) => rule.alertTypeKey === typeKey).map((rule) => ({ ruleId: rule.ruleId, alertTypeKey: rule.alertTypeKey })) })), activeMappedRules: activeMapped.map((row) => ({ ruleId: row.ruleId, ruleRevisionId: row.ruleRevisionId, calibrationVersion: row.calibrationVersion, alertTypeKey: row.rule.alertTypeKey })), newEventIds: eventDelta.map((event) => event.eventId), newProjectionSeqs: projectionDelta.map((row) => row.projectionSeq), concurrentDeduplication: dedup, safeRefusal };
  receipt.observed.disabledType.enabled = coldTypeEnabled;
  receipt.observed.consistentWinner = consistentWinner;
  if (!consistentWinner) receipt.finding = committed.length && activeMapped.length ? 'Actual Topology publication committed active mapped rules from Gateway enabled snapshots after the actual Alerts owner disabled that type. Cross-owner consistency decision required; no guessed source repair.' : 'Publication did not prove a safe taxonomy race refusal; inspect exact owner outcomes and retained cold rows.';
  receipt.status = receipt.checks.every((row) => row.passed) ? 'passed' : 'failed';
  if (receipt.status === 'failed') process.exitCode = 1;
}
(async () => {
  try { await deadline(execute(), 'D19_scenario', 150000); }
  catch (error) { receipt.status = 'failed'; receipt.error = safeError(error); process.exitCode = 1; }
  finally {
    try { await deadline((async () => { for (const close of cleanup.reverse()) await deadline(Promise.resolve().then(close), 'cleanup_handle', 15000); })(), 'cleanup_all', 30000); }
    catch (error) { receipt.cleanupError = safeError(error); receipt.status = 'failed'; process.exitCode = 1; }
    try { receipt.sourceHashes = hashes(); } catch (error) { receipt.hashError = safeError(error); receipt.sourceHashes = {}; receipt.status = 'failed'; process.exitCode = 1; }
    for (const file of ['artifacts/workflow-recovery-20261001/execution/drawing/taxonomy-publication-race-real-owner.cjs', 'libs/shared/src/domain/alert-type.ts', 'libs/shared/src/domain/camera-calibration.ts', 'libs/shared/src/domain/measurement-v2.ts', 'libs/shared/dist/domain/alert-type.js', 'libs/shared/dist/domain/camera-calibration.js', 'libs/shared/dist/domain/measurement-v2.js']) receipt.sourceHashes[file] = fs.existsSync(path.join(root, file)) ? createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex') : null;
    receipt.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(__dirname, `${database}.json`), JSON.stringify(receipt, null, 2) + '\n'); fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify({ status: receipt.status, database, checks: receipt.checks, finding: receipt.finding, error: receipt.error, artifact: path.basename(output) }));
    if (process.exitCode) process.exit(process.exitCode);
  }
})();

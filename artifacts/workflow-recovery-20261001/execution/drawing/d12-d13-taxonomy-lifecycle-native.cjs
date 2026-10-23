'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
const { createHash } = require('node:crypto');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { fs, path, root, product, sourceFiles, hashes, deadline, safeError, randomUUID, freePort, tcpOwner } = require('../ai-sync/runtime.cjs');
const { prepare } = require('../ai-sync/publication.cjs');

const runId = `drawing_d12_d13_${randomUUID().replaceAll('-', '')}`;
const tenantId = `drawing-d12-d13-${randomUUID()}`;
const databases = { topology: `${runId}_topology`, alerts: `${runId}_alerts` };
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const receiptPath = path.join(__dirname, `${runId}.json`);
const cleanup = [];
const json = value => JSON.parse(JSON.stringify(value));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const receipt = {
  runId, tenantId, databases, status: 'pending', stage: 'preflight', checks: [],
  limits: [
    'Actual compiled Alerts and Topology owner code, separate Mongo databases, loopback Nest TCP and real taxonomy reservation/fence protocol. No browser/HTTP/IAM/TLS/worker/inference proof.',
    'Synthetic UUID tenant/camera/site and header-only PNG. Database and rows are retained; no collection or database is dropped.',
    'This execution proves V2 draft references block invalidating taxonomy changes and allow deletion after the actual draft mapping is cleared. It does not manufacture an impossible persisted mapped-draft/disabled-type state.',
  ],
};
const check = name => receipt.checks.push({ name, passed: true });

async function connect(dbName, track = true) {
  const connection = await deadline(mongoose.createConnection(uri, { dbName, serverSelectionTimeoutMS: 8000, socketTimeoutMS: 20000 }).asPromise(), `mongo_${dbName}`);
  if (track) cleanup.push(() => connection.close());
  return connection;
}
function client(port) {
  const value = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } });
  cleanup.push(() => value.close());
  return value;
}
async function rpc(proxy, command, body = {}) {
  return firstValueFrom(proxy.send({ cmd: command }, { tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, ...body }).pipe(timeout(15000)));
}
async function rejected(promise, expectedStatus = 409) {
  let error;
  try { await promise; } catch (caught) { error = caught; }
  assert(error, `expected_actual_owner_${expectedStatus}_refusal`);
  const safe = safeError(error);
  assert.equal(safe.status, expectedStatus, JSON.stringify(safe));
  return safe;
}
function draftInput(draft) {
  return Object.fromEntries(['schemaVersion', 'frame', 'entranceLines', 'perimeterPolygons', 'ignoreRegions', 'detectionGate', 'drawingRuleSet', 'validationErrors'].filter(key => draft[key] !== undefined).map(key => [key, json(draft[key])]));
}
async function rows(connection, models) {
  const names = [...new Set(Object.values(models).map(model => model.collection.name))].sort();
  const result = {};
  for (const name of names) result[name] = json(await connection.db.collection(name).find({ tenantId }).sort({ _id: 1 }).toArray());
  return result;
}

async function execute() {
  for (const [service, files] of Object.entries({
    alerts: ['models/alert-type.model', 'models/taxonomy-operation.model', 'services/taxonomy-operation.service', 'services/alert-types.service', 'domains/alerts/alerts.controller', 'domains/alerts/alerts.service', 'http-rpc-exception.filter'],
    topology: ['domains/topology/topology.controller', 'domains/topology/topology.service', 'http-rpc-exception.filter'],
  })) for (const file of files) {
    const src = path.join(root, 'services', service, 'src', `${file}.ts`);
    const dist = path.join(root, 'services', service, 'dist', `${file}.js`);
    assert(fs.existsSync(src) && fs.existsSync(dist) && fs.statSync(dist).mtimeMs >= fs.statSync(src).mtimeMs, `fresh_owner_pair:${service}/${file}`);
  }
  for (const key of Object.keys(process.env)) if (/^(INTERNAL_SERVICE|TOPOLOGY|ANALYTICS_SERVICE|ALERTS_SERVICE|OPERATIONS_LEDGER)/.test(key) && /TOKEN|TLS|CERT|KEY/.test(key)) delete process.env[key];
  Object.assign(process.env, {
    INTERNAL_SERVICE_TOKEN: `owned-${randomUUID()}`, INTERNAL_SERVICE_TLS_ENABLED: 'false',
    TOPOLOGY_SERVICE_TLS_ENABLED: 'false', ALERTS_SERVICE_TLS_ENABLED: 'false', ANALYTICS_SERVICE_TLS_ENABLED: 'false',
    MEASUREMENT_V2_INGEST_ENABLED: 'true', MEASUREMENT_V2_RULE_ENGINE_MODE: 'active', MEASUREMENT_V2_TENANT_ALLOWLIST: tenantId,
    TOPOLOGY_SYNC_MQTT_ENABLED: 'false', TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK: 'false',
  });
  const topologyConnection = await connect(databases.topology);
  const alertsConnection = await connect(databases.alerts);
  for (const connection of [topologyConnection, alertsConnection]) {
    const hello = await connection.db.admin().command({ hello: 1 });
    assert.equal(hello.setName, 'workflowRecoveryLocal');
    assert.equal(hello.isWritablePrimary, true);
    assert.equal((await connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0, 'unique_owner_database_must_start_empty');
  }

  receipt.stage = 'actual_owner_setup';
  const publication = await deadline(prepare(topologyConnection, tenantId, cleanup), 'topology_fixture', 45000);
  const { models, owner, publish, taxonomy } = publication;
  const { AlertTypeEntity, AlertTypeSchema } = product('alerts', 'models/alert-type.model.js');
  const { TaxonomyOperationEntity, TaxonomyOperationSchema } = product('alerts', 'models/taxonomy-operation.model.js');
  const { TaxonomyOperationService } = product('alerts', 'services/taxonomy-operation.service.js');
  const { AlertTypesService } = product('alerts', 'services/alert-types.service.js');
  const { AlertsDomainService } = product('alerts', 'domains/alerts/alerts.service.js');
  const { AlertsDomainController } = product('alerts', 'domains/alerts/alerts.controller.js');
  const { HttpRpcExceptionFilter: AlertsFilter } = product('alerts', 'http-rpc-exception.filter.js');
  const { TopologyDomainService } = product('topology', 'domains/topology/topology.service.js');
  const { TopologyDomainController } = product('topology', 'domains/topology/topology.controller.js');
  const { HttpRpcExceptionFilter: TopologyFilter } = product('topology', 'http-rpc-exception.filter.js');

  const typeModel = alertsConnection.model(AlertTypeEntity.name, AlertTypeSchema);
  const operationModel = alertsConnection.model(TaxonomyOperationEntity.name, TaxonomyOperationSchema);
  await Promise.all([typeModel.init(), operationModel.init()]);
  const taxonomyOperations = new TaxonomyOperationService(operationModel, typeModel);
  cleanup.push(() => taxonomyOperations.onModuleDestroy());
  const typesOwner = new AlertTypesService(typeModel, taxonomyOperations);
  const alertsDomain = new AlertsDomainService(undefined, typesOwner, undefined, undefined, undefined);
  const alertsPort = await freePort();
  const alertsApp = await tcpOwner([AlertsDomainController], [{ provide: AlertsDomainService, useValue: alertsDomain }], alertsPort, new AlertsFilter());
  cleanup.push(() => alertsApp.close());
  const alertsClient = client(alertsPort);

  const dependencies = Array(18).fill(undefined);
  dependencies[5] = owner;
  dependencies[12] = owner.aiRuleCriteria;
  dependencies[13] = owner.drawingRevisions;
  dependencies[17] = taxonomy;
  const topologyPort = await freePort();
  const topologyApp = await tcpOwner([TopologyDomainController], [{ provide: TopologyDomainService, useValue: new TopologyDomainService(...dependencies) }], topologyPort, new TopologyFilter());
  cleanup.push(() => topologyApp.close());
  const topologyClient = client(topologyPort);
  Object.assign(process.env, { TOPOLOGY_SERVICE_HOST: '127.0.0.1', TOPOLOGY_SERVICE_PORT: String(topologyPort), ALERTS_SERVICE_HOST: '127.0.0.1', ALERTS_SERVICE_PORT: String(alertsPort) });

  receipt.stage = 'actual_unmapped_published_baseline';
  const baseline = await publish(1);
  receipt.baselineCalibrationVersion = baseline.result.data.calibrationVersion;
  const key = `d12_owned_${randomUUID().slice(0, 8)}`;
  const created = await rpc(alertsClient, 'alert-types.create', { body: { key, label: 'D12 Native Type', category: 'operational', enabled: true, scope: { cameraIds: ['video-camera-sync'] }, defaultSeverity: 'medium', notifications: { whatsapp: [], email: [] } } });
  receipt.createdType = { id: created.id, key: created.key, enabled: created.enabled, scope: created.scope };
  const emptyTypes = await rpc(alertsClient, 'alert-types.list');
  assert(emptyTypes.some(row => row.key === key && row.enabled === true));
  const beforeDraft = (await rpc(topologyClient, 'camera-calibration.get', { registryId: 'camera-sync' })).data.draft;
  assert(beforeDraft?.drawingRuleSet?.rules?.length, 'actual_published_baseline_contains_v2_rules');
  const input = draftInput(beforeDraft);
  for (const geometry of [...input.entranceLines, ...input.perimeterPolygons]) if (geometry.rule) delete geometry.rule.alertTypeKey;
  for (const rule of input.drawingRuleSet.rules) delete rule.alertTypeKey;
  input.drawingRuleSet.rules[0].alertTypeKey = key;
  const saved = await rpc(topologyClient, 'camera-calibration.draft.save', { registryId: 'camera-sync', actorId: 'owned-d12-operator', body: { ...input, expectedDraftUpdatedAt: beforeDraft.audit?.updatedAt ?? null } });
  receipt.mappedDraft = { updatedAt: saved.data.audit.updatedAt, ruleId: saved.data.drawingRuleSet.rules[0].ruleId, alertTypeKey: saved.data.drawingRuleSet.rules[0].alertTypeKey };
  const refs = await rpc(topologyClient, 'drawing-rule.alert-type-references', { alertTypeKey: key });
  assert(refs.data.some(row => row.status === 'draft' && row.ruleId === 'queue-sync'));
  receipt.referenceCount = refs.data.length;
  const topologyBefore = await rows(topologyConnection, models);
  const typeBefore = json(await typeModel.findOne({ tenantId, key }).lean());
  assert(typeBefore?.enabled !== false);

  receipt.stage = 'actual_in_use_invalidations_refused';
  receipt.refusals = [];
  for (const [name, command, body] of [
    ['disable', 'alert-types.update', { enabled: false }],
    ['narrow-camera-scope', 'alert-types.update', { scope: { cameraIds: ['other-camera'] } }],
    ['rename-key', 'alert-types.update', { key: `${key}_renamed` }],
    ['delete', 'alert-types.delete', undefined],
  ]) {
    const refusal = await rejected(rpc(alertsClient, command, { id: created.id, ...(body ? { body } : {}) }));
    const rowAfter = await typeModel.findOne({ tenantId, key }).lean();
    assert.deepEqual(json(rowAfter), typeBefore, `${name}_must_leave_alert_type_unchanged`);
    const topologyAfter = await rows(topologyConnection, models);
    for (const name of Object.keys(topologyBefore)) if (name !== 'taxonomy_fences') assert.deepEqual(topologyAfter[name], topologyBefore[name], `${name}_must_leave_topology_business_rows_unchanged`);
    receipt.refusals.push({ operation: name, ...refusal, typeStillEnabled: rowAfter.enabled !== false });
  }
  check('actual V2 draft reference refuses disable, camera-scope narrowing, key rename and deletion with unchanged taxonomy and Topology business rows');

  receipt.stage = 'actual_reference_clear_and_delete';
  const current = (await rpc(topologyClient, 'camera-calibration.get', { registryId: 'camera-sync' })).data.draft;
  const cleared = draftInput(current);
  for (const geometry of [...cleared.entranceLines, ...cleared.perimeterPolygons]) if (geometry.rule) delete geometry.rule.alertTypeKey;
  for (const rule of cleared.drawingRuleSet.rules) delete rule.alertTypeKey;
  const savedCleared = await rpc(topologyClient, 'camera-calibration.draft.save', { registryId: 'camera-sync', actorId: 'owned-d12-operator', body: { ...cleared, expectedDraftUpdatedAt: current.audit.updatedAt } });
  assert.equal(savedCleared.data.drawingRuleSet.rules[0].alertTypeKey, undefined);
  const noRefs = await rpc(topologyClient, 'drawing-rule.alert-type-references', { alertTypeKey: key });
  assert.equal(noRefs.data.length, 0);
  const deleted = await rpc(alertsClient, 'alert-types.delete', { id: created.id });
  assert.deepEqual(deleted, { id: created.id, deleted: true });
  const coldTypesConnection = await connect(databases.alerts, false);
  const coldTopologyConnection = await connect(databases.topology, false);
  const coldTypeModel = coldTypesConnection.model(AlertTypeEntity.name, AlertTypeSchema);
  const coldOperationModel = coldTypesConnection.model(TaxonomyOperationEntity.name, TaxonomyOperationSchema);
  const coldCalibrationModel = coldTopologyConnection.model(models.calibrations.modelName, models.calibrations.schema);
  const coldFenceModel = coldTopologyConnection.model(models.taxonomyFences.modelName, models.taxonomyFences.schema);
  receipt.cold = {
    alertTypeExists: Boolean(await coldTypeModel.findOne({ tenantId, key }).lean()),
    operations: json(await coldOperationModel.find({ tenantId, 'expected.key': key }).sort({ createdAt: 1 }).lean()),
    pendingTopologyFences: await coldFenceModel.countDocuments({ tenantId, pendingOperationId: { $exists: true } }),
    draft: json((await coldCalibrationModel.findOne({ tenantId, status: 'draft' }).lean())?.drawingRuleSet),
  };
  await coldTypesConnection.close();
  await coldTopologyConnection.close();
  assert.equal(receipt.cold.alertTypeExists, false);
  assert.equal(receipt.cold.pendingTopologyFences, 0);
  assert(receipt.cold.operations.some(row => row.kind === 'delete' && row.status === 'applied' && row.finishedAt));
  check('after the actual V2 draft reference is removed, actual deletion succeeds and cold owners show no type or pending fence');

  receipt.loadedSourceDistHashes = hashes();
  receipt.loadedProductPairs = [...sourceFiles].filter(file => file.startsWith('services/') && file.includes('/src/')).sort();
  for (const [file, digest] of Object.entries(receipt.loadedSourceDistHashes)) assert.equal(sha(fs.readFileSync(path.join(root, file))), digest, `loaded_file_changed_during_run:${file}`);
  receipt.status = 'passed';
}

(async () => {
  try { await deadline(execute(), 'D12_D13_taxonomy_owner_lifecycle', 180000); }
  catch (error) { receipt.status = 'failed'; receipt.error = safeError(error); process.exitCode = 1; }
  finally {
    for (const close of cleanup.reverse()) try { await deadline(Promise.resolve().then(close), 'owned_cleanup', 15000); } catch (error) { receipt.cleanupError = safeError(error); receipt.status = 'failed'; process.exitCode = 1; }
    receipt.finishedAt = new Date().toISOString();
    receipt.runnerSha256 = sha(fs.readFileSync(__filename));
    fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
    console.log(JSON.stringify({ status: receipt.status, runId, tenantId, databases, checks: receipt.checks, error: receipt.error, receipt: path.basename(receiptPath) }));
    if (process.exitCode) process.exit(process.exitCode);
  }
})();

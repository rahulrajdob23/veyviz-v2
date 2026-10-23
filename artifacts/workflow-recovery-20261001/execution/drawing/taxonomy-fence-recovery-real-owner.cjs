'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const { createConnection } = require('mongoose');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
const { createHash } = require('node:crypto');
const { fs, path, root, product, hashes, deadline, safeError, randomUUID, freePort, tcpOwner } = require('../ai-sync/runtime.cjs');
const { prepare } = require('../ai-sync/publication.cjs');

const runId = `workflow_d19_recovery_${randomUUID().replaceAll('-', '')}`;
const databases = { topology: `${runId}_topology`, alerts: `${runId}_alerts` };
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const tenantId = 'tenant-d19-recovery';
const registryId = 'camera-sync';
const cleanup = [];
const json = value => JSON.parse(JSON.stringify(value));
const receipt = {
  capturedAt: new Date().toISOString(), runId, databases, status: 'pending', checks: [], timeline: [],
  proofLimits: [
    'Actual compiled Alerts and Topology controllers/domain owners, separate owner databases, native Mongo transactions, reciprocal Nest TCP and persisted terminal receipts. No cross-owner collection reads in product code.',
    'Loopback plaintext internal RPC with an ephemeral in-memory token and synthetic tenant/principal/camera/header-only PNG. No HTTP/IAM/browser/native-app, real TLS, inference, worker-application, deployment or notification proof.',
    'ACK seams execute the original TCP request or real Mongo transaction first, then discard its acknowledgment. They never return fabricated domain success. Reservation gates alter timing only.',
    'Cold recovery means fresh owner/model instances on a new Mongo connection and the actual autonomous adaptive poller. This is not a full process restart. Native cold reads independently inspect both databases.',
    'The shared capability-only Analytics fixture answers its actual capability handler; no Analytics projection application or Operations Ledger effect is claimed.',
    'Mapped draft creation is itself fenced. A successful disable cannot legitimately coexist with a later saved mapped draft; this runner does not manufacture that impossible state to claim a stale-publication race.',
  ],
};
const mark = stage => { receipt.stage = stage; receipt.timeline.push({ stage, at: new Date().toISOString() }); };
const pass = name => receipt.checks.push({ name, passed: true });
const draftInput = draft => Object.fromEntries(['schemaVersion', 'frame', 'entranceLines', 'perimeterPolygons', 'ignoreRegions', 'detectionGate', 'drawingRuleSet', 'validationErrors'].filter(key => draft[key] !== undefined).map(key => [key, json(draft[key])]));
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function connect(owner, registerCleanup = true) {
  const connection = await deadline(createConnection(uri, { dbName: databases[owner], serverSelectionTimeoutMS: 8000, socketTimeoutMS: 20000 }).asPromise(), `mongo_${owner}`);
  if (registerCleanup) cleanup.push(() => connection.close());
  return connection;
}
function client(port) {
  const value = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } });
  cleanup.push(() => value.close()); return value;
}
async function rpc(client, command, payload = {}) {
  return firstValueFrom(client.send({ cmd: command }, { tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, ...payload }).pipe(timeout(15000)));
}
async function refused(promise, statuses, messagePart) {
  let error;
  try { await promise; } catch (caught) { error = caught; }
  assert(error, 'expected actual owner refusal');
  const safe = safeError(error);
  assert(statuses.includes(safe.status), JSON.stringify(safe));
  if (messagePart) assert(safe.message.includes(messagePart), JSON.stringify(safe));
  return safe;
}
async function eventually(predicate, label, ms = 70000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const result = await predicate(); if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error(`deadline:${label}`);
}
async function nativeRows(owner, collections) {
  const connection = await connect(owner, false);
  try { return Object.fromEntries(await Promise.all(collections.map(async name => [name, json(await connection.db.collection(name).find({}).sort({ _id: 1 }).toArray())]))); }
  finally { await connection.close(); }
}
async function execute() {
  mark('preflight_distinct_empty_owner_databases');
  for (const [service, file] of [
    ['alerts', 'services/taxonomy-operation.service'], ['alerts', 'services/alert-types.service'], ['alerts', 'domains/alerts/alerts.controller'], ['alerts', 'domains/alerts/alerts.service'],
    ['alerts', 'models/taxonomy-operation.model'], ['alerts', 'models/alert-type.model'], ['topology', 'models/taxonomy-fence.model'],
    ['topology', 'services/taxonomy-fence.service'], ['topology', 'services/camera-calibrations.service'], ['topology', 'services/drawing-revisions.service'], ['topology', 'services/ai-rule-criteria.service'], ['topology', 'domains/topology/topology.controller'], ['topology', 'domains/topology/topology.service'],
  ]) {
    const source = path.join(root, 'services', service, 'src', `${file}.ts`);
    const compiled = path.join(root, 'services', service, 'dist', `${file}.js`);
    assert(fs.existsSync(compiled) && fs.statSync(compiled).mtimeMs >= fs.statSync(source).mtimeMs, `fresh_compiled_owner_required:${service}/${file}`);
  }
  for (const key of Object.keys(process.env)) if (/^(INTERNAL_SERVICE|TOPOLOGY|ANALYTICS_SERVICE|ALERTS_SERVICE|OPERATIONS_LEDGER)/.test(key) && /TOKEN|TLS|CERT|KEY/.test(key)) delete process.env[key];
  Object.assign(process.env, {
    INTERNAL_SERVICE_TOKEN: `owned-${randomUUID()}`, INTERNAL_SERVICE_TLS_ENABLED: 'false', TOPOLOGY_SERVICE_TLS_ENABLED: 'false', ALERTS_SERVICE_TLS_ENABLED: 'false', ANALYTICS_SERVICE_TLS_ENABLED: 'false',
    MEASUREMENT_V2_INGEST_ENABLED: 'true', MEASUREMENT_V2_RULE_ENGINE_MODE: 'active', MEASUREMENT_V2_TENANT_ALLOWLIST: tenantId, TOPOLOGY_SYNC_OUTBOX_NON_TRANSACTIONAL_FALLBACK: 'false', TOPOLOGY_SYNC_MQTT_ENABLED: 'false',
  });
  const topologyConnection = await connect('topology'); const alertsConnection = await connect('alerts');
  assert.notEqual(topologyConnection.name, alertsConnection.name);
  for (const connection of [topologyConnection, alertsConnection]) {
    const hello = await connection.db.admin().command({ hello: 1 });
    assert.equal(hello.setName, 'workflowRecoveryLocal'); assert.equal(hello.isWritablePrimary, true);
    assert.equal((await connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0);
  }
  const publication = await deadline(prepare(topologyConnection, tenantId, cleanup), 'actual_topology_setup', 45000);
  const { owner, models, taxonomy } = publication;
  const { AlertTypeEntity, AlertTypeSchema } = product('alerts', 'models/alert-type.model.js');
  const { TaxonomyOperationEntity, TaxonomyOperationSchema } = product('alerts', 'models/taxonomy-operation.model.js');
  const { TaxonomyOperationService } = product('alerts', 'services/taxonomy-operation.service.js');
  const { AlertTypesService } = product('alerts', 'services/alert-types.service.js');
  const { AlertsDomainService } = product('alerts', 'domains/alerts/alerts.service.js');
  const { AlertsDomainController } = product('alerts', 'domains/alerts/alerts.controller.js');
  const { HttpRpcExceptionFilter: AlertsFilter } = product('alerts', 'http-rpc-exception.filter.js');
  function operationOwner(connection) {
    const types = connection.models[AlertTypeEntity.name] || connection.model(AlertTypeEntity.name, AlertTypeSchema);
    const operations = connection.models[TaxonomyOperationEntity.name] || connection.model(TaxonomyOperationEntity.name, TaxonomyOperationSchema);
    const service = new TaxonomyOperationService(operations, types);
    cleanup.push(() => service.onModuleDestroy());
    return { service, types, operations, owner: new AlertTypesService(types, service) };
  }
  const alerts = [operationOwner(alertsConnection), operationOwner(await connect('alerts'))];
  await alerts[0].types.init(); await alerts[0].operations.init();
  const alertPorts = [await freePort(), await freePort()];
  const alertClients = [];
  for (let i = 0; i < 2; i++) {
    const domain = new AlertsDomainService(undefined, alerts[i].owner, undefined, undefined, undefined);
    const app = await tcpOwner([AlertsDomainController], [{ provide: AlertsDomainService, useValue: domain }], alertPorts[i], new AlertsFilter());
    cleanup.push(() => app.close()); alertClients.push(client(alertPorts[i]));
  }
  const { TopologyDomainService } = product('topology', 'domains/topology/topology.service.js');
  const { TopologyDomainController } = product('topology', 'domains/topology/topology.controller.js');
  const { HttpRpcExceptionFilter: TopologyFilter } = product('topology', 'http-rpc-exception.filter.js');
  const dependencies = Array(18).fill(undefined);
  dependencies[5] = owner; dependencies[12] = owner.aiRuleCriteria; dependencies[13] = owner.drawingRevisions; dependencies[17] = taxonomy;
  const topologyPort = await freePort();
  const topologyApp = await tcpOwner([TopologyDomainController], [{ provide: TopologyDomainService, useValue: new TopologyDomainService(...dependencies) }], topologyPort, new TopologyFilter());
  cleanup.push(() => topologyApp.close()); const topologyClient = client(topologyPort);
  Object.assign(process.env, { TOPOLOGY_SERVICE_HOST: '127.0.0.1', TOPOLOGY_SERVICE_PORT: String(topologyPort), ALERTS_SERVICE_HOST: '127.0.0.1', ALERTS_SERVICE_PORT: String(alertPorts[0]) });
  const baseline = await publication.publish(1); assert.equal(baseline.result.data.calibrationVersion, 1);
  const topologyCollections = [...new Set(Object.values(models).map(model => model.collection.name))];
  const snapshot = () => nativeRows('topology', topologyCollections);
  const newType = label => rpc(alertClients[0], 'alert-types.create', { body: { key: `owned_${label}_${randomUUID().slice(0, 8)}`, label, category: 'operational', enabled: true, scope: { cameraIds: [registryId, 'camera-sibling'] } } });
  async function saveMapping(key) {
    const current = (await rpc(topologyClient, 'camera-calibration.get', { registryId })).data.draft;
    const body = draftInput(current);
    for (const geometry of [...body.entranceLines, ...body.perimeterPolygons]) delete geometry.rule.alertTypeKey;
    for (const rule of body.drawingRuleSet.rules) delete rule.alertTypeKey;
    if (key) body.drawingRuleSet.rules[0].alertTypeKey = key; // V2-only reference: deliberately absent from geometry.
    return rpc(topologyClient, 'camera-calibration.draft.save', { registryId, body: { ...body, expectedDraftUpdatedAt: current.audit.updatedAt }, actorId: 'owned-d19-recovery-operator' });
  }
  const operationFor = key => alerts[0].operations.findOne({ tenantId, 'expected.key': key }).lean();
  async function coldFinished(key) {
    const cold = operationOwner(await connect('alerts'));
    cold.service.onApplicationBootstrap();
    try { return await eventually(async () => {
      const row = await cold.operations.findOne({ tenantId, 'expected.key': key }).lean();
      return row?.finishedAt ? row : false;
    }, `autonomous_receipt_${key}`); }
    finally { await cold.service.onModuleDestroy(); }
  }

  for (const fault of ['reserve_ack', 'commit_ack', 'finish_ack']) {
    mark(`lost_${fault}_then_cold_autonomous_drain`);
    const type = await newType(fault); const operations = alerts[0].service;
    const originalSend = operations.send.bind(operations);
    const originalStart = alerts[0].operations.db.startSession.bind(alerts[0].operations.db);
    let injected = false;
    if (fault === 'commit_ack') alerts[0].operations.db.startSession = async (...args) => {
      const session = await originalStart(...args); const originalTransaction = session.withTransaction.bind(session);
      session.withTransaction = async (...transactionArgs) => {
        const result = await originalTransaction(...transactionArgs);
        if (!injected) { injected = true; throw new Error('fixture_lost_actual_commit_ack'); }
        return result;
      };
      return session;
    };
    else operations.send = async (command, operation) => {
      const ack = await originalSend(command, operation);
      if (!injected && operation.expected.key === type.key && command === (fault === 'reserve_ack' ? 'taxonomy.mutation.reserve' : 'taxonomy.mutation.finish')) { injected = true; throw new Error(`fixture_lost_${fault}`); }
      return ack;
    };
    let rejection;
    try { rejection = await refused(rpc(alertClients[0], 'alert-types.update', { id: type.id, body: { enabled: false } }), [503]); }
    finally { operations.send = originalSend; alerts[0].operations.db.startSession = originalStart; }
    assert(injected);
    const before = await operationFor(type.key); assert(before && !before.finishedAt);
    const beforeType = json(await alerts[0].types.findOne({ tenantId, key: type.key }).lean());
    assert.equal(before.status, fault === 'reserve_ack' ? 'pending' : 'applied');
    assert.equal(beforeType.enabled, fault === 'reserve_ack');
    await operations.onModuleDestroy(); // The original recovery instance is stopped before replacement.
    const cold = await coldFinished(type.key);
    assert.equal(cold.status, 'applied'); assert(cold.finishedAt);
    const afterType = json(await alerts[0].types.findOne({ tenantId, key: type.key }).lean()); assert.equal(afterType.enabled, false);
    if (fault !== 'reserve_ack') assert.deepEqual(afterType, beforeType, 'recovery must not repeat committed mutation');
    assert.equal(await models.taxonomyFences.countDocuments({ tenantId, pendingOperationId: before._id }), 0);
    const late = await rpc(topologyClient, 'taxonomy.mutation.reserve', { operationId: before._id, keys: before.keys });
    assert.equal(late.status, 'finished'); assert.equal(await models.taxonomyFences.countDocuments({ tenantId, pendingOperationId: before._id }), 0);
    (receipt.recovery ??= []).push({ fault, refusal: rejection, operationId: before._id, beforeStatus: before.status, afterStatus: cold.status, nextAttemptAt: before.nextAttemptAt, finishedAt: cold.finishedAt, coldTypeHash: hash(afterType), replayStatus: late.status });
    pass(`${fault}: actual durable outcome survives lost ACK; fresh-connection autonomous drain finishes without repeat or stale relock`);
  }

  mark('mutation_reservation_wins_before_mapped_draft_and_forged_finish');
  const winner = await newType('reservation_winner');
  let release; const gate = new Promise(resolve => { release = resolve; }); cleanup.push(() => release());
  let reached; const entered = new Promise(resolve => { reached = resolve; });
  const realSend = alerts[0].service.send.bind(alerts[0].service);
  alerts[0].service.send = async (command, operation) => {
    const ack = await realSend(command, operation);
    if (command === 'taxonomy.mutation.reserve' && operation.expected.key === winner.key) { reached(operation); await gate; }
    return ack;
  };
  const disable = rpc(alertClients[0], 'alert-types.update', { id: winner.id, body: { enabled: false } }).then(value => ({ value }), error => ({ error }));
  const pending = await deadline(entered, 'actual_reserved_intent');
  const beforePending = await snapshot();
  receipt.pendingFinishRefusals = [];
  for (const payload of [
    { operationId: pending._id, keys: pending.keys },
    { operationId: pending._id, keys: pending.keys, tenantId: 'foreign-tenant' },
    { operationId: pending._id, keys: [`${winner.key}_wrong`] },
    { operationId: `missing-${randomUUID()}`, keys: pending.keys },
  ]) receipt.pendingFinishRefusals.push(await refused(rpc(topologyClient, 'taxonomy.mutation.finish', payload), [409]));
  assert.deepEqual(await snapshot(), beforePending);
  pass('pending, missing, wrong-tenant and wrong-key finish RPCs leave actual reserved fences unchanged');
  receipt.pendingDraftRefusal = await refused(saveMapping(winner.key), [409]);
  assert.deepEqual(await snapshot(), beforePending);
  pass('completed reservation blocks V2-only mapped draft save without any partial Topology write');
  release(); const disabled = await deadline(disable, 'release_reserved_mutation'); alerts[0].service.send = realSend;
  if (disabled.error) throw disabled.error; assert.equal(disabled.value.enabled, false);
  receipt.disabledDraftRefusal = await refused(saveMapping(winner.key), [400], 'disabled');
  const current = (await rpc(topologyClient, 'camera-calibration.get', { registryId })).data;
  const rule = json(current.published.drawingRuleSet.rules[0]);
  receipt.staleMappingRefusal = await refused(rpc(topologyClient, 'drawing-rule.activate', {
    registryId, body: { ...rule, calibrationVersion: 1, ruleId: `disabled-rule-${randomUUID()}`, alertTypeKey: winner.key },
    alertType: { key: winner.key, enabled: true },
  }), [400], 'disabled');
  const finishedWinner = await operationFor(winner.key); assert.equal(finishedWinner.status, 'applied'); assert(finishedWinner.finishedAt);
  const coldWinner = await nativeRows('alerts', ['alert_types']);
  assert.equal(coldWinner.alert_types.find(row => row.key === winner.key && row.tenantId === tenantId).enabled, false);
  const activeFences = await models.taxonomyFences.find({ tenantId, pendingOperationId: { $exists: true } }).lean(); assert.equal(activeFences.length, 0);
  pass('disabled owner state survives cold reads and rejects stale-enabled mapped activation after fence release');

  mark('v2_only_draft_protects_disable_scope_key_and_delete');
  const guarded = await newType('v2_draft'); await saveMapping(guarded.key);
  const refs = await rpc(topologyClient, 'drawing-rule.alert-type-references', { alertTypeKey: guarded.key });
  assert(refs.data.some(row => row.status === 'draft' && row.ruleId === 'queue-sync'));
  const guardedBefore = await snapshot(); const typeBefore = json(await alerts[0].types.findOne({ tenantId, key: guarded.key }).lean());
  receipt.protectedMutations = [];
  for (const [command, body] of [
    ['alert-types.update', { enabled: false }], ['alert-types.update', { scope: { cameraIds: ['elsewhere'] } }],
    ['alert-types.update', { key: `${guarded.key}_remapped` }], ['alert-types.delete', undefined],
  ]) receipt.protectedMutations.push({ command, refusal: await refused(rpc(alertClients[0], command, { id: guarded.id, ...(body ? { body } : {}) }), [409]) });
  assert.deepEqual(json(await alerts[0].types.findOne({ tenantId, key: guarded.key }).lean()), typeBefore);
  // Refusal receipts are expected additions; no Drawing business row/outbox may change.
  const guardedAfter = await snapshot(); delete guardedBefore.taxonomy_fences; delete guardedAfter.taxonomy_fences;
  assert.deepEqual(guardedAfter, guardedBefore);
  pass('V2-only draft reference refuses disable, scope narrowing, key remap and deletion at actual Alerts owner');
  await saveMapping(undefined);
  await rpc(alertClients[0], 'alert-types.delete', { id: guarded.id });
  assert.equal(await alerts[0].types.countDocuments({ tenantId, key: guarded.key }), 0);
  pass('removing the V2 draft reference allows a fresh delete after prior terminal refusal');

  mark('two_alerts_replicas_share_one_durable_operation');
  const replicated = await newType('replicas');
  let releaseReplicas; const replicaGate = new Promise(resolve => { releaseReplicas = resolve; }); cleanup.push(() => releaseReplicas());
  let both; const bothEntered = new Promise(resolve => { both = resolve; }); const seen = [];
  const sends = alerts.map(value => value.service.send.bind(value.service));
  for (const [i, value] of alerts.entries()) value.service.send = async (command, operation) => {
    if (command === 'taxonomy.mutation.reserve' && operation.expected.key === replicated.key) { seen.push({ replica: i, operationId: operation._id }); if (seen.length === 2) both(); await replicaGate; }
    return sends[i](command, operation);
  };
  const attempts = Promise.allSettled(alertClients.map(c => rpc(c, 'alert-types.update', { id: replicated.id, body: { enabled: false } })));
  await deadline(bothEntered, 'both_replicas_reached_reservation'); assert.equal(new Set(seen.map(row => row.operationId)).size, 1);
  releaseReplicas(); const replicaResults = await attempts;
  alerts.forEach((value, i) => { value.service.send = sends[i]; });
  for (const result of replicaResults) if (result.status === 'rejected') assert.equal(safeError(result.reason).status, 503);
  const replicaReceipt = await coldFinished(replicated.key);
  assert.equal(replicaReceipt.status, 'applied'); assert.equal(await alerts[0].operations.countDocuments({ tenantId, 'expected.key': replicated.key }), 1);
  assert.equal((await alerts[0].types.findOne({ tenantId, key: replicated.key }).lean()).enabled, false);
  receipt.replicaRace = { seen, outcomes: replicaResults.map(row => row.status === 'fulfilled' ? { status: row.status, enabled: row.value.enabled } : { status: row.status, error: safeError(row.reason) }), operationId: replicaReceipt._id };
  pass('two actual Alerts replicas converge on one immutable operation and one committed disabled row');

  mark('legacy_mapped_activation_and_rebind_use_current_owner');
  const legacyType = await newType('legacy');
  const legacyRegistry = 'camera-sibling';
  const captured = await owner.calibrationFrames.create(tenantId, legacyRegistry, { streamVariant: 'hd_ai', width: 640, height: 360, rotationDegrees: 0, mirrored: false, capturedAt: new Date().toISOString(), mimeType: 'image/png', imageBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString('base64') });
  const body = { frame: { sourceFrameId: captured.data.frameId, frameHash: captured.data.frameHash, streamVariant: 'hd_ai', width: 640, height: 360, rotationDegrees: 0, mirrored: false }, entranceLines: [], ignoreRegions: [], perimeterPolygons: [{ id: 'legacy-queue', name: 'Legacy queue', areaType: 'queue', points: [{ x: 0.1, y: 0.1 }, { x: 0.6, y: 0.1 }, { x: 0.6, y: 0.6 }], rule: { ruleId: 'legacy-queue-rule', intent: 'queue_zone', objectClass: 'person', countBehavior: 'count_latest', alertTypeKey: legacyType.key } }], expectedDraftUpdatedAt: null };
  const legacyDraft = await rpc(topologyClient, 'camera-calibration.draft.save', { registryId: legacyRegistry, body });
  await rpc(topologyClient, 'camera-calibration.publish', { registryId: legacyRegistry, body: { expectedDraftUpdatedAt: legacyDraft.data.audit.updatedAt, publishRequestId: `legacy-${randomUUID()}` }, resolvedAlertTypes: { [legacyType.key]: { key: legacyType.key, enabled: false } } });
  // Native input schema requires a hash; activateRevision recomputes the authoritative committed hash.
  await rpc(topologyClient, 'ai-rule-criteria.activate', { registryId: legacyRegistry, body: { tenantId, siteId: 'site-sync', registryId: legacyRegistry, cameraId: 'video-camera-sibling', calibrationVersion: 1, geometryId: 'legacy-queue', ruleId: 'legacy-queue-rule', criteriaRevisionId: `criteria_${randomUUID()}`, criteriaHash: `sha256:${'0'.repeat(64)}`, intent: 'queue_zone', enabled: true, severity: 'medium', queueDepthThreshold: 10, objectClass: 'person', countBehavior: 'count_latest', schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' }, alertTypeKey: legacyType.key }, alertType: { key: legacyType.key, enabled: false } });
  const legacyCurrent = (await rpc(topologyClient, 'camera-calibration.get', { registryId: legacyRegistry })).data.draft;
  const legacySecond = await rpc(topologyClient, 'camera-calibration.draft.save', { registryId: legacyRegistry, body: { ...draftInput(legacyCurrent), expectedDraftUpdatedAt: legacyCurrent.audit.updatedAt } });
  await rpc(topologyClient, 'camera-calibration.publish', { registryId: legacyRegistry, body: { expectedDraftUpdatedAt: legacySecond.data.audit.updatedAt, publishRequestId: `legacy-${randomUUID()}` }, resolvedAlertTypes: { [legacyType.key]: { key: legacyType.key, enabled: false } } });
  const criteria = await models.criteria.find({ tenantId, registryId: legacyRegistry, active: true }).lean();
  assert.equal(criteria.length, 1); assert.equal(criteria[0].calibrationVersion, 2); assert.equal(criteria[0].criteria.alertTypeKey, legacyType.key);
  await refused(rpc(alertClients[0], 'alert-types.update', { id: legacyType.id, body: { scope: { cameraIds: ['elsewhere'] } } }), [409]);
  pass('legacy mapped publication, activation and rebind resolve actual current taxonomy; legacy references refuse scope invalidation');

  mark('independent_cold_final_receipts');
  receipt.cold = { topology: await snapshot(), alerts: await nativeRows('alerts', ['alert_types', 'taxonomy_operations']) };
  assert.equal(receipt.cold.topology.taxonomy_fences.filter(row => row.pendingOperationId).length, 0);
  assert.equal(receipt.cold.alerts.taxonomy_operations.filter(row => !row.finishedAt).length, 0);
  const receiptById = new Map(receipt.cold.alerts.taxonomy_operations.map(row => [row._id, row]));
  for (const operation of receiptById.values()) if (operation.status === 'applied') {
    const actual = receipt.cold.alerts.alert_types.find(row => row._id === operation.expected.rowId && row.tenantId === tenantId);
    if (operation.kind === 'delete') assert.equal(actual, undefined);
    else assert.deepEqual(actual, operation.result);
  }
  for (const fence of receipt.cold.topology.taxonomy_fences.filter(row => row.operationId)) {
    const operation = receiptById.get(fence.operationId); assert(operation);
    assert.deepEqual(fence.keys, operation.keys);
    assert(['applied', 'rejected'].includes(operation.status));
    assert(['finished', 'rejected'].includes(fence.status));
  }
  pass('cold separate databases contain matching terminal operations/fences with no pending recovery work');
  receipt.status = 'passed';
}

(async () => {
  try { await deadline(execute(), 'D19_recovery_protocol', 480000); }
  catch (error) { receipt.status = 'failed'; receipt.error = safeError(error); process.exitCode = 1; }
  finally {
    try { for (const close of cleanup.reverse()) await deadline(Promise.resolve().then(close), 'owned_cleanup', 15000); }
    catch (error) { receipt.cleanupError = safeError(error); receipt.status = 'failed'; process.exitCode = 1; }
    try { receipt.sourceHashes = hashes(); } catch (error) { receipt.hashError = safeError(error); receipt.sourceHashes = {}; receipt.status = 'failed'; process.exitCode = 1; }
    receipt.sourceHashes[path.relative(root, __filename).replaceAll('\\', '/')] = createHash('sha256').update(fs.readFileSync(__filename)).digest('hex');
    receipt.finishedAt = new Date().toISOString();
    const output = path.join(__dirname, 'taxonomy-fence-recovery-real-owner.json');
    fs.writeFileSync(path.join(__dirname, `${runId}.json`), JSON.stringify(receipt, null, 2) + '\n');
    fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify({ status: receipt.status, runId, databases, checks: receipt.checks, error: receipt.error, artifact: path.basename(output) }));
    if (process.exitCode) process.exit(process.exitCode);
  }
})();

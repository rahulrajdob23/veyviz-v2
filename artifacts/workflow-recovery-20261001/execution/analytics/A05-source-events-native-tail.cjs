'use strict';
// New tail only. Original native correction/Gateway proof remains unchanged.
require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const root = path.resolve(__dirname, '../../../..');
const ledgerPath = 'services/analytics/dist/operator-first/exact-crossing-ledger.js';
const bridgePath = 'services/analytics/dist/operator-first/exact-crossing-bridge-adapter.js';
const { ExactCrossingLedger, EXACT_CROSSING_COLLECTION } = require(path.join(root, ledgerPath));
const { ExactCrossingBridgeAdapter, loadExactCrossingAdapterConfig } = require(path.join(root, bridgePath));
const { ANALYTICS_DEFAULT_DATABASE } = require(path.join(root, 'services/analytics/dist/config/analytics-database.js'));
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const oldRun = '03a33971-7e43-4757-a80d-911f426f4f46';
const tenantId = `workflow-occupancy-correction-${oldRun}`;
const siteId = `site-A-${oldRun}`;
const cameraId = `camera-A-${oldRun}`;
const boundaryId = `geometry-A-${oldRun}`;
const limits = { maxIdentityBytes: 256, maxAssignments: 8, maxRangeMs: 86400000,
  maxPageSize: 20, maxAggregateEvents: 100, queryTimeoutMs: 5000 };
const assignment = { cameraId, boundaryId };
const readerAccess = { tenantId, allowedAssignments: [assignment] };
const range = { tenantId, assignments: [assignment], fromInclusive: '2026-10-02T16:00:00.000Z', toExclusive: '2026-10-02T17:00:00.000Z' };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = value => mongoose.mongo.BSON.EJSON.stringify(value, null, 2, { relaxed: false });
const connect = () => mongoose.createConnection(uri, { dbName: ANALYTICS_DEFAULT_DATABASE,
  serverSelectionTimeoutMS: 5000 }).asPromise();
function buildConfig(id) {
  const publisherId = `A05-owned-${id}`;
  const sourceStream = `tenant:${tenantId}:publisher:${publisherId}:analytics:footfall`;
  const nativeInput = { contractVersion: 1, maxItemsPerMessage: 8, registryMaxEntries: 8, limits,
    assignments: [{ tenantId, publisherId, publisherGeneration: '1', sourceStream,
      canonicalCameraId: cameraId, itemKey: boundaryId, boundaryId, allowedContractVersions: [1] }],
    consumer: { group: `veyviz-r1a-exact-a05-${id}`, startId: '0-0', readCount: 8, blockMs: 100,
      reclaimIdleMs: 1000, reclaimCount: 8, maxReclaimPages: 1, retryBackoffMs: 100 },
    coverage: { contractVersion: 'r1a.finite-fixture-coverage.v1', status: 'collecting', fixtureRunId: `r1a-a05-${id}`,
      // Reference digest of the retained native fixture, not a fabricated sealed-coverage receipt.
      approvalDigest: sha(fs.readFileSync(path.join(__dirname, `occupancy-correction-connected-owner-2026-10-02T16-09-44.478Z-${oldRun}.json`))),
      tenantId, siteId, timePolicyVersion: 1, fromInclusive: range.fromInclusive, publisherId,
      publisherGeneration: '1', sourceStream, consumerStartId: '0-0', seal: null,
      expectedReceipts: [
        { sourceEventId: `A05-${id}-newer`, cameraId, boundaryId, observedAt: '2026-10-02T16:45:00.000Z', entryDelta: 7, exitDelta: 1 },
        { sourceEventId: `A05-${id}-late`, cameraId, boundaryId, observedAt: '2026-10-02T16:15:00.000Z', entryDelta: 3, exitDelta: 1 },
      ] } };
  const configPath = path.join(__dirname, `A05-native-config-${id}.json`);
  fs.writeFileSync(configPath, JSON.stringify(nativeInput, null, 2));
  const config = loadExactCrossingAdapterConfig({ ANALYTICS_EXACT_CROSSING_ENABLED: 'true',
    ANALYTICS_EXACT_CROSSING_CONFIG_FILE: configPath, ANALYTICS_EXACT_CROSSING_CONFIG_MAX_BYTES: '8192',
    ANALYTICS_MONGO_DB: ANALYTICS_DEFAULT_DATABASE });
  assert.equal(config.coverage.status, 'collecting'); assert.equal(config.coverage.seal, null);
  return { config, configPath };
}
async function snapshot(connection) {
  const graph = {};
  for (const name of (await connection.db.listCollections().toArray()).map(row => row.name).sort()) {
    graph[name] = await connection.db.collection(name).find({}, { promoteLongs: false, promoteValues: false }).sort({ _id: 1 }).toArray();
  }
  return graph;
}
function pins() {
  const names = new Set([__filename]);
  for (const file of Object.keys(require.cache)) {
    if (!file.startsWith(root + path.sep)) continue;
    const relative = path.relative(root, file).replace(/\\/g, '/');
    if (!/^(services\/[^/]+\/dist\/|libs\/contracts\/dist\/)/.test(relative)) continue;
    names.add(file);
    const source = relative.replace('/dist/', '/src/').replace(/\.js$/, '.ts');
    if (fs.existsSync(path.join(root, source))) {
      names.add(path.join(root, source));
      assert(fs.statSync(file).mtimeMs >= fs.statSync(path.join(root, source)).mtimeMs, `build_required:${source}`);
    }
  }
  return Object.fromEntries([...names].sort().map(file => [path.relative(root, file).replace(/\\/g, '/'), sha(fs.readFileSync(file))]));
}
async function main() {
  const id = randomUUID();
  const prefix = path.join(__dirname, `A05-source-events-native-tail-${new Date().toISOString().replace(/:/g, '-')}-${id}`);
  const receipt = { schemaVersion: 1, id, stage: 'admission', completed: false, checks: [],
    originalReceipt: `occupancy-correction-connected-owner-2026-10-02T16-09-44.478Z-${oldRun}.json`,
    tenantId, siteId, cameraId, boundaryId, dbName: ANALYTICS_DEFAULT_DATABASE, range,
    limits: ['Native compiled bridge and Mongo owner; supplied local producer assignment is synthetic test input.',
      'Frozen range is the native ledger layer, not an invented public from/to endpoint.',
      'Deletion operation is rejected by the actual immutable ledger input contract; no deletion RPC exists.',
      'Original Gateway/IAM/correction checks are retained, not repeated; no provider completeness/coverage claim.',
      'Owner migration provisions the previously absent query index; exactly two owned source events are appended.'] };
  let connection;
  const save = () => fs.writeFileSync(`${prefix}.json`, JSON.stringify(receipt, null, 2));
  const check = async (name, action) => {
    receipt.stage = name; save();
    const result = await action();
    receipt.checks.push({ name, pass: true, result }); save();
    console.log(JSON.stringify({ check: name, pass: true }));
  };
  try {
    const { config, configPath } = buildConfig(id);
    receipt.config = config; receipt.configFile = path.basename(configPath);
    receipt.sourceBefore = pins(); save();
    connection = await connect();
    await check('retained-owned-camera-site-line-and-native-iam-binding', async () => {
      const camera = await connection.db.collection('cameras').findOne({ tenantId, cameraId });
      const site = await connection.db.collection('sites').findOne({ tenantId, id: siteId });
      const agent = await connection.db.collection('agents').findOne({ tenantId, id: camera?.agentId });
      const published = await connection.db.collection('camera_calibrations').findOne({ tenantId, cameraId, status: 'published', calibrationVersion: 1 });
      const binding = await connection.db.collection('iam_principal_bindings').findOne({ tenantId, scope: 'site', scopeId: siteId });
      assert(camera && site && agent && published && binding);
      assert.equal(camera.siteId, siteId); assert.equal(agent.siteId, siteId);
      const line = published.entranceLines.find(row => row.id === boundaryId);
      assert(line?.enabled && line.isMallEntry && line.rule.intent === 'entry_line');
      assert(await connection.db.collection('iam_roles').findOne({ tenantId, id: binding.roleId }));
      assert(await connection.db.collection('iam_role_permissions').findOne({ tenantId, roleId: binding.roleId, permissionId: 'analytics.global_kpis.read' }));
      receipt.retainedAuthority = { cameraRegistryId: camera.id, canonicalCameraId: camera.cameraId,
        siteId: site.id, agentId: agent.id, publicationId: published.id, calibrationVersion: published.calibrationVersion,
        principalId: binding.principalId, roleId: binding.roleId, permissionId: 'analytics.global_kpis.read', boundaryId };
      return receipt.retainedAuthority;
    });
    const before = await snapshot(connection);
    assert(!Object.hasOwn(before, EXACT_CROSSING_COLLECTION), 'new_fixture_ledger_must_be_absent');
    fs.writeFileSync(`${prefix}-before.ejson`, raw(before)); receipt.beforeRaw = `${path.basename(prefix)}-before.ejson`;
    receipt.beforeSHA = sha(raw(before)); save();
    let ledger = ExactCrossingLedger.fromConnection(connection, ANALYTICS_DEFAULT_DATABASE, limits);
    await check('native-owner-query-index-and-transaction-admission', async () => {
      await ledger.ensureQueryIndex();
      const indexes = await connection.db.collection(EXACT_CROSSING_COLLECTION).listIndexes().toArray();
      assert(indexes.some(row => row.name === 'exact_crossing_scoped_order_v1'));
      assert(!indexes.some(row => row.expireAfterSeconds !== undefined));
      await ledger.verifyTransactions();
      return indexes.map(({ name, key }) => ({ name, key }));
    });
    let bridge = await ExactCrossingBridgeAdapter.initialize(config, connection);
    const owner = config.assignments[0];
    const access = { tenantId, publisherId: owner.publisherId, activeProducerGeneration: '1', allowedContractVersions: [1], cameraId, boundaryId };
    const input = (name, observedAt, entryDelta, exitDelta) => ({ tenantId, publisherId: owner.publisherId,
      producerGeneration: '1', contractVersion: 1, eventFamily: 'crossing', sourceEventId: `A05-${id}-${name}`,
      cameraId, boundaryId, observedAt, entryDelta, exitDelta });
    const newer = input('newer', '2026-10-02T16:45:00.000Z', 7, 1);
    const late = input('late', '2026-10-02T16:15:00.000Z', 3, 1);
    receipt.inputs = { newer, late };
    const append = async event => {
      const fields = ['publisher_id', owner.publisherId, 'publisher_generation', '1', 'source_stream', owner.sourceStream,
        'source_message_id', event.sourceEventId];
      await bridge.acceptFootfallItems(fields, { tenantId, canonicalCameraId: cameraId, siteId },
        [{ line_entrance_id: boundaryId, sourceEventId: event.sourceEventId, in: event.entryDelta, out: event.exitDelta }], Date.parse(event.observedAt));
      const accepted = await ledger.readReceipt(access, event); assert(accepted); return accepted;
    };
    const rows = () => connection.db.collection(EXACT_CROSSING_COLLECTION).find({ tenantId }, { promoteLongs: false, promoteValues: false }).sort({ _id: 1 }).toArray();
    await check('native-newer-event-accepted-once', async () => { receipt.newerReceipt = await append(newer); return receipt.newerReceipt; });
    await check('native-late-arrival-uses-observed-at-frozen-range', async () => {
      receipt.lateReceipt = await append(late);
      const current = await rows(); assert.equal(current.length, 2);
      const a = current.find(row => row.sourceEventId === newer.sourceEventId), b = current.find(row => row.sourceEventId === late.sourceEventId);
      assert(b.acceptedAt >= a.acceptedAt && b.observedAt < a.observedAt);
      const totals = await ledger.totals(readerAccess, range);
      assert.deepEqual(totals, { acceptedEvents: 2, entryCrossings: 10, exitCrossings: 2 });
      receipt.frozenTotals = totals; return { totals, newerAcceptedAt: a.acceptedAt, lateAcceptedAt: b.acceptedAt };
    });
    const acceptedRaw = raw(await rows()); receipt.acceptedRowsSHA = sha(acceptedRaw);
    await check('native-duplicate-replay-keeps-two-byte-exact-ledger-rows', async () => {
      assert.deepEqual(await append(late), receipt.lateReceipt); assert.equal(raw(await rows()), acceptedRaw);
      return { rowCount: 2, rowsSHA: sha(acceptedRaw) };
    });
    await check('native-corrected-existing-event-explicit-content-conflict-without-write', async () => {
      let rejected; try { await append({ ...late, entryDelta: 4 }); } catch (error) { rejected = { name: error.name, code: error.code, message: error.message }; }
      assert.equal(rejected?.code, 'content_conflict'); assert.equal(raw(await rows()), acceptedRaw);
      return rejected;
    });
    await check('native-source-deletion-operation-contract-refusal-without-write', async () => {
      let rejected; try { await ledger.accept(access, { ...late, eventFamily: 'deletion' }); } catch (error) { rejected = { name: error.name, code: error.code, message: error.message }; }
      assert.equal(rejected?.code, 'invalid_input'); assert.equal(raw(await rows()), acceptedRaw); return rejected;
    });
    await connection.close(); connection = await connect();
    ledger = ExactCrossingLedger.fromConnection(connection, ANALYTICS_DEFAULT_DATABASE, limits);
    bridge = await ExactCrossingBridgeAdapter.initialize(config, connection);
    await check('recreated-native-owner-frozen-totals-and-immutable-receipts-equal', async () => {
      assert.deepEqual(await ledger.totals(readerAccess, range), receipt.frozenTotals);
      assert.deepEqual(await ledger.readReceipt(access, newer), receipt.newerReceipt);
      assert.deepEqual(await ledger.readReceipt(access, late), receipt.lateReceipt);
      assert.equal(raw(await rows()), acceptedRaw); return { totals: receipt.frozenTotals, rowsSHA: receipt.acceptedRowsSHA };
    });
    const after = await snapshot(connection);
    fs.writeFileSync(`${prefix}-after.ejson`, raw(after)); receipt.afterRaw = `${path.basename(prefix)}-after.ejson`;
    receipt.afterSHA = sha(raw(after));
    await check('whole-current-graph-only-declared-two-native-ledger-additions', async () => {
      const remaining = { ...after }; delete remaining[EXACT_CROSSING_COLLECTION];
      assert.equal(raw(remaining), raw(before)); assert.equal(after[EXACT_CROSSING_COLLECTION].length, 2);
      assert(after[EXACT_CROSSING_COLLECTION].every(row => row.tenantId === tenantId));
      return { beforeCollections: Object.keys(before).length, afterCollections: Object.keys(after).length, additions: 2 };
    });
    receipt.sourceAfter = pins(); assert.deepEqual(receipt.sourceAfter, receipt.sourceBefore);
    receipt.completed = true; receipt.stage = 'complete';
  } catch (error) {
    receipt.failure = { name: error.name, code: error.code, message: String(error.message).slice(0, 240) };
    process.exitCode = 1;
  } finally {
    try { await connection?.close(); receipt.cleanup = { mongoConnectionClosed: true, noListenerOrChildStarted: true }; }
    catch (error) { receipt.cleanup = { error: error.name }; process.exitCode = 1; }
    save(); console.log(JSON.stringify({ completed: receipt.completed, checks: receipt.checks.length,
      stage: receipt.stage, failure: receipt.failure, receipt: `${prefix}.json` }));
  }
}
if (require.main === module) {
  if (process.argv.includes('--admit')) {
    const id = '00000000-0000-4000-8000-000000000005';
    const { config, configPath } = buildConfig(id);
    const source = pins();
    const proof = { passed: true, configFile: path.basename(configPath), source, nativeLoaderAccepted: true,
      networkStarted: false, dbMutation: false, coverageStatus: config.coverage.status, seal: config.coverage.seal };
    fs.writeFileSync(path.join(__dirname, 'A05-native-tail-cheap-admission.json'), JSON.stringify(proof, null, 2));
    console.log(JSON.stringify({ passed: true, sourceFiles: Object.keys(source).length, nativeLoaderAccepted: true, networkStarted: false }));
  } else main();
}
module.exports = { connect, snapshot, raw, pins, readerAccess, range, ExactCrossingLedger, limits, ANALYTICS_DEFAULT_DATABASE };

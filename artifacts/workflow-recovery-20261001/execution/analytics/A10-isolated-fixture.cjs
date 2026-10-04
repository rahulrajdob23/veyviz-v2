'use strict';
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto'), mongoose = require('mongoose');
const root = path.resolve(__dirname, '../../../..');
const sourceDb = 'workflow_navigation_35e84dd83a924626960f0ae412bffbb6';
const tenantId = 'navigation-35e84dd8-3a92-4626-960f-0ae412bffbb6';
const mongoUri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = value => mongoose.mongo.BSON.EJSON.stringify(value, null, 2, { relaxed: false });
function product(module) {
  const source = `services/topology/src/${module}.ts`, dist = `services/topology/dist/${module}.js`;
  assert(fs.statSync(path.join(root, dist)).mtimeMs >= fs.statSync(path.join(root, source)).mtimeMs, `stale:${source}`);
  return require(path.join(root, dist));
}
const { AgentSchema } = product('models/agent.model');
const { CameraSchema } = product('models/camera.model');
const { ZoneSchema } = product('models/zone.model');
const { AgentsService } = product('services/agents.service');
async function snapshot(connection) {
  const graph = {};
  for (const name of (await connection.db.listCollections().toArray()).map(row => row.name).sort())
    graph[name] = await connection.db.collection(name).find({}, { promoteLongs: false, promoteValues: false }).sort({ _id: 1 }).toArray();
  return graph;
}
function inputs(id) {
  return { floor: { id: `A10-floor-${id}`, name: 'Owned A10 quiet floor', tenantId, siteId: 'navigation-site', lastSeen: Date.now() },
    camera: { id: `A10-registry-${id}`, cameraId: `A10-camera-${id}`, name: 'Owned A10 quiet camera',
      tenantId, siteId: 'navigation-site', agentId: `A10-floor-${id}`, rtspUrl: 'rtsp://example.invalid/a10-owned' } };
}
function validate(connection, value) {
  const Agent = connection.models.A10Agent || connection.model('A10Agent', AgentSchema);
  const Camera = connection.models.A10Camera || connection.model('A10Camera', CameraSchema);
  for (const [model, input] of [[Agent, value.floor], [Camera, value.camera]]) {
    const error = new model(input).validateSync(); if (error) throw error;
  }
  return { Agent, Camera };
}
async function run() {
  const id = randomUUID(), dbName = `workflow_a10_clone_${id.replace(/-/g, '')}`;
  const prefix = path.join(__dirname, `A10-isolated-fixture-${new Date().toISOString().replace(/:/g, '-')}-${id}`);
  const receipt = { id, dbName, sourceDb, tenantId, completed: false, stage: 'schema-admission', checks: [],
    qualifications: ['New isolated clone of retained synthetic navigation fixture; original database read only.',
      'Second floor created by real compiled AgentsService; camera uses existing accepted native CameraEntity fixture input seam.',
      'No camera AI/runtime lifecycle, external provider/network send or native identity claim.'] };
  let original, clone;
  const save = () => fs.writeFileSync(`${prefix}.json`, JSON.stringify(receipt, null, 2));
  const check = async (name, work) => { receipt.stage = name; save(); const result = await work();
    receipt.checks.push({ name, pass: true, result }); save(); console.log(JSON.stringify({ name, pass: true })); };
  try {
    assert(/^workflow_a10_clone_[a-f0-9]{32}$/.test(dbName));
    const value = inputs(id); receipt.inputs = value;
    const disconnected = mongoose.createConnection(); validate(disconnected, value); await disconnected.close();
    original = await mongoose.createConnection(mongoUri, { dbName: sourceDb, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 }).asPromise();
    const before = await snapshot(original);
    assert.equal(before.cameras.length, 1); assert.equal(before.agents.length, 1);
    assert.equal(before.alerts.length, 26); assert.equal(before.alert_incidents.length, 26);
    assert(Object.values(before).flat().filter(row => row.tenantId !== undefined).every(row => row.tenantId === tenantId));
    fs.writeFileSync(`${prefix}-original-before.ejson`, raw(before));
    receipt.originalBeforeRaw = `${path.basename(prefix)}-original-before.ejson`; receipt.originalBeforeSHA = sha(raw(before));
    const times = before.alerts.map(row => Number(row.ts));
    receipt.from = Math.min(...times) - 60000; receipt.to = Math.max(...times) + 60000;
    clone = await mongoose.createConnection(mongoUri, { dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 }).asPromise();
    await check('exact-new-isolated-clone-of-retained-owned-inputs', async () => {
      assert.equal((await clone.db.listCollections().toArray()).length, 0);
      for (const [name, rows] of Object.entries(before)) {
        if (rows.length) await clone.db.collection(name).insertMany(rows, { writeConcern: { w: 'majority', j: true } });
        else await clone.db.createCollection(name);
      }
      assert.equal(raw(await snapshot(clone)), raw(before));
      return { collections: Object.keys(before).length, rows: Object.values(before).reduce((n, rows) => n + rows.length, 0) };
    });
    const { Agent, Camera } = validate(clone, value);
    const Zone = clone.model('A10Zone', ZoneSchema);
    await check('real-owner-second-floor-and-native-schema-camera-input', async () => {
      const service = new AgentsService(Agent, Camera, Zone);
      const savedFloor = await service.create(value.floor, tenantId);
      assert.equal(savedFloor.id, value.floor.id); assert.equal(savedFloor.siteId, 'navigation-site');
      const savedCamera = await new Camera(value.camera).save();
      assert.equal(savedCamera.agentId, savedFloor.id); assert.equal(savedCamera.tenantId, tenantId);
      return { floorId: savedFloor.id, cameraId: savedCamera.cameraId, registryId: savedCamera.id };
    });
    const after = await snapshot(clone);
    fs.writeFileSync(`${prefix}-clone-after.ejson`, raw(after)); receipt.cloneAfterRaw = `${path.basename(prefix)}-clone-after.ejson`;
    receipt.cloneAfterSHA = sha(raw(after));
    await check('clone-exact-two-additions-original-whole-byte-exact', async () => {
      const reduced = { ...after, agents: after.agents.filter(row => row.id !== value.floor.id), cameras: after.cameras.filter(row => row.id !== value.camera.id) };
      assert.equal(raw(reduced), raw(before)); const currentOriginal = await snapshot(original); assert.equal(raw(currentOriginal), raw(before));
      fs.writeFileSync(`${prefix}-original-after.ejson`, raw(currentOriginal)); receipt.originalAfterRaw = `${path.basename(prefix)}-original-after.ejson`;
      return { additions: 2, originalSHA: receipt.originalBeforeSHA };
    });
    receipt.completed = true; receipt.stage = 'complete';
  } catch (error) { receipt.error = { name: error.name, code: error.code, message: String(error.message).slice(0, 220) }; process.exitCode = 1; }
  finally { await clone?.close(); await original?.close(); receipt.connectionsClosed = true; save();
    if (receipt.completed) fs.writeFileSync(path.join(__dirname, 'A10-current-fixture.json'), JSON.stringify({ receipt: path.basename(`${prefix}.json`), SHA: sha(fs.readFileSync(`${prefix}.json`)) }, null, 2));
    console.log(JSON.stringify({ completed: receipt.completed, checks: receipt.checks.length, stage: receipt.stage, error: receipt.error, receipt: `${prefix}.json` })); }
}
if (require.main === module) {
  if (process.argv.includes('--admit')) {
    const c = mongoose.createConnection(); validate(c, inputs('cheap-schema-only')); c.close();
    console.log(JSON.stringify({ passed: true, nativeSchemaDocuments: 2, networkStarted: false, writes: 0 }));
  } else run();
}
module.exports = { snapshot, raw, sha, sourceDb, tenantId };

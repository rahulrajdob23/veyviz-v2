'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'runtime-owner-readonly.cjs'), 'utf8');
function fixture({ changed = false, failRead = false, failConnect = false, mode = 'enforce', policyChanged = false, snapshotBadHash = false, snapshotWrongTenant = false } = {}) {
  const calls = [], request = { generation: 7, mode, targets: ['acl', 'processor', 'transcoder'] };
  let requestReads = 0, policyReads = 0;
  const snapshot = { aiWakeAssociations: [], devices: [], agentBindings: [], cameraBindings: [], cameras: [{ tenantId: snapshotWrongTenant ? 'other-tenant' : 'tenant-a', id: 'fixture-a' }] };
  const rows = [{ _id: 'tenant-a', tenantId: 'tenant-a', version: 1, sourceEventId: 'fixture-event', snapshot,
    contentHash: snapshotBadHash ? 'changed' : require('node:crypto').createHash('sha256').update(JSON.stringify(snapshot)).digest('hex') }];
  const db = { collection(name) {
    assert(['runtime_config_topology_snapshots', 'runtime_config_camera_stream_policies'].includes(name));
    return { find(query) { assert.equal(Object.keys(query).length, 0); return { sort(order) { assert.equal(order._id, 1); return { async toArray() {
      if (name === 'runtime_config_topology_snapshots') return rows;
      return [{ _id: 'tenant-a:fixture-a', tenantId: 'tenant-a', cameraRecordId: 'fixture-a', version: policyChanged && policyReads++ ? 2 : 1 }];
    } }; } }; } };
  } };
  class MongoClient {
    constructor(uri, options) { assert.equal(uri, 'fixture-uri'); assert.equal(options.readPreference, 'primary'); }
    async connect() { calls.push('connect'); if (failConnect) throw new Error('private-connection-detail'); }
    db(name) { assert.equal(name, 'fixture-db'); return db; }
    async close() { calls.push('close'); }
  }
  class MongoRuntimeConfigAuthorityStore {
    constructor() { calls.push('owner'); }
    async getRequest() { calls.push('request'); return { ...request, generation: changed && requestReads++ ? 8 : 7 }; }
    async loadSnapshot() { calls.push('snapshot'); if (failRead) throw new Error('private-read-detail'); return { cameras: [{ id: 'fixture-a' }] }; }
    async getStatus() { calls.push('status'); return { appliedGeneration: 7 }; }
  }
  const module = { exports: {} };
  const deps = { 'node:crypto': require('node:crypto'), 'node:util': require('node:util'), 'node:assert/strict': assert, 'node:fs': { readFileSync(file) { assert.equal(file, '/run/secrets/veyviz/MONGO_URI'); return ' fixture-uri '; } },
    mongodb: { MongoClient }, '/app/dist/authority-store': { MongoRuntimeConfigAuthorityStore },
    '@veyviz/contracts': { AiWakeRuntimeSnapshotSchema: { parse(value) { assert(Array.isArray(value.aiWakeAssociations)); return value; } } },
    '/app/dist/config': { loadControllerStartupConfig() { return { controllerVersion: 'fixture-v1', renderOptions: {} }; } },
    '/app/dist/reconcile': { planRuntimeConfigRender(input) { calls.push('render'); assert.deepEqual(input.request, request); return { generatedConfigMaps: [{ target: 'acl', hash: 'fixture-hash' }] }; } } };
  const requireFixture = key => { assert(Object.hasOwn(deps, key), key); return deps[key]; };
  requireFixture.main = {};
  vm.runInNewContext(source, { require: requireFixture, module, process: { env: { RUNTIME_CONFIG_MONGO_URI_FILE: '/run/secrets/veyviz/MONGO_URI', RUNTIME_CONFIG_MONGO_DB: 'fixture-db' } } });
  return { run: module.exports.readOwner, calls };
}
test('reads the same installed owner and pure renderer without initialization or writes', async () => {
  const f = fixture(), value = await f.run();
  assert.equal(value.writesPerformed, false); assert.equal(value.request.generation, 7);
  assert.equal(value.generatedConfigMaps[0].hash, 'fixture-hash');
  assert.deepEqual(f.calls, ['connect', 'owner', 'request', 'snapshot', 'status', 'request', 'render', 'close']);
});
test('a changing request refuses before rendering and closes its connection', async () => {
  const f = fixture({ changed: true }); await assert.rejects(f.run, /RUNTIME_OWNER_OBSERVATION_UNSTABLE/);
  assert.equal(f.calls.includes('render'), false); assert.equal(f.calls.at(-1), 'close');
});
test('read and connection failures retain cleanup without rendering', async () => {
  for (const options of [{ failRead: true }, { failConnect: true }, { mode: 'suspend' }]) {
    const f = fixture(options); await assert.rejects(f.run); assert.equal(f.calls.at(-1), 'close'); assert.equal(f.calls.includes('render'), false);
  }
});
test('stream-policy changes refuse even when request generation is unchanged', async () => {
  const f = fixture({ policyChanged: true }); await assert.rejects(f.run, /RUNTIME_OWNER_OBSERVATION_UNSTABLE/);
  assert.equal(f.calls.includes('render'), false); assert.equal(f.calls.at(-1), 'close');
});
test('invalid stored snapshot hash or tenant membership refuses before rendering', async () => {
  for (const options of [{ snapshotBadHash: true }, { snapshotWrongTenant: true }]) {
    const f = fixture(options); await assert.rejects(f.run); assert.equal(f.calls.at(-1), 'close'); assert.equal(f.calls.includes('render'), false);
  }
});

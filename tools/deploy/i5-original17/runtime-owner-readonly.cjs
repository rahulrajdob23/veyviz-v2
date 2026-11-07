'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');

// Run only in the captured, digest-bound controller container; stdout is private evidence.
async function readOwner() {
  assert.equal(process.env.RUNTIME_CONFIG_MONGO_URI_FILE, '/run/secrets/veyviz/MONGO_URI');
  const { MongoClient } = require('mongodb');
  const { MongoRuntimeConfigAuthorityStore } = require('/app/dist/authority-store');
  const { loadControllerStartupConfig } = require('/app/dist/config');
  const { AiWakeRuntimeSnapshotSchema } = require('@veyviz/contracts');
  const { planRuntimeConfigRender } = require('/app/dist/reconcile');
  const dbName = process.env.RUNTIME_CONFIG_MONGO_DB;
  assert.equal(typeof dbName, 'string');
  assert(dbName && !['admin', 'local', 'config', 'test'].includes(dbName));
  const uri = fs.readFileSync(process.env.RUNTIME_CONFIG_MONGO_URI_FILE, 'utf8').trim();
  const authorityUriSha256 = createHash('sha256').update(uri).digest('hex');
  const client = new MongoClient(uri, {
    readPreference: 'primary', serverSelectionTimeoutMS: 10000, socketTimeoutMS: 15000,
  });
  try {
    await client.connect();
    // Constructor is read-only; initialize/createMongoRuntimeConfigTopologySource would write.
    const db = client.db(dbName);
    const owner = new MongoRuntimeConfigAuthorityStore(db);
    const readInputs = async () => ({
      snapshots: await db.collection('runtime_config_topology_snapshots').find({}).sort({ _id: 1 }).toArray(),
      streamPolicies: await db.collection('runtime_config_camera_stream_policies').find({}).sort({ _id: 1 }).toArray(),
    });
    const before = await owner.getRequest();
    const authorityInputs = await readInputs();
    for (const row of authorityInputs.snapshots) {
      assert.equal(row._id, row.tenantId);
      assert(Number.isInteger(row.version) && row.version > 0 && typeof row.sourceEventId === 'string' && row.sourceEventId);
      assert.equal(createHash('sha256').update(JSON.stringify(row.snapshot)).digest('hex'), row.contentHash);
      AiWakeRuntimeSnapshotSchema.parse({ aiWakeAssociations: row.snapshot.aiWakeAssociations ?? [] });
      for (const key of ['devices', 'agentBindings', 'cameraBindings', 'cameras', 'aiWakeAssociations']) {
        const entries = row.snapshot[key] ?? [];
        assert(Array.isArray(entries));
        assert(entries.every(item => item.tenantId === row.tenantId));
      }
    }
    assert(before && before.mode === 'enforce');
    const topology = await owner.loadSnapshot();
    const status = await owner.getStatus();
    const after = await owner.getRequest();
    const afterInputs = await readInputs();
    if (!isDeepStrictEqual(before, after) || !isDeepStrictEqual(authorityInputs, afterInputs)) throw new Error('RUNTIME_OWNER_OBSERVATION_UNSTABLE');
    const config = loadControllerStartupConfig();
    const plan = planRuntimeConfigRender({ request: before, topology, controllerVersion: config.controllerVersion,
      renderOptions: config.renderOptions, now: '2000-01-01T00:00:00.000Z' });
    return { kind: 'runtime-owner-readonly-observation-v1', request: before, authorityDatabase: dbName, authorityUriSha256, authorityInputs, topology, config,
      generatedConfigMaps: plan.generatedConfigMaps, status, writesPerformed: false };
  } finally { await client.close(); }
}
module.exports = { readOwner };
if (require.main === module) readOwner().then(value => process.stdout.write(JSON.stringify(value) + '\n')).catch(error => {
  process.stderr.write(error?.message === 'RUNTIME_OWNER_OBSERVATION_UNSTABLE'
    ? 'RUNTIME_OWNER_OBSERVATION_UNSTABLE\n' : 'RUNTIME_OWNER_OBSERVATION_UNAVAILABLE\n');
  process.exitCode = 1;
});

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DEFAULT_RUNTIME_CONFIG_MONGO_DB,
  DEFAULT_RUNTIME_CONFIG_MONGO_URI,
  MongoRuntimeConfigTopologySource,
  resolveMongoDbNameFromEnv,
  resolveMongoUriFromEnv,
} from '../dist/index.js';

class FakeCursor {
  constructor(rows) {
    this.rows = rows;
  }

  async toArray() {
    return this.rows;
  }
}

class FakeCollection {
  constructor(name, rows, calls) {
    this.name = name;
    this.rows = rows;
    this.calls = calls;
  }

  find(filter, options) {
    this.calls.push({ collection: this.name, filter, projection: options?.projection });
    return new FakeCursor(this.rows);
  }
}

class FakeDb {
  constructor(rowsByCollection) {
    this.rowsByCollection = rowsByCollection;
    this.calls = [];
  }

  collection(name) {
    return new FakeCollection(name, this.rowsByCollection[name] ?? [], this.calls);
  }
}

test('MongoRuntimeConfigTopologySource loads phase-1 topology collections without cluster access', async () => {
  const db = new FakeDb({
    devices: [{ tenantId: 'tenant-demo', deviceId: 'device-1', mqttIdentityEnabled: true }],
    device_agent_bindings: [{ tenantId: 'tenant-demo', deviceId: 'device-1', agentId: 'agent-1' }],
    device_camera_bindings: [
      { tenantId: 'tenant-demo', deviceId: 'device-1', cameraId: 'cam-1', agentId: 'agent-1' },
    ],
    cameras: [
      {
        tenantId: 'tenant-demo',
        id: 'camera-1',
        cameraId: 'cam-1',
        agentId: 'agent-1',
        permitted: true,
      },
    ],
  });
  const source = new MongoRuntimeConfigTopologySource(db);

  const snapshot = await source.loadSnapshot();

  assert.deepEqual(snapshot.devices, db.rowsByCollection.devices);
  assert.deepEqual(snapshot.agentBindings, db.rowsByCollection.device_agent_bindings);
  assert.deepEqual(snapshot.cameraBindings, db.rowsByCollection.device_camera_bindings);
  assert.deepEqual(snapshot.cameras, db.rowsByCollection.cameras);
  assert.deepEqual(
    db.calls.map((call) => call.collection),
    ['devices', 'device_agent_bindings', 'device_camera_bindings', 'cameras'],
  );
  assert.deepEqual(db.calls[0].filter, { status: { $ne: 'revoked' } });
  assert.deepEqual(Object.keys(db.calls[3].projection), [
    'tenantId',
    'id',
    'cameraId',
    'agentId',
    'permitted',
    'streamPolicy',
  ]);
});

test('resolveMongoUriFromEnv prefers mounted Secret Manager file values', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'runtime-config-mongo-uri-'));
  const secretPath = join(dir, 'MONGO_URI');
  try {
    await writeFile(secretPath, '  mongodb+srv://runtime-config.example/topology  \n', 'utf8');

    assert.equal(
      resolveMongoUriFromEnv({
        MONGO_URI_FILE: secretPath,
        MONGO_URI: 'mongodb://placeholder:27017/veyviz',
      }),
      'mongodb+srv://runtime-config.example/topology',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('resolveMongoUriFromEnv prefers runtime-config scoped mounted URI files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'runtime-config-scoped-mongo-uri-'));
  const secretPath = join(dir, 'MONGO_URI');
  try {
    await writeFile(
      secretPath,
      '  mongodb://runtime-config-mongo:27017/veyviz_runtime_config  \n',
      'utf8',
    );

    assert.equal(
      resolveMongoUriFromEnv({
        RUNTIME_CONFIG_MONGO_URI_FILE: secretPath,
        MONGO_URI_FILE: '/does/not/matter',
        MONGO_URI: 'mongodb://placeholder:27017/veyviz',
      }),
      'mongodb://runtime-config-mongo:27017/veyviz_runtime_config',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('resolveMongoUriFromEnv prefers runtime-config scoped URI env before generic URI env', () => {
  assert.equal(
    resolveMongoUriFromEnv({
      RUNTIME_CONFIG_MONGO_URI: 'mongodb://runtime-config-mongo:27017/veyviz_runtime_config',
      MONGO_URI: 'mongodb://generic-mongo:27017/veyviz_topology',
    }),
    'mongodb://runtime-config-mongo:27017/veyviz_runtime_config',
  );
});

test('resolveMongoUriFromEnv falls back to MONGO_URI when no file value is provided', () => {
  assert.equal(
    resolveMongoUriFromEnv({
      MONGO_URI: 'mongodb://mongodb:27017/veyviz_prod_topology?directConnection=true',
    }),
    'mongodb://mongodb:27017/veyviz_prod_topology?directConnection=true',
  );
});

test('resolveMongoUriFromEnv defaults to runtime-config private DB URI', () => {
  assert.equal(resolveMongoUriFromEnv({}), DEFAULT_RUNTIME_CONFIG_MONGO_URI);
});

test('resolveMongoDbNameFromEnv keeps explicit MONGO_DB for mounted Secret Manager URI values', () => {
  assert.equal(
    resolveMongoDbNameFromEnv(
      'mongodb+srv://runtime-config.example/generic_default?retryWrites=true',
      {
        MONGO_URI_FILE: '/run/secrets/veyviz/MONGO_URI',
        MONGO_DB: 'veyviz_prod_topology',
      },
    ),
    'veyviz_prod_topology',
  );
});

test('resolveMongoDbNameFromEnv defaults to runtime-config private DB when URI has no DB', () => {
  assert.equal(
    resolveMongoDbNameFromEnv('mongodb://runtime-config-mongo:27017/?directConnection=true', {}),
    DEFAULT_RUNTIME_CONFIG_MONGO_DB,
  );
});

test('resolveMongoDbNameFromEnv prefers runtime-config scoped DB env before generic DB env', () => {
  assert.equal(
    resolveMongoDbNameFromEnv('mongodb://runtime-config-mongo:27017/generic_default', {
      RUNTIME_CONFIG_MONGO_DB: 'veyviz_runtime_config',
      MONGO_DB: 'veyviz_topology_health',
    }),
    'veyviz_runtime_config',
  );
});

test('resolveMongoDbNameFromEnv falls back to URI database when MONGO_DB is absent', () => {
  assert.equal(
    resolveMongoDbNameFromEnv(
      'mongodb://mongodb:27017/veyviz_prod_topology?directConnection=true',
      {},
    ),
    'veyviz_prod_topology',
  );
});

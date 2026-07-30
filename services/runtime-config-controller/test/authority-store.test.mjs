import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoRuntimeConfigAuthorityStore, planRuntimeConfigRender } from '../dist/index.js';

class MemoryCursor {
  constructor(rows) {
    this.rows = rows;
  }
  async toArray() {
    return [...this.rows];
  }
  sort() {
    return this;
  }
  limit(value) {
    this.rows = this.rows.slice(0, value);
    return this;
  }
}

class MemoryCollection {
  constructor() {
    this.rows = new Map();
    this.indexes = [];
  }
  async createIndex(key, options) {
    this.indexes.push({ key, options });
    return 'test-index';
  }
  async findOne(filter) {
    if (filter._id !== undefined) return this.rows.get(filter._id) ?? null;
    return (
      [...this.rows.values()].find((row) =>
        Object.entries(filter).every(([key, value]) => row[key] === value),
      ) ?? null
    );
  }
  async updateOne(filter, update, options = {}) {
    if (update.$set?._id !== undefined) throw new Error('immutable _id');
    let current = this.rows.get(filter._id);
    if (!current && options.upsert) {
      current = { ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) };
      this.rows.set(filter._id, current);
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
    }
    if (!current) return { matchedCount: 0, modifiedCount: 0 };
    if (filter.generation !== undefined && filter.generation !== current.generation) {
      return { matchedCount: 0, modifiedCount: 0 };
    }
    if (filter.version !== undefined && filter.version !== current.version) {
      return { matchedCount: 0, modifiedCount: 0 };
    }
    const rejectedRequestId = filter.processedRequestIds?.$ne;
    if (rejectedRequestId && current.processedRequestIds?.includes(rejectedRequestId)) {
      return { matchedCount: 0, modifiedCount: 0 };
    }
    Object.assign(current, update.$set ?? {});
    for (const key of Object.keys(update.$unset ?? {})) delete current[key];
    this.rows.set(filter._id, current);
    return { matchedCount: 1, modifiedCount: 1 };
  }
  async insertOne(document) {
    if (this.rows.has(document._id)) throw new Error('duplicate');
    this.rows.set(document._id, { ...document });
    return { insertedId: document._id };
  }
  async replaceOne(filter, document) {
    const current = this.rows.get(filter._id);
    if (!current || current.version !== filter.version)
      return { matchedCount: 0, modifiedCount: 0 };
    this.rows.set(filter._id, { ...document });
    return { matchedCount: 1, modifiedCount: 1 };
  }
  find(filter = {}) {
    const rows = [...this.rows.values()].filter((row) =>
      Object.entries(filter).every(([key, value]) => {
        if (value && typeof value === 'object' && '$lte' in value) return row[key] <= value.$lte;
        return row[key] === value;
      }),
    );
    return new MemoryCursor(rows);
  }
}

test('authority initialization relies on Mongo built-in _id index', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();

  const indexes = [...db.collections.values()].flatMap((collection) => collection.indexes);
  assert.equal(
    indexes.some((index) => index.key?._id === 1),
    false,
  );
  assert.equal(
    indexes.some((index) => index.key?.tenantId === 1 && index.options?.unique),
    true,
  );
});

class MemoryDb {
  constructor() {
    this.collections = new Map();
  }
  collection(name) {
    if (!this.collections.has(name)) this.collections.set(name, new MemoryCollection());
    return this.collections.get(name);
  }
}

test('refresh requests are monotonic and request-id idempotent', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();

  const first = await store.requestRefresh({
    targets: ['acl'],
    action: 'device.enroll',
    mode: 'enforce',
    requestId: 'request-1',
  });
  const duplicate = await store.requestRefresh({
    targets: ['acl'],
    action: 'device.enroll',
    mode: 'enforce',
    requestId: 'request-1',
  });
  const second = await store.requestRefresh({
    targets: ['processor'],
    action: 'camera.upsert',
    mode: 'enforce',
    requestId: 'request-2',
  });

  assert.equal(first.generation, 1);
  assert.equal(duplicate.generation, 1);
  assert.equal(second.generation, 2);
  assert.deepEqual(second.targets, ['acl', 'processor']);
});

test('snapshot authority rejects cross-tenant rows', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();

  await assert.rejects(
    store.publishSnapshot({
      tenantId: 'tenant-a',
      version: 1,
      sourceEventId: 'event-1',
      snapshot: { cameras: [{ tenantId: 'tenant-b', cameraId: 'cam-1' }] },
    }),
    /tenant_mismatch/,
  );
});

test('snapshot versions are monotonic and duplicate source events are idempotent', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  const input = {
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'event-1',
    snapshot: {
      devices: [{ tenantId: 'tenant-a', deviceId: 'device-1', mqttIdentityEnabled: true }],
      cameras: [{ tenantId: 'tenant-a', cameraId: 'cam-1', agentId: 'agent-1' }],
    },
  };

  const first = await store.publishSnapshot(input);
  const duplicate = await store.publishSnapshot(input);
  await assert.rejects(
    store.publishSnapshot({ ...input, sourceEventId: 'event-2' }),
    /version_stale/,
  );
  const combined = await store.loadSnapshot();

  assert.equal(first.idempotent, false);
  assert.equal(duplicate.idempotent, true);
  assert.equal(combined.devices.length, 1);
  assert.equal(combined.cameras.length, 1);
});

test('camera-only snapshot refresh preserves device and binding authority partitions', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'device-snapshot-1',
    snapshot: {
      devices: [{ tenantId: 'tenant-a', deviceId: 'device-1', mqttIdentityEnabled: true }],
      agentBindings: [{ tenantId: 'tenant-a', deviceId: 'device-1', agentId: 'agent-1' }],
      cameraBindings: [
        {
          tenantId: 'tenant-a',
          deviceId: 'device-1',
          cameraId: 'cam-1',
          agentId: 'agent-1',
        },
      ],
    },
  });
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 2,
    sourceEventId: 'camera-snapshot-2',
    snapshot: {
      cameras: [{ tenantId: 'tenant-a', cameraId: 'cam-1', agentId: 'agent-1' }],
    },
  });

  const snapshot = await store.loadSnapshot();
  assert.equal(snapshot.devices.length, 1);
  assert.equal(snapshot.agentBindings.length, 1);
  assert.equal(snapshot.cameraBindings.length, 1);
  assert.equal(snapshot.cameras.length, 1);
});

test('fresh authority bootstrap renders ACL from the first complete tenant snapshot', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  await assert.rejects(store.loadSnapshot(), /authority_snapshot_missing/);
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'bootstrap-1',
    snapshot: {
      devices: [{ tenantId: 'tenant-a', deviceId: 'device-1', mqttIdentityEnabled: true }],
      agentBindings: [{ tenantId: 'tenant-a', deviceId: 'device-1', agentId: 'agent-1' }],
      cameraBindings: [
        {
          tenantId: 'tenant-a',
          deviceId: 'device-1',
          cameraId: 'cam-1',
          agentId: 'agent-1',
        },
      ],
      cameras: [{ tenantId: 'tenant-a', cameraId: 'cam-1', agentId: 'agent-1' }],
    },
  });
  const request = await store.requestRefresh({
    targets: ['acl'],
    action: 'device.bootstrap',
    mode: 'enforce',
    requestId: 'bootstrap-request-1',
  });
  const plan = planRuntimeConfigRender({
    request,
    topology: await store.loadSnapshot(),
    controllerVersion: 'authority-test',
  });
  const acl = plan.generatedConfigMaps.find((entry) => entry.target === 'acl');

  assert.match(acl.configMap.data['vmq.acl'], /user device-1/);
});

test('camera stream policy is versioned in Runtime Config authority and overlays topology inventory', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'camera-inventory-1',
    snapshot: {
      cameras: [
        {
          tenantId: 'tenant-a',
          id: 'camera-record-1',
          cameraId: 'cam-1',
          agentId: 'agent-1',
          permitted: true,
        },
      ],
    },
  });

  const first = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    actorId: 'admin-1',
  });
  const second = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'camera-record-1',
    aiHdEnabled: false,
    actorId: 'admin-2',
  });
  const snapshot = await store.loadSnapshot();

  assert.equal(first.version, 1);
  assert.equal(second.version, 2);
  assert.equal(snapshot.cameras[0].streamPolicy.aiHdEnabled, false);
  assert.equal(snapshot.cameras[0].streamPolicy.version, 2);
  await assert.rejects(
    store.setCameraStreamPolicy({
      tenantId: 'tenant-b',
      cameraId: 'cam-1',
      aiHdEnabled: true,
      actorId: 'admin-1',
    }),
    /camera_not_found/,
  );
});

test('direct-feed policy fields are additive, sticky, and validated', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'camera-inventory-1',
    snapshot: {
      cameras: [
        {
          tenantId: 'tenant-a',
          id: 'camera-record-1',
          cameraId: 'cam-1',
          agentId: 'agent-1',
          permitted: true,
        },
      ],
    },
  });

  const legacy = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    actorId: 'admin-1',
  });
  assert.equal(
    'aiHdDelivery' in legacy || 'aiHdAllowedClients' in legacy,
    false,
    'a write that names neither field must not grow the keys',
  );

  const direct = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    actorId: 'admin-1',
    aiHdDelivery: 'direct',
    aiHdAllowedClients: [' pukalakkatt-ai-runtime-prod-v2 ', 'pukalakkatt-ai-runtime-prod-v2'],
  });
  assert.equal(direct.aiHdDelivery, 'direct');
  assert.deepEqual(
    direct.aiHdAllowedClients,
    ['pukalakkatt-ai-runtime-prod-v2'],
    'client names are trimmed and deduped before they become authority',
  );

  const untouched = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: false,
    actorId: 'admin-2',
  });
  assert.equal(untouched.aiHdDelivery, 'direct', 'an unnamed field keeps its stored value');
  assert.deepEqual(untouched.aiHdAllowedClients, ['pukalakkatt-ai-runtime-prod-v2']);
  assert.equal(untouched.expiresAt, undefined, 'the policy stays lease-free by design');

  await assert.rejects(
    store.setCameraStreamPolicy({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      aiHdEnabled: true,
      actorId: 'admin-1',
      aiHdDelivery: 'peer-to-peer',
    }),
    /aiHdDelivery_invalid/,
  );
  await assert.rejects(
    store.setCameraStreamPolicy({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      aiHdEnabled: true,
      actorId: 'admin-1',
      aiHdDelivery: 'direct',
      aiHdAllowedClients: [],
    }),
    /aiHdAllowedClients_invalid/,
  );
  await assert.rejects(
    store.setCameraStreamPolicy({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      aiHdEnabled: true,
      actorId: 'admin-1',
      aiHdDelivery: 'direct',
      aiHdAllowedClients: ['100.101.1.7', 42],
    }),
    /aiHdAllowedClients_invalid/,
  );
});

test('authority startup requeues the current snapshot stream policy for retained MQTT recovery', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'camera-policy-snapshot-1',
    snapshot: {
      cameras: [
        {
          tenantId: 'tenant-a',
          id: 'camera-record-1',
          cameraId: 'cam-1',
          agentId: 'agent-1',
          streamPolicy: {
            sdEnabled: true,
            aiHdEnabled: true,
            version: 7,
            updatedAt: 1234,
            updatedBy: 'operator-1',
          },
        },
      ],
    },
  });

  await store.initialize();
  const pending = await store.listPendingStreamPolicies();

  assert.equal(pending.length, 1);
  assert.equal(pending[0].tenantId, 'tenant-a');
  assert.equal(pending[0].cameraId, 'cam-1');
  assert.equal(pending[0].aiHdEnabled, true);
  assert.equal(pending[0].version, 7);
});

test('stream-policy readback exposes current durable publication truth without raw failures', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'camera-policy-readback-1',
    snapshot: {
      cameras: [
        {
          tenantId: 'tenant-a',
          id: 'camera-record-1',
          cameraId: 'cam-1',
          agentId: 'agent-1',
        },
      ],
    },
  });
  const record = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'camera-record-1',
    aiHdEnabled: true,
    actorId: 'admin-1',
  });

  await store.markStreamPolicyFailed(record, 'socket timeout https://private.example?token=secret');
  const pending = await store.listCameraStreamPolicies('tenant-a');
  assert.equal(pending[0].publication.status, 'pending');
  assert.equal(pending[0].publication.attempts, 1);
  assert.equal(pending[0].publication.failureCode, 'downstream_unavailable');
  assert.doesNotMatch(JSON.stringify(pending[0]), /private|secret|token=/);

  await store.markStreamPolicyPublished(record);
  const published = await store.listCameraStreamPolicies('tenant-a');
  assert.equal(published[0].publication.status, 'published');
  assert.equal(published[0].publication.attempts, 1);
  assert.equal(typeof published[0].publication.publishedAt, 'string');
  assert.equal(published[0].publication.failureCode, undefined);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoRuntimeConfigAuthorityStore, planRuntimeConfigRender } from '../dist/index.js';
import { MemoryDb } from './memory-mongo.mjs';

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

test('sdMode write persists and bumps version', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'sdmode-camera-inventory-1',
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
    cameraId: 'cam-1',
    aiHdEnabled: true,
    sdMode: 'on_demand',
    actorId: 'admin-1',
  });

  assert.equal(record.sdMode, 'on_demand');
  assert.equal(record.version, 1);
});

test('an aiHdEnabled-only write preserves a previously set sdMode (replaceOne carry-forward)', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'sdmode-carry-forward-1',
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

  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    sdMode: 'on_demand',
    actorId: 'admin-1',
  });
  const second = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: false,
    actorId: 'admin-2',
  });

  assert.equal(second.sdMode, 'on_demand');
  assert.equal(second.aiHdEnabled, false);
  assert.equal(second.version, 2);
});

test('a record written before sdMode existed reads back as always from listCameraStreamPolicies and loadSnapshot', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'sdmode-legacy-record-1',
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
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    actorId: 'admin-1',
  });
  // Simulate a record persisted before sdMode existed by deleting the field
  // directly from the in-memory collection backing the store.
  const policies = db.collection('runtime_config_camera_stream_policies');
  delete policies.rows.get('tenant-a:camera-record-1').sdMode;

  const listed = await store.listCameraStreamPolicies('tenant-a');
  assert.equal(listed[0].sdMode, 'always');

  const snapshot = await store.loadSnapshot();
  assert.equal(snapshot.cameras[0].streamPolicy.sdMode, 'always');
});

test('an invalid sdMode value throws runtime_config_sdMode_invalid', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'sdmode-invalid-1',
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

  await assert.rejects(
    store.setCameraStreamPolicy({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      aiHdEnabled: true,
      sdMode: 'sometimes',
      actorId: 'admin-1',
    }),
    /runtime_config_sdMode_invalid/,
  );
});

async function seedCameraStore(sourceEventId) {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId,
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
  return { store, db };
}

async function storeWithSeededCamera(sourceEventId) {
  return (await seedCameraStore(sourceEventId)).store;
}

const policyRow = (db) =>
  db.collection('runtime_config_camera_stream_policies').rows.get('tenant-a:camera-record-1');
const outboxRow = (db, version) =>
  db
    .collection('runtime_config_stream_policy_outbox')
    .rows.get(`tenant-a:camera-record-1:${version}`);

test('an ai_hd direct write persists delivery, allowed peers, and the connector address', async () => {
  const store = await storeWithSeededCamera('aihd-direct-write-1');

  const record = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    aiHdDelivery: 'direct',
    aiHdAllowedPeers: ['100.101.1.7'],
    aiHdDirectAddress: '100.101.1.9:8554',
    actorId: 'admin-1',
  });

  assert.equal(record.aiHdDelivery, 'direct');
  assert.deepEqual(record.aiHdAllowedPeers, ['100.101.1.7']);
  assert.equal(record.aiHdDirectAddress, '100.101.1.9:8554');
  assert.equal(record.version, 1);

  const listed = await store.listCameraStreamPolicies('tenant-a');
  assert.equal(listed[0].aiHdDelivery, 'direct');
  assert.deepEqual(listed[0].aiHdAllowedPeers, ['100.101.1.7']);
  assert.equal(listed[0].aiHdDirectAddress, '100.101.1.9:8554');
});

test('an aiHdEnabled-only write does not silently revert direct delivery back to cloud', async () => {
  const store = await storeWithSeededCamera('aihd-silent-revert-1');
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    aiHdDelivery: 'direct',
    aiHdAllowedPeers: ['100.101.1.7', '100.127.255.254'],
    aiHdDirectAddress: '100.101.1.9:8554',
    actorId: 'admin-1',
  });

  const second = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: false,
    actorId: 'admin-2',
  });

  assert.equal(second.aiHdEnabled, false);
  assert.equal(second.aiHdDelivery, 'direct');
  assert.deepEqual(second.aiHdAllowedPeers, ['100.101.1.7', '100.127.255.254']);
  assert.equal(second.aiHdDirectAddress, '100.101.1.9:8554');
  assert.equal(second.version, 2);
});

test('a policy written without ai_hd delivery fields reads back without them (absent == cloud)', async () => {
  const store = await storeWithSeededCamera('aihd-absent-cloud-1');

  const record = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    actorId: 'admin-1',
  });

  assert.equal('aiHdDelivery' in record, false);
  assert.equal('aiHdAllowedPeers' in record, false);
  assert.equal('aiHdDirectAddress' in record, false);

  const listed = await store.listCameraStreamPolicies('tenant-a');
  assert.equal('aiHdDelivery' in listed[0], false);
  assert.equal('aiHdAllowedPeers' in listed[0], false);
  assert.equal('aiHdDirectAddress' in listed[0], false);
});

test('an explicit cloud write clears nothing but keeps delivery readable as cloud', async () => {
  const store = await storeWithSeededCamera('aihd-back-to-cloud-1');
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    aiHdDelivery: 'direct',
    aiHdAllowedPeers: ['100.101.1.7'],
    aiHdDirectAddress: '100.101.1.9',
    actorId: 'admin-1',
  });

  const reverted = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    aiHdDelivery: 'cloud',
    actorId: 'admin-2',
  });

  assert.equal(reverted.aiHdDelivery, 'cloud');
  assert.deepEqual(reverted.aiHdAllowedPeers, ['100.101.1.7']);
  assert.equal(reverted.aiHdDirectAddress, '100.101.1.9');
});

test('ai_hd direct-feed inputs outside the CGNAT contract fail closed', async () => {
  const store = await storeWithSeededCamera('aihd-validation-1');
  const write = (overrides) =>
    store.setCameraStreamPolicy({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      aiHdEnabled: true,
      actorId: 'admin-1',
      ...overrides,
    });

  await assert.rejects(
    write({ aiHdDelivery: 'tailnet' }),
    /runtime_config_aiHdDelivery_invalid/,
    'an unknown delivery mode is rejected',
  );
  await assert.rejects(
    write({ aiHdAllowedPeers: ['10.0.0.5'] }),
    /runtime_config_aiHdAllowedPeers_invalid/,
    'a private-range peer outside 100.64.0.0/10 is rejected',
  );
  await assert.rejects(
    write({ aiHdAllowedPeers: ['100.128.0.1'] }),
    /runtime_config_aiHdAllowedPeers_invalid/,
    'a 100.x peer above the CGNAT second octet is rejected',
  );
  await assert.rejects(
    write({ aiHdAllowedPeers: ['100.63.255.255'] }),
    /runtime_config_aiHdAllowedPeers_invalid/,
    'a 100.x peer below the CGNAT second octet is rejected',
  );
  await assert.rejects(
    write({ aiHdAllowedPeers: [] }),
    /runtime_config_aiHdAllowedPeers_invalid/,
    'an empty peer list is rejected',
  );
  await assert.rejects(
    write({ aiHdAllowedPeers: Array.from({ length: 17 }, () => '100.101.1.7') }),
    /runtime_config_aiHdAllowedPeers_invalid/,
    'more than 16 peers is rejected',
  );
  await assert.rejects(
    write({ aiHdDirectAddress: '100.101.1.9:70000' }),
    /runtime_config_aiHdDirectAddress_invalid/,
    'a port above 65535 is rejected',
  );
  await assert.rejects(
    write({ aiHdDirectAddress: 'connector.example.com:8554' }),
    /runtime_config_aiHdDirectAddress_invalid/,
    'a hostname is rejected — the address must be a CGNAT literal',
  );
  // The two assertions that stood here required a peer list and a connector address
  // before direct delivery could be enabled. They were removed with the guard itself at
  // the 2026-07-31 lane merge: the Product Owner's design authorizes each direct read
  // with a 30-second hub-signed ticket, and the connector never consults a peer address,
  // so a write-time requirement for one made the decided design unreachable. Shape
  // validation for both fields, asserted above, is unchanged.

  const listed = await store.listCameraStreamPolicies('tenant-a');
  assert.deepEqual(listed, [], 'no rejected write reached the authority collection');
});

test('an sd demand write flips sdEnabled and carries every other policy field forward', async () => {
  const { store, db } = await seedCameraStore('sd-demand-write-1');
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    sdMode: 'on_demand',
    aiHdDelivery: 'direct',
    aiHdAllowedPeers: ['100.101.1.7'],
    aiHdDirectAddress: '100.101.1.9:8554',
    aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
    actorId: 'admin-1',
  });

  const { record, changed } = await store.setCameraSdEnabled({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    sdEnabled: false,
    actorId: 'sd-demand-controller',
  });

  assert.equal(changed, true);
  assert.equal(record.sdEnabled, false);
  // The demand write is a full-document replaceOne through the same version
  // loop, so anything not carried forward is erased — an SD flip must never
  // revert ai_hd or the operator's sdMode override.
  assert.equal(record.aiHdEnabled, true);
  assert.equal(record.sdMode, 'on_demand');
  assert.equal(record.aiHdDelivery, 'direct');
  assert.deepEqual(record.aiHdAllowedPeers, ['100.101.1.7']);
  assert.equal(record.aiHdDirectAddress, '100.101.1.9:8554');
  // A routine SD demand toggle must not strip the ticket authorization list: it is
  // a full replace, so the client allowlist has to be carried like every other
  // ai_hd field. This assertion is the one that fails if that carry-forward is dropped.
  assert.deepEqual(record.aiHdAllowedClients, ['pukalakkatt-ai-runtime-prod-v2']);
  assert.equal(record.reason, 'sd_demand');
  assert.equal(record.version, 2);
  assert.equal(record.updatedBy, 'sd-demand-controller');
  assert.equal(policyRow(db).sdEnabled, false);
  assert.equal(outboxRow(db, 2).reason, 'sd_demand');
});

test('an sd demand write is a no-op on an always camera', async () => {
  const { store, db } = await seedCameraStore('sd-demand-always-1');
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    actorId: 'admin-1',
  });

  const { record, changed } = await store.setCameraSdEnabled({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    sdEnabled: false,
    actorId: 'sd-demand-controller',
  });

  assert.equal(changed, false);
  assert.equal(record.sdEnabled, true, 'the stored value is untouched');
  assert.equal(policyRow(db).version, 1, 'no version bump');
  assert.equal(outboxRow(db, 2), undefined, 'no outbox row');
});

test('an sd demand write repeated at the same value writes nothing', async () => {
  const { store, db } = await seedCameraStore('sd-demand-idempotent-1');
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: false,
    sdMode: 'on_demand',
    actorId: 'admin-1',
  });
  const demand = (sdEnabled) =>
    store.setCameraSdEnabled({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      sdEnabled,
      actorId: 'sd-demand-controller',
    });

  const first = await demand(false);
  const second = await demand(false);

  assert.equal(first.changed, true);
  assert.equal(second.changed, false);
  assert.equal(policyRow(db).version, 2, 'a steady-state poll bumps no version');
  assert.equal(outboxRow(db, 3), undefined, 'a steady-state poll queues no publish');
});

test('an sd demand write for a camera with no policy record fails closed', async () => {
  const { store } = await seedCameraStore('sd-demand-missing-1');

  await assert.rejects(
    store.setCameraSdEnabled({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      sdEnabled: true,
      actorId: 'sd-demand-controller',
    }),
    /runtime_config_camera_not_found/,
  );
});

test('an operator write after a demand write publishes as an operator toggle again', async () => {
  const { store } = await seedCameraStore('sd-demand-reason-reset-1');
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    sdMode: 'on_demand',
    actorId: 'admin-1',
  });
  await store.setCameraSdEnabled({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    sdEnabled: false,
    actorId: 'sd-demand-controller',
  });

  const operator = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: false,
    actorId: 'admin-2',
  });

  assert.equal('reason' in operator, false);
  assert.equal(operator.sdEnabled, false, 'the demand-set SD state survives an operator toggle');
  assert.equal(operator.sdMode, 'on_demand');
});

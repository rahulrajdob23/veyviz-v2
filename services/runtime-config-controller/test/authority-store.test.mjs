import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoRuntimeConfigAuthorityStore, planRuntimeConfigRender } from '../dist/index.js';
import { MemoryDb } from './memory-mongo.mjs';
import { RUNTIME_CONFIG_OWNED_COLLECTIONS } from './owned-collections.mjs';

test('archived topology withdraws an existing enabled policy, queues the real stop and refuses later operator or demand enable', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  const camera = { tenantId: 'tenant-a', id: 'camera-a', cameraId: 'video-a', agentId: 'floor-a', permitted: true,
    streamPolicy: { sdEnabled: true, aiHdEnabled: true, sdMode: 'on_demand', version: 7 } };
  const publish = (version, row) => store.publishSnapshot({ tenantId: 'tenant-a', version, sourceEventId: `archive-${version}`, snapshot: { cameras: [row] } });
  await publish(1, camera);
  await store.setCameraStreamPolicy({ tenantId: 'tenant-a', cameraId: 'camera-a', actorId: 'admin-a', aiHdEnabled: true });
  const old = (await store.listCameraStreamPolicies('tenant-a'))[0];
  await publish(2, { ...camera, permitted: false, siteArchived: true });
  const stopped = (await store.listCameraStreamPolicies('tenant-a'))[0];
  assert.equal(stopped.sdEnabled, false);
  assert.equal(stopped.sdCloudEnabled, false);
  assert.equal(stopped.aiHdEnabled, false);
  assert.equal(stopped.version, old.version + 1);
  assert.equal(stopped.publication.status, 'pending');
  const pending = await store.listPendingStreamPolicies();
  const stop = pending.find((row) => row.cameraRecordId === 'camera-a' && row.version === stopped.version);
  assert.ok(stop);
  assert.equal(stop.aiHdEnabled, false);
  assert.equal(stop.sdEnabled, false);
  await assert.rejects(store.setCameraStreamPolicy({ tenantId: 'tenant-a', cameraId: 'camera-a', actorId: 'admin-a', aiHdEnabled: true }), /activity_disabled/);
  await assert.rejects(store.setCameraSdEnabled({ tenantId: 'tenant-a', cameraId: 'camera-a', actorId: 'demand', sdEnabled: true }), /activity_disabled/);
  // A stale topology producer cannot clear the durable archive fence by sending an old active row.
  await publish(3, camera);
  await assert.rejects(store.setCameraStreamPolicy({ tenantId: 'tenant-a', cameraId: 'camera-a', actorId: 'admin-a', aiHdEnabled: true }), /activity_disabled/);
  assert.equal((await store.listCameraStreamPolicies('tenant-a'))[0].aiHdEnabled, false);
});

test('superseded outbox rows cannot starve current withdrawal or cross tenant versions', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  const outbox = db.collection('runtime_config_stream_policy_outbox');
  for (const tenantId of ['tenant-a', 'tenant-b']) {
    const currentVersion = tenantId === 'tenant-a' ? 31 : 41;
    await store.publishSnapshot({ tenantId, version: 1, sourceEventId: `seed-${tenantId}`,
      snapshot: { cameras: [{ tenantId, id: 'camera-a', cameraId: 'video-a', agentId: 'floor-a',
        streamPolicy: { version: currentVersion } }] } });
    for (let version = 1; version < currentVersion; version++) {
      await outbox.insertOne({ _id: `${tenantId}:camera-a:${version}`, tenantId, cameraRecordId: 'camera-a', cameraId: 'video-a', agentId: 'floor-a', version,
        sdEnabled: false, aiHdEnabled: false, status: 'pending', attempts: 0, updatedAt: version, nextAttemptAt: '1970-01-01T00:00:00.000Z' });
    }
  }
  const before = await outbox.find({}).toArray();
  const selected = await store.listPendingStreamPolicies(1);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].version, 31);
  assert.equal(selected[0].tenantId, 'tenant-a');
  await store.markStreamPolicyPublished(selected[0]);
  const other = await store.listPendingStreamPolicies(1);
  assert.equal(other.length, 1);
  assert.equal(other[0].tenantId, 'tenant-b');
  assert.equal(other[0].version, 41);
  assert.equal((await outbox.find({ status: 'pending' }).toArray()).length, before.length - 1);
});

test('retry repairs missing stop outbox custody without another version bump', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  const input = { tenantId: 'tenant-a', version: 1, sourceEventId: 'archive-repair', snapshot: { cameras: [{ tenantId: 'tenant-a', id: 'camera-a', cameraId: 'video-a', agentId: 'floor-a', permitted: false, siteArchived: true }] } };
  await store.publishSnapshot(input);
  const before = (await store.listCameraStreamPolicies('tenant-a'))[0];
  for (const [name, collection] of db.collections) if (name.includes('outbox')) await collection.deleteMany({});
  await store.publishSnapshot(input);
  const after = (await store.listCameraStreamPolicies('tenant-a'))[0];
  assert.equal(after.version, before.version);
  assert.equal(after.publication.status, 'pending');
  assert.ok((await store.listPendingStreamPolicies()).some((row) => row.cameraRecordId === 'camera-a' && row.version === before.version));
});

for (const latestRoute of ['initial-route', 'latest-route']) {
  test(`an obsolete snapshot seed loses its CAS and cannot overwrite ${latestRoute}`, { timeout: 5000 }, async () => {
    const db = new MemoryDb();
    const firstWriter = new MongoRuntimeConfigAuthorityStore(db);
    const nextWriter = new MongoRuntimeConfigAuthorityStore(db);
    await firstWriter.initialize();
    const tenantId = 'tenant-a';
    const publish = (store, version, agentId) => store.publishSnapshot({
      tenantId, version, sourceEventId: `topology-${version}`,
      snapshot: { cameras: [{ tenantId, id: 'camera-record', cameraId: 'camera', agentId }] },
    });
    await publish(firstWriter, 1, 'initial-route');

    const policies = db.collection('runtime_config_camera_stream_policies');
    const replace = policies.replaceOne.bind(policies);
    let markStaleStarted;
    let releaseStale;
    const staleStarted = new Promise(resolve => { markStaleStarted = resolve; });
    const allowStaleCAS = new Promise(resolve => { releaseStale = resolve; });
    const staleAttempts = [];
    policies.replaceOne = async (filter, document) => {
      if (document.agentId !== 'obsolete-route') return replace(filter, document);
      markStaleStarted(true);
      await allowStaleCAS;
      const result = await replace(filter, document);
      staleAttempts.push(result.matchedCount);
      return result;
    };
    const obsolete = publish(firstWriter, 2, 'obsolete-route');
    try {
      assert.equal(await Promise.race([staleStarted, obsolete.then(() => false)]), true);
      await publish(nextWriter, 3, latestRoute);
    } finally {
      releaseStale();
    }
    await obsolete;

    const [policy] = await nextWriter.listCameraStreamPolicies(tenantId);
    assert.deepEqual(staleAttempts, [0], 'retry must refuse the older topology version');
    assert.equal(policy.agentId, latestRoute);
    assert.equal(policy.version, latestRoute === 'initial-route' ? 1 : 2);
    assert.ok(!Object.hasOwn(policy, 'topologyVersion'));
    const [pending] = await nextWriter.listPendingStreamPolicies();
    assert.equal(pending.agentId, latestRoute);
    assert.equal(pending.version, policy.version);
  });
}

test('AI association lifecycle persists current revision, clears full-device omission and preserves camera-only refresh', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  const association = {
    tenantId: 'v41_acl_a',
    connectorDeviceId: 'v41_acl_device',
    connectorAgentId: 'v41_acl_agent',
    serviceClientId: 'v41_acl_ai',
    associationVersion: 1,
    enabled: true,
  };
  const publish = (version, snapshot) =>
    store.publishSnapshot({
      tenantId: 'v41_acl_a',
      version,
      sourceEventId: `v41_acl_event_${version}`,
      snapshot,
    });
  const first = await publish(1, {
    devices: [{ tenantId: 'v41_acl_a', deviceId: 'v41_acl_device', mqttIdentityEnabled: true }],
    aiWakeAssociations: [association],
  });
  assert.deepEqual((await store.loadSnapshot()).aiWakeAssociations, [association]);
  await publish(2, { cameras: [] });
  assert.deepEqual((await store.loadSnapshot()).aiWakeAssociations, [association]);
  const updated = { ...association, associationVersion: 2 };
  const next = await publish(3, { aiWakeAssociations: [updated] });
  assert.notEqual(next.contentHash, first.contentHash);
  assert.deepEqual((await store.loadSnapshot()).aiWakeAssociations, [updated]);
  await publish(4, { devices: [] });
  assert.deepEqual((await store.loadSnapshot()).aiWakeAssociations, []);
  await publish(5, { aiWakeAssociations: [updated] });
  await publish(6, { aiWakeAssociations: [] });
  assert.deepEqual((await store.loadSnapshot()).aiWakeAssociations, []);
  await assert.rejects(publish(5, { aiWakeAssociations: [updated] }), /version_stale/);
  assert.deepEqual((await store.loadSnapshot()).aiWakeAssociations, []);
});

test('AI snapshot store refuses cross-tenant, duplicate, disabled or malformed association projections', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  const association = {
    tenantId: 'v41_acl_a',
    connectorDeviceId: 'v41_acl_device',
    connectorAgentId: 'v41_acl_agent',
    serviceClientId: 'v41_acl_ai',
    associationVersion: 1,
    enabled: true,
  };
  for (const aiWakeAssociations of [
    [{ ...association, tenantId: 'other' }],
    [association, association],
    [{ ...association, enabled: false }],
    [{ ...association, serviceClientId: '+' }],
  ])
    await assert.rejects(
      store.publishSnapshot({
        tenantId: 'v41_acl_a',
        version: 1,
        sourceEventId: 'v41_acl_invalid',
        snapshot: { aiWakeAssociations },
      }),
    );
  assert.deepEqual((await store.loadSnapshot()).aiWakeAssociations, []);
});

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
  // An empty store READS EMPTY rather than throwing — see loadSnapshot. It used to raise
  // `runtime_config_authority_snapshot_missing` here, which made a purge of a cell's last tenant
  // wedge the reconcile forever. An empty ACL is the correct authorisation set for a cell with no
  // tenants; a store that cannot be read still throws its own driver error.
  assert.deepEqual(await store.loadSnapshot(), {
    aiWakeAssociations: [],
    devices: [],
    agentBindings: [],
    cameraBindings: [],
    cameras: [],
  });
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

  // publishSnapshot now seeds the authoritative policy at version 1, so the
  // first operator write is version 2. Before that, a camera added while the
  // service was running had no policy row and no retained publish until the
  // next controller restart.
  assert.equal(first.version, 2);
  assert.equal(second.version, 3);
  assert.equal(snapshot.cameras[0].streamPolicy.aiHdEnabled, false);
  assert.equal(snapshot.cameras[0].streamPolicy.version, 3);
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
  await assert.rejects(
    store.setCameraStreamPolicy({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      aiHdEnabled: true,
      actorId: 'admin-1',
      aiHdDelivery: 'direct',
      aiHdAllowedClients: null,
    }),
    /aiHdAllowedClients_invalid/,
    'an explicit null must be rejected, not read as "keep the stored list"',
  );
  assert.deepEqual(
    (await store.listCameraStreamPolicies('tenant-a'))[0].aiHdAllowedClients,
    ['pukalakkatt-ai-runtime-prod-v2'],
    'a rejected write leaves the stored authorization exactly as it was',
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
  assert.equal(record.version, 2, 'version 1 is the seed publishSnapshot wrote');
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
  assert.equal(second.version, 3, 'version 1 is the seed publishSnapshot wrote');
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

test('an ai_hd direct write persists delivery and the authorized service clients', async () => {
  const store = await storeWithSeededCamera('aihd-direct-write-1');

  const record = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    aiHdDelivery: 'direct',
    aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
    actorId: 'admin-1',
  });

  assert.equal(record.aiHdDelivery, 'direct');
  assert.deepEqual(record.aiHdAllowedClients, ['pukalakkatt-ai-runtime-prod-v2']);
  assert.equal(record.version, 2, 'version 1 is the seed publishSnapshot wrote');

  const listed = await store.listCameraStreamPolicies('tenant-a');
  assert.equal(listed[0].aiHdDelivery, 'direct');
  assert.deepEqual(listed[0].aiHdAllowedClients, ['pukalakkatt-ai-runtime-prod-v2']);
});

test('an aiHdEnabled-only write does not silently revert direct delivery back to cloud', async () => {
  const store = await storeWithSeededCamera('aihd-silent-revert-1');
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    aiHdDelivery: 'direct',
    aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2', 'kgf-ai-runtime'],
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
  assert.deepEqual(second.aiHdAllowedClients, ['pukalakkatt-ai-runtime-prod-v2', 'kgf-ai-runtime']);
  assert.equal(second.version, 3, 'version 1 is the seed publishSnapshot wrote');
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
  // The retired peer-address surface must stay unreachable: an old caller that still
  // sends these fields cannot put them back into authority.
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
    aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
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
  assert.deepEqual(reverted.aiHdAllowedClients, ['pukalakkatt-ai-runtime-prod-v2']);
});

test('a stored policy carrying the retired peer-address fields still reads, and the next write erases them', async () => {
  const { store, db } = await seedCameraStore('aihd-legacy-erasure-1');
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    aiHdDelivery: 'direct',
    aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
    actorId: 'admin-1',
  });
  // A document written before the peer-address surface was deleted. No migration runs,
  // so the read path must tolerate the extra keys and the next write must drop them.
  const stored = policyRow(db);
  stored.aiHdAllowedPeers = ['100.101.1.7'];
  stored.aiHdDirectAddress = '100.101.1.9:8554';

  const listed = await store.listCameraStreamPolicies('tenant-a');
  assert.equal(listed[0].aiHdDelivery, 'direct', 'a legacy document still reads back');

  const rewritten = await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: false,
    actorId: 'admin-2',
  });
  assert.equal('aiHdAllowedPeers' in rewritten, false);
  assert.equal('aiHdDirectAddress' in rewritten, false);
  assert.equal('aiHdAllowedPeers' in policyRow(db), false, 'storage is cleaned by the replace');
  assert.equal('aiHdDirectAddress' in policyRow(db), false);
  assert.deepEqual(rewritten.aiHdAllowedClients, ['pukalakkatt-ai-runtime-prod-v2']);
});

test('ai_hd direct-feed inputs outside the contract fail closed', async () => {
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
    write({ aiHdDelivery: 'direct', aiHdAllowedClients: [] }),
    /runtime_config_aiHdAllowedClients_invalid/,
    'an empty authorized-client list is rejected',
  );
  await assert.rejects(
    write({
      aiHdDelivery: 'direct',
      aiHdAllowedClients: Array.from({ length: 17 }, (_unused, index) => `client-${index}`),
    }),
    /runtime_config_aiHdAllowedClients_invalid/,
    'more than 16 authorized clients is rejected',
  );

  // The camera now carries the policy publishSnapshot seeded, so "nothing
  // reached the collection" is proven by that seed being untouched rather than
  // by an empty list: same version, same author, and none of the rejected
  // ai_hd fields present.
  const listed = await store.listCameraStreamPolicies('tenant-a');
  assert.equal(listed.length, 1);
  assert.equal(listed[0].version, 1);
  assert.equal(listed[0].updatedBy, 'topology-snapshot-migration');
  assert.equal(listed[0].aiHdEnabled, false);
  assert.equal(listed[0].aiHdDelivery, undefined);
  assert.equal(listed[0].aiHdAllowedClients, undefined);
});

test('a camera added while the service is running gets its policy and its retained publish', async () => {
  // Seeding used to run only in initialize(). A camera installed at a customer
  // site therefore got neither toggle until the next controller restart -- and
  // with the seed switch on, "no policy row" means it is not in the on_demand
  // fleet the demand controller polls, so nothing would ever turn its SD on.
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db, { seedSdOnDemand: true });
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'runtime-camera-1',
    snapshot: {
      cameras: [
        { tenantId: 'tenant-a', id: 'camera-record-1', cameraId: 'cam-1', agentId: 'agent-1' },
      ],
    },
  });

  const seeded = policyRow(db);
  assert.equal(seeded.sdMode, 'on_demand', 'the second toggle reaches a runtime-added camera');
  assert.equal(seeded.sdEnabled, false);
  assert.equal(seeded.version, 1);
  assert.equal(outboxRow(db, 1).status, 'pending', 'and it is queued for its retained publish');
  assert.deepEqual(
    (await store.listSdOnDemandStreamPolicies()).map((row) => row.cameraRecordId),
    ['camera-record-1'],
    'so the demand controller can see it without a restart',
  );
});

test('a later snapshot does not requeue a camera that already has a policy', async () => {
  // Every topology edit would otherwise republish the whole fleet.
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  const publish = (version, sourceEventId, extraCamera = []) =>
    store.publishSnapshot({
      tenantId: 'tenant-a',
      version,
      sourceEventId,
      snapshot: {
        cameras: [
          { tenantId: 'tenant-a', id: 'camera-record-1', cameraId: 'cam-1', agentId: 'agent-1' },
          ...extraCamera,
        ],
      },
    });

  await publish(1, 'requeue-guard-1');
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    actorId: 'admin-1',
  });
  await store.markStreamPolicyPublished(policyRow(db));
  await publish(2, 'requeue-guard-2', [
    { tenantId: 'tenant-a', id: 'camera-record-2', cameraId: 'cam-2', agentId: 'agent-1' },
  ]);

  assert.equal(
    outboxRow(db, 2).status,
    'published',
    'the existing camera is not dragged back to pending',
  );
  assert.equal(
    db.collection('runtime_config_stream_policy_outbox').rows.get('tenant-a:camera-record-2:1')
      .status,
    'pending',
    'the new camera is queued',
  );
});

test('an sd demand write flips sdEnabled and carries every other policy field forward', async () => {
  const { store, db } = await seedCameraStore('sd-demand-write-1');
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    sdMode: 'on_demand',
    aiHdDelivery: 'direct',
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
  // A routine SD demand toggle must not strip the ticket authorization list: it is
  // a full replace, so the client allowlist has to be carried like every other
  // ai_hd field. This assertion is the one that fails if that carry-forward is dropped.
  assert.deepEqual(record.aiHdAllowedClients, ['pukalakkatt-ai-runtime-prod-v2']);
  assert.equal(record.reason, 'sd_demand');
  assert.equal(record.version, 3, 'version 1 is the seed publishSnapshot wrote');
  assert.equal(record.updatedBy, 'sd-demand-controller');
  assert.equal(policyRow(db).sdEnabled, false);
  assert.equal(outboxRow(db, 3).reason, 'sd_demand');
});

test('an sd demand write is a no-op on an always camera', async () => {
  const { store, db } = await seedCameraStore('sd-demand-always-1');
  await store.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    sdMode: 'always',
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
  assert.equal(policyRow(db).version, 2, 'no version bump past the operator write');
  assert.equal(outboxRow(db, 3), undefined, 'no outbox row');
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
  assert.equal(policyRow(db).version, 3, 'a steady-state poll bumps no version');
  assert.equal(outboxRow(db, 4), undefined, 'a steady-state poll queues no publish');
});

test('an sd demand write for a camera with no policy record fails closed', async () => {
  const { store } = await seedCameraStore('sd-demand-missing-1');

  // A camera that is not in the snapshot at all, so nothing seeded a policy for
  // it. Demand only ever acts on cameras it listed from this collection, so an
  // absent record is a race, never a camera to create.
  await assert.rejects(
    store.setCameraSdEnabled({
      tenantId: 'tenant-a',
      cameraId: 'cam-not-in-any-snapshot',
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

async function captureErrorLogs(run) {
  const lines = [];
  const original = console.error;
  console.error = (line) => lines.push(line);
  try {
    await run();
  } finally {
    console.error = original;
  }
  return lines.map((line) => JSON.parse(line));
}

test('a camera whose snapshot has no aiHdEnabled is still queued, not silently skipped', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'legacy-camera-snapshot-1',
    snapshot: {
      cameras: [
        {
          tenantId: 'tenant-a',
          id: 'camera-record-legacy',
          cameraId: 'cam-legacy',
          agentId: 'agent-1',
        },
      ],
    },
  });

  const logs = await captureErrorLogs(() => store.initialize());
  const pending = await store.listPendingStreamPolicies();

  assert.equal(pending.length, 1, 'a legacy camera must still receive a retained stream policy');
  assert.equal(pending[0].cameraId, 'cam-legacy');
  assert.equal(pending[0].aiHdEnabled, false, 'the safe default: no billed HD AI feed is started');
  assert.equal(pending[0].sdEnabled, true, 'SD stays on, so the camera is not dark');
  assert.deepEqual(logs, [], 'an absent legacy field is the documented shape, not a data defect');
});

test('a camera with a malformed aiHdEnabled is still queued and the bad field is logged at error', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'malformed-camera-snapshot-1',
    snapshot: {
      cameras: [
        {
          tenantId: 'tenant-a',
          id: 'camera-record-malformed',
          cameraId: 'cam-malformed',
          agentId: 'agent-1',
          streamPolicy: { aiHdEnabled: 'true' },
        },
      ],
    },
  });

  const logs = await captureErrorLogs(() => store.initialize());
  const pending = await store.listPendingStreamPolicies();

  assert.equal(pending.length, 1);
  assert.equal(pending[0].cameraId, 'cam-malformed');
  assert.equal(pending[0].aiHdEnabled, false);
  assert.equal(logs.length, 1, 'corrupt stored data is never coerced silently');
  assert.equal(logs[0].event, 'runtime_config_stream_policy_requeue_field_invalid');
  assert.equal(logs[0].tenantId, 'tenant-a');
  assert.equal(logs[0].cameraId, 'cam-malformed');
  assert.equal(logs[0].field, 'streamPolicy.aiHdEnabled');
  assert.equal(logs[0].defaultedTo, false);
});

test('a camera with no id or no agent is refused at error and does not abort the requeue pass', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'unaddressable-camera-snapshot-1',
    snapshot: {
      cameras: [
        { tenantId: 'tenant-a', id: 'camera-record-no-agent', cameraId: 'cam-no-agent' },
        { tenantId: 'tenant-a', agentId: 'agent-1', streamPolicy: { aiHdEnabled: true } },
        {
          tenantId: 'tenant-a',
          id: 'camera-record-good',
          cameraId: 'cam-good',
          agentId: 'agent-1',
        },
      ],
    },
  });

  const logs = await captureErrorLogs(() => store.initialize());
  const pending = await store.listPendingStreamPolicies();

  assert.deepEqual(
    pending.map((record) => record.cameraId),
    ['cam-good'],
    'the healthy camera behind two bad rows still gets its policy',
  );
  assert.deepEqual(
    logs.map((line) => [line.event, line.field, line.cameraId]),
    [
      ['runtime_config_stream_policy_requeue_refused', 'agentId', 'cam-no-agent'],
      ['runtime_config_stream_policy_requeue_refused', 'cameraId', null],
    ],
    'each refusal names the tenant, the camera and the exact field',
  );
  assert.equal(logs[0].tenantId, 'tenant-a');
  assert.equal(logs[0].impact, 'no_stream_policy_published_camera_will_not_stream');
});

test('SEED SWITCH OFF (the default): a brand new camera is on-demand policy with safe streaming until rollout', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'seed-default-1',
    snapshot: {
      cameras: [
        { tenantId: 'tenant-a', id: 'camera-record-new', cameraId: 'cam-new', agentId: 'agent-1' },
      ],
    },
  });

  await store.initialize();
  const pending = await store.listPendingStreamPolicies();

  assert.equal(pending.length, 1);
  assert.equal(pending[0].sdEnabled, true, 'a new camera must never be dark by default');
  assert.equal(pending[0].sdMode, 'on_demand');
  assert.equal((await store.listSdOnDemandStreamPolicies()).length, 1);
});

test('SEED SWITCH ON: a brand new camera is seeded on_demand and waits for a viewer', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db, { seedSdOnDemand: true });
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'seed-on-demand-1',
    snapshot: {
      cameras: [
        { tenantId: 'tenant-a', id: 'camera-record-new', cameraId: 'cam-new', agentId: 'agent-1' },
      ],
    },
  });

  await store.initialize();
  const pending = await store.listPendingStreamPolicies();

  assert.equal(pending.length, 1, 'the camera is still seeded and queued, not skipped');
  assert.equal(pending[0].sdEnabled, false);
  assert.equal(pending[0].sdMode, 'on_demand');
  assert.equal(
    pending[0].aiHdEnabled,
    false,
    'AI-HD is untouched by this switch and still starts no billed feed nobody enabled',
  );
  assert.deepEqual(
    (await store.listSdOnDemandStreamPolicies()).map((record) => record.cameraId),
    ['cam-new'],
    'the demand controller now owns it and will turn it on when somebody watches',
  );
});

test('the seed switch never overrides a camera that already carries a stored sdEnabled', async () => {
  for (const seedSdOnDemand of [false, true]) {
    const db = new MemoryDb();
    const store = new MongoRuntimeConfigAuthorityStore(db, { seedSdOnDemand });
    await store.initialize();
    await store.publishSnapshot({
      tenantId: 'tenant-a',
      version: 1,
      sourceEventId: `seed-explicit-${seedSdOnDemand}`,
      snapshot: {
        cameras: [
          {
            tenantId: 'tenant-a',
            id: 'camera-record-on',
            cameraId: 'cam-on',
            agentId: 'agent-1',
            streamPolicy: { aiHdEnabled: false, sdEnabled: true },
          },
          {
            tenantId: 'tenant-a',
            id: 'camera-record-off',
            cameraId: 'cam-off',
            agentId: 'agent-1',
            streamPolicy: { aiHdEnabled: false, sdEnabled: false },
          },
        ],
      },
    });

    await store.initialize();
    const pending = await store.listPendingStreamPolicies();

    assert.deepEqual(
      pending.map((record) => [record.cameraId, record.sdEnabled]).sort(),
      [
        ['cam-off', false],
        ['cam-on', true],
      ],
      `stored values win in both switch positions (seedSdOnDemand=${seedSdOnDemand})`,
    );
  }
});

test('the seed switch never rewrites a camera that already has a policy row', async () => {
  const db = new MemoryDb();
  await new MongoRuntimeConfigAuthorityStore(db).initialize();
  await new MongoRuntimeConfigAuthorityStore(db).publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'seed-existing-1',
    snapshot: {
      cameras: [
        { tenantId: 'tenant-a', id: 'camera-record-new', cameraId: 'cam-new', agentId: 'agent-1', streamPolicy: { sdMode: 'always' } },
      ],
    },
  });
  await new MongoRuntimeConfigAuthorityStore(db).initialize();

  // The switch is turned on later, with the camera already seeded always-on.
  await new MongoRuntimeConfigAuthorityStore(db, { seedSdOnDemand: true }).initialize();

  const [record] = await new MongoRuntimeConfigAuthorityStore(db).listPendingStreamPolicies();
  assert.equal(record.sdMode, 'always', 'an existing policy is authoritative, not re-seeded');
  assert.equal(record.sdEnabled, true);
});

// `purgeTenant` — the store half of the runtime-config tenant purge. See src/tenant-purge.ts for who
// calls it. The mandatory assertion in this repo's purge contract is the second one: another tenant's
// rows survive. A `deleteMany` whose filter loses its `tenantId` still returns a plausible-looking
// count, so the count alone proves nothing.
async function seedTenant(store, tenantId) {
  await store.publishSnapshot({
    tenantId,
    version: 1,
    sourceEventId: `seed-${tenantId}`,
    snapshot: {
      cameras: [
        {
          tenantId,
          id: `${tenantId}-camera-record-1`,
          cameraId: `${tenantId}-cam-1`,
          agentId: `${tenantId}-agent-1`,
          permitted: true,
        },
      ],
    },
  });
}

test('purgeTenant clears this tenant and reports a count for all three owned collections', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  await seedTenant(store, 'tenant-a');

  const deleted = await store.purgeTenant('tenant-a');

  // AGAINST THE CATALOG, NOT AGAINST A RESTATED LIST — see `owned-collections.mjs`. These keys are
  // what `readPurgeResult` checks the reply against, so a rename here that the catalog does not know
  // about is a purge that fails as `purge_reply_unreadable` on the live cell.
  assert.deepEqual(Object.keys(deleted).sort(), [...RUNTIME_CONFIG_OWNED_COLLECTIONS].sort());
  assert.equal(deleted.runtimeConfigTopologySnapshots, 1);
  assert.equal(deleted.runtimeConfigCameraStreamPolicies, 1);
  assert.equal(deleted.runtimeConfigStreamPolicyOutbox, 1);
  assert.deepEqual(await store.listCameraStreamPolicies('tenant-a'), []);
  // Read the collection directly rather than through `loadSnapshot`: with the only tenant purged the
  // store holds no snapshot at all, and `loadSnapshot` refuses that state
  // (`runtime_config_authority_snapshot_missing`) rather than rendering an empty ACL. That refusal is
  // pre-existing and correct — a cell before its first snapshot is in the same state — but it makes
  // `loadSnapshot` the wrong instrument for "did the row go away".
  assert.deepEqual(await db.collection('runtime_config_topology_snapshots').find({}).toArray(), []);
});

test("purgeTenant leaves another tenant's rows untouched", async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  await seedTenant(store, 'tenant-a');
  await seedTenant(store, 'tenant-b');

  await store.purgeTenant('tenant-a');

  const survivors = await store.listCameraStreamPolicies('tenant-b');
  assert.equal(survivors.length, 1, "tenant-b's stream policy must survive tenant-a's purge");
  assert.deepEqual(
    (await store.loadSnapshot()).cameras.map((camera) => camera.tenantId),
    ['tenant-b'],
    "tenant-b's snapshot must survive — it is what keeps its devices in the rendered MQTT ACL",
  );
});

test('purgeTenant is idempotent — a re-drive answers all zeros, not a failure', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  await seedTenant(store, 'tenant-a');

  await store.purgeTenant('tenant-a');
  assert.deepEqual(
    await store.purgeTenant('tenant-a'),
    Object.fromEntries(RUNTIME_CONFIG_OWNED_COLLECTIONS.map((name) => [name, 0])),
  );
});

test('purgeTenant refuses a blank tenant id rather than matching every row', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  await store.initialize();
  await seedTenant(store, 'tenant-a');

  await assert.rejects(() => store.purgeTenant('   '));
  assert.equal((await store.listCameraStreamPolicies('tenant-a')).length, 1);
});

/**
 * F1 — THE LAST TENANT. Purging the only tenant on a cell used to leave the deleted customer's
 * devices in the live MQTT ACL permanently: `loadSnapshot` threw on the now-empty collection,
 * `reconcileOnce` returned null every tick, and the generated ConfigMaps stayed frozen at the
 * pre-purge render while the purge itself reported `ok`.
 *
 * The assertion is on the RENDERED ACL, not on the row count, because the row count was already
 * right — the store deleted what it was asked to. What survived was the render built from it.
 */
async function seedRenderableTenant(store, tenantId, deviceId) {
  await store.publishSnapshot({
    tenantId,
    version: 1,
    sourceEventId: `seed-${tenantId}`,
    snapshot: {
      devices: [{ tenantId, deviceId, mqttIdentityEnabled: true }],
      agentBindings: [{ tenantId, deviceId, agentId: `${tenantId}-agent-1` }],
      cameraBindings: [
        { tenantId, deviceId, cameraId: `${tenantId}-cam-1`, agentId: `${tenantId}-agent-1` },
      ],
      cameras: [{ tenantId, cameraId: `${tenantId}-cam-1`, agentId: `${tenantId}-agent-1` }],
    },
  });
}

async function renderAcl(store, requestId) {
  const request = await store.requestRefresh({
    targets: ['acl'],
    action: 'device.bootstrap',
    mode: 'enforce',
    requestId,
  });
  const plan = planRuntimeConfigRender({
    request,
    topology: await store.loadSnapshot(),
    controllerVersion: 'authority-test',
  });
  return plan.generatedConfigMaps.find((entry) => entry.target === 'acl').configMap.data['vmq.acl'];
}

test('purging the sole tenant renders an empty ACL — the device is gone, not frozen in place', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  await seedRenderableTenant(store, 'tenant-a', 'device-a');
  assert.match(await renderAcl(store, 'before-purge'), /user device-a/);

  await store.purgeTenant('tenant-a');

  // The render must still HAPPEN. Before this fix loadSnapshot threw here and the ACL was never
  // rebuilt at all, which is how a deleted customer's device kept its authorisation.
  const acl = await renderAcl(store, 'after-purge');
  assert.doesNotMatch(acl, /user device-a/);
});

test("control: purging one tenant leaves the other tenant's device in the ACL", async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  await seedRenderableTenant(store, 'tenant-a', 'device-a');
  await seedRenderableTenant(store, 'tenant-b', 'device-b');

  await store.purgeTenant('tenant-a');

  const acl = await renderAcl(store, 'after-purge-two-tenants');
  assert.doesNotMatch(acl, /user device-a/);
  assert.match(acl, /user device-b/, "tenant-b's device must keep its authorisation");
});

test('cloud SD publication changes are versioned and survive unrelated AI policy updates', async () => {
  const { store } = await seedCameraStore('cloud-demand-policy');
  const local = await store.setCameraSdEnabled({ tenantId:'tenant-a',cameraId:'cam-1',sdEnabled:true,sdCloudEnabled:false,actorId:'demand' });
  assert.equal(local.record.sdEnabled, true);
  assert.equal(local.record.sdCloudEnabled, false);
  const unchanged = await store.setCameraSdEnabled({ tenantId:'tenant-a',cameraId:'cam-1',sdEnabled:true,sdCloudEnabled:false,actorId:'demand' });
  assert.equal(unchanged.changed, false);
  const ai = await store.setCameraStreamPolicy({ tenantId:'tenant-a',cameraId:'cam-1',aiHdEnabled:true,actorId:'admin' });
  assert.equal(ai.sdCloudEnabled, false);
  const cloud = await store.setCameraSdEnabled({ tenantId:'tenant-a',cameraId:'cam-1',sdEnabled:true,sdCloudEnabled:true,actorId:'demand' });
  assert.equal(cloud.changed, true);
  assert.equal(cloud.record.sdCloudEnabled, true);
  assert.ok(cloud.record.version > ai.version);
});

 test('migration expectedVersion cannot overwrite a newer administrator choice', async () => {
  const {store}=await seedCameraStore('migration-cas');
  const original=await store.setCameraStreamPolicy({tenantId:'tenant-a',cameraId:'cam-1',aiHdEnabled:true,sdMode:'always',actorId:'admin'});
  const newer=await store.setCameraStreamPolicy({tenantId:'tenant-a',cameraId:'cam-1',aiHdEnabled:false,sdMode:'always',actorId:'admin'});
  await assert.rejects(store.setCameraStreamPolicy({tenantId:'tenant-a',cameraId:'cam-1',expectedVersion:original.version,aiHdEnabled:true,sdMode:'on_demand',actorId:'migration'}),/version_conflict/);
  const changed=await store.setCameraStreamPolicy({tenantId:'tenant-a',cameraId:'cam-1',expectedVersion:newer.version,aiHdEnabled:false,sdMode:'on_demand',actorId:'migration'});
  assert.equal(changed.aiHdEnabled,false);assert.equal(changed.sdMode,'on_demand');assert.equal(changed.version,newer.version+1);
});

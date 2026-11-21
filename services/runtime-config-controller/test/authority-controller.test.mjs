import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MongoRuntimeConfigAuthorityStore,
  RuntimeConfigController,
  RuntimeConfigStreamPolicyPublisher,
} from '../dist/index.js';
import { MemoryDb } from './memory-mongo.mjs';

test('controller uses Mongo authority for refresh generation and status while mirroring ConfigMaps', async () => {
  const writes = { requests: [], statuses: [] };
  const request = {
    generation: 7,
    targets: [],
    requestedAt: '2026-07-10T00:00:00.000Z',
    requestedByActions: ['topology.changed'],
    mode: 'enforce',
  };
  const authority = {
    initialize: async () => undefined,
    requestRefresh: async (input) => {
      assert.equal(input.requestId, 'request-7');
      return request;
    },
    getRequest: async () => request,
    recordStatus: async (status) => {
      authority.status = status;
    },
    getStatus: async () => authority.status ?? null,
    publishSnapshot: async () => ({}),
    loadSnapshot: async () => ({ devices: [], agentBindings: [], cameraBindings: [], cameras: [] }),
  };
  const kubernetes = {
    readRequestConfigMap: async () => {
      throw new Error('Kubernetes request ConfigMap must not be read as authority');
    },
    writeRequestConfigMap: async (value) => writes.requests.push(value),
    writeStatusConfigMap: async (value) => writes.statuses.push(value),
    readGeneratedConfigMap: async () => null,
    upsertGeneratedConfigMap: async () => undefined,
    patchWorkloadAnnotations: async () => undefined,
  };
  const controller = new RuntimeConfigController(
    kubernetes,
    authority,
    { controllerVersion: 'authority-test', reconcileIntervalMs: 1000 },
    undefined,
    authority,
  );

  const created = await controller.requestRefresh({
    targets: [],
    action: 'topology.changed',
    requestId: 'request-7',
  });
  const plan = await controller.reconcileOnce();

  assert.equal(created.generation, 7);
  assert.equal(plan.status.appliedGeneration, 7);
  assert.equal((await controller.getAuthoritativeStatus()).appliedGeneration, 7);
  assert.equal(writes.requests.length, 1);
  assert.equal(writes.statuses.length, 1);
});

test('controller bootstraps and reapplies the authoritative baseline ACL idempotently', async () => {
  let request = null;
  let refreshCalls = 0;
  const generated = [];
  const requestMirrors = [];
  const authority = {
    getRequest: async () => request,
    requestRefresh: async (input) => {
      refreshCalls += 1;
      assert.deepEqual(input, {
        targets: ['acl', 'processor', 'transcoder'],
        action: 'runtime-config-controller.bootstrap',
        mode: 'enforce',
        requestId: 'runtime-config-controller.bootstrap.v1',
      });
      request ??= {
        generation: 1,
        targets: ['acl', 'processor', 'transcoder'],
        requestedAt: '2026-07-14T00:00:00.000Z',
        requestedByActions: [input.action],
        mode: input.mode,
      };
      return request;
    },
    // An empty store is a successful read now, not a throw: see loadSnapshot in
    // authority-store.ts. This fake matches what the real store returns on a cell with no tenants.
    loadSnapshot: async () => ({ devices: [], agentBindings: [], cameraBindings: [], cameras: [] }),
    recordStatus: async (status) => {
      authority.status = status;
    },
  };
  const kubernetes = {
    writeRequestConfigMap: async (value) => requestMirrors.push(value),
    writeStatusConfigMap: async () => undefined,
    upsertGeneratedConfigMap: async (value) => generated.push(value),
    patchWorkloadAnnotations: async (value) => ({ ...value, patched: true }),
  };
  const controller = new RuntimeConfigController(
    kubernetes,
    authority,
    { controllerVersion: 'authority-bootstrap-test', reconcileIntervalMs: 1000 },
    undefined,
    authority,
  );

  const first = await controller.reconcileOnce();
  const second = await controller.reconcileOnce();
  const aclDocuments = generated
    .map((configMap) => configMap.data['vmq.acl'])
    .filter((document) => document !== undefined);
  const baselineRules = [
    'topic read tenants/+/agents/+/cameras/+/ai-sessions/ack',
    'topic read tenants/+/agents/+/heartbeats',
    'topic read tenants/+/agents/+/cameras/+/state',
    'topic read tenants/+/agents/+/cameras/+/proc/state',
    'topic read tenants/+/agents/+/cameras/+/sd/frame',
  ];
  const bridgeRules = aclDocuments[0]
    .split('user veyviz-bridge\n')[1]
    .split('\nuser ')[0]
    .split('\n')
    .filter((line) => line.startsWith('topic '));

  assert.equal(first.request.generation, 1);
  assert.equal(second.request.generation, 1);
  assert.equal(first.status.appliedGeneration, 1);
  assert.equal(second.status.appliedGeneration, 1);
  assert.equal(refreshCalls, 1, 'periodic reconcile reuses the authoritative bootstrap request');
  assert.equal(requestMirrors.length, 1);
  assert.equal(generated.length, 6);
  assert.deepEqual(
    generated.map((configMap) => configMap.metadata.name),
    [
      'runtime-config-mqtt-acl',
      'runtime-config-processor-cameras',
      'runtime-config-live-transcoder-cameras',
      'runtime-config-mqtt-acl',
      'runtime-config-processor-cameras',
      'runtime-config-live-transcoder-cameras',
    ],
  );
  assert.equal(aclDocuments[0], aclDocuments[1]);
  assert.deepEqual(bridgeRules, baselineRules);
  assert.doesNotMatch(aclDocuments[0], /topic write tenants\/\+/);
  assert.doesNotMatch(aclDocuments[0], /topic (?:read|write) agents\//);
});

test('controller expands a legacy ACL-only bootstrap into every generated runtime target', async () => {
  let request = {
    generation: 1,
    targets: ['acl'],
    requestedAt: '2026-07-14T00:00:00.000Z',
    requestedByActions: ['runtime-config-controller.bootstrap'],
    mode: 'enforce',
  };
  let refreshCalls = 0;
  const generated = [];
  const authority = {
    getRequest: async () => request,
    requestRefresh: async (input) => {
      refreshCalls += 1;
      assert.deepEqual(input, {
        targets: ['acl', 'processor', 'transcoder'],
        action: 'runtime-config-controller.bootstrap.targets.v2',
        mode: 'enforce',
        requestId: 'runtime-config-controller.bootstrap.targets.v2',
      });
      request = {
        generation: 2,
        targets: ['acl', 'processor', 'transcoder'],
        requestedAt: '2026-07-14T00:01:00.000Z',
        requestedByActions: [
          'runtime-config-controller.bootstrap',
          'runtime-config-controller.bootstrap.targets.v2',
        ],
        mode: 'enforce',
      };
      return request;
    },
    // An empty store is a successful read now, not a throw: see loadSnapshot in
    // authority-store.ts. This fake matches what the real store returns on a cell with no tenants.
    loadSnapshot: async () => ({ devices: [], agentBindings: [], cameraBindings: [], cameras: [] }),
    recordStatus: async () => undefined,
  };
  const kubernetes = {
    writeRequestConfigMap: async () => undefined,
    writeStatusConfigMap: async () => undefined,
    upsertGeneratedConfigMap: async (value) => generated.push(value),
    patchWorkloadAnnotations: async (value) => ({ ...value, patched: true }),
  };
  const controller = new RuntimeConfigController(
    kubernetes,
    authority,
    { controllerVersion: 'authority-bootstrap-expansion-test', reconcileIntervalMs: 1000 },
    undefined,
    authority,
  );

  const first = await controller.reconcileOnce();
  const second = await controller.reconcileOnce();

  assert.equal(refreshCalls, 1);
  assert.equal(first.request.generation, 2);
  assert.equal(second.request.generation, 2);
  assert.deepEqual(
    generated.map((configMap) => configMap.metadata.name),
    [
      'runtime-config-mqtt-acl',
      'runtime-config-processor-cameras',
      'runtime-config-live-transcoder-cameras',
      'runtime-config-mqtt-acl',
      'runtime-config-processor-cameras',
      'runtime-config-live-transcoder-cameras',
    ],
  );
});

// RETARGETED at the fault that can actually happen. This used to make `loadSnapshot` throw
// `runtime_config_authority_snapshot_missing` — the sentinel the store raised on an EMPTY read — and
// assert the controller refused to render. The store no longer treats an empty read as a failure at
// all (an empty ACL is the correct authorisation set for a cell with no tenants), so that sentinel is
// unreachable and a test asserting it would pin a condition nothing produces.
//
// What must still fail closed is a store that cannot be READ, which is what the driver throws, and
// that is what this now injects. Losing this case would let an unreachable Mongo render an empty ACL
// and de-authorise every device on the cell.
test('controller fails closed when the authority store cannot be read', async () => {
  const request = {
    generation: 1,
    targets: ['acl', 'processor', 'transcoder'],
    requestedAt: '2026-07-10T00:00:00.000Z',
    requestedByActions: ['device.bootstrap'],
    mode: 'enforce',
  };
  const authority = {
    getRequest: async () => request,
    loadSnapshot: async () => {
      throw new Error('MongoNetworkError: connection refused');
    },
    recordStatus: async (status) => {
      authority.status = status;
    },
    getStatus: async () => authority.status ?? null,
  };
  const kubernetes = {
    writeStatusConfigMap: async () => undefined,
  };
  const controller = new RuntimeConfigController(
    kubernetes,
    authority,
    { controllerVersion: 'authority-test', reconcileIntervalMs: 1000 },
    undefined,
    authority,
  );

  const result = await controller.reconcileOnce();
  const status = await controller.getAuthoritativeStatus();

  assert.equal(result, null);
  assert.equal(status.appliedGeneration, 0);
  assert.equal(status.conditions[0].reason, 'RenderFailed');
  assert.match(status.conditions[0].message, /MongoNetworkError/);
});

test('controller owns stream-policy persistence, refresh, publication, and durable failure state', async () => {
  const calls = [];
  const record = {
    tenantId: 'tenant-a',
    cameraRecordId: 'camera-record-1',
    cameraId: 'cam-1',
    agentId: 'agent-1',
    sdEnabled: true,
    aiHdEnabled: true,
    version: 3,
    updatedAt: Date.now(),
    updatedBy: 'admin-1',
  };
  const authority = {
    setCameraStreamPolicy: async (input) => {
      calls.push(['persist', input]);
      return record;
    },
    requestRefresh: async (input) => {
      calls.push(['refresh', input]);
      return {
        generation: 4,
        targets: input.targets,
        requestedAt: new Date().toISOString(),
        requestedByActions: [input.action],
        mode: input.mode,
      };
    },
    markStreamPolicyPublished: async (value) => calls.push(['published', value]),
    markStreamPolicyFailed: async (value, reason) => calls.push(['failed', value, reason]),
    listPendingStreamPolicies: async () => [],
    isCurrentStreamPolicy: async () => true,
  };
  const kubernetes = { writeRequestConfigMap: async () => undefined };
  const publisher = { publish: async (value) => calls.push(['publish', value]) };
  const controller = new RuntimeConfigController(
    kubernetes,
    authority,
    { controllerVersion: 'stream-policy-owner-test', reconcileIntervalMs: 1000 },
    undefined,
    authority,
    publisher,
  );

  const result = await controller.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    actorId: 'admin-1',
  });

  assert.equal(result.version, 3);
  assert.deepEqual(
    calls.map(([name]) => name),
    ['persist', 'publish', 'published', 'refresh'],
  );
});

test('controller leaves failed stream-policy publication durable for reconcile retry', async () => {
  const calls = [];
  const record = {
    tenantId: 'tenant-a',
    cameraRecordId: 'camera-record-1',
    cameraId: 'cam-1',
    agentId: 'agent-1',
    sdEnabled: true,
    aiHdEnabled: true,
    version: 4,
    updatedAt: Date.now(),
    updatedBy: 'admin-1',
  };
  let first = true;
  const authority = {
    setCameraStreamPolicy: async () => record,
    requestRefresh: async (input) => ({
      generation: 5,
      targets: input.targets,
      requestedAt: new Date().toISOString(),
      requestedByActions: [input.action],
      mode: input.mode,
    }),
    listPendingStreamPolicies: async () => [record],
    isCurrentStreamPolicy: async () => true,
    markStreamPolicyPublished: async () => calls.push('published'),
    markStreamPolicyFailed: async (_value, reason) => calls.push(`failed:${reason}`),
  };
  const publisher = {
    publish: async () => {
      if (first) {
        first = false;
        throw new Error('bridge_unavailable');
      }
    },
  };
  const controller = new RuntimeConfigController(
    { writeRequestConfigMap: async () => undefined },
    authority,
    { controllerVersion: 'stream-policy-retry-test', reconcileIntervalMs: 1000 },
    undefined,
    authority,
    publisher,
  );

  await controller.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    actorId: 'admin-1',
  });
  await controller.retryPendingCameraStreamPolicies();

  assert.deepEqual(calls, ['failed:bridge_unavailable', 'published']);
});

class FakeRedisPipeline {
  constructor() {
    this.calls = [];
  }
  hset(...args) {
    this.calls.push(['hset', ...args]);
    return this;
  }
  hdel(...args) {
    this.calls.push(['hdel', ...args]);
    return this;
  }
  sadd(...args) {
    this.calls.push(['sadd', ...args]);
    return this;
  }
  xadd(...args) {
    this.calls.push(['xadd', ...args]);
    return this;
  }
  async exec() {
    return this.calls.map(() => [null, 1]);
  }
}

test('running authority restores the current retained route after broker and bridge state loss', async () => {
  const db = new MemoryDb();
  const authority = new MongoRuntimeConfigAuthorityStore(db);
  await authority.initialize();
  const tenantId = 'tenant-a';
  const camera = { tenantId, id: 'camera-record', cameraId: 'camera', agentId: 'first-route' };
  const publishTopology = (version, row) => authority.publishSnapshot({
    tenantId, version, sourceEventId: `topology-${version}`, snapshot: { cameras: [row] },
  });
  await publishTopology(1, camera);
  let registryUpdates = 0;
  const retained = new Map();
  const publisher = new RuntimeConfigStreamPolicyPublisher({
    multi: () => { registryUpdates++; return new FakeRedisPipeline(); },
  }, {
    mqttBridgeBaseUrl: 'http://mqtt-bridge:4000',
    mqttBridgeToken: 'mqtt-owner-token',
    fetch: async (_url, init) => {
      const policy = JSON.parse(init.body);
      retained.set(policy.agentId, policy);
      return new Response('{}');
    },
  });
  const controller = new RuntimeConfigController({}, authority, {}, undefined, authority, publisher);
  const makeRepairDue = () => {
    for (const row of db.collection('runtime_config_stream_policy_outbox').rows.values()) {
      row.nextAttemptAt = new Date(0).toISOString();
    }
  };

  await controller.retryPendingCameraStreamPolicies();
  assert.deepEqual([...retained.keys()], ['first-route']);
  assert.equal(registryUpdates, 1);
  assert.equal((await authority.listPendingStreamPolicies()).length, 0);

  await publishTopology(2, { ...camera, agentId: 'current-route' });
  await controller.retryPendingCameraStreamPolicies();
  const current = retained.get('current-route');
  assert.equal(current.version, 2);
  assert.equal(current.sdEnabled, true);
  assert.equal(registryUpdates, 2);

  retained.clear();
  makeRepairDue();
  await controller.retryPendingCameraStreamPolicies();
  assert.deepEqual([...retained.keys()], ['current-route']);
  assert.equal(retained.get('current-route').version, current.version);
  assert.equal(retained.get('current-route').sdEnabled, true);
  assert.equal(registryUpdates, 2, 'retained repair does not add another registry event');

  await publishTopology(3, { ...camera, agentId: 'current-route', siteArchived: true });
  retained.clear();
  makeRepairDue();
  await controller.retryPendingCameraStreamPolicies();
  assert.deepEqual([...retained.keys()], ['current-route']);
  assert.equal(retained.get('current-route').sdEnabled, false);
  assert.equal(retained.get('current-route').aiHdEnabled, false);
});

test('same-tenant recovery waits for an in-flight publication and revalidates its version', async () => {
  const calls = [];
  const base = { tenantId: 'tenant-a', cameraRecordId: 'camera-a' };
  let pending = [{ ...base, version: 1 }];
  let currentVersion = 1;
  let releaseFirst;
  let started;
  const inflight = new Promise(resolve => { releaseFirst = resolve; });
  const firstStarted = new Promise(resolve => { started = resolve; });
  const authority = {
    listPendingStreamPolicies: async () => pending,
    isCurrentStreamPolicy: async (row) => row.version === currentVersion,
    markStreamPolicyPublished: async () => {},
    markStreamPolicyFailed: async () => assert.fail('publication unexpectedly failed'),
  };
  const controller = new RuntimeConfigController({}, authority, {}, undefined, authority, {
    publish: async (row) => {
      calls.push(row.version);
      if (row.version === 1) { started(); await inflight; }
    },
  });

  const first = controller.retryPendingCameraStreamPolicies();
  await firstStarted;
  pending = [{ ...base, version: 2 }];
  currentVersion = 2;
  const second = controller.retryPendingCameraStreamPolicies();
  await Promise.resolve();
  assert.deepEqual(calls, [1]);
  pending = [{ ...base, version: 3 }];
  currentVersion = 3;
  const third = controller.retryPendingCameraStreamPolicies();
  releaseFirst();
  await Promise.all([first, second, third]);
  assert.deepEqual(calls, [1, 3]);
});

test('ai_hd direct delivery survives store, controller, and publisher into the bridge request body', async () => {
  const store = new MongoRuntimeConfigAuthorityStore(new MemoryDb());
  await store.initialize();
  await store.publishSnapshot({
    tenantId: 'tenant-a',
    version: 1,
    sourceEventId: 'aihd-direct-owner-1',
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
  const bridgeBodies = [];
  const publisher = new RuntimeConfigStreamPolicyPublisher(
    { multi: () => new FakeRedisPipeline(), quit: async () => undefined },
    {
      mqttBridgeBaseUrl: 'http://mqtt-bridge:4000',
      mqttBridgeToken: 'mqtt-owner-token',
      fetch: async (url, init) => {
        bridgeBodies.push([url, JSON.parse(init.body)]);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    },
  );
  const controller = new RuntimeConfigController(
    { writeRequestConfigMap: async () => undefined },
    store,
    { controllerVersion: 'aihd-direct-owner-test', reconcileIntervalMs: 1000 },
    undefined,
    store,
    publisher,
  );

  await controller.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: true,
    aiHdDelivery: 'direct',
    aiHdAllowedClients: ['pukalakkatt-ai-runtime-prod-v2'],
    actorId: 'admin-1',
  });
  await controller.setCameraStreamPolicy({
    tenantId: 'tenant-a',
    cameraId: 'cam-1',
    aiHdEnabled: false,
    actorId: 'admin-2',
  });

  assert.equal(bridgeBodies.length, 2);
  assert.equal(bridgeBodies[0][0], 'http://mqtt-bridge:4000/bridge/stream-policy');
  assert.equal(bridgeBodies[0][1].aiHdDelivery, 'direct');
  assert.deepEqual(bridgeBodies[0][1].aiHdAllowedClients, ['pukalakkatt-ai-runtime-prod-v2']);
  // The aiHdEnabled-only toggle must not tell the connector to fall back to the
  // cloud sink, which is the paid path this whole track exists to remove, and it must
  // not drop the camera's authorized-client list on the way through.
  assert.equal(bridgeBodies[1][1].aiHdEnabled, false);
  assert.equal(bridgeBodies[1][1].aiHdDelivery, 'direct');
  assert.deepEqual(bridgeBodies[1][1].aiHdAllowedClients, ['pukalakkatt-ai-runtime-prod-v2']);
});

test('controller sd-demand writes refresh only the transcoder and stay silent when unchanged', async () => {
  const calls = [];
  const record = {
    tenantId: 'tenant-a',
    cameraRecordId: 'camera-record-1',
    cameraId: 'cam-1',
    agentId: 'agent-1',
    sdEnabled: false,
    aiHdEnabled: true,
    sdMode: 'on_demand',
    reason: 'sd_demand',
    version: 7,
    updatedAt: Date.now(),
    updatedBy: 'sd-demand-controller',
  };
  let changed = true;
  const authority = {
    isCurrentStreamPolicy: async () => true,
    setCameraSdEnabled: async (input) => {
      calls.push(['persist', input]);
      return { record, changed };
    },
    requestRefresh: async (input) => {
      calls.push(['refresh', input]);
      return {
        generation: 8,
        targets: input.targets,
        requestedAt: new Date().toISOString(),
        requestedByActions: [input.action],
        mode: input.mode,
      };
    },
    markStreamPolicyPublished: async () => calls.push(['published']),
    markStreamPolicyFailed: async (_value, reason) => calls.push([`failed:${reason}`]),
  };
  const controller = new RuntimeConfigController(
    { writeRequestConfigMap: async () => undefined },
    authority,
    { controllerVersion: 'sd-demand-owner-test', reconcileIntervalMs: 1000 },
    undefined,
    authority,
    { publish: async (value) => calls.push(['publish', value]) },
  );
  const write = () =>
    controller.setCameraSdEnabled({
      tenantId: 'tenant-a',
      cameraId: 'camera-record-1',
      sdEnabled: false,
      actorId: 'sd-demand-controller',
    });

  const applied = await write();

  assert.equal(applied.changed, true);
  assert.deepEqual(
    calls.map(([name]) => name),
    ['persist', 'publish', 'published', 'refresh'],
  );
  const refresh = calls.find(([name]) => name === 'refresh')[1];
  // cloud-processor is off in production (workload-inventory preamble), so a
  // demand transition only moves the transcoder manifest.
  assert.deepEqual(refresh.targets, ['transcoder']);
  assert.equal(refresh.action, 'cameras.sd-demand.set');
  assert.equal(refresh.requestId, 'tenant-a:camera-record-1:7');

  changed = false;
  calls.length = 0;
  const skipped = await write();

  assert.equal(skipped.changed, false);
  // A per-tick poll that changes nothing must not publish to the broker or
  // trigger a cluster-wide ConfigMap reconcile.
  assert.deepEqual(
    calls.map(([name]) => name),
    ['persist'],
  );
});

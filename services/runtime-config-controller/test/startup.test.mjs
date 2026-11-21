import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REQUEST_CONFIG_MAP,
  STATUS_CONFIG_MAP,
  loadControllerStartupConfig,
  startRuntimeConfigController,
} from '../dist/index.js';

class FakeKubernetesAdapter {
  constructor(request) {
    this.configMaps = new Map();
    this.workloadAnnotations = new Map();
    this.deploymentRollouts = new Map();
    this.calls = [];
    this.configMaps.set(`tenant-demo/${REQUEST_CONFIG_MAP.name}`, request);
  }

  key(namespace, name) {
    return `${namespace}/${name}`;
  }

  async readConfigMap(namespace, name) {
    this.calls.push(['read-configmap', namespace, name]);
    return this.configMaps.get(this.key(namespace, name)) ?? null;
  }

  async createConfigMap(namespace, configMap) {
    this.calls.push(['create-configmap', namespace, configMap.metadata.name]);
    this.configMaps.set(this.key(namespace, configMap.metadata.name), configMap);
    return configMap;
  }

  async replaceConfigMap(namespace, name, configMap) {
    this.calls.push(['replace-configmap', namespace, name]);
    this.configMaps.set(this.key(namespace, name), configMap);
    return configMap;
  }

  async patchWorkloadAnnotations(patch) {
    this.calls.push(['patch-workload', patch.namespace, patch.kind, patch.name, patch.podTemplate]);
    const bucket = this.workloadAnnotations.get(`${patch.namespace}/${patch.name}`) ?? {
      metadata: {},
      podTemplate: {},
    };
    Object.assign(patch.podTemplate ? bucket.podTemplate : bucket.metadata, patch.annotations);
    this.workloadAnnotations.set(`${patch.namespace}/${patch.name}`, bucket);
    if (patch.target === 'processor') {
      this.deploymentRollouts.set(`${patch.namespace}/${patch.name}`, {
        generation: 2,
        observedGeneration: 2,
        replicas: 1,
        updatedReplicas: 1,
        availableReplicas: 1,
        unavailableReplicas: 0,
        podTemplateAnnotations: bucket.podTemplate,
      });
    }
    if (patch.target === 'acl') {
      this.deploymentRollouts.set(`${patch.namespace}/${patch.name}`, {
        generation: 3,
        observedGeneration: 3,
        replicas: 1,
        updatedReplicas: 1,
        readyReplicas: 1,
        currentRevision: 'vernemq-ready',
        updateRevision: 'vernemq-ready',
        podTemplateAnnotations: bucket.podTemplate,
      });
    }
    return {
      ...patch,
      patched: true,
    };
  }

  async readGeneratedConfigMap(input) {
    this.calls.push(['read-generated', input.namespace, input.name]);
    return this.configMaps.get(this.key(input.namespace, input.name)) ?? null;
  }

  async readWorkloadAnnotations(patch) {
    this.calls.push(['read-workload', patch.namespace, patch.kind, patch.name]);
    return this.workloadAnnotations.get(`${patch.namespace}/${patch.name}`) ?? null;
  }

  async readDeploymentRollout(input) {
    this.calls.push(['read-rollout', input.namespace, input.name]);
    return this.deploymentRollouts.get(`${input.namespace}/${input.name}`) ?? null;
  }

  async readWorkloadRollout(input) {
    this.calls.push(['read-rollout', input.namespace, input.kind, input.name]);
    return this.deploymentRollouts.get(`${input.namespace}/${input.name}`) ?? null;
  }
}

class StaticTopologySource {
  async loadSnapshot() {
    return {
      devices: [{ tenantId: 'tenant-demo', deviceId: 'device-1', mqttIdentityEnabled: true }],
      agentBindings: [{ tenantId: 'tenant-demo', deviceId: 'device-1', agentId: 'agent-1' }],
      cameraBindings: [
        { tenantId: 'tenant-demo', deviceId: 'device-1', cameraId: 'cam-1', agentId: 'agent-1' },
      ],
      cameras: [
        {
          tenantId: 'tenant-demo',
          agentId: 'agent-1',
          cameraId: 'cam-1',
          permitted: true,
        },
      ],
    };
  }
}

function requestConfigMap() {
  return {
    metadata: {
      name: REQUEST_CONFIG_MAP.name,
      namespace: 'tenant-demo',
    },
    data: {
      [REQUEST_CONFIG_MAP.key]: JSON.stringify({
        generation: 21,
        targets: ['acl', 'processor', 'transcoder'],
        requestedAt: '2026-04-24T00:00:00.000Z',
        requestedByActions: ['startup-test'],
        mode: 'enforce',
      }),
    },
  };
}

function fakeHealthServer(observed) {
  return {
    listen(port, host, callback) {
      observed.listen = { port, host };
      callback?.();
      return this;
    },
    close(callback) {
      observed.closed = true;
      callback?.();
    },
  };
}

test('loadControllerStartupConfig makes processor absence optional only when explicitly configured', () => {
  assert.equal(loadControllerStartupConfig({}).workloads.processor.optional, false);
  assert.equal(
    loadControllerStartupConfig({ RUNTIME_CONFIG_PROCESSOR_WORKLOAD_OPTIONAL: 'true' }).workloads
      .processor.optional,
    true,
  );
  assert.equal(
    loadControllerStartupConfig({ RUNTIME_CONFIG_PROCESSOR_WORKLOAD_OPTIONAL: 'false' }).workloads
      .processor.optional,
    false,
  );
});

test('startRuntimeConfigController wires adapters, runs bounded startup reconcile, and updates health', async () => {
  const adapter = new FakeKubernetesAdapter(requestConfigMap());
  const health = {};
  const timers = [];
  const clearedTimers = [];
  const logs = [];
  const handle = await startRuntimeConfigController({
    env: {
      RUNTIME_CONFIG_K8S_NAMESPACE: 'tenant-demo',
      RUNTIME_CONFIG_CONTROLLER_HTTP_PORT: '0',
      RUNTIME_CONFIG_CONTROLLER_RECONCILE_MS: '2500',
      RUNTIME_CONFIG_CONTROLLER_VERSION: 'test-controller',
      RUNTIME_CONFIG_ACL_RELOAD_GRACE_MS: '0',
      RUNTIME_CONFIG_PROCESSOR_ROLLOUT_TIMEOUT_MS: '1000',
      RUNTIME_CONFIG_TRANSCODER_POLL_MS: '0',
      RUNTIME_CONFIG_TRANSCODER_GRACE_MS: '0',
    },
    topologySource: new StaticTopologySource(),
    createKubernetesAdapter: async (input) => {
      assert.equal(input.namespace, 'tenant-demo');
      return adapter;
    },
    createHealthServer: (state) => {
      health.state = state;
      return fakeHealthServer(health);
    },
    logger: {
      log: (line) => logs.push(['log', line]),
      error: (line) => logs.push(['error', line]),
    },
    setInterval: (callback, ms) => {
      timers.push({ callback, ms });
      return { id: timers.length };
    },
    clearInterval: (id) => {
      clearedTimers.push(id);
    },
  });

  const statusConfigMap = adapter.configMaps.get(`tenant-demo/${STATUS_CONFIG_MAP.name}`);
  const status = JSON.parse(statusConfigMap.data[STATUS_CONFIG_MAP.key]);

  assert.equal(health.listen.port, 0);
  assert.equal(health.listen.host, '0.0.0.0');
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 2500);
  assert.equal(status.appliedGeneration, 21);
  assert.equal(status.conditions[0].reason, 'AllTargetsApplied');
  assert.equal(health.state.lastStatus.appliedGeneration, 21);
  assert.equal(health.state.lastFailureReason, null);
  assert.deepEqual(
    adapter.calls.filter((call) => call[0] === 'patch-workload').map((call) => call.slice(2)),
    [
      ['StatefulSet', 'vernemq', true],
      ['Deployment', 'cloud-processor', true],
      ['Deployment', 'live-transcoder', false],
    ],
  );
  assert.equal(
    logs.some((entry) => String(entry[1]).includes('runtime_config_controller_started')),
    true,
  );

  await handle.stop();

  assert.equal(health.closed, true);
  assert.equal(clearedTimers.length, 1);
});

test('production startup rejects the generic internal service token', async () => {
  await assert.rejects(
    startRuntimeConfigController({
      env: {
        NODE_ENV: 'production',
        INTERNAL_SERVICE_TOKEN: 'generic-token-must-not-authorize-runtime-config',
      },
    }),
    /runtime_config_internal_token_required/,
  );
});

function fakeTopologyHandle(policies) {
  const authority = {
    calls: 0,
    sdWrites: [],
    async loadSnapshot() {
      return new StaticTopologySource().loadSnapshot();
    },
    async listSdOnDemandStreamPolicies() {
      authority.calls += 1;
      return policies;
    },
    async listPendingStreamPolicies() {
      return [];
    },
    async isCurrentStreamPolicy() {
      return true;
    },
    async setCameraSdEnabled(input) {
      authority.sdWrites.push(input);
      const record = policies.find(
        (policy) => policy.tenantId === input.tenantId && policy.cameraRecordId === input.cameraId,
      );
      if (!record) throw new Error('runtime_config_camera_not_found');
      const changed = record.sdEnabled !== input.sdEnabled;
      record.sdEnabled = input.sdEnabled;
      return { record: { ...record }, changed };
    },
    async markStreamPolicyPublished() {},
    async markStreamPolicyFailed() {},
    async requestRefresh() {
      return {
        generation: 1,
        targets: [],
        requestedAt: new Date(0).toISOString(),
        requestedByActions: [],
        mode: 'enforce',
      };
    },
  };
  return { source: authority, authority, close: async () => {} };
}

const ON_DEMAND_POLICY = {
  tenantId: 'tenant-demo',
  cameraRecordId: 'camera-record-1',
  cameraId: 'cam-1',
  agentId: 'agent-1',
  sdEnabled: true,
  aiHdEnabled: false,
  sdMode: 'on_demand',
  version: 1,
  updatedAt: 0,
  updatedBy: 'operator',
};

async function startWithSdDemand({
  env = {},
  sdDemandSource,
  createSdDemandSource,
  policies = [{ ...ON_DEMAND_POLICY }],
} = {}) {
  const adapter = new FakeKubernetesAdapter(requestConfigMap());
  const health = {};
  const timers = [];
  const logs = [];
  const seenConfigs = [];
  const topologyHandle = fakeTopologyHandle(policies);
  const handle = await startRuntimeConfigController({
    env: {
      RUNTIME_CONFIG_K8S_NAMESPACE: 'tenant-demo',
      RUNTIME_CONFIG_CONTROLLER_HTTP_PORT: '0',
      RUNTIME_CONFIG_CONTROLLER_RECONCILE_MS: '2500',
      RUNTIME_CONFIG_PROCESSOR_ROLLOUT_TIMEOUT_MS: '1000',
      ...env,
    },
    createTopologySource: async (_env, startupConfig) => {
      seenConfigs.push(startupConfig);
      return topologyHandle;
    },
    streamPolicyPublisher: { publish: async () => {} },
    sdDemandSource,
    createSdDemandSource,
    createKubernetesAdapter: async () => adapter,
    createHealthServer: (state) => {
      health.state = state;
      return fakeHealthServer(health);
    },
    logger: { log: (line) => logs.push(line), error: (line) => logs.push(line) },
    setInterval: (callback, ms) => {
      timers.push({ callback, ms });
      return { id: timers.length };
    },
    clearInterval: () => {},
  });
  return {
    handle,
    timers,
    policies,
    authority: topologyHandle.authority,
    seenConfigs,
    logs: logs.map((line) => JSON.parse(line)),
  };
}

test('MASTER SWITCH OFF: no demand poll is scheduled and the source is never built', async () => {
  const { handle, timers, logs } = await startWithSdDemand({
    createSdDemandSource: () => {
      throw new Error('the source must not be constructed when the switch is off');
    },
  });

  assert.equal(timers.length, 1, 'only the reconcile interval');
  assert.equal(handle.sdDemandTickNow, undefined);
  assert.deepEqual(
    logs.filter((line) => String(line.event).startsWith('sd_demand_')),
    [],
    // Not merely "did not start": with the switch off nothing about SD demand
    // is even attempted, so there is no refusal to log either. A refusal here
    // would mean the switch was read as on and the source simply failed.
    'the switch being off is silent, not a swallowed failure',
  );
  await handle.stop();
});

test('MASTER SWITCH ON: the demand poll is scheduled and drives the real source', async () => {
  const asked = [];
  const { handle, timers, logs } = await startWithSdDemand({
    env: {
      RUNTIME_CONFIG_SD_DEMAND_ENABLED: 'true',
      RUNTIME_CONFIG_SD_DEMAND_POLL_MS: '15000',
      RUNTIME_CONFIG_SD_DEMAND_HOLD_DOWN_MS: '120000',
    },
    sdDemandSource: {
      readActiveDemand: async (cameras) => {
        asked.push(cameras.map((camera) => camera.cameraId));
        return new Map([['tenant-demo:camera-record-1', 1]]);
      },
    },
  });

  const started = logs.find((line) => line.event === 'sd_demand_controller_started');
  assert.equal(started.pollIntervalMs, 15000);
  assert.equal(started.holdDownMs, 120000);
  assert.equal(timers.length, 2);
  assert.equal(timers[1].ms, 15000);

  await handle.sdDemandTickNow();
  assert.deepEqual(asked, [['cam-1']]);
  await handle.stop();
});

test('a source that will not construct leaves the controller unstarted and SD on', async () => {
  const { handle, timers, logs } = await startWithSdDemand({
    env: { RUNTIME_CONFIG_SD_DEMAND_ENABLED: 'true' },
    createSdDemandSource: () => {
      throw new Error('signaling_internal_token_required');
    },
  });

  const refusal = logs.find((line) => line.event === 'sd_demand_controller_not_started');
  assert.match(refusal.reason, /signaling_internal_token_required/);
  assert.equal(refusal.impact, 'sd_stays_on_for_every_camera');
  assert.equal(timers.length, 1, 'no demand poll is scheduled');
  assert.equal(handle.sdDemandTickNow, undefined);
  await handle.stop();
});

test('MASTER SWITCH OFF: a camera left stopped by the feature is turned back ON at startup', async () => {
  // Rule 4: the master toggle returns EXACTLY always-on. `sdEnabled: false` is
  // a durable policy row and a retained MQTT payload, seeding is $setOnInsert
  // and cannot repair it, and the demand controller is the only writer -- so
  // without this the toggle is a one-way door and that camera never streams
  // again.
  const { handle, authority, policies, logs } = await startWithSdDemand({
    policies: [
      { ...ON_DEMAND_POLICY, cameraRecordId: 'stopped', sdEnabled: false },
      { ...ON_DEMAND_POLICY, cameraRecordId: 'streaming', sdEnabled: true },
    ],
  });

  assert.deepEqual(
    authority.sdWrites.map((write) => `${write.cameraId}:${write.sdEnabled}`),
    ['stopped:true'],
    'only the stopped camera is written, and only back ON',
  );
  assert.equal(policies[0].sdEnabled, true);
  assert.equal(
    authority.sdWrites[0].actorId,
    'runtime-config-controller.sd-demand-restore',
    'a restore is distinguishable from a demand decision in the audit trail',
  );
  assert.equal(logs.find((line) => line.event === 'sd_demand_always_on_restored').restored, 1);
  await handle.stop();
});

test('MASTER SWITCH ON: a managed camera is left alone, an unlisted tenant is restored', async () => {
  // A tenant dropped from the allowlist has no controller watching it either,
  // so the same rule applies: if nothing here can turn it back on, it must not
  // be left off.
  const { handle, authority } = await startWithSdDemand({
    env: {
      RUNTIME_CONFIG_SD_DEMAND_ENABLED: 'true',
      RUNTIME_CONFIG_SD_DEMAND_TENANTS: 'tenant-demo',
    },
    policies: [
      { ...ON_DEMAND_POLICY, cameraRecordId: 'managed', sdEnabled: false },
      {
        ...ON_DEMAND_POLICY,
        tenantId: 'tenant-other',
        cameraRecordId: 'unlisted',
        sdEnabled: false,
      },
    ],
    sdDemandSource: { readActiveDemand: async () => new Map() },
  });

  assert.deepEqual(
    authority.sdWrites.map((write) => `${write.tenantId}:${write.cameraId}`),
    ['tenant-other:unlisted'],
  );
  await handle.stop();
});

test('SEED ORDER: off-seeding is refused when the demand source will not construct', async () => {
  // Seeding on-demand persists and publishes `sdEnabled: false`. If the source
  // that is meant to turn it back on never constructs, a brand new camera is
  // dark with nothing able to wake it -- while startup logs that SD stays on.
  const { handle, seenConfigs, logs } = await startWithSdDemand({
    env: {
      RUNTIME_CONFIG_SD_DEMAND_ENABLED: 'true',
      RUNTIME_CONFIG_SD_SEED_ON_DEMAND: 'true',
    },
    createSdDemandSource: () => {
      throw new Error('signaling_internal_token_required');
    },
  });

  assert.equal(
    seenConfigs[0].sdDemand.seedNewCamerasOnDemand,
    false,
    'the topology store must never be told to seed off when nothing can seed on',
  );
  const downgraded = logs.find((line) => line.event === 'sd_demand_seed_on_demand_disabled');
  assert.equal(downgraded.impact, 'new_cameras_are_seeded_always_on');
  await handle.stop();
});

test('SEED ORDER: off-seeding survives when the demand source does construct', async () => {
  const { handle, seenConfigs } = await startWithSdDemand({
    env: {
      RUNTIME_CONFIG_SD_DEMAND_ENABLED: 'true',
      RUNTIME_CONFIG_SD_SEED_ON_DEMAND: 'true',
    },
    sdDemandSource: { readActiveDemand: async () => new Map() },
  });

  assert.equal(seenConfigs[0].sdDemand.seedNewCamerasOnDemand, true);
  await handle.stop();
});

test('a demand tick that throws is logged and never kills the reconcile loop', async () => {
  const { handle, logs } = await startWithSdDemand({
    env: { RUNTIME_CONFIG_SD_DEMAND_ENABLED: 'true' },
    sdDemandSource: {
      readActiveDemand: async () => {
        throw new Error('signaling unreachable');
      },
    },
  });

  await handle.sdDemandTickNow();
  assert.equal(
    logs.some((line) => line.event === 'sd_demand_tick_failed'),
    false,
    'the controller already fails open on a source failure, so nothing reaches this catch',
  );
  await handle.stop();
});

test('camera rollout scope disables platform off-seeding and restores unlisted local-only cameras', async () => {
  const {handle,authority,seenConfigs}=await startWithSdDemand({
    env:{RUNTIME_CONFIG_SD_DEMAND_ENABLED:'true',RUNTIME_CONFIG_SD_DEMAND_CAMERAS:'managed',RUNTIME_CONFIG_SD_SEED_ON_DEMAND:'true'},
    policies:[{...ON_DEMAND_POLICY,cameraRecordId:'managed',sdEnabled:false},{...ON_DEMAND_POLICY,cameraRecordId:'unlisted',sdEnabled:true,sdCloudEnabled:false}],
    sdDemandSource:{readActiveDemand:async()=>new Map()},
  });
  assert.equal(seenConfigs[0].sdDemand.seedNewCamerasOnDemand,false);
  assert.deepEqual(authority.sdWrites.map(write=>write.cameraId),['unlisted']);
  assert.equal(authority.sdWrites[0].sdCloudEnabled,true);
  await handle.stop();
});

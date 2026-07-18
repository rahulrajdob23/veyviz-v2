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

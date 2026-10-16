import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GENERATED_RUNTIME_CONFIG_MAPS,
  KubernetesApiRuntimeConfigClient,
  REQUEST_CONFIG_MAP,
  RuntimeConfigController,
  STATUS_CONFIG_MAP,
  applyRuntimeConfigPlan,
  buildKubernetesWorkloadAnnotationPatchBody,
  buildRuntimeConfigWorkloadPatch,
  createRuntimeConfigDeploymentRolloutWaiter,
  createRuntimeConfigApplyObserver,
  createRuntimeConfigHashObservationHooks,
  normalizeKubernetesConfigMap,
  planRuntimeConfigRender,
} from '../dist/index.js';

class RecordingControllerKubernetes {
  constructor(request) {
    this.request = request;
    this.generatedConfigMaps = [];
    this.statusConfigMaps = [];
    this.workloadPatches = [];
  }

  async readRequestConfigMap() {
    return this.request;
  }

  async writeStatusConfigMap(configMap) {
    this.statusConfigMaps.push(configMap);
  }

  async upsertGeneratedConfigMap(configMap) {
    this.generatedConfigMaps.push(configMap);
  }

  async patchWorkloadAnnotations(patch) {
    this.workloadPatches.push(patch);
    return {
      ...patch,
      patched: true,
    };
  }
}

class StaticTopologySource {
  async loadSnapshot() {
    return {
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

function requestConfigMap(request) {
  return {
    metadata: {
      name: REQUEST_CONFIG_MAP.name,
      namespace: 'tenant-demo',
    },
    data: {
      [REQUEST_CONFIG_MAP.key]: JSON.stringify(request),
    },
  };
}

function lastStatus(kubernetes) {
  const configMap = kubernetes.statusConfigMaps.at(-1);
  return JSON.parse(configMap.data[STATUS_CONFIG_MAP.key]);
}

test('RuntimeConfigController enforces generated ConfigMaps and workload annotation patches', async () => {
  const kubernetes = new RecordingControllerKubernetes(
    requestConfigMap({
      generation: 12,
      targets: ['acl', 'processor', 'transcoder'],
      requestedAt: '2026-04-24T00:00:00.000Z',
      requestedByActions: ['device-camera-bound'],
      mode: 'enforce',
    }),
  );
  const controller = new RuntimeConfigController(kubernetes, new StaticTopologySource(), {
    controllerVersion: 'test-controller',
    reconcileIntervalMs: 30000,
  });

  const plan = await controller.reconcileOnce();
  const status = lastStatus(kubernetes);

  assert.equal(plan.status.appliedGeneration, 12);
  assert.deepEqual(
    kubernetes.generatedConfigMaps.map((configMap) => configMap.metadata.name),
    [
      GENERATED_RUNTIME_CONFIG_MAPS.acl.name,
      GENERATED_RUNTIME_CONFIG_MAPS.processor.name,
      GENERATED_RUNTIME_CONFIG_MAPS.transcoder.name,
    ],
  );
  assert.deepEqual(
    kubernetes.workloadPatches.map((patch) => ({
      target: patch.target,
      kind: patch.kind,
      name: patch.name,
      podTemplate: patch.podTemplate,
      annotationKeys: Object.keys(patch.annotations),
    })),
    [
      {
        target: 'acl',
        kind: 'StatefulSet',
        name: 'vernemq',
        podTemplate: true,
        annotationKeys: ['runtime.veyviz.com/expected-acl-hash'],
      },
      {
        target: 'processor',
        kind: 'Deployment',
        name: 'cloud-processor',
        podTemplate: true,
        annotationKeys: ['runtime.veyviz.com/processor-manifest-hash'],
      },
      {
        target: 'transcoder',
        kind: 'Deployment',
        name: 'live-transcoder',
        podTemplate: false,
        annotationKeys: ['runtime.veyviz.com/expected-transcoder-manifest-hash'],
      },
    ],
  );
  const transcoderConfigMap = kubernetes.generatedConfigMaps.find(
    (configMap) => configMap.metadata.name === GENERATED_RUNTIME_CONFIG_MAPS.transcoder.name,
  );
  assert.ok(transcoderConfigMap, 'transcoder ConfigMap should be generated');
  assert.deepEqual(
    JSON.parse(transcoderConfigMap.data[GENERATED_RUNTIME_CONFIG_MAPS.transcoder.key]),
    [
      {
        tenantId: 'tenant-demo',
        agentId: 'agent-1',
        cameraId: 'cam-1',
        sourcePath: 'tenants/tenant-demo/agents/agent-1/cam-1/hd_source',
        targetPath: 'tenants/tenant-demo/agents/agent-1/cam-1/hd_hevc',
      },
      {
        tenantId: 'tenant-demo',
        agentId: 'agent-1',
        cameraId: 'cam-1',
        sourcePath: 'tenants/tenant-demo/agents/agent-1/cam-1/sd',
        targetPath: 'tenants/tenant-demo/agents/agent-1/cam-1/sd_h264',
      },
    ],
  );
  assert.equal(status.appliedGeneration, 12);
  assert.equal(status.targets.acl.state, 'Applied');
  assert.equal(status.targets.processor.state, 'Applied');
  assert.equal(status.targets.transcoder.state, 'Applied');
  assert.equal(status.conditions[0].status, 'True');
  assert.equal(status.conditions[0].reason, 'AllTargetsApplied');
});

test('RuntimeConfigController active consumer proof covers every runtime target without writes outside owned objects', async () => {
  const kubernetes = new RecordingControllerKubernetes(
    requestConfigMap({
      generation: 1202,
      targets: ['acl', 'processor', 'transcoder'],
      requestedAt: '2026-06-11T00:00:00.000Z',
      requestedByActions: ['phase-12j-r2-active-consumer-proof'],
      mode: 'enforce',
    }),
  );
  const controller = new RuntimeConfigController(kubernetes, new StaticTopologySource(), {
    controllerVersion: 'phase-12j-r2-test',
    reconcileIntervalMs: 30000,
  });

  await controller.reconcileOnce();
  const status = lastStatus(kubernetes);
  const patchTargets = kubernetes.workloadPatches.map((patch) => patch.target);
  const patchedWorkloads = kubernetes.workloadPatches.map((patch) => `${patch.kind}/${patch.name}`);

  assert.deepEqual(patchTargets, ['acl', 'processor', 'transcoder']);
  assert.deepEqual(patchedWorkloads, [
    'StatefulSet/vernemq',
    'Deployment/cloud-processor',
    'Deployment/live-transcoder',
  ]);
  assert.equal(kubernetes.generatedConfigMaps.length, 3);
  assert.equal(kubernetes.statusConfigMaps.length, 1);
  assert.equal(status.appliedGeneration, 1202);
  assert.equal(status.conditions[0].reason, 'AllTargetsApplied');
  assert.deepEqual(Object.keys(status.targets), ['acl', 'processor', 'transcoder']);
});

test('RuntimeConfigController records ready status for an enforce request with no active targets', async () => {
  const kubernetes = new RecordingControllerKubernetes(
    requestConfigMap({
      generation: 13,
      targets: [],
      requestedAt: '2026-04-24T00:00:00.000Z',
      requestedByActions: ['private-db-runtime-proof'],
      mode: 'enforce',
    }),
  );
  const controller = new RuntimeConfigController(kubernetes, new StaticTopologySource(), {
    controllerVersion: 'test-controller',
    reconcileIntervalMs: 30000,
  });

  const plan = await controller.reconcileOnce();
  const status = lastStatus(kubernetes);

  assert.equal(plan.status.appliedGeneration, 13);
  assert.equal(kubernetes.generatedConfigMaps.length, 0);
  assert.equal(kubernetes.workloadPatches.length, 0);
  assert.equal(status.conditions[0].status, 'True');
  assert.equal(status.conditions[0].reason, 'NoTargetsRequested');
  assert.deepEqual(status.targets, {});
});

test('RuntimeConfigController writes degraded status when rendering fails', async () => {
  const kubernetes = new RecordingControllerKubernetes(
    requestConfigMap({
      generation: 14,
      targets: ['processor', 'transcoder'],
      requestedAt: '2026-04-24T00:00:00.000Z',
      requestedByActions: ['bad-snapshot'],
      mode: 'enforce',
    }),
  );
  const badTopology = {
    async loadSnapshot() {
      return {
        cameras: {
          bad: 'shape',
        },
      };
    },
  };
  const controller = new RuntimeConfigController(kubernetes, badTopology, {
    controllerVersion: 'test-controller',
    reconcileIntervalMs: 30000,
  });

  const plan = await controller.reconcileOnce();
  const status = lastStatus(kubernetes);

  assert.equal(plan, null);
  assert.equal(kubernetes.generatedConfigMaps.length, 0);
  assert.equal(kubernetes.workloadPatches.length, 0);
  assert.equal(status.observedGeneration, 14);
  assert.equal(status.appliedGeneration, 0);
  assert.equal(status.targets.processor.state, 'Degraded');
  assert.equal(status.targets.transcoder.state, 'Degraded');
  assert.equal(status.conditions[0].status, 'False');
  assert.equal(status.conditions[0].reason, 'RenderFailed');
  assert.match(status.conditions[0].message, /filter|not a function/);
});

test('applyRuntimeConfigPlan delegates target wait checks through the phase-1 observer seam', async () => {
  const kubernetes = new RecordingControllerKubernetes(null);
  const plan = planRuntimeConfigRender({
    request: {
      generation: 15,
      targets: ['acl', 'processor', 'transcoder'],
      requestedAt: '2026-04-24T00:00:00.000Z',
      requestedByActions: ['all-targets'],
      mode: 'enforce',
    },
    topology: await new StaticTopologySource().loadSnapshot(),
    controllerVersion: 'test-controller',
  });
  const waited = [];

  const status = await applyRuntimeConfigPlan({
    plan,
    kubernetes,
    now: '2026-04-24T00:00:05.000Z',
    applyObserver: {
      async waitForTargetApplied(input) {
        waited.push({
          target: input.target,
          configMapName: input.configMap.metadata.name,
          workloadName: input.workloadPatch.name,
          podTemplate: input.workloadPatch.podTemplate,
        });
        return {
          message: `${input.target} apply check acknowledged`,
        };
      },
    },
  });

  assert.deepEqual(
    waited.map((entry) => entry.target),
    ['acl', 'processor', 'transcoder'],
  );
  assert.deepEqual(
    waited.map((entry) => [entry.workloadName, entry.podTemplate]),
    [
      ['vernemq', true],
      ['cloud-processor', true],
      ['live-transcoder', false],
    ],
  );
  assert.equal(waited[0].configMapName, GENERATED_RUNTIME_CONFIG_MAPS.acl.name);
  assert.equal(status.appliedGeneration, 15);
  assert.equal(status.targets.acl.message, 'acl apply check acknowledged');
  assert.equal(status.targets.processor.message, 'processor apply check acknowledged');
  assert.equal(status.targets.transcoder.message, 'transcoder apply check acknowledged');
});

test('applyRuntimeConfigPlan applies all ConfigMaps and continues after an absent optional processor workload', async () => {
  const kubernetes = new RecordingControllerKubernetes(null);
  kubernetes.patchWorkloadAnnotations = async function patchWorkloadAnnotations(patch) {
    this.workloadPatches.push(patch);
    return {
      ...patch,
      patched: patch.target !== 'processor',
    };
  };
  const plan = planRuntimeConfigRender({
    request: {
      generation: 18,
      targets: ['acl', 'processor', 'transcoder'],
      requestedAt: '2026-07-14T00:00:00.000Z',
      requestedByActions: ['clean-install-bootstrap'],
      mode: 'enforce',
    },
    topology: { cameras: [] },
    controllerVersion: 'test-controller',
  });
  const waited = [];

  const status = await applyRuntimeConfigPlan({
    plan,
    kubernetes,
    workloads: {
      processor: {
        kind: 'Deployment',
        name: 'cloud-processor',
        podTemplate: true,
        annotationKey: 'runtime.veyviz.com/processor-manifest-hash',
        optional: true,
      },
    },
    now: '2026-07-14T00:00:05.000Z',
    applyObserver: {
      async waitForTargetApplied(input) {
        waited.push(input.target);
      },
    },
  });

  assert.equal(kubernetes.generatedConfigMaps.length, 3);
  assert.deepEqual(
    kubernetes.workloadPatches.map((patch) => patch.target),
    ['acl', 'processor', 'transcoder'],
  );
  assert.deepEqual(waited, ['acl', 'transcoder']);
  assert.equal(status.appliedGeneration, 18);
  assert.equal(status.targets.acl.state, 'Applied');
  assert.equal(status.targets.processor.state, 'Applied');
  assert.equal(status.targets.transcoder.state, 'Applied');
  assert.match(status.targets.processor.message, /optional Deployment\/cloud-processor.*absent/i);
  assert.equal(status.conditions[0].status, 'True');
  assert.equal(status.conditions[0].reason, 'AllTargetsApplied');
});

test('applyRuntimeConfigPlan passes client-scoped namespace to observer checks', async () => {
  const port = {
    async readConfigMap() {
      return null;
    },
    async createConfigMap(_namespace, configMap) {
      return configMap;
    },
    async replaceConfigMap(_namespace, _name, configMap) {
      return configMap;
    },
    async patchWorkloadAnnotations(patch) {
      return {
        ...patch,
        patched: true,
      };
    },
  };
  const kubernetes = new KubernetesApiRuntimeConfigClient({
    namespace: 'tenant-demo',
    port,
  });
  const plan = planRuntimeConfigRender({
    request: {
      generation: 17,
      targets: ['processor'],
      requestedAt: '2026-04-24T00:00:00.000Z',
      requestedByActions: ['processor-only'],
      mode: 'enforce',
    },
    topology: await new StaticTopologySource().loadSnapshot(),
    controllerVersion: 'test-controller',
  });
  const observed = [];

  await applyRuntimeConfigPlan({
    plan,
    kubernetes,
    now: '2026-04-24T00:00:05.000Z',
    applyObserver: {
      async waitForTargetApplied(input) {
        observed.push({
          configMapNamespace: input.configMap.metadata.namespace,
          workloadNamespace: input.workloadPatch.namespace,
        });
      },
    },
  });

  assert.deepEqual(observed, [
    {
      configMapNamespace: 'tenant-demo',
      workloadNamespace: 'tenant-demo',
    },
  ]);
});

test('createRuntimeConfigApplyObserver waits for ACL rollout and proxy convergence grace', async () => {
  const observed = [];
  const slept = [];
  const rolloutWaits = [];
  const observer = createRuntimeConfigApplyObserver({
    hashObserver: {
      async observeGeneratedConfigMapHash(input) {
        observed.push(['configmap', input.target]);
        return {
          observedHash: input.hash,
          source: `${input.target} ConfigMap`,
        };
      },
      async observeWorkloadHash(input) {
        observed.push(['workload', input.target, input.workloadPatch.podTemplate]);
        return {
          observedHash: input.hash,
          source: `${input.target} workload`,
        };
      },
    },
    rolloutWaiter: {
      async waitForWorkloadAvailable(input) {
        rolloutWaits.push([input.kind, input.name, input.timeoutMs, input.hash]);
        return {
          message: `${input.name} rollout available`,
        };
      },
      async waitForDeploymentAvailable(input) {
        rolloutWaits.push([input.kind, input.name, input.timeoutMs, input.hash]);
        return {
          message: `${input.name} rollout available`,
        };
      },
    },
    waitOptions: {
      aclReloadGraceMs: 1000,
      aclRolloutTimeoutMs: 60000,
      processorRolloutTimeoutMs: 45000,
      transcoderPollIntervalMs: 2000,
      transcoderGraceMs: 500,
    },
    sleep: async (ms) => {
      slept.push(ms);
    },
  });

  const acl = await observer.waitForTargetApplied({
    target: 'acl',
    hash: 'sha256:acl',
    configMap: { metadata: { name: GENERATED_RUNTIME_CONFIG_MAPS.acl.name } },
    workloadPatch: buildRuntimeConfigWorkloadPatch({ target: 'acl', hash: 'sha256:acl' }),
  });
  const processor = await observer.waitForTargetApplied({
    target: 'processor',
    hash: 'sha256:processor',
    configMap: { metadata: { name: GENERATED_RUNTIME_CONFIG_MAPS.processor.name } },
    workloadPatch: buildRuntimeConfigWorkloadPatch({
      target: 'processor',
      hash: 'sha256:processor',
    }),
  });
  const transcoder = await observer.waitForTargetApplied({
    target: 'transcoder',
    hash: 'sha256:transcoder',
    configMap: { metadata: { name: GENERATED_RUNTIME_CONFIG_MAPS.transcoder.name } },
    workloadPatch: buildRuntimeConfigWorkloadPatch({
      target: 'transcoder',
      hash: 'sha256:transcoder',
    }),
  });

  assert.deepEqual(observed, [
    ['configmap', 'acl'],
    ['workload', 'acl', true],
    ['configmap', 'processor'],
    ['workload', 'processor', true],
    ['configmap', 'transcoder'],
    ['workload', 'transcoder', false],
  ]);
  assert.deepEqual(slept, [1000, 2500]);
  assert.deepEqual(rolloutWaits, [
    ['StatefulSet', 'vernemq', 60000, 'sha256:acl'],
    ['Deployment', 'cloud-processor', 45000, 'sha256:processor'],
  ]);
  assert.match(acl.message, /rollout available/);
  assert.match(processor.message, /rollout available/);
  assert.match(transcoder.message, /poll grace elapsed/);
});

test('createRuntimeConfigHashObservationHooks reads generated and workload hash annotations', async () => {
  const hooks = createRuntimeConfigHashObservationHooks({
    async readGeneratedConfigMap(input) {
      return {
        metadata: {
          name: input.name,
          annotations: {
            'runtime.veyviz.com/config-hash': `sha256:${input.name}`,
          },
        },
      };
    },
    async readWorkloadAnnotations(input) {
      if (input.podTemplate) {
        return {
          podTemplate: {
            'runtime.veyviz.com/processor-manifest-hash': 'sha256:processor-workload',
          },
        };
      }
      return {
        metadata: {
          'runtime.veyviz.com/expected-transcoder-manifest-hash': 'sha256:transcoder-workload',
        },
      };
    },
  });
  const processorPatch = buildRuntimeConfigWorkloadPatch({
    target: 'processor',
    hash: 'sha256:processor-workload',
  });
  const transcoderPatch = buildRuntimeConfigWorkloadPatch({
    target: 'transcoder',
    hash: 'sha256:transcoder-workload',
  });

  const configMapHash = await hooks.observeGeneratedConfigMapHash({
    target: 'processor',
    hash: 'sha256:processor',
    configMap: { metadata: { name: GENERATED_RUNTIME_CONFIG_MAPS.processor.name } },
    workloadPatch: processorPatch,
  });
  const processorHash = await hooks.observeWorkloadHash({
    target: 'processor',
    hash: 'sha256:processor-workload',
    configMap: { metadata: { name: GENERATED_RUNTIME_CONFIG_MAPS.processor.name } },
    workloadPatch: processorPatch,
  });
  const transcoderHash = await hooks.observeWorkloadHash({
    target: 'transcoder',
    hash: 'sha256:transcoder-workload',
    configMap: { metadata: { name: GENERATED_RUNTIME_CONFIG_MAPS.transcoder.name } },
    workloadPatch: transcoderPatch,
  });

  assert.equal(
    configMapHash.observedHash,
    `sha256:${GENERATED_RUNTIME_CONFIG_MAPS.processor.name}`,
  );
  assert.equal(processorHash.observedHash, 'sha256:processor-workload');
  assert.equal(transcoderHash.observedHash, 'sha256:transcoder-workload');
});

test('createRuntimeConfigDeploymentRolloutWaiter polls until processor Deployment is available', async () => {
  const annotationKey = 'runtime.veyviz.com/processor-manifest-hash';
  const reads = [
    {
      generation: 4,
      observedGeneration: 3,
      replicas: 1,
      updatedReplicas: 0,
      availableReplicas: 0,
      unavailableReplicas: 1,
      podTemplateAnnotations: {
        [annotationKey]: 'sha256:processor',
      },
    },
    {
      generation: 4,
      observedGeneration: 4,
      replicas: 1,
      updatedReplicas: 1,
      availableReplicas: 1,
      unavailableReplicas: 0,
      podTemplateAnnotations: {
        [annotationKey]: 'sha256:processor',
      },
    },
  ];
  const calls = [];
  const slept = [];
  let now = 0;
  const waiter = createRuntimeConfigDeploymentRolloutWaiter({
    pollIntervalMs: 250,
    nowMs: () => now,
    sleep: async (ms) => {
      slept.push(ms);
      now += ms;
    },
    async readDeploymentRollout(input) {
      calls.push([input.name, input.hash, input.annotationKey]);
      return reads.shift();
    },
  });

  const result = await waiter.waitForDeploymentAvailable({
    target: 'processor',
    kind: 'Deployment',
    name: 'cloud-processor',
    hash: 'sha256:processor',
    annotationKey,
    timeoutMs: 1000,
  });

  assert.deepEqual(calls, [
    ['cloud-processor', 'sha256:processor', annotationKey],
    ['cloud-processor', 'sha256:processor', annotationKey],
  ]);
  assert.deepEqual(slept, [250]);
  assert.match(result.message, /Deployment\/cloud-processor rollout available/);
});

test('createRuntimeConfigDeploymentRolloutWaiter treats an intentionally disabled processor Deployment as applied', async () => {
  const annotationKey = 'runtime.veyviz.com/processor-manifest-hash';
  const calls = [];
  const slept = [];
  let now = 0;
  const waiter = createRuntimeConfigDeploymentRolloutWaiter({
    pollIntervalMs: 250,
    nowMs: () => now,
    sleep: async (ms) => {
      slept.push(ms);
      now += ms;
    },
    async readDeploymentRollout(input) {
      calls.push([input.name, input.hash, input.annotationKey]);
      return {
        generation: 21,
        observedGeneration: 21,
        replicas: 0,
        updatedReplicas: 0,
        availableReplicas: 0,
        unavailableReplicas: 0,
        podTemplateAnnotations: {
          [annotationKey]: 'sha256:processor',
        },
      };
    },
  });

  const result = await waiter.waitForDeploymentAvailable({
    target: 'processor',
    kind: 'Deployment',
    name: 'cloud-processor',
    hash: 'sha256:processor',
    annotationKey,
    timeoutMs: 1000,
  });

  assert.deepEqual(calls, [['cloud-processor', 'sha256:processor', annotationKey]]);
  assert.deepEqual(slept, []);
  assert.match(result.message, /Deployment\/cloud-processor rollout available/);
});

test('createRuntimeConfigDeploymentRolloutWaiter times out with last observed status', async () => {
  const annotationKey = 'runtime.veyviz.com/processor-manifest-hash';
  let now = 0;
  const waiter = createRuntimeConfigDeploymentRolloutWaiter({
    pollIntervalMs: 500,
    nowMs: () => now,
    sleep: async (ms) => {
      now += ms;
    },
    async readDeploymentRollout() {
      return {
        generation: 5,
        observedGeneration: 5,
        replicas: 1,
        updatedReplicas: 1,
        availableReplicas: 0,
        unavailableReplicas: 1,
        podTemplateAnnotations: {
          [annotationKey]: 'sha256:processor',
        },
      };
    },
  });

  await assert.rejects(
    () =>
      waiter.waitForDeploymentAvailable({
        target: 'processor',
        kind: 'Deployment',
        name: 'cloud-processor',
        hash: 'sha256:processor',
        annotationKey,
        timeoutMs: 1000,
      }),
    /Deployment\/cloud-processor rollout timed out/,
  );
});

test('applyRuntimeConfigPlan reports degraded status when hash observation fails', async () => {
  const kubernetes = new RecordingControllerKubernetes(null);
  const plan = planRuntimeConfigRender({
    request: {
      generation: 16,
      targets: ['acl', 'processor'],
      requestedAt: '2026-04-24T00:00:00.000Z',
      requestedByActions: ['hash-mismatch'],
      mode: 'enforce',
    },
    topology: await new StaticTopologySource().loadSnapshot(),
    controllerVersion: 'test-controller',
  });
  const observer = createRuntimeConfigApplyObserver({
    hashObserver: {
      async observeGeneratedConfigMapHash() {
        return {
          observedHash: 'sha256:wrong',
          source: 'generated ConfigMap',
        };
      },
      async observeWorkloadHash(input) {
        return {
          observedHash: input.hash,
          source: 'workload',
        };
      },
    },
    sleep: async () => {},
  });

  const status = await applyRuntimeConfigPlan({
    plan,
    kubernetes,
    now: '2026-04-24T00:00:05.000Z',
    applyObserver: observer,
  });

  assert.equal(kubernetes.generatedConfigMaps.length, 1);
  assert.equal(kubernetes.workloadPatches.length, 1);
  assert.equal(status.appliedGeneration, 0);
  assert.equal(status.targets.acl.state, 'Degraded');
  assert.equal(status.targets.processor.state, 'Pending');
  assert.match(status.targets.acl.message, /generated ConfigMap hash mismatch/);
});

test('RuntimeConfigController leaves shadow requests status-only and skips workload patches', async () => {
  const kubernetes = new RecordingControllerKubernetes(
    requestConfigMap({
      generation: 13,
      targets: ['acl'],
      requestedAt: '2026-04-24T00:00:00.000Z',
      requestedByActions: ['shadow-check'],
      mode: 'shadow',
    }),
  );
  const controller = new RuntimeConfigController(kubernetes, new StaticTopologySource(), {
    controllerVersion: 'test-controller',
    reconcileIntervalMs: 30000,
  });

  const plan = await controller.reconcileOnce();
  const status = lastStatus(kubernetes);

  assert.equal(plan.status.appliedGeneration, 0);
  assert.equal(kubernetes.generatedConfigMaps.length, 0);
  assert.equal(kubernetes.workloadPatches.length, 0);
  assert.equal(status.targets.acl.state, 'ShadowDiff');
  assert.equal(status.conditions[0].reason, 'ShadowMode');
});

test('buildRuntimeConfigWorkloadPatch scopes owned annotations by target', () => {
  const aclPatch = buildRuntimeConfigWorkloadPatch({
    target: 'acl',
    hash: 'sha256:acl',
  });
  const processorPatch = buildRuntimeConfigWorkloadPatch({
    target: 'processor',
    hash: 'sha256:processor',
  });

  assert.equal(aclPatch.kind, 'StatefulSet');
  assert.equal(aclPatch.name, 'vernemq');
  assert.equal(aclPatch.podTemplate, true);
  assert.deepEqual(aclPatch.annotations, {
    'runtime.veyviz.com/expected-acl-hash': 'sha256:acl',
  });
  assert.equal(processorPatch.kind, 'Deployment');
  assert.equal(processorPatch.name, 'cloud-processor');
  assert.equal(processorPatch.podTemplate, true);
  assert.deepEqual(processorPatch.annotations, {
    'runtime.veyviz.com/processor-manifest-hash': 'sha256:processor',
  });
});

test('buildKubernetesWorkloadAnnotationPatchBody targets metadata or pod template annotations', () => {
  const processorBody = buildKubernetesWorkloadAnnotationPatchBody(
    buildRuntimeConfigWorkloadPatch({
      target: 'processor',
      hash: 'sha256:processor',
    }),
  );
  const transcoderBody = buildKubernetesWorkloadAnnotationPatchBody(
    buildRuntimeConfigWorkloadPatch({
      target: 'transcoder',
      hash: 'sha256:transcoder',
    }),
  );

  assert.deepEqual(processorBody, {
    spec: {
      template: {
        metadata: {
          annotations: {
            'runtime.veyviz.com/processor-manifest-hash': 'sha256:processor',
          },
        },
      },
    },
  });
  assert.deepEqual(transcoderBody, {
    metadata: {
      annotations: {
        'runtime.veyviz.com/expected-transcoder-manifest-hash': 'sha256:transcoder',
      },
    },
  });
});

test('KubernetesApiRuntimeConfigClient reads and upserts ConfigMaps through the namespace port', async () => {
  const calls = [];
  const store = new Map();
  const port = {
    async readConfigMap(namespace, name) {
      calls.push(['read', namespace, name]);
      return store.get(`${namespace}/${name}`) ?? null;
    },
    async createConfigMap(namespace, configMap) {
      calls.push(['create', namespace, configMap.metadata.name]);
      store.set(`${namespace}/${configMap.metadata.name}`, configMap);
      return configMap;
    },
    async replaceConfigMap(namespace, name, configMap) {
      calls.push(['replace', namespace, name]);
      store.set(`${namespace}/${name}`, configMap);
      return configMap;
    },
    async patchWorkloadAnnotations(patch) {
      calls.push(['patch-workload', patch.namespace, patch.kind, patch.name, patch.podTemplate]);
      return {
        ...patch,
        patched: true,
      };
    },
  };
  const client = new KubernetesApiRuntimeConfigClient({
    namespace: 'tenant-demo',
    port,
  });

  store.set('tenant-demo/runtime-config-request', {
    metadata: {
      name: REQUEST_CONFIG_MAP.name,
      namespace: 'tenant-demo',
      resourceVersion: 'rv-1',
    },
    data: {
      [REQUEST_CONFIG_MAP.key]: '{}',
    },
  });

  const request = await client.readRequestConfigMap();
  await client.writeStatusConfigMap({
    metadata: {
      name: STATUS_CONFIG_MAP.name,
    },
    data: {
      [STATUS_CONFIG_MAP.key]: '{}\n',
    },
  });
  await client.upsertGeneratedConfigMap({
    metadata: {
      name: GENERATED_RUNTIME_CONFIG_MAPS.acl.name,
      annotations: {
        'runtime.veyviz.com/config-hash': 'sha256:first',
      },
    },
    data: {
      [GENERATED_RUNTIME_CONFIG_MAPS.acl.key]: 'first\n',
    },
  });
  await client.upsertGeneratedConfigMap({
    metadata: {
      name: GENERATED_RUNTIME_CONFIG_MAPS.acl.name,
      annotations: {
        'runtime.veyviz.com/config-hash': 'sha256:second',
      },
    },
    data: {
      [GENERATED_RUNTIME_CONFIG_MAPS.acl.key]: 'second\n',
    },
  });
  await client.patchWorkloadAnnotations(
    buildRuntimeConfigWorkloadPatch({
      target: 'transcoder',
      hash: 'sha256:transcoder',
    }),
  );

  assert.equal(request.metadata.resourceVersion, 'rv-1');
  assert.deepEqual(calls, [
    ['read', 'tenant-demo', 'runtime-config-request'],
    ['read', 'tenant-demo', 'runtime-config-status'],
    ['create', 'tenant-demo', 'runtime-config-status'],
    ['read', 'tenant-demo', 'runtime-config-mqtt-acl'],
    ['create', 'tenant-demo', 'runtime-config-mqtt-acl'],
    ['read', 'tenant-demo', 'runtime-config-mqtt-acl'],
    ['replace', 'tenant-demo', 'runtime-config-mqtt-acl'],
    ['patch-workload', 'tenant-demo', 'Deployment', 'live-transcoder', false],
  ]);
  assert.equal(
    store.get('tenant-demo/runtime-config-mqtt-acl').metadata.annotations[
      'runtime.veyviz.com/config-hash'
    ],
    'sha256:second',
  );
});

for (const [method, name] of [
  ['writeRequestConfigMap', REQUEST_CONFIG_MAP.name],
  ['writeStatusConfigMap', STATUS_CONFIG_MAP.name],
  ['upsertGeneratedConfigMap', GENERATED_RUNTIME_CONFIG_MAPS.acl.name],
]) {
  test(`${method} preserves release and operator metadata while replacing owned data`, async () => {
    const existing = {
      metadata: {
        name,
        resourceVersion: 'rv-current',
        labels: { 'app.kubernetes.io/managed-by': 'Helm', operator: 'retained', owned: 'old' },
        annotations: {
          'meta.helm.sh/release-name': 'tenant-demo',
          'meta.helm.sh/release-namespace': 'tenant-demo',
          operator: 'retained',
          'runtime.veyviz.com/config-hash': 'old',
        },
      },
      data: { obsolete: 'remove', current: 'old' },
    };
    const before = structuredClone(existing);
    let written;
    const client = new KubernetesApiRuntimeConfigClient({
      namespace: 'tenant-demo',
      port: {
        async readConfigMap() { return existing; },
        async replaceConfigMap(_namespace, _name, body) { written = body; return body; },
        async createConfigMap() { assert.fail('existing ConfigMap must be replaced'); },
      },
    });
    const desired = normalizeKubernetesConfigMap({
      name,
      annotations: { 'runtime.veyviz.com/config-hash': 'generated' },
      metadata: {
        labels: { owned: '', added: 'new' },
        annotations: { 'runtime.veyviz.com/config-hash': 'desired', added: '' },
      },
      data: { current: 'new' },
    });
    await client[method](desired);
    assert.deepEqual(written.metadata.labels, {
      'app.kubernetes.io/managed-by': 'Helm', operator: 'retained', owned: '', added: 'new',
    });
    assert.deepEqual(written.metadata.annotations, {
      'meta.helm.sh/release-name': 'tenant-demo',
      'meta.helm.sh/release-namespace': 'tenant-demo',
      operator: 'retained',
      'runtime.veyviz.com/config-hash': 'desired',
      added: '',
    });
    assert.equal(written.metadata.resourceVersion, 'rv-current');
    assert.deepEqual(written.data, { current: 'new' });
    assert.deepEqual(existing, before);
  });
}

test('KubernetesApiRuntimeConfigClient retries a generated ConfigMap conflict reported by client-node', async () => {
  let readCount = 0;
  const replaceBodies = [];
  const port = {
    async readConfigMap() {
      readCount += 1;
      return {
        metadata: {
          name: REQUEST_CONFIG_MAP.name,
          namespace: 'tenant-demo',
          resourceVersion: readCount === 1 ? 'rv-stale' : 'rv-latest',
          labels: { operator: readCount === 1 ? 'old' : 'concurrent' },
          annotations: { operator: readCount === 1 ? 'old' : 'concurrent' },
        },
        data: {
          [REQUEST_CONFIG_MAP.key]: '{}',
        },
      };
    },
    async createConfigMap(_namespace, configMap) {
      return configMap;
    },
    async replaceConfigMap(_namespace, _name, configMap) {
      replaceBodies.push(configMap);
      if (replaceBodies.length === 1) {
        throw new Error(
          'HTTP-Code: 409\nMessage: Unknown API Status Code!\nBody: "{\\"reason\\":\\"Conflict\\",\\"code\\":409}"',
        );
      }
      return configMap;
    },
    async patchWorkloadAnnotations(patch) {
      return { ...patch, patched: true };
    },
  };
  const client = new KubernetesApiRuntimeConfigClient({
    namespace: 'tenant-demo',
    port,
  });

  await client.upsertGeneratedConfigMap({
    metadata: {
      name: GENERATED_RUNTIME_CONFIG_MAPS.acl.name,
    },
    data: {
      [GENERATED_RUNTIME_CONFIG_MAPS.acl.key]: 'retry-proof',
    },
  });

  assert.equal(readCount, 2);
  assert.equal(replaceBodies.length, 2);
  assert.equal(replaceBodies[0].metadata.resourceVersion, 'rv-stale');
  assert.equal(replaceBodies[1].metadata.resourceVersion, 'rv-latest');
  assert.equal(replaceBodies[0].metadata.labels.operator, 'old');
  assert.equal(replaceBodies[1].metadata.labels.operator, 'concurrent');
  assert.equal(replaceBodies[1].metadata.annotations.operator, 'concurrent');
});

test('ConfigMap metadata preservation keeps create-on-404 and request conflict behavior', async () => {
  let missing = true;
  let reads = 0;
  let replacements = 0;
  const conflict = Object.assign(new Error('Conflict'), { statusCode: 409 });
  const client = new KubernetesApiRuntimeConfigClient({
    namespace: 'tenant-demo',
    port: {
      async readConfigMap() {
        reads += 1;
        if (missing) throw { statusCode: 404 };
        return { metadata: { resourceVersion: 'current' } };
      },
      async createConfigMap(_namespace, body) {
        assert.deepEqual(body.metadata.labels, { desired: 'new' });
        return body;
      },
      async replaceConfigMap() { replacements += 1; throw conflict; },
    },
  });
  await client.writeRequestConfigMap({ metadata: { labels: { desired: 'new' } }, data: {} });
  missing = false;
  await assert.rejects(client.writeRequestConfigMap({ data: {} }), (error) => error === conflict);
  assert.equal(reads, 2);
  assert.equal(replacements, 1);
});

test('ConfigMap metadata preservation propagates non-conflict failures without retry', async () => {
  const failure = Object.assign(new Error('Forbidden'), { statusCode: 403 });
  let reads = 0;
  const client = new KubernetesApiRuntimeConfigClient({
    namespace: 'tenant-demo',
    port: { async readConfigMap() { reads += 1; throw failure; } },
  });
  await assert.rejects(client.writeStatusConfigMap({ data: {} }), (error) => error === failure);
  assert.equal(reads, 1);
});

test('RuntimeConfigController rereads and merges a request after a Kubernetes conflict', async () => {
  let reads = 0;
  const writes = [];
  const kubernetes = {
    async readRequestConfigMap() {
      reads += 1;
      const request =
        reads === 1
          ? {
              generation: 20,
              targets: ['processor'],
              requestedAt: '2026-07-10T00:00:00.000Z',
              requestedByActions: ['cameras.upsert'],
              mode: 'enforce',
            }
          : {
              generation: 21,
              targets: ['processor', 'transcoder'],
              requestedAt: '2026-07-10T00:00:01.000Z',
              requestedByActions: ['cameras.upsert', 'cameras.stream-policy.set'],
              mode: 'enforce',
            };
      return {
        metadata: { name: REQUEST_CONFIG_MAP.name },
        data: { [REQUEST_CONFIG_MAP.key]: JSON.stringify(request) },
      };
    },
    async writeRequestConfigMap(configMap) {
      writes.push(JSON.parse(configMap.data[REQUEST_CONFIG_MAP.key]));
      if (writes.length === 1) {
        throw new Error('HTTP-Code: 409\nBody: "{\\"reason\\":\\"Conflict\\",\\"code\\":409}"');
      }
    },
    async writeStatusConfigMap() {},
    async upsertGeneratedConfigMap() {},
    async patchWorkloadAnnotations(patch) {
      return { ...patch, patched: true };
    },
  };
  const controller = new RuntimeConfigController(kubernetes, new StaticTopologySource(), {
    controllerVersion: 'conflict-retry-test',
    reconcileIntervalMs: 30000,
  });

  const request = await controller.requestRefresh({
    targets: ['acl'],
    action: 'device.enroll',
  });

  assert.equal(reads, 2);
  assert.equal(writes.length, 2);
  assert.equal(request.generation, 22);
  assert.deepEqual(request.targets, ['processor', 'transcoder', 'acl']);
  assert.deepEqual(request.requestedByActions, [
    'cameras.upsert',
    'cameras.stream-policy.set',
    'device.enroll',
  ]);
});

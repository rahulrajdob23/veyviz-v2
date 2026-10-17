import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  GENERATED_RUNTIME_CONFIG_MAPS,
  KubernetesClientNodeAdapter,
  buildRuntimeConfigWorkloadPatch,
} from '../dist/index.js';

test('compiled client-node factory keeps ESM import dynamic', async () => {
  const compiled = await readFile(
    new URL('../dist/k8s/client-node-adapter.js', import.meta.url),
    'utf8',
  );

  assert.doesNotMatch(compiled, /require\(['"]@kubernetes\/client-node['"]\)/);
  assert.match(compiled, /import\(['"]@kubernetes\/client-node['"]\)/);
});

class FakeCoreV1Api {
  constructor() {
    this.calls = [];
    this.configMaps = new Map();
  }

  key(namespace, name) {
    return `${namespace}/${name}`;
  }

  async readNamespacedConfigMap(input) {
    this.calls.push(['read-configmap', input.namespace, input.name]);
    const value = this.configMaps.get(this.key(input.namespace, input.name));
    if (!value) {
      const error = new Error('Not Found');
      error.statusCode = 404;
      throw error;
    }
    return value;
  }

  async createNamespacedConfigMap(input) {
    this.calls.push(['create-configmap', input.namespace, input.body.metadata.name]);
    this.configMaps.set(this.key(input.namespace, input.body.metadata.name), input.body);
    return input.body;
  }

  async replaceNamespacedConfigMap(input) {
    this.calls.push(['replace-configmap', input.namespace, input.name]);
    this.configMaps.set(this.key(input.namespace, input.name), input.body);
    return input.body;
  }
}

class FakeAppsV1Api {
  constructor() {
    this.deployments = new Map();
    this.statefulSets = new Map();
    this.calls = [];
  }

  key(namespace, name) {
    return `${namespace}/${name}`;
  }

  async readNamespacedDeployment(input) {
    this.calls.push(['read-deployment', input.namespace, input.name]);
    return this.deployments.get(this.key(input.namespace, input.name));
  }

  async readNamespacedStatefulSet(input) {
    this.calls.push(['read-statefulset', input.namespace, input.name]);
    return this.statefulSets.get(this.key(input.namespace, input.name));
  }
}

class FakeObjectApi {
  constructor() {
    this.patches = [];
  }

  async patch(spec, pretty, dryRun, fieldManager, force, patchStrategy) {
    this.patches.push({ spec, pretty, dryRun, fieldManager, force, patchStrategy });
    return spec;
  }
}

class FailingObjectApi extends FakeObjectApi {
  constructor(error) {
    super();
    this.error = error;
  }

  async patch(spec, pretty, dryRun, fieldManager, force, patchStrategy) {
    this.patches.push({ spec, pretty, dryRun, fieldManager, force, patchStrategy });
    throw this.error;
  }
}

test('KubernetesClientNodeAdapter maps ConfigMap read/create/replace through client-node APIs', async () => {
  const coreV1Api = new FakeCoreV1Api();
  const adapter = new KubernetesClientNodeAdapter({
    coreV1Api,
    appsV1Api: new FakeAppsV1Api(),
    objectApi: new FakeObjectApi(),
  });

  const missing = await adapter.readConfigMap('tenant-demo', 'missing');
  await adapter.createConfigMap('tenant-demo', {
    metadata: {
      name: GENERATED_RUNTIME_CONFIG_MAPS.acl.name,
      labels: { 'app.kubernetes.io/managed-by': 'Helm', 'operator-label': '' },
      annotations: {
        'runtime.veyviz.com/config-hash': 'sha256:first',
      },
    },
    data: {
      [GENERATED_RUNTIME_CONFIG_MAPS.acl.key]: 'first\n',
    },
  });
  const created = await adapter.readConfigMap(
    'tenant-demo',
    GENERATED_RUNTIME_CONFIG_MAPS.acl.name,
  );
  await adapter.replaceConfigMap('tenant-demo', GENERATED_RUNTIME_CONFIG_MAPS.acl.name, {
    metadata: {
      name: GENERATED_RUNTIME_CONFIG_MAPS.acl.name,
      resourceVersion: 'rv-2',
      labels: { 'replacement-label': 'desired' },
      annotations: {
        'runtime.veyviz.com/config-hash': 'sha256:second',
      },
    },
    data: {
      [GENERATED_RUNTIME_CONFIG_MAPS.acl.key]: 'second\n',
    },
  });
  const replaced = await adapter.readConfigMap(
    'tenant-demo',
    GENERATED_RUNTIME_CONFIG_MAPS.acl.name,
  );

  assert.equal(missing, null);
  assert.equal(created.metadata.namespace, 'tenant-demo');
  assert.deepEqual(created.metadata.labels, {
    'app.kubernetes.io/managed-by': 'Helm',
    'operator-label': '',
  });
  assert.equal(created.data[GENERATED_RUNTIME_CONFIG_MAPS.acl.key], 'first\n');
  assert.equal(replaced.metadata.annotations['runtime.veyviz.com/config-hash'], 'sha256:second');
  assert.deepEqual(replaced.metadata.labels, { 'replacement-label': 'desired' });
  assert.deepEqual(coreV1Api.calls, [
    ['read-configmap', 'tenant-demo', 'missing'],
    ['create-configmap', 'tenant-demo', GENERATED_RUNTIME_CONFIG_MAPS.acl.name],
    ['read-configmap', 'tenant-demo', GENERATED_RUNTIME_CONFIG_MAPS.acl.name],
    ['replace-configmap', 'tenant-demo', GENERATED_RUNTIME_CONFIG_MAPS.acl.name],
    ['read-configmap', 'tenant-demo', GENERATED_RUNTIME_CONFIG_MAPS.acl.name],
  ]);
});

test('KubernetesClientNodeAdapter patches workload annotations through strategic merge patch', async () => {
  const objectApi = new FakeObjectApi();
  const adapter = new KubernetesClientNodeAdapter({
    coreV1Api: new FakeCoreV1Api(),
    appsV1Api: new FakeAppsV1Api(),
    objectApi,
  });

  const processorPatch = await adapter.patchWorkloadAnnotations({
    ...buildRuntimeConfigWorkloadPatch({
      target: 'processor',
      hash: 'sha256:processor',
    }),
    namespace: 'tenant-demo',
  });
  const aclPatch = await adapter.patchWorkloadAnnotations({
    ...buildRuntimeConfigWorkloadPatch({
      target: 'acl',
      hash: 'sha256:acl',
    }),
    namespace: 'tenant-demo',
  });

  assert.equal(processorPatch.patched, true);
  assert.equal(aclPatch.patched, true);
  assert.deepEqual(
    objectApi.patches.map((entry) => entry.patchStrategy),
    ['application/strategic-merge-patch+json', 'application/strategic-merge-patch+json'],
  );
  assert.deepEqual(objectApi.patches[0].spec, {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: {
      name: 'cloud-processor',
      namespace: 'tenant-demo',
    },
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
  assert.deepEqual(objectApi.patches[1].spec, {
    apiVersion: 'apps/v1',
    kind: 'StatefulSet',
    metadata: {
      name: 'vernemq',
      namespace: 'tenant-demo',
    },
    spec: {
      template: {
        metadata: {
          annotations: {
            'runtime.veyviz.com/expected-acl-hash': 'sha256:acl',
          },
        },
      },
    },
  });
});

test('KubernetesClientNodeAdapter skips only an explicitly optional workload on Kubernetes 404', async () => {
  const notFound = new Error('Not Found');
  notFound.statusCode = 404;
  const objectApi = new FailingObjectApi(notFound);
  const adapter = new KubernetesClientNodeAdapter({
    coreV1Api: new FakeCoreV1Api(),
    appsV1Api: new FakeAppsV1Api(),
    objectApi,
  });
  const optionalProcessor = {
    ...buildRuntimeConfigWorkloadPatch({
      target: 'processor',
      hash: 'sha256:processor',
      workloads: {
        processor: {
          kind: 'Deployment',
          name: 'cloud-processor',
          podTemplate: true,
          annotationKey: 'runtime.veyviz.com/processor-manifest-hash',
          optional: true,
        },
      },
    }),
    namespace: 'tenant-demo',
  };

  const result = await adapter.patchWorkloadAnnotations(optionalProcessor);

  assert.equal(result.target, 'processor');
  assert.equal(result.name, 'cloud-processor');
  assert.equal(result.namespace, 'tenant-demo');
  assert.equal(result.optional, true);
  assert.equal(result.patched, false);
  assert.equal(objectApi.patches.length, 1);
});

test('KubernetesClientNodeAdapter fails closed for required-workload 404 and optional-workload non-404', async () => {
  const notFound = new Error('Not Found');
  notFound.statusCode = 404;
  const forbidden = new Error('Forbidden');
  forbidden.statusCode = 403;

  for (const [patch, error] of [
    [
      {
        ...buildRuntimeConfigWorkloadPatch({ target: 'acl', hash: 'sha256:acl' }),
        namespace: 'tenant-demo',
      },
      notFound,
    ],
    [
      {
        ...buildRuntimeConfigWorkloadPatch({
          target: 'processor',
          hash: 'sha256:processor',
          workloads: {
            processor: {
              kind: 'Deployment',
              name: 'cloud-processor',
              podTemplate: true,
              annotationKey: 'runtime.veyviz.com/processor-manifest-hash',
              optional: true,
            },
          },
        }),
        namespace: 'tenant-demo',
      },
      forbidden,
    ],
  ]) {
    const adapter = new KubernetesClientNodeAdapter({
      coreV1Api: new FakeCoreV1Api(),
      appsV1Api: new FakeAppsV1Api(),
      objectApi: new FailingObjectApi(error),
    });

    await assert.rejects(
      () => adapter.patchWorkloadAnnotations(patch),
      (caught) => caught === error,
    );
  }
});

test('KubernetesClientNodeAdapter exposes observer reads and Deployment rollout state', async () => {
  const appsV1Api = new FakeAppsV1Api();
  appsV1Api.deployments.set('tenant-demo/cloud-processor', {
    metadata: {
      name: 'cloud-processor',
      annotations: {
        observed: 'metadata',
      },
      generation: 7,
    },
    spec: {
      replicas: 2,
      template: {
        metadata: {
          annotations: {
            'runtime.veyviz.com/processor-manifest-hash': 'sha256:processor',
          },
        },
      },
    },
    status: {
      observedGeneration: 7,
      replicas: 2,
      updatedReplicas: 2,
      availableReplicas: 2,
      unavailableReplicas: 0,
    },
  });
  appsV1Api.statefulSets.set('tenant-demo/vernemq', {
    metadata: {
      name: 'vernemq',
      annotations: {
        observed: 'metadata',
      },
      generation: 9,
    },
    spec: {
      replicas: 1,
      template: {
        metadata: {
          annotations: {
            'runtime.veyviz.com/expected-acl-hash': 'sha256:acl',
          },
        },
      },
    },
    status: {
      observedGeneration: 9,
      replicas: 1,
      readyReplicas: 1,
      updatedReplicas: 1,
      currentRevision: 'vernemq-abc',
      updateRevision: 'vernemq-abc',
    },
  });
  const adapter = new KubernetesClientNodeAdapter({
    coreV1Api: new FakeCoreV1Api(),
    appsV1Api,
    objectApi: new FakeObjectApi(),
  });

  const processorAnnotations = await adapter.readWorkloadAnnotations({
    ...buildRuntimeConfigWorkloadPatch({
      target: 'processor',
      hash: 'sha256:processor',
    }),
    namespace: 'tenant-demo',
  });
  const aclAnnotations = await adapter.readWorkloadAnnotations({
    ...buildRuntimeConfigWorkloadPatch({
      target: 'acl',
      hash: 'sha256:acl',
    }),
    namespace: 'tenant-demo',
  });
  const rollout = await adapter.readDeploymentRollout({
    target: 'processor',
    namespace: 'tenant-demo',
    kind: 'Deployment',
    name: 'cloud-processor',
    hash: 'sha256:processor',
    annotationKey: 'runtime.veyviz.com/processor-manifest-hash',
    timeoutMs: 30000,
  });
  const aclRollout = await adapter.readWorkloadRollout({
    target: 'acl',
    namespace: 'tenant-demo',
    kind: 'StatefulSet',
    name: 'vernemq',
    hash: 'sha256:acl',
    annotationKey: 'runtime.veyviz.com/expected-acl-hash',
    timeoutMs: 30000,
  });

  assert.deepEqual(processorAnnotations, {
    metadata: {
      observed: 'metadata',
    },
    podTemplate: {
      'runtime.veyviz.com/processor-manifest-hash': 'sha256:processor',
    },
  });
  assert.deepEqual(aclAnnotations.podTemplate, {
    'runtime.veyviz.com/expected-acl-hash': 'sha256:acl',
  });
  assert.deepEqual(rollout, {
    generation: 7,
    observedGeneration: 7,
    replicas: 2,
    updatedReplicas: 2,
    availableReplicas: 2,
    unavailableReplicas: 0,
    podTemplateAnnotations: {
      'runtime.veyviz.com/processor-manifest-hash': 'sha256:processor',
    },
  });
  assert.deepEqual(aclRollout, {
    generation: 9,
    observedGeneration: 9,
    replicas: 1,
    updatedReplicas: 1,
    readyReplicas: 1,
    currentRevision: 'vernemq-abc',
    updateRevision: 'vernemq-abc',
    podTemplateAnnotations: {
      'runtime.veyviz.com/expected-acl-hash': 'sha256:acl',
    },
  });
});

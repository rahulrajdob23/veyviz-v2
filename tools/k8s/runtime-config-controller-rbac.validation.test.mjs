import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  validateRuntimeConfigControllerRbac,
  validateRuntimeConfigControllerRbacDocuments,
} from './validate-runtime-config-controller-rbac.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('runtime-config-controller manifests use minimal namespaced RBAC', async () => {
  const result = await validateRuntimeConfigControllerRbac({
    paths: [
      path.join(repoRoot, 'deploy/k8s/base/runtime-config-controller'),
      path.join(repoRoot, 'deploy/k8s/base/runtime-config'),
    ],
  });

  assert.equal(result.valid, true, result.issues.map((issue) => issue.message).join('\n'));
  assert.deepEqual(result.summary.clusterScopedKinds, []);
  assert.deepEqual(result.summary.configMapNames.sort(), [
    'runtime-config-live-transcoder-cameras',
    'runtime-config-mqtt-acl',
    'runtime-config-processor-cameras',
    'runtime-config-request',
    'runtime-config-status',
  ]);
});

test('runtime-config-controller RBAC validator rejects cluster-wide roles', () => {
  const result = validateRuntimeConfigControllerRbacDocuments([
    {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'ClusterRole',
      metadata: {
        name: 'runtime-config-controller',
      },
      rules: [],
    },
  ]);

  assert.equal(result.valid, false);
  assert.match(result.issues.map((issue) => issue.message).join('\n'), /ClusterRole/);
});

test('runtime-config-controller RBAC validator rejects broad verbs and unnamed resources', () => {
  const result = validateRuntimeConfigControllerRbacDocuments([
    {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'Role',
      metadata: {
        name: 'runtime-config-controller',
      },
      rules: [
        {
          apiGroups: [''],
          resources: ['configmaps'],
          verbs: ['get', 'list', 'watch', 'delete'],
        },
        {
          apiGroups: ['apps'],
          resources: ['deployments'],
          resourceNames: ['cloud-processor', 'other-workload'],
          verbs: ['get', 'patch'],
        },
      ],
    },
    {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'RoleBinding',
      metadata: {
        name: 'runtime-config-controller',
      },
      subjects: [
        {
          kind: 'ServiceAccount',
          name: 'runtime-config-controller',
        },
      ],
      roleRef: {
        apiGroup: 'rbac.authorization.k8s.io',
        kind: 'Role',
        name: 'runtime-config-controller',
      },
    },
  ]);

  const messages = result.issues.map((issue) => issue.message).join('\n');
  assert.equal(result.valid, false);
  assert.match(messages, /resourceNames/);
  assert.match(messages, /list/);
  assert.match(messages, /watch/);
  assert.match(messages, /delete/);
  assert.match(messages, /other-workload/);
});

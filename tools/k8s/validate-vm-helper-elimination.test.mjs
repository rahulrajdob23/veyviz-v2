#!/usr/bin/env node
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  collectK8sResources,
  isEnforcedPath,
  validateVmHelperElimination,
} from './validate-vm-helper-elimination.mjs';

const CI_DOC = [
  '# VM Helper Elimination',
  'forensics-migrate runs as a CI/CD migration step or future Kubernetes Job.',
  'integration-dispatcher is a real worker and still needs ServicePack or shared-worker ownership.',
].join('\n');

test('enforces base and production paths only for forbidden VM helpers', async () => {
  const result = await validateVmHelperElimination({
    files: [
      manifestFile('deploy/k8s/base/platform-core/web-tls.yaml', deployment('web-tls')),
      manifestFile('deploy/k8s/overlays/platform-core/local-smoke/web-tls.yaml', deployment('web-tls')),
    ],
    docText: CI_DOC,
  });

  assert.equal(result.status, 'FAIL');
  assert.match(result.failed.map((item) => item.reason).join('\n'), /web-tls/);
  assert.match(result.skipped.map((item) => item.detail).join('\n'), /not enforced/);
});

test('allows forensics-migrate only as job or documented pipeline step', async () => {
  const deploymentResult = await validateVmHelperElimination({
    files: [manifestFile('deploy/k8s/base/forensics/forensics-migrate.yaml', deployment('forensics-migrate'))],
    docText: CI_DOC,
  });
  assert.equal(deploymentResult.status, 'FAIL');
  assert.match(deploymentResult.failed.map((item) => item.reason).join('\n'), /Deployment/);

  const jobResult = await validateVmHelperElimination({
    files: [manifestFile('deploy/k8s/base/forensics/forensics-migrate.yaml', job('forensics-migrate'))],
    docText: CI_DOC,
  });
  assert.notEqual(jobResult.status, 'FAIL');
  assert.match(jobResult.checked.map((item) => item.detail).join('\n'), /Job/);

  const documentedResult = await validateVmHelperElimination({
    files: [],
    docText: CI_DOC,
  });
  assert.notEqual(documentedResult.status, 'FAIL');
  assert.match(documentedResult.checked.map((item) => item.detail).join('\n'), /CI\/CD migration step/);
});

test('marks integration-dispatcher blocked when not owned by a ServicePack yet', async () => {
  const result = await validateVmHelperElimination({
    files: [manifestFile('deploy/k8s/base/platform-core/service-pack.yaml', servicePack(['web']))],
    docText: CI_DOC,
  });

  assert.equal(result.status, 'BLOCKED');
  assert.match(result.blocked.map((item) => item.reason).join('\n'), /ServicePack/);
});

test('passes integration-dispatcher when service-pack ownership exists', async () => {
  const result = await validateVmHelperElimination({
    files: [manifestFile('deploy/k8s/base/platform-core/service-pack.yaml', servicePack(['web', 'integration-dispatcher']))],
    docText: CI_DOC,
  });

  assert.equal(result.status, 'PASS');
  assert.match(result.checked.map((item) => item.detail).join('\n'), /ServicePack ownership/);
});

test('parses basic Kubernetes resources and path enforcement', () => {
  assert.equal(isEnforcedPath('deploy/k8s/base/platform-core/web/deployment.yaml'), true);
  assert.equal(isEnforcedPath('rendered/k8s/prod/premium-cell/acme/kustomization.yaml'), true);
  assert.equal(isEnforcedPath('deploy/k8s/overlays/platform-core/local-smoke/deployment.yaml'), false);

  assert.deepEqual(collectK8sResources(manifestFile('deploy/k8s/base/demo.yaml', deployment('api-gateway-core'))), [
    {
      kind: 'Deployment',
      name: 'api-gateway-core',
      path: 'deploy/k8s/base/demo.yaml',
      line: 4,
    },
  ]);
});

function manifestFile(filePath, text) {
  return {
    path: filePath,
    text,
  };
}

function deployment(name) {
  return resource('Deployment', name);
}

function job(name) {
  return resource('Job', name);
}

function resource(kind, name) {
  return [
    'apiVersion: apps/v1',
    `kind: ${kind}`,
    'metadata:',
    `  name: ${name}`,
    'spec: {}',
    '',
  ].join('\n');
}

function servicePack(services) {
  return [
    'apiVersion: veyviz.io/v1alpha1',
    'kind: ServicePack',
    'metadata:',
    '  name: platform-core',
    'spec:',
    '  services:',
    ...services.map((service) => `    - name: ${service}`),
    '',
  ].join('\n');
}

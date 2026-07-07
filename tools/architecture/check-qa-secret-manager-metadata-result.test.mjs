import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-secret-manager-metadata-result.mjs';
const resultPath = 'artifacts/architecture/qa-secret-manager-metadata-result.json';
const reportPath = 'docs/architecture/qa-secret-manager-metadata-result.md';

const approvedSecretNames = [
  'veyviz-qa-reports-mongo-uri',
  'veyviz-qa-reports-mongo-password',
  'veyviz-qa-internal-service-token',
  'veyviz-qa-keycloak-admin-bootstrap',
  'veyviz-qa-service-client-ca',
];

const forbiddenPayloadFragments = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  '-----BEGIN CERTIFICATE-----',
];

const forbiddenMutationCommands = [
  'gcloud secrets versions add',
  'gcloud secrets versions access',
  '--data-file',
  'gcloud secrets add-iam-policy-binding',
  'gcloud projects add-iam-policy-binding',
  'gcloud iam service-accounts add-iam-policy-binding',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
];

const productionPathScanFragments = [
  '.env.vm.example',
  'docker-compose.vm.yml',
  'deploy/k8s/kustomization.yaml',
  'deploy/k8s/base',
  'deploy/k8s/argocd',
  'deploy/k8s/overlays/env',
  'deploy/k8s/overlays/platform-core',
  'deploy/k8s/overlays/cells',
  'deploy/k8s/overlays/tenants',
  'deploy/helm',
  'deploy/terraform',
];

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

function assertContains(source, expectedFragment, label) {
  assert.match(
    source,
    new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    `${label} must include ${expectedFragment}`,
  );
}

test('Phase 3K-E Secret Manager metadata files exist', () => {
  for (const filePath of [checkerPath, resultPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker pins the approved QA project, account, and mutation scope', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'veyviz-qa',
    'quadbridgeltd@gmail.com',
    'create-approved-qa-secret-metadata-only',
    'unexpectedSecretsCreatedByThisPhase',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires all five approved secret names', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of approvedSecretNames) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires no versions, payloads, or adjacent mutations', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'secretVersionsCreated',
    'secretPayloadsAccessed',
    'secretPayloadsStored',
    'secretVersionsExistingAfter',
    'iamBindingsChanged',
    'serviceAccountKeysCreated',
    'kubernetesServiceAccountsCreated',
    'namespaceCreated',
    'gkeClustersCreated',
    'dbResourcesCreated',
    'imageBuildExecuted',
    'dockerPushExecuted',
    'kubectlApplyExecuted',
    'helmExecuted',
    'terraformApplyExecuted',
    'deploymentPerformed',
    'productionConfigChanged',
    'serviceSourceChanged',
    'false',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker blocks secret version, payload, and IAM mutation commands', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenCommand of forbiddenMutationCommands) {
    assertContains(checkerSource, forbiddenCommand, 'checker');
  }
});

test('checker blocks payload-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenPayloadFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
  }
});

test('checker scans production protected paths', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'PRODUCTION_REFERENCE_SCAN_PATHS', 'checker');
  assertContains(checkerSource, 'REPORTS_DATABASE_CONFIG_OPT_IN', 'checker');
  assertContains(checkerSource, 'reports-db-opt-in', 'checker');
  for (const expectedFragment of productionPathScanFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-service-account-creation-result.mjs';
const resultPath = 'artifacts/architecture/qa-service-account-creation-result.json';
const reportPath = 'docs/architecture/qa-service-account-creation-result.md';

const requestedServiceAccountEmails = [
  'veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
];

const forbiddenSecretFragments = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
];

const forbiddenMutationCommands = [
  'gcloud iam service-accounts keys create',
  'gcloud projects add-iam-policy-binding',
  'gcloud iam service-accounts add-iam-policy-binding',
  'kubectl create serviceaccount',
  'kubectl annotate serviceaccount',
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

test('Phase 3K-D service account creation files exist', () => {
  for (const filePath of [checkerPath, resultPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker pins the approved QA project, account, and mutation scope', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'veyviz-qa',
    'quadbridgeltd@gmail.com',
    'create-approved-qa-google-service-accounts-only',
    'unexpectedServiceAccountsCreatedByThisPhase',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires all five approved service account emails', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requestedServiceAccountEmails) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires all non-adjacent-mutation values to remain false', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'iamBindingsChanged',
    'serviceAccountKeysCreated',
    'kubernetesServiceAccountsCreated',
    'namespaceCreated',
    'gkeClustersCreated',
    'secretsCreated',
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

test('checker blocks service account key and IAM binding commands', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenCommand of forbiddenMutationCommands) {
    assertContains(checkerSource, forbiddenCommand, 'checker');
  }
});

test('checker blocks secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenSecretFragments) {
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

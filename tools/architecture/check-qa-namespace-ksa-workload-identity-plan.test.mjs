import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-namespace-ksa-workload-identity-plan.mjs';
const artifactPath = 'artifacts/architecture/qa-namespace-ksa-workload-identity-plan.json';
const reportPath = 'docs/architecture/qa-namespace-ksa-workload-identity-plan.md';

const plannedKubernetesServiceAccounts = [
  'reports-service',
  'api-gateway',
  'qa-validation-runner',
  'qa-db-migration-runner',
];

const plannedGoogleServiceAccounts = [
  'veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com',
  'veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
];

const requiredCheckerFragments = [
  '3K-N-PLAN',
  'veyviz-qa',
  '283484529137',
  'quadbridgeltd@gmail.com',
  'planOnly',
  'gkeClustersCreated',
  'clusterCredentialsFetched',
  'namespaceCreated',
  'kubernetesServiceAccountsCreated',
  'workloadIdentityBindingsCreated',
  'iamBindingsChanged',
  'kubectlApplyExecuted',
  'deploymentPerformed',
  'productionConfigChanged',
  'serviceSourceChanged',
  'plannedNamespace',
  'plannedKubernetesServiceAccounts',
  'plannedWorkloadIdentityMappings',
  'kubectlContextSafetyGate',
  'defaultServiceAccountPolicy',
];

const mutationCommandFragments = [
  'gcloud container clusters get-credentials',
  'kubectl create namespace',
  'kubectl create serviceaccount',
  'kubectl annotate serviceaccount',
  'gcloud iam service-accounts add-iam-policy-binding',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
];

const forbiddenSecretLookingFragments = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb\\+srv://',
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

test('Phase 3K-N namespace/KSA/Workload Identity plan files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires approved project, account, project number, and plan-only non-mutation flags', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires all planned Kubernetes ServiceAccounts and GSA mappings', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    ...plannedKubernetesServiceAccounts,
    ...plannedGoogleServiceAccounts,
    'plannedWorkloadIdentityMappings',
    'executed',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires kubectl context safety gate and default ServiceAccount restrictions', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1',
    'mutationAllowedWithCurrentContext',
    'futureExpectedContextMustContain',
    'veyviz-qa-gke-asia-south1',
    'defaultKubernetesServiceAccountAllowedForAppWorkloads',
    'defaultComputeServiceAccountAllowedForAppWorkloads',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker checks mutation commands and secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const mutationFragment of mutationCommandFragments) {
    assertContains(checkerSource, mutationFragment, 'checker');
  }

  for (const forbiddenFragment of forbiddenSecretLookingFragments) {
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

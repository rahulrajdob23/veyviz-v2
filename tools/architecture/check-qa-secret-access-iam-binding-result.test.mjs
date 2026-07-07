import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-secret-access-iam-binding-result.mjs';
const resultPath = 'artifacts/architecture/qa-secret-access-iam-binding-result.json';
const reportPath = 'docs/architecture/qa-secret-access-iam-binding-result.md';

const approvedBindingPairs = [
  [
    'veyviz-qa-reports-mongo-uri',
    'serviceAccount:veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
  ],
  [
    'veyviz-qa-reports-mongo-password',
    'serviceAccount:veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
  ],
  [
    'veyviz-qa-internal-service-token',
    'serviceAccount:veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com',
  ],
  [
    'veyviz-qa-reports-mongo-uri',
    'serviceAccount:veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
  ],
  [
    'veyviz-qa-reports-mongo-password',
    'serviceAccount:veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
  ],
];

const forbiddenSecretLookingFragments = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  '-----BEGIN CERTIFICATE-----',
];

const forbiddenCommands = [
  'gcloud secrets versions add',
  'gcloud secrets versions access',
  '--data-file',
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

test('Phase 3K-G secret access IAM binding result files exist', () => {
  for (const filePath of [checkerPath, resultPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires project, account, role, and secret-level mutation scope', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'veyviz-qa',
    'quadbridgeltd@gmail.com',
    'apply-approved-secret-level-iam-bindings-only',
    'roles/secretmanager.secretAccessor',
    'secret-level-only',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires all five approved secret/member pairs', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const [secret, member] of approvedBindingPairs) {
    assertContains(checkerSource, secret, 'checker');
    assertContains(checkerSource, member, 'checker');
  }
});

test('checker requires no unexpected or overbroad IAM grants', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'unexpectedBindingsAddedByThisPhase',
    'projectLevelSecretAccessorGranted',
    'secretManagerAdminGranted',
    'ownerOrEditorGranted',
    'imageBuilderSecretAccessGranted',
    'validationRunnerSecretAccessGranted',
    'keycloakAdminBootstrapSecretAccessGranted',
    'serviceClientCaSecretAccessGranted',
    'false',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires secret version counts to remain zero', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'secretVersionsExistingAfter',
    'veyviz-qa-reports-mongo-uri',
    'veyviz-qa-reports-mongo-password',
    'veyviz-qa-internal-service-token',
    'veyviz-qa-keycloak-admin-bootstrap',
    'veyviz-qa-service-client-ca',
    '0',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires non-IAM side effects to remain false', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'secretPayloadsAccessed',
    'secretPayloadsStored',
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
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker blocks secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenSecretLookingFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
  }
});

test('checker blocks forbidden commands', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenCommand of forbiddenCommands) {
    assertContains(checkerSource, forbiddenCommand, 'checker');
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

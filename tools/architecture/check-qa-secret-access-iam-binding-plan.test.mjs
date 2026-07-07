import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-secret-access-iam-binding-plan.mjs';
const artifactPath = 'artifacts/architecture/qa-secret-access-iam-binding-plan.json';
const reportPath = 'docs/architecture/qa-secret-access-iam-binding-plan.md';

const requiredPrincipalSecretPairs = [
  [
    'serviceAccount:veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
    'veyviz-qa-reports-mongo-uri',
  ],
  [
    'serviceAccount:veyviz-qa-reports-runtime@veyviz-qa.iam.gserviceaccount.com',
    'veyviz-qa-reports-mongo-password',
  ],
  [
    'serviceAccount:veyviz-qa-api-gateway-runtime@veyviz-qa.iam.gserviceaccount.com',
    'veyviz-qa-internal-service-token',
  ],
  [
    'serviceAccount:veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
    'veyviz-qa-reports-mongo-uri',
  ],
  [
    'serviceAccount:veyviz-qa-db-migration-runner@veyviz-qa.iam.gserviceaccount.com',
    'veyviz-qa-reports-mongo-password',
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

const mutationCommands = [
  'gcloud secrets add-iam-policy-binding',
  'gcloud projects add-iam-policy-binding',
  'gcloud iam service-accounts add-iam-policy-binding',
  'gcloud secrets versions add',
  'gcloud secrets versions access',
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

test('Phase 3K-F secret access IAM plan files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires plan-only project/account and non-mutation flags', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'veyviz-qa',
    'quadbridgeltd@gmail.com',
    'planOnly',
    'iamBindingsChanged',
    'secretAccessGranted',
    'secretVersionsCreated',
    'secretPayloadsAccessed',
    'secretPayloadsStored',
    'serviceAccountKeysCreated',
    'deploymentPerformed',
    'productionConfigChanged',
    'serviceSourceChanged',
    'false',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires secret-level-only Secret Manager accessor plan', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'bindingScope',
    'secret-level-only',
    'futureRole',
    'roles/secretmanager.secretAccessor',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker requires all required principal to secret pairs', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const [principal, secretName] of requiredPrincipalSecretPairs) {
    assertContains(checkerSource, principal, 'checker');
    assertContains(checkerSource, secretName, 'checker');
  }
});

test('checker requires image builder and validation runner to have no secret access', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'explicitlyNoSecretAccess',
    'serviceAccount:veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com',
    'serviceAccount:veyviz-qa-validation-runner@veyviz-qa.iam.gserviceaccount.com',
  ]) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker rejects project-level and overbroad allowed roles', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'project-level secretAccessor',
    'Secret Manager Admin',
    'Owner',
    'Editor',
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

test('checker permits mutation commands only when explicitly not executed', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assertContains(checkerSource, 'notExecuted', 'checker');
  assertContains(checkerSource, 'NOT EXECUTED', 'checker');
  for (const command of mutationCommands) {
    assertContains(checkerSource, command, 'checker');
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

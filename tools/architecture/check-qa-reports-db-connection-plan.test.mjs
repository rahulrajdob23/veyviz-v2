import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-reports-db-connection-plan.mjs';
const artifactPath = 'artifacts/architecture/qa-reports-db-connection-plan.json';
const reportPath = 'docs/architecture/qa-reports-db-connection-plan.md';

const requiredCheckerFragments = [
  'veyviz-qa',
  'quadbridgeltd@gmail.com',
  '3K-K-PLAN',
  'planOnly',
  'dbResourcesCreated',
  'dbUsersCreated',
  'secretVersionsCreated',
  'secretPayloadsStored',
  'secretPayloadsAccessed',
  'mongodb-atlas-qa-cluster',
  'temporary-qa-mongo-instance',
  'operator-provided-internal-qa-mongo-endpoint',
  'managed-mongo-compatible-service',
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'REPORTS_DATABASE_ISOLATION_MODE',
  'REPORTS_DATABASE_CLUSTER_REF',
  'REPORTS_MONGO_DB',
  'REPORTS_MONGO_USER',
  'REPORTS_MONGO_URI_FILE',
  'REPORTS_MONGO_PASSWORD_FILE',
  'veyviz-qa-reports-mongo-uri',
  'veyviz-qa-reports-mongo-password',
];

const forbiddenSecretLookingFragments = [
  'mongodb://',
  'mongodb\\+srv://',
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
];

const forbiddenMutationFragments = [
  'gcloud secrets versions add',
  'kubectl apply',
  'helm upgrade',
  'terraform apply',
  'mongosh',
  'mongoimport',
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

test('Phase 3K-K QA reports DB connection plan files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires approved project, account, plan-only flags, options, settings, and mappings', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker scans forbidden secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenSecretLookingFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
  }
});

test('checker allows only explicitly not-executed mutation command references', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenMutationFragments) {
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

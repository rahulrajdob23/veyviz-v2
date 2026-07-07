import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-reports-db-secret-value-operator-runbook.mjs';
const runbookPath = 'docs/architecture/qa-reports-db-secret-value-operator-runbook.md';
const planArtifactPath = 'artifacts/architecture/qa-reports-db-secret-value-operator-runbook.json';
const evidenceTemplatePath =
  'artifacts/architecture/qa-reports-db-secret-value-operator-evidence-template.json';

const requiredCheckerFragments = [
  'veyviz-qa',
  'quadbridgeltd@gmail.com',
  '3K-M-PLAN',
  'planOnly',
  'secretVersionsCreated',
  'secretPayloadsStored',
  'secretPayloadsAccessed',
  'veyviz-qa-reports-mongo-uri',
  'veyviz-qa-reports-mongo-password',
  'veyviz-qa-internal-service-token',
  'veyviz-qa-keycloak-admin-bootstrap',
  'veyviz-qa-service-client-ca',
  'operatorOnly',
  'codexExecutedSecretVersionAdd',
  'secretPayloadsPrinted',
  'secretPayloadsStoredInRepo',
  'productionCredentialsReused',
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

const mutationFragments = [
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

test('Phase 3K-M secret value operator runbook files exist', () => {
  for (const filePath of [checkerPath, runbookPath, planArtifactPath, evidenceTemplatePath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires approved project, account, plan-only flags, target secrets, non-target secrets, and evidence fields', () => {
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

test('checker allows only explicitly not-executed secret, deploy, DB, and import mutation references', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const mutationFragment of mutationFragments) {
    assertContains(checkerSource, mutationFragment, 'checker');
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

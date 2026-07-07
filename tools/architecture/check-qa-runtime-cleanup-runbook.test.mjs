import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-runtime-cleanup-runbook.mjs';
const artifactPath = 'artifacts/architecture/qa-runtime-cleanup-runbook.json';
const reportPath = 'docs/architecture/qa-runtime-cleanup-runbook.md';

const requiredCheckerFragments = [
  '3K-Z-CLEANUP-PLAN',
  'veyviz-qa',
  'cleanupExecuted',
  'kubectlDeleteExecuted',
  'gcloudDeleteExecuted',
  'terraformApplyExecuted',
  'helmExecuted',
  'NOT EXECUTED',
  'separate operator approval',
  'Secret Manager metadata',
  'Artifact Registry images',
  'tenant data outside QA runtime smoke',
  'veyviz-prod',
  'production',
  'ConfigMap qa-smoke-jwks',
  'Deployment qa-smoke-jwks',
  'Service qa-smoke-jwks',
  'kubectl -n veyviz-qa delete deployment qa-smoke-jwks --ignore-not-found',
  'kubectl -n veyviz-qa delete service qa-smoke-jwks --ignore-not-found',
  'kubectl -n veyviz-qa delete configmap qa-smoke-jwks --ignore-not-found',
  'SECRET_LOOKING_FRAGMENTS',
];

const requiredFalseAuditFields = [
  'cleanupExecuted',
  'kubectlDeleteExecuted',
  'gcloudDeleteExecuted',
  'terraformApplyExecuted',
  'helmExecuted',
];

const forbiddenSecretLookingFragments = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb\\+srv://',
  'AIza',
  'ya29.',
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

test('Phase 3K-Z-CLEANUP-PLAN cleanup runbook files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker enforces cleanup safety contract', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('artifact keeps every execution audit field false', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  for (const field of requiredFalseAuditFields) {
    assert.equal(artifact[field], false, `${field} must be false`);
  }
});

test('runbook documents cleanup as not executed and approval-gated', () => {
  const reportSource = readRequiredSource(reportPath);

  assertContains(reportSource, 'NOT EXECUTED', 'runbook');
  assertContains(reportSource, 'separate operator approval', 'runbook');
  assertContains(reportSource, 'namespace `veyviz-qa` only', 'runbook');
  assertContains(reportSource, 'ConfigMap `qa-smoke-jwks`', 'runbook');
  assertContains(reportSource, 'Deployment `qa-smoke-jwks`', 'runbook');
  assertContains(reportSource, 'Service `qa-smoke-jwks`', 'runbook');
  assertContains(
    reportSource,
    'kubectl -n veyviz-qa delete deployment qa-smoke-jwks --ignore-not-found # NOT EXECUTED',
    'runbook',
  );
  assertContains(
    reportSource,
    'kubectl -n veyviz-qa delete service qa-smoke-jwks --ignore-not-found # NOT EXECUTED',
    'runbook',
  );
  assertContains(
    reportSource,
    'kubectl -n veyviz-qa delete configmap qa-smoke-jwks --ignore-not-found # NOT EXECUTED',
    'runbook',
  );
  assertContains(reportSource, 'Do not delete production resources', 'runbook');
});

test('checker scans secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenSecretLookingFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
  }
});

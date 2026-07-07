import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-standard-gke-cost-control.mjs';
const artifactPath = 'artifacts/architecture/qa-standard-gke-cost-control.json';
const reportPath = 'docs/architecture/qa-standard-gke-cost-control.md';

const requiredCheckerFragments = [
  '3K-COST-STD',
  'veyviz-qa',
  'Standard GKE',
  'standard',
  'not Autopilot',
  'qa-standard-gke-cost-control',
  'costRunbookOnly',
  'operatorTeardownApprovalRequired',
  'separateArtifactRegistryApprovalRequired',
  'separateSecretManagerMetadataApprovalRequired',
  'externalServiceClientCredentialsPreserved',
  'tenantBoundaryPreserved',
  'productionResourcesProtected',
  'clusterDeleted: false',
  'nodePoolScaled: false',
  'runtimeDeleted: false',
  'secretDeleted: false',
  'artifactDeleted: false',
  'costRunbookOnly: true',
];

const requiredArtifactFalseFields = [
  'clusterDeleted',
  'nodePoolScaled',
  'runtimeDeleted',
  'secretDeleted',
  'artifactDeleted',
];

const forbiddenSecretLookingFragments = [
  'BEGIN PRIVATE KEY',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb\\+srv://',
  'client_secret',
  'private_key',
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

test('Phase 3K-COST-STD cost-control files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires Standard GKE QA cost-control scope and approvals', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('artifact records no destructive action audit fields', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.phase, '3K-COST-STD');
  assert.equal(artifact.projectId, 'veyviz-qa');
  assert.equal(artifact.clusterMode, 'standard');
  assert.equal(artifact.costRunbookOnly, true);
  for (const field of requiredArtifactFalseFields) {
    assert.equal(artifact[field], false, `${field} must remain false`);
  }
});

test('report documents tenant and production teardown boundaries', () => {
  const reportSource = readRequiredSource(reportPath);

  for (const expectedFragment of [
    'Teardown must not delete production resources',
    'Teardown must not delete external service-client credentials',
    'Teardown must not delete Artifact Registry images unless separately approved',
    'Teardown must not delete Secret Manager metadata unless separately approved',
    'No live changes were made',
    'tenant authorization and tenant semantics are unchanged',
  ]) {
    assertContains(reportSource, expectedFragment, 'report');
  }
});

test('checker rejects secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenSecretLookingFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
  }
});

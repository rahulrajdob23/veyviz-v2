import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-image-build-tagging-plan.mjs';
const artifactPath = 'artifacts/architecture/qa-image-build-tagging-plan.json';
const reportPath = 'docs/architecture/qa-image-build-tagging-plan.md';

const requiredCheckerFragments = [
  'veyviz-qa',
  'quadbridgeltd@gmail.com',
  '3K-L-PLAN',
  'planOnly',
  'imageBuildExecuted',
  'dockerPushExecuted',
  'asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa',
  'reports',
  'api-gateway',
  'services/reports/Dockerfile',
  'services/api-gateway/Dockerfile',
  'latestAllowedForDeployment',
  'digestRequiredAfterPush',
  'latest tag must not be allowed for deployment',
  'digest must be required after push',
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

const mutationAndBuildFragments = [
  'docker build',
  'docker tag',
  'docker push',
  'docker login',
  'gcloud auth configure-docker',
  'gcloud artifacts repositories add-iam-policy-binding',
  'gcloud projects add-iam-policy-binding',
  'gcloud services enable containerscanning.googleapis.com',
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

test('Phase 3K-L QA image build and tagging plan files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires approved project, account, plan-only flags, registry, images, no latest, and digests', () => {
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

test('checker allows only explicitly not-executed build, push, auth, IAM, scanning, and deploy references', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of mutationAndBuildFragments) {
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

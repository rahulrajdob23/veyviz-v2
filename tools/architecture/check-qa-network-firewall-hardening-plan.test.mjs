import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-network-firewall-hardening-plan.mjs';
const artifactPath = 'artifacts/architecture/qa-network-firewall-hardening-plan.json';
const reportPath = 'docs/architecture/qa-network-firewall-hardening-plan.md';

const requiredCheckerFragments = [
  'veyviz-qa',
  'quadbridgeltd@gmail.com',
  '3K-H-PLAN',
  'planOnly',
  'networkResourcesChanged',
  'firewallRulesChanged',
  'gkeClustersCreated',
  'dedicated-custom-mode-qa-vpc-before-production-like-validation',
  'default-allow-icmp',
  'default-allow-rdp',
  'default-allow-ssh',
  'default-allow-internal',
];

const forbiddenMutationFragments = [
  'gcloud compute networks create',
  'gcloud compute firewall-rules create',
  'gcloud compute firewall-rules delete',
  'gcloud compute addresses create',
  'gcloud compute routers create',
  'gcloud container clusters create',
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

test('Phase 3K-H network firewall plan files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker requires plan-only project, account, and no network mutations', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('checker checks network mutation command families', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenMutationFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
  }
});

test('checker checks secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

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

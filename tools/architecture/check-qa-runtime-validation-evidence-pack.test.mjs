import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-qa-runtime-validation-evidence-pack.mjs';
const artifactPath = 'artifacts/architecture/qa-runtime-validation-evidence-pack.json';
const reportPath = 'docs/architecture/qa-runtime-validation-evidence-pack.md';

const requiredCheckerFragments = [
  '3K-X-STD',
  'veyviz-qa',
  'veyviz-qa-gke-asia-south1',
  'quadbridgeltd@gmail.com',
  'liveMutationPerformedByThisPhase',
  'runtimeStackReady',
  'reportsProtectedSmokePassed',
  'tenantNegativeTestPassed',
  'missingTokenStatus',
  'missingPermissionStatus',
  'tenantHostMismatchStatus',
  'authenticatedReportsSummaryStatus',
  'authenticatedReportsRecipientsStatus',
  'allServicesClusterIP',
  'ingressCreated',
  'loadBalancerServiceCreated',
  'nodePortServiceCreated',
  'latestTagUsed',
  'publicIngressApprovedByThisPhase',
  'futureControlledQaIngressRequiresSeparateApproval',
  'productionConfigChanged',
  'serviceSourceChanged',
  'externalContractsChanged',
  'tenantSemanticsChanged',
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
];

const forbiddenSecretLookingFragments = [
  'BEGIN PRIVATE KEY',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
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

test('Phase 3K-X-STD evidence pack files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker enforces project, account, cluster, namespace, and boundaries', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('artifact records no live mutation and ready runtime stack', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.liveMutationPerformedByThisPhase, false);
  assert.equal(artifact.runtimeStackReady, true);
  assert.equal(artifact.mongoReady, true);
  assert.equal(artifact.reportsReady, true);
  assert.equal(artifact.apiGatewayReady, true);
  assert.equal(artifact.qaSmokeJwksReady, true);
});

test('artifact requires authenticated reports smoke and tenant negative evidence', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.reportsProtectedSmokePassed, true);
  assert.equal(artifact.tenantNegativeTestPassed, true);
  assert.equal([200, 201].includes(artifact.authenticatedReportsSummaryStatus), true);
  assert.equal([200, 201].includes(artifact.authenticatedReportsRecipientsStatus), true);
  assert.equal(artifact.missingTokenStatus, 401);
  assert.equal(artifact.missingPermissionStatus, 403);
  assert.equal(artifact.tenantHostMismatchStatus, 403);
});

test('artifact records ClusterIP-only service exposure', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.serviceExposure.allServicesClusterIP, true);
  assert.equal(artifact.serviceExposure.ingressCreated, false);
  assert.equal(artifact.serviceExposure.loadBalancerServiceCreated, false);
  assert.equal(artifact.serviceExposure.nodePortServiceCreated, false);
  assert.equal(
    Object.values(artifact.serviceExposure.serviceTypes).every(
      (serviceType) => serviceType === 'ClusterIP',
    ),
    true,
  );
});

test('artifact records non-executing ingress decision', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.ingressDecision.decision, 'remain-internal-only-for-now');
  assert.equal(artifact.ingressDecision.publicIngressApprovedByThisPhase, false);
  assert.equal(artifact.ingressDecision.futureControlledQaIngressRequiresSeparateApproval, true);
});

test('checker scans evidence for secret-looking fragments', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const forbiddenFragment of forbiddenSecretLookingFragments) {
    assertContains(checkerSource, forbiddenFragment, 'checker');
  }
});

test('artifact and report do not contain committed credential material', () => {
  for (const filePath of [artifactPath, reportPath]) {
    const source = readRequiredSource(filePath);
    for (const forbiddenFragment of forbiddenSecretLookingFragments) {
      assert.equal(
        source.includes(forbiddenFragment),
        false,
        `${filePath} must not include ${forbiddenFragment}`,
      );
    }
  }
});

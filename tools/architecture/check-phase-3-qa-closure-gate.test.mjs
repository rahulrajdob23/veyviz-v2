import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-3-qa-closure-gate.mjs';
const artifactPath = 'artifacts/architecture/phase-3-qa-closure-gate.json';
const reportPath = 'docs/architecture/phase-3-qa-closure-gate.md';

const requiredCheckerFragments = [
  '3K-Y-STD',
  'phase3ClosureRecommended',
  'phase3ClosedByThisPhase',
  'qaRuntimeFoundationComplete',
  'authenticatedReportsSmokePassed',
  'tenantNegativeTestPassed',
  'allServicesClusterIP',
  'publicIngressApproved',
  'productionConfigChanged',
  'serviceSourceChanged',
  'externalContractsChanged',
  'tenantSemanticsChanged',
  'natsOrServiceMeshAdded',
  'explicitlyDeferredOutOfPhase3',
  'futurePhaseCandidates',
  'BEGIN PRIVATE KEY',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
];

const requiredDeferrals = [
  'public QA ingress/DNS/TLS',
  'production promotion',
  'analytics/topology/alerts/watchlist/recordings DB opt-in expansion',
  'shared Mongo fallback removal',
  'NATS/JetStream implementation',
  'service mesh implementation',
  'Sagas/CQRS/read models implementation',
  'deep health runtime implementation beyond existing checks',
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

test('Phase 3K-Y-STD closure gate files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker enforces closure, tenant, exposure, secret, and production path gates', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('artifact records closure and complete runtime foundation', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.phase, '3K-Y-STD');
  assert.equal(artifact.phase3ClosureRecommended, true);
  assert.equal(artifact.phase3ClosedByThisPhase, true);
  assert.equal(artifact.qaRuntimeFoundationComplete, true);
  assert.equal(artifact.standardGkeReady, true);
  assert.equal(artifact.runtimeSmokeReady, true);
});

test('artifact requires authenticated smoke, tenant negative, and ClusterIP-only exposure', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.authenticatedReportsSmokePassed, true);
  assert.equal(artifact.tenantNegativeTestPassed, true);
  assert.equal(artifact.allServicesClusterIP, true);
  assert.equal(artifact.ingressCreated, false);
  assert.equal(artifact.loadBalancerServiceCreated, false);
  assert.equal(artifact.nodePortServiceCreated, false);
  assert.equal(artifact.publicIngressApproved, false);
});

test('artifact records no production, source, external, tenant, NATS, or service mesh change', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.productionConfigChanged, false);
  assert.equal(artifact.serviceSourceChanged, false);
  assert.equal(artifact.externalContractsChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.natsOrServiceMeshAdded, false);
  assert.equal(artifact.tenantAuthorizationUnchanged, true);
});

test('artifact records explicit out-of-phase deferrals', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  for (const deferral of requiredDeferrals) {
    assert.equal(
      artifact.explicitlyDeferredOutOfPhase3.includes(deferral),
      true,
      `deferral missing: ${deferral}`,
    );
  }
});

test('report documents closure, tenant boundary, external boundary, and future candidates', () => {
  const reportSource = readRequiredSource(reportPath);

  for (const expectedFragment of [
    'Phase 3 is closed for QA runtime foundation',
    'Tenant authorization remains unchanged',
    'Tenant semantics remain unchanged',
    'No cross-tenant behavior was loosened',
    'External AI services must not call internal Nest TCP services directly',
    'Future Phase Candidates',
  ]) {
    assertContains(reportSource, expectedFragment, 'report');
  }
});

test('artifact and report do not contain committed credential material', () => {
  const forbiddenFragments = [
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

  for (const filePath of [artifactPath, reportPath]) {
    const source = readRequiredSource(filePath);
    for (const forbiddenFragment of forbiddenFragments) {
      assert.equal(
        source.includes(forbiddenFragment),
        false,
        `${filePath} must not include ${forbiddenFragment}`,
      );
    }
  }
});

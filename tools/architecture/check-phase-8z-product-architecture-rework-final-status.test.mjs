import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath =
  'tools/architecture/check-phase-8z-product-architecture-rework-final-status.mjs';
const artifactPath =
  'artifacts/architecture/phase-8z-product-architecture-rework-final-status.json';
const reportPath = 'docs/architecture/phase-8z-product-architecture-rework-final-status.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8z-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(
    process.execPath,
    [
      checkerPath,
      '--artifact',
      fixture.artifact,
      '--report',
      fixture.report,
      '--protected-root',
      fixture.dir,
    ],
    { encoding: 'utf8' },
  );
}

function mutateArtifact(fixture, mutator) {
  const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
  mutator(artifact);
  writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
}

function expectFailure(mutator, expectedFragment) {
  const fixture = createFixture();
  try {
    mutator(fixture);
    const result = runChecker(fixture);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 8Z files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8Z final status packet', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8Z product architecture final status check passed/);
});

test('artifact records final no-go decision and no live mutation', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8Z');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.productArchitectureReworkFullyComplete, false);
  assert.equal(artifact.productionReady, false);
  assert.equal(artifact.goNoGoDecision, 'no-go');
  assert.equal(artifact.goNoGoApproved, false);
});

test('artifact confirms every Phase 8B through 8I packet was reviewed', () => {
  const artifact = readArtifact();
  for (const key of [
    'phase8BProductMatrixReviewed',
    'phase8CRecordingsRuntimeFixReviewed',
    'phase8DGatewayChokeInventoryReviewed',
    'phase8EAlertsValidationReviewed',
    'phase8FAnalyticsLprLedgerSplitReviewed',
    'phase8GTopologyDeviceRuntimeLegalSplitReviewed',
    'phase8HUiE2eCoverageReviewed',
    'phase8ISecurityLoadBackupDrPacketReviewed',
  ]) {
    assert.equal(artifact[key], true, `${key} must be true`);
  }
});

test('artifact records required feature readiness, blockers, and next phases', () => {
  const artifact = readArtifact();
  assert.deepEqual(
    artifact.featureReadiness.map((entry) => entry.feature),
    [
      'dashboard',
      'alerts',
      'recordings',
      'analytics',
      'lpr',
      'drawing-calibration',
      'access-control',
      'site-topology',
      'settings',
      'watchlist',
      'forensics',
      'reports',
      'live-video',
      'external-ai-service-client-ingest',
    ],
  );
  for (const required of [
    'API Gateway remains critical choke point',
    'alerts end-to-end production proof missing',
    'analytics/LPR/operations-ledger split not implemented',
    'topology/device-identity/runtime-config/legal/policy-audit split not implemented',
    'database isolation complete only for reports and recordings',
    'product-wide E2E coverage incomplete',
    'security/load/backup/DR execution missing',
  ]) {
    assert.ok(artifact.remainingArchitectureBlockers.includes(required), required);
  }
  for (const required of [
    '8J execute product-wide non-mutating E2E readiness suite',
    '8K execute tenant-negative and auth/permission regression suite',
    '8L execute load and soak baseline',
    '8M execute backup/restore and DR validation',
    '8N API Gateway thinning execution phase',
    '8P alerts end-to-end remediation and validation',
    '8Q analytics/LPR/ledger split execution',
    '8R topology/device/runtime/legal split execution',
    '8S final production promotion gate',
  ]) {
    assert.ok(artifact.nextRequiredPhases.includes(required), required);
  }
});

test('checker rejects incorrect readiness, approval, and architecture status', () => {
  for (const key of [
    'liveMutationPerformed',
    'productArchitectureReworkFullyComplete',
    'productionReady',
    'goNoGoApproved',
    'apiGatewayChokePointRemoved',
    'alertsArchitectureFullyValidated',
    'analyticsLprLedgerSplitImplemented',
    'topologyDeviceRuntimeLegalSplitImplemented',
    'productWideE2eCoverageComplete',
    'securityLoadBackupDrExecuted',
    'natsExpansionApproved',
    'jetstreamApproved',
    'cqrsSagaApproved',
    'productionPromotionApproved',
    'publicIngressApproved',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.goNoGoDecision = 'go')),
    'goNoGoDecision',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.apiGatewayChokePointStatus = 'resolved')),
    'apiGatewayChokePointStatus',
  );
});

test('checker rejects missing reviewed flags, features, blockers, and next phases', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.phase8BProductMatrixReviewed = false)),
    'phase8BProductMatrixReviewed',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.featureReadiness = [])),
    'featureReadiness',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.remainingArchitectureBlockers = [])),
    'remainingArchitectureBlockers',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.nextRequiredPhases = [])),
    'nextRequiredPhases',
  );
});

test('checker rejects forbidden drift, report gaps, secret fragments, and protected markers', () => {
  for (const key of [
    'tenantSemanticsChanged',
    'externalContractsChanged',
    'productionConfigChanged',
    'deploymentManifestChanged',
    'serviceSourceChanged',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'dbMutationPerformed',
    'iamChanged',
    'publicIngressCreated',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      writeFileSync(fixture.report, readReport().replace('production go/no-go', 'promotion gate')),
    'production go/no-go',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'phase-8z-public-ingress-created\n');
  }, 'phase-8z-public-ingress-created');
});

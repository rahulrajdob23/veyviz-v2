import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6e-observability-expansion-decision.mjs';
const artifactPath = 'artifacts/architecture/phase-6e-observability-expansion-decision.json';
const reportPath = 'docs/architecture/phase-6e-observability-expansion-decision.md';

const expectedApprovedServices = ['reports', 'api-gateway'];
const expectedBlockedServices = [
  'topology',
  'alerts',
  'recordings',
  'analytics',
  'watchlist',
  'forensics',
  'lpr',
  'operations-ledger',
  'device-identity',
  'runtime-config',
  'legal',
  'policy-audit',
];

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6e-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 6E files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6E decision packet', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6E observability expansion decision check passed/);
});

test('artifact records the exact expansion decision', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6E');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.reportsObservabilityEvidenceApproved, true);
  assert.equal(artifact.expandOneServiceApproved, true);
  assert.equal(artifact.nextServiceApproved, 'api-gateway');
  assert.deepEqual(artifact.servicesApprovedForObservability, expectedApprovedServices);
  assert.deepEqual(artifact.servicesBlockedForObservability, expectedBlockedServices);
});

test('artifact records no implementation or runtime drift', () => {
  const artifact = readArtifact();
  for (const key of [
    'implementationPerformedByThisPhase',
    'newInstrumentationAdded',
    'otelSdkAdded',
    'collectorAdded',
    'exporterAdded',
    'sidecarAdded',
    'agentAdded',
    'runtimeInstrumentationChanged',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'imageBuiltOrPushed',
    'productionConfigChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'rawLogsCommitted',
    'tenantPayloadsLogged',
    'natsDecisionUnlocked',
    'cqrsSagaDecisionUnlocked',
    'natsImplemented',
    'cqrsOrSagaImplemented',
    'serviceMeshAdded',
  ]) {
    assert.equal(artifact[key], false, `${key} must remain false`);
  }
});

test('checker rejects wrong decision, service lists, and live mutation', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.liveMutationPerformed = true)),
    'liveMutationPerformed',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.expandOneServiceApproved = false)),
    'expandOneServiceApproved',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.nextServiceApproved = 'alerts')),
    'nextServiceApproved',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.servicesApprovedForObservability = ['reports']),
      ),
    'servicesApprovedForObservability',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.servicesBlockedForObservability = ['topology']),
      ),
    'servicesBlockedForObservability',
  );
});

test('checker rejects implementation drift and unlocked future tracks', () => {
  for (const key of [
    'implementationPerformedByThisPhase',
    'newInstrumentationAdded',
    'otelSdkAdded',
    'collectorAdded',
    'exporterAdded',
    'sidecarAdded',
    'agentAdded',
    'runtimeInstrumentationChanged',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'imageBuiltOrPushed',
    'productionConfigChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'rawLogsCommitted',
    'tenantPayloadsLogged',
    'natsDecisionUnlocked',
    'cqrsSagaDecisionUnlocked',
    'natsImplemented',
    'cqrsOrSagaImplemented',
    'serviceMeshAdded',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker enforces report sections, secret scans, and protected production paths', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replaceAll('Why API Gateway Is Next', 'Gateway Decision'),
      ),
    'Why API Gateway Is Next',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBearer example\n`),
    'Bearer ',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base/reports');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'REPORTS_OTEL_ENABLED\n');
  }, 'REPORTS_OTEL_ENABLED');
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/helm/veyviz-hub');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'values.yaml'), 'reports-db-opt-in\n');
  }, 'reports-db-opt-in');
});

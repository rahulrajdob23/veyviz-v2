import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6c-minimal-observability-execution.mjs';
const artifactPath = 'artifacts/architecture/phase-6c-minimal-observability-execution.json';
const reportPath = 'docs/architecture/phase-6c-minimal-observability-execution.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6c-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 6C files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6C execution evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6C minimal observability execution check passed/);
});

test('artifact records reports-only live mutation and rollout evidence', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6C');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.deepEqual(artifact.servicesTouched, ['reports-service']);
  assert.deepEqual(artifact.deploymentsTouched, ['reports-service']);
  assert.deepEqual(artifact.namespacesTouched, ['veyviz-qa']);
  assert.equal(artifact.reportsRolloutReady, true);
  assert.equal(artifact.reportsServiceType, 'ClusterIP');
});

test('artifact records tenant-safe observability boundary', () => {
  const artifact = readArtifact();
  assert.equal(artifact.observabilityImplemented, true);
  assert.equal(artifact.minimalReportsObservabilityModuleAdded, true);
  assert.equal(artifact.otelSdkAdded, false);
  assert.equal(artifact.collectorAdded, false);
  assert.equal(artifact.exporterAdded, false);
  assert.equal(artifact.sidecarAdded, false);
  assert.equal(artifact.agentAdded, false);
  assert.equal(artifact.tenantSafeStartupTelemetryObserved, true);
  assert.equal(artifact.secretLookingRuntimeLogFindings, 0);
});

test('checker rejects mutation outside reports-service and unsafe drift', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.servicesTouched = ['alerts-service'])),
    'servicesTouched',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.namespacesTouched = ['veyviz-prod'])),
    'namespacesTouched',
  );
  for (const key of [
    'otherServicesTouched',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'secretValuesPersistedInRepo',
    'tenantPayloadsLogged',
    'tenantDataQueried',
    'tenantSemanticsChanged',
    'externalContractsChanged',
    'deploymentManifestChanged',
    'productionConfigChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'dbMigrationPerformed',
    'dbSeedPerformed',
    'dbDeletePerformed',
    'dbUserCreated',
    'iamChanged',
    'secretCreatedOrChanged',
    'natsImplemented',
    'serviceMeshAdded',
    'cqrsOrSagaImplemented',
    'globalObservabilityImplemented',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker enforces rollout, telemetry, and TCP health evidence', () => {
  for (const key of [
    'imageBuilt',
    'imagePushed',
    'imagePinnedByDigest',
    'reportsRolloutReady',
    'tenantSafeStartupTelemetryObserved',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.reportsTcpHealth.readyStatus = 'fail')),
    'reportsTcpHealth.readyStatus',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.tenantSafeStartupTelemetrySummary.tenantSafe = false),
      ),
    'tenantSafeStartupTelemetrySummary.tenantSafe',
  );
});

test('checker rejects report section gaps, secret-looking fragments, and production markers', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(fixture.report, readReport().replaceAll('TCP Health Evidence', 'Health')),
    'TCP Health Evidence',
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
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'REPORTS_OBSERVABILITY_ENABLED\n');
  }, 'REPORTS_OBSERVABILITY_ENABLED');
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/helm/veyviz-hub');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'values.yaml'), 'REPORTS_DATABASE_CONFIG_OPT_IN\n');
  }, 'REPORTS_DATABASE_CONFIG_OPT_IN');
});

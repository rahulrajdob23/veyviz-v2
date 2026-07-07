import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-8a-production-readiness-gate-plan.mjs';
const artifactPath = 'artifacts/architecture/phase-8a-production-readiness-gate-plan.json';
const reportPath = 'docs/architecture/phase-8a-production-readiness-gate-plan.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-8a-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 8A files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 8A gate plan', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 8A production readiness gate plan check passed/);
});

test('artifact records closure flags and no-go decision', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '8A');
  assert.equal(artifact.phase3QaRuntimeFoundationClosed, true);
  assert.equal(artifact.phase4HealthReadinessClosed, true);
  assert.equal(artifact.phase5DbOptInClosedForReportsAndRecordings, true);
  assert.equal(artifact.phase6ObservabilityAndEventingPilotClosed, true);
  assert.equal(artifact.productionReadinessGateCreated, true);
  assert.equal(artifact.goNoGoDecision, 'no-go-until-required-evidence-passes');
  assert.equal(artifact.goNoGoApproved, false);
});

test('artifact records read-only QA runtime blocker honestly', () => {
  const artifact = readArtifact();
  assert.equal(artifact.qaRuntimeObserved, true);
  assert.equal(artifact.qaRuntimeReady, false);
  assert.equal(
    artifact.qaRuntimeReadinessBlocker,
    'recordings-service not ready in read-only QA inspection',
  );
  assert.deepEqual(artifact.qaNotReadyDeployments, ['recordings-service']);
});

test('checker rejects approval drift for production, ingress, load, security, backup, and DR', () => {
  for (const key of [
    'productionPromotionApproved',
    'publicIngressApproved',
    'loadTestExecutionApproved',
    'securityTestExecutionApproved',
    'backupRestoreExecutionApproved',
    'drExecutionApproved',
    'goNoGoApproved',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects live, source, deploy, tenant, external, public, DB, IAM, NATS, JetStream, and CQRS drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'tenantDataMoved',
    'tenantDataSeeded',
    'tenantDataDeleted',
    'tenantDataExported',
    'externalContractsChanged',
    'externalRedisContractChanged',
    'machineMtlsContractChanged',
    'serviceClientContractChanged',
    'productionConfigChanged',
    'deploymentManifestChanged',
    'serviceSourceChanged',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'rawLogsCommitted',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'dbMutationPerformed',
    'iamChanged',
    'natsRuntimeResourcesChanged',
    'jetstreamImplemented',
    'cqrsOrSagaImplemented',
    'serviceMeshAdded',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects missing required evidence and blockers', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.requiredPreProductionEvidence = [])),
    'requiredPreProductionEvidence',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.currentBlockers = [])),
    'currentBlockers',
  );
});

test('checker rejects report gaps, secret fragments, and protected production markers', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Production Promotion Status', 'Promotion Status'),
      ),
    'Production Promotion Status',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/helm/veyviz-hub');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'values.yaml'), 'REPORTS_NATS_SERVERS\n');
  }, 'REPORTS_NATS_SERVERS');
});

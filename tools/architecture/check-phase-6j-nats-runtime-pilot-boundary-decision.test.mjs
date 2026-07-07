import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6j-nats-runtime-pilot-boundary-decision.mjs';
const artifactPath = 'artifacts/architecture/phase-6j-nats-runtime-pilot-boundary-decision.json';
const reportPath = 'docs/architecture/phase-6j-nats-runtime-pilot-boundary-decision.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6j-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 6J files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6J decision', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6J NATS runtime pilot boundary decision check passed/);
});

test('artifact records reports publish-only Core NATS pilot boundary', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6J');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.phase6iArchitecturePlanReviewed, true);
  assert.equal(artifact.firstRuntimePilotBoundaryApproved, true);
  assert.equal(artifact.firstRuntimePilotBoundary, 'reports-event-publication-only');
  assert.equal(artifact.pilotService, 'reports');
  assert.equal(artifact.pilotAction, 'publish-only');
  assert.equal(artifact.pilotNatsMode, 'core-nats');
  assert.equal(artifact.coreNatsPilotApprovedForNextPhase, true);
  assert.equal(artifact.coreNatsImplementationPerformedByThisPhase, false);
});

test('artifact records exact subjects, envelope, and blocked subscribers', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.pilotSubjects, [
    'qa.tenant.<tenantId>.reports.report-generated.v1',
    'qa.tenant.<tenantId>.reports.report-failed.v1',
  ]);
  assert.equal(artifact.tenantPartitionSource, 'authenticated-tenant-context');
  assert.equal(artifact.messageEnvelopeApproved, true);
  assert.equal(artifact.pilotSubscriberApproved, false);
  assert.equal(artifact.operatorDiagnosticsSubscriberApproved, true);
  assert.equal(artifact.operatorDiagnosticsReadOnly, true);
});

test('checker rejects runtime implementation and JetStream drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'coreNatsImplementationPerformedByThisPhase',
    'jetstreamRequiredForPilot',
    'jetstreamApproved',
    'jetstreamImplemented',
    'replayRequiredForPilot',
    'retentionRequiredForPilot',
    'durableConsumerRequiredForPilot',
    'deadLetterRequiredForPilot',
    'outboxRequiredForPilot',
    'redisBridgeRequiredForPilot',
    'natsImplementationApprovedForThisPhase',
    'natsImplementedByThisPhase',
    'natsRuntimeResourcesCreated',
    'natsDeploymentManifestChanged',
    'natsProductionConfigChanged',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects source deploy production secret tenant external drift', () => {
  for (const key of [
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'productionConfigChanged',
    'secretCreatedOrChanged',
    'dbMutationPerformed',
    'iamChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'externalRedisContractChanged',
    'machineMtlsContractChanged',
    'cqrsSagaDecisionUnlocked',
    'cqrsOrSagaImplemented',
    'readModelImplemented',
    'serviceMeshAdded',
    'globalObservabilityImplemented',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects bad pilot boundary, subjects, and envelope', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.pilotService = 'api-gateway')),
    'pilotService',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.pilotAction = 'subscribe')),
    'pilotAction',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.pilotNatsMode = 'jetstream')),
    'pilotNatsMode',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.pilotSubjects = [])),
    'pilotSubjects',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.requiredEnvelopeFields = [])),
    'requiredEnvelopeFields',
  );
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.forbiddenEnvelopeFields = [])),
    'forbiddenEnvelopeFields',
  );
});

test('checker rejects report gaps, secret fragments, and protected production markers', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replaceAll('Why Core NATS Is Enough For The First Pilot', 'Core NATS'),
      ),
    'Why Core NATS Is Enough For The First Pilot',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/helm/veyviz-hub');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'values.yaml'), 'NATS_SERVERS\n');
  }, 'NATS_SERVERS');
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base/reports-service');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'REPORTS_DATABASE_CONFIG_OPT_IN\n');
  }, 'REPORTS_DATABASE_CONFIG_OPT_IN');
});

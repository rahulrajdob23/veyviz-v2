import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6n-qa-core-nats-pilot-retention-decision.mjs';
const artifactPath = 'artifacts/architecture/phase-6n-qa-core-nats-pilot-retention-decision.json';
const reportPath = 'docs/architecture/phase-6n-qa-core-nats-pilot-retention-decision.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6n-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 6N files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6N decision', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6N QA Core NATS pilot retention decision check passed/);
});

test('artifact records Phase 6L and 6M review with keep decision', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6N');
  assert.equal(artifact.phase6LPilotEvidenceReviewed, true);
  assert.equal(artifact.phase6MJetStreamDecisionReviewed, true);
  assert.equal(artifact.pilotRetentionDecision, 'keep');
  assert.equal(artifact.pilotKeptForFurtherEvidence, true);
});

test('artifact records no expansion and no teardown', () => {
  const artifact = readArtifact();
  assert.equal(artifact.teardownApproved, false);
  assert.equal(artifact.teardownPerformed, false);
  assert.equal(artifact.nextEventingExpansionApproved, false);
  assert.equal(artifact.nextEventingServiceApproved, null);
  assert.equal(artifact.coreNatsRemainsLimitedToReportsPilot, true);
});

test('artifact records exact approved runtime subjects', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.approvedRuntimeSubjects, [
    'qa.tenant.<tenantId>.reports.report-generated.v1',
    'qa.tenant.<tenantId>.reports.report-failed.v1',
  ]);
});

test('checker rejects teardown, expansion, JetStream, stream, consumer, and persistence drift', () => {
  for (const key of [
    'teardownApproved',
    'teardownPerformed',
    'nextEventingExpansionApproved',
    'jetstreamRequiredNow',
    'jetstreamApproved',
    'jetstreamImplemented',
    'streamsImplemented',
    'consumersImplemented',
    'durableConsumersImplemented',
    'replayRequired',
    'retentionRequired',
    'persistenceRequired',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.nextEventingServiceApproved = 'alerts')),
    'nextEventingServiceApproved',
  );
});

test('checker rejects NATS runtime, source, deploy, tenant, external, and public drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'natsBrokerChanged',
    'natsSecretChanged',
    'natsSecretRotated',
    'natsRuntimeResourcesChanged',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'productionConfigChanged',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'rawLogsCommitted',
    'tenantPayloadsLogged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'externalRedisContractChanged',
    'machineMtlsContractChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects CQRS, read model, outbox, Redis bridge, service mesh, and global observability drift', () => {
  for (const key of [
    'cqrsSagaDecisionUnlocked',
    'cqrsOrSagaImplemented',
    'readModelImplemented',
    'outboxImplemented',
    'redisBridgeImplemented',
    'serviceMeshAdded',
    'globalObservabilityImplemented',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects missing criteria, report gaps, secret fragments, and protected production markers', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.futureExpansionCriteria = [])),
    'futureExpansionCriteria',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Why Expansion Is Not Approved', 'Expansion Decision'),
      ),
    'Why Expansion Is Not Approved',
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

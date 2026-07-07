import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6m-jetstream-necessity-decision.mjs';
const artifactPath = 'artifacts/architecture/phase-6m-jetstream-necessity-decision.json';
const reportPath = 'docs/architecture/phase-6m-jetstream-necessity-decision.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6m-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 6M files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6M decision', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6M JetStream necessity decision check passed/);
});

test('artifact records Core NATS pilot review and JetStream hold decision', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6M');
  assert.equal(artifact.phase6LPilotEvidenceReviewed, true);
  assert.equal(artifact.coreNatsPilotSucceeded, true);
  assert.equal(artifact.jetstreamDecision, 'not-required-yet');
  assert.equal(artifact.jetstreamRequiredNow, false);
  assert.equal(artifact.coreNatsRemainsApprovedForReportsPilot, true);
});

test('artifact records exact approved subjects and no eventing expansion', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.coreNatsApprovedSubjects, [
    'qa.tenant.<tenantId>.reports.report-generated.v1',
    'qa.tenant.<tenantId>.reports.report-failed.v1',
  ]);
  assert.equal(
    artifact.approvedSubjectPublishedIn6L,
    'qa.tenant.qa-nats-smoke.reports.report-generated.v1',
  );
  assert.equal(artifact.nextEventingExpansionApproved, false);
  assert.equal(artifact.nextEventingServiceApproved, null);
});

test('checker rejects JetStream, stream, consumer, and persistence approval drift', () => {
  for (const key of [
    'jetstreamRequiredNow',
    'jetstreamApproved',
    'jetstreamImplemented',
    'streamsApproved',
    'streamsImplemented',
    'consumersApproved',
    'consumersImplemented',
    'durableConsumersApproved',
    'durableConsumersImplemented',
    'replayRequired',
    'retentionRequired',
    'redeliveryRequired',
    'persistenceRequired',
    'acknowledgedPublishRequired',
    'exactlyOnceRequired',
    'keyValueStoreRequired',
    'objectStoreRequired',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects live, source, deploy, tenant, external, and public drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'natsRuntimeResourcesChanged',
    'natsBrokerChanged',
    'natsSecretChanged',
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

test('checker rejects report gaps, secret fragments, and protected production markers', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Core NATS vs JetStream Trade-Off', 'Trade-Off'),
      ),
    'Core NATS vs JetStream Trade-Off',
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

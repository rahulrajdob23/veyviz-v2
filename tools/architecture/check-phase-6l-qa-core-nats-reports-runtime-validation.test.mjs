import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6l-qa-core-nats-reports-runtime-validation.mjs';
const artifactPath = 'artifacts/architecture/phase-6l-qa-core-nats-reports-runtime-validation.json';
const reportPath = 'docs/architecture/phase-6l-qa-core-nats-reports-runtime-validation.md';

const sourceFiles = [
  'services/reports/src/events/reports-nats-publisher.ts',
  'services/reports/src/events/reports-nats-publisher.spec.ts',
];

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6l-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  for (const filePath of sourceFiles) {
    const target = join(dir, filePath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(filePath, 'utf8'));
  }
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
      '--source-root',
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

test('Phase 6L files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, ...sourceFiles]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6L runtime evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6L QA Core NATS reports runtime validation check passed/);
});

test('artifact records final successful reports Core NATS runtime validation', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6L');
  assert.equal(artifact.runtimePilotValidated, 'reports-event-publication-only');
  assert.equal(artifact.pilotService, 'reports');
  assert.equal(artifact.pilotAction, 'publish-only');
  assert.equal(artifact.pilotNatsMode, 'core-nats');
  assert.equal(
    artifact.approvedSubjectPublished,
    'qa.tenant.qa-nats-smoke.reports.report-generated.v1',
  );
  assert.equal(artifact.natsInMessagesIncreased, true);
});

test('artifact records accepted rollback and remediation history', () => {
  const artifact = readArtifact();
  assert.equal(artifact.initialReportsPatchFailed, true);
  assert.equal(artifact.initialRollbackPerformed, true);
  assert.equal(artifact.retryReportsPatchFailed, true);
  assert.equal(artifact.retryRollbackPerformed, true);
  assert.equal(artifact.sourceBugConfirmed, true);
  assert.equal(artifact.sourceBugFixed, true);
  assert.equal(artifact.rollbacksPerformed, 2);
});

test('checker rejects runtime validation regressions', () => {
  for (const key of [
    'natsBrokerCreated',
    'reportsImageBuiltAndPushed',
    'reportsImagePinnedByDigest',
    'reportsDeploymentPatched',
    'reportsRolloutReady',
    'reportsNatsPublisherEnabled',
    'reportsNatsServersFromSecretRef',
    'approvedSubjectsOnly',
    'messageEnvelopeMetadataOnly',
    'forbiddenEnvelopeFieldsBlocked',
    'natsInMessagesIncreased',
    'reportsExistingEnvPreserved',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
});

test('checker rejects forbidden implementation drift', () => {
  for (const key of [
    'jetStreamImplemented',
    'streamsImplemented',
    'consumersImplemented',
    'durableConsumersImplemented',
    'pullConsumersImplemented',
    'persistenceSemanticsImplemented',
    'businessLogicConsumersImplemented',
    'cqrsImplemented',
    'sagasImplemented',
    'readModelsImplemented',
    'outboxImplemented',
    'redisBridgeImplemented',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'productionConfigChanged',
    'deploymentManifestChanged',
    'secretValuesDecoded',
    'secretValuesPrinted',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects missing source remediation', () => {
  expectFailure((fixture) => {
    const sourcePath = join(fixture.dir, 'services/reports/src/events/reports-nats-publisher.ts');
    const source = readFileSync(sourcePath, 'utf8').replace(
      'export class ReportsNatsPublisher {\n  private readonly logger',
      'export class ReportsNatsPublisher {\n  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}\n\n  private readonly logger',
    );
    writeFileSync(sourcePath, source);
  }, 'constructor parameters');
});

test('checker rejects report gaps, secret fragments, and protected production markers', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Reports Health Evidence', 'Health Evidence'),
      ),
    'Reports Health Evidence',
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

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6k-nats-runtime-pilot-implementation.mjs';
const artifactPath = 'artifacts/architecture/phase-6k-nats-runtime-pilot-implementation.json';
const reportPath = 'docs/architecture/phase-6k-nats-runtime-pilot-implementation.md';

const sourceFiles = [
  'services/reports/src/events/reports-nats-publisher.ts',
  'services/reports/src/events/reports-nats-publisher.spec.ts',
  'services/reports/src/domains/reports/reports.service.ts',
  'services/reports/src/services/reports.service.ts',
  'services/reports/src/modules/reports.module.ts',
  'services/reports/package.json',
  'package.json',
];

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6k-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 6K files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath, ...sourceFiles]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6K implementation', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6K NATS runtime pilot implementation check passed/);
});

test('artifact records reports publish-only Core NATS implementation', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6K');
  assert.equal(artifact.phase6KImplemented, true);
  assert.equal(artifact.runtimePilotImplemented, 'reports-event-publication-only');
  assert.equal(artifact.pilotEnvironment, 'qa');
  assert.equal(artifact.pilotService, 'reports');
  assert.equal(artifact.pilotAction, 'publish-only');
  assert.equal(artifact.pilotNatsMode, 'core-nats');
  assert.equal(artifact.disabledByDefault, true);
});

test('artifact records exact subjects, envelope, and tenant source', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.approvedSubjects, [
    'qa.tenant.<tenantId>.reports.report-generated.v1',
    'qa.tenant.<tenantId>.reports.report-failed.v1',
  ]);
  assert.equal(artifact.tenantPartitionSource, 'authenticated-tenant-context');
  assert.equal(artifact.tenantIdFromRequestBodyAllowed, false);
  assert.equal(artifact.tenantIdFromQueryAllowed, false);
  assert.equal(artifact.tenantIdFromUnauthenticatedHeadersAllowed, false);
  assert.equal(artifact.tenantIdFromEventPayloadAllowed, false);
});

test('checker rejects runtime, deployment, production, and secret drift', () => {
  for (const key of [
    'deploymentPerformed',
    'liveMutationPerformed',
    'kubernetesMutated',
    'dockerBuildOrPushPerformed',
    'brokerRuntimeCreated',
    'natsRuntimeResourcesCreated',
    'productionConfigMutated',
    'deploymentManifestChanged',
    'serviceSourceChangedOutsideReports',
    'secretCreatedOrChanged',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'dbMutationPerformed',
    'iamChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects JetStream, consumer, CQRS, Saga, and persistence drift', () => {
  for (const key of [
    'runtimeConsumersImplemented',
    'businessLogicConsumersImplemented',
    'diagnosticSubscriberImplemented',
    'jetStreamImplemented',
    'streamsImplemented',
    'consumersImplemented',
    'durableConsumersImplemented',
    'pullConsumersImplemented',
    'kvBucketsImplemented',
    'objectStoresImplemented',
    'retentionPoliciesImplemented',
    'replayImplemented',
    'redeliveryImplemented',
    'persistenceSemanticsImplemented',
    'cqrsImplemented',
    'sagasImplemented',
    'readModelsImplemented',
    'outboxImplemented',
    'redisBridgeImplemented',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects source boundary regressions', () => {
  expectFailure((fixture) => {
    const sourcePath = join(fixture.dir, 'services/reports/src/events/reports-nats-publisher.ts');
    writeFileSync(
      sourcePath,
      readFileSync(sourcePath, 'utf8').replace("await import('nats')", "await import('fake')"),
    );
  }, 'await import');

  expectFailure((fixture) => {
    const sourcePath = join(fixture.dir, 'services/reports/src/events/reports-nats-publisher.ts');
    writeFileSync(sourcePath, `${readFileSync(sourcePath, 'utf8')}\nconst jetstream = true;\n`);
  }, 'forbidden source pattern');

  expectFailure((fixture) => {
    const sourcePath = join(fixture.dir, 'services/reports/src/events/reports-nats-publisher.ts');
    const source = readFileSync(sourcePath, 'utf8').replace(
      'export class ReportsNatsPublisher {\n  private readonly logger',
      'export class ReportsNatsPublisher {\n  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}\n\n  private readonly logger',
    );
    writeFileSync(sourcePath, source);
  }, 'constructor parameters');

  expectFailure((fixture) => {
    const packagePath = join(fixture.dir, 'services/reports/package.json');
    const packageJson = JSON.parse(readFileSync(packagePath, 'utf8'));
    delete packageJson.dependencies.nats;
    writeFileSync(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
  }, 'must depend on nats');
});

test('checker rejects report gaps, secret fragments, and protected production markers', () => {
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replaceAll('Implementation Summary', 'Implementation'),
      ),
    'Implementation Summary',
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

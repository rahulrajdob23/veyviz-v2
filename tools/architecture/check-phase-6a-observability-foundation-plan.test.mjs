import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6a-observability-foundation-plan.mjs';
const artifactPath = 'artifacts/architecture/phase-6a-observability-foundation-plan.json';
const reportPath = 'docs/architecture/phase-6a-observability-foundation-plan.md';

const requiredSequence = [
  '6B choose observability backend and minimal OpenTelemetry approach',
  '6C instrument one low-risk service only',
  '6D validate tenant-safe traces and logs in QA',
  '6E decide whether to expand instrumentation service-by-service',
  'NATS decision remains blocked until observability evidence exists',
  'CQRS/Saga decision remains blocked until eventing and observability evidence exist',
];

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6a-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 6A files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6A plan', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6A observability foundation plan check passed/);
});

test('artifact records plan-only observability boundary', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6A');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.observabilityImplemented, false);
  assert.equal(artifact.otelSdkAdded, false);
  assert.equal(artifact.runtimeInstrumentationChanged, false);
});

test('artifact records required future sequence', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.futureImplementationSequence, requiredSequence);
});

test('checker rejects live, source, deploy, and runtime implementation drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'observabilityImplemented',
    'otelSdkAdded',
    'collectorAdded',
    'exporterAdded',
    'sidecarAdded',
    'agentAdded',
    'runtimeInstrumentationChanged',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'productionConfigChanged',
    'tenantSemanticsChanged',
    'externalContractsChanged',
    'natsImplemented',
    'cqrsOrSagaImplemented',
    'serviceMeshAdded',
    'publicIngressCreated',
    'rawLogsCommitted',
    'secretValuesPrinted',
    'tenantPayloadsLogged',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker requires observability rule definitions', () => {
  for (const key of [
    'tenantSafeTraceRulesDefined',
    'metricRulesDefined',
    'logRulesDefined',
    'redactionRulesDefined',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
});

test('checker rejects missing sequence or report sections', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.futureImplementationSequence = [])),
    'futureImplementationSequence',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(fixture.report, readReport().replace('## Tenant-Safe Trace Rules', '')),
    'Tenant-Safe Trace Rules',
  );
});

test('checker rejects secret-looking fragments and protected production markers', () => {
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
    writeFileSync(join(protectedDir, 'configmap.yaml'), 'REPORTS_DATABASE_CONFIG_OPT_IN\n');
  }, 'REPORTS_DATABASE_CONFIG_OPT_IN');
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/helm/veyviz-hub');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'values.yaml'), 'reports-db-opt-in\n');
  }, 'reports-db-opt-in');
});

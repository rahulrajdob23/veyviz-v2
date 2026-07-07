import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6h-nats-eventing-decision.mjs';
const artifactPath = 'artifacts/architecture/phase-6h-nats-eventing-decision.json';
const reportPath = 'docs/architecture/phase-6h-nats-eventing-decision.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6h-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 6H files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6H decision', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6H NATS eventing decision check passed/);
});

test('artifact records read-only NATS evaluation decision', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6H');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.readOnlyQaInspectionPerformed, true);
  assert.equal(artifact.reportsObservabilityEvidenceApproved, true);
  assert.equal(artifact.apiGatewayObservabilityEvidenceApproved, true);
  assert.equal(artifact.observabilityEvidenceSufficientForNatsEvaluation, true);
  assert.equal(artifact.natsEvaluationUnlocked, true);
  assert.equal(artifact.natsImplementationApproved, false);
  assert.equal(artifact.natsImplemented, false);
});

test('artifact records exact evidence and future sequence', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.evidenceReviewed, [
    'phase-6d-reports-observability-qa-evidence',
    'phase-6g-api-gateway-observability-qa-evidence',
  ]);
  assert.deepEqual(artifact.futureImplementationSequence, [
    '6I create NATS eventing architecture plan without runtime mutation',
    '6J decide first eventing pilot boundary only after 6I approval',
    'NATS implementation remains blocked until explicit implementation approval',
    'CQRS/Saga decision remains blocked until eventing design and observability evidence are approved',
  ]);
});

test('checker rejects missing evidence, missing sequence, and QA inspection drift', () => {
  expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.evidenceReviewed = [])),
    'evidenceReviewed',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.futureImplementationSequence = [])),
    'futureImplementationSequence',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.readOnlyQaInspection.apiGatewayServiceType = 'LoadBalancer'),
      ),
    'readOnlyQaInspection.apiGatewayServiceType',
  );
});

test('checker rejects live mutation, implementation, and runtime drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'natsImplementationApproved',
    'natsImplemented',
    'eventingImplementationPerformed',
    'jetstreamImplemented',
    'natsRuntimeResourcesCreated',
    'natsDeploymentManifestChanged',
    'natsProductionConfigChanged',
    'observabilityExpansionApproved',
    'globalObservabilityImplemented',
    'cqrsSagaDecisionUnlocked',
    'cqrsOrSagaImplemented',
    'serviceMeshAdded',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'productionConfigChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'otherServicesTouched',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects unsafe secret/log evidence and report gaps', () => {
  for (const key of [
    'secretValuesDecoded',
    'secretValuesPrinted',
    'rawLogsCommitted',
    'tenantPayloadsLogged',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replaceAll('NATS Eventing Decision', 'Eventing Decision'),
      ),
    'NATS Eventing Decision',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBearer example\n`),
    'Bearer ',
  );
});

test('checker enforces protected production path scan', () => {
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base/api-gateway');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'API_GATEWAY_OTEL_ENABLED\n');
  }, 'API_GATEWAY_OTEL_ENABLED');
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/helm/veyviz-hub');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'values.yaml'), 'NATS_URL\n');
  }, 'NATS_URL');
});

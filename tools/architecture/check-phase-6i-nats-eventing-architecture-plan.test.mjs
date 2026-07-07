import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-6i-nats-eventing-architecture-plan.mjs';
const artifactPath = 'artifacts/architecture/phase-6i-nats-eventing-architecture-plan.json';
const reportPath = 'docs/architecture/phase-6i-nats-eventing-architecture-plan.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-6i-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 6I files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 6I plan', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 6I NATS eventing architecture plan check passed/);
});

test('artifact records non-runtime NATS architecture decision', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '6I');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.readOnlyQaInspectionPerformed, true);
  assert.equal(artifact.eventingArchitecturePlanned, true);
  assert.equal(artifact.natsImplementationApproved, false);
  assert.equal(artifact.natsImplemented, false);
  assert.equal(artifact.jetstreamImplemented, false);
  assert.equal(artifact.cqrsSagaDecisionUnlocked, false);
});

test('artifact records tenant-safe topology, permissions, and retention', () => {
  const artifact = readArtifact();
  assert.equal(artifact.tenantSafeChannelPartitioningDefined, true);
  assert.equal(artifact.minimalPermissionsDefined, true);
  assert.equal(artifact.retentionPolicyDefined, true);
  assert.equal(artifact.messageEnvelopeDefined, true);
  assert.equal(artifact.plannedSubjectTopology.tenantPartitionToken, 'tenant.<tenantId>');
  assert.equal(artifact.plannedRetentionPolicy.defaultRetention, '24h');
  assert.equal(artifact.plannedRetentionPolicy.tenantPayloadRetentionAllowed, false);
});

test('checker rejects live mutation, implementation, and runtime drift', () => {
  for (const key of [
    'liveMutationPerformed',
    'natsImplementationApproved',
    'natsImplemented',
    'jetstreamImplemented',
    'natsRuntimeResourcesCreated',
    'natsDeploymentManifestChanged',
    'natsProductionConfigChanged',
    'eventingImplementationPerformed',
    'kubernetesMutationPerformed',
    'dockerBuildOrPushPerformed',
    'otelSdkAdded',
    'collectorAdded',
    'exporterAdded',
    'sidecarAdded',
    'agentAdded',
    'runtimeInstrumentationChanged',
    'serviceSourceChanged',
    'deploymentManifestChanged',
    'productionConfigChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'dbMutationPerformed',
    'sharedMongoFallbackRemoved',
    'secretCreatedOrChanged',
    'iamChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'cqrsSagaDecisionUnlocked',
    'cqrsOrSagaImplemented',
    'readModelImplemented',
    'globalObservabilityImplemented',
    'serviceMeshAdded',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker rejects missing topology, permissions, retention, and sequence', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.plannedSubjectTopology.tenantPartitionToken = 'tenant'),
      ),
    'plannedSubjectTopology.tenantPartitionToken',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.plannedPermissions.apiGateway.subscribe = ['qa.tenant.*.*.*.v1']),
      ),
    'apiGateway subscribe permissions',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.plannedRetentionPolicy.tenantPayloadRetentionAllowed = true),
      ),
    'tenantPayloadRetentionAllowed',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.futureImplementationSequence = [])),
    'futureImplementationSequence',
  );
});

test('checker rejects unsafe secret/log evidence and report gaps', () => {
  for (const key of [
    'rawLogsCommitted',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'tenantPayloadsLogged',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.readOnlyQaInspection.secretLookingRuntimeLogFindings = 1),
      ),
    'secretLookingRuntimeLogFindings',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replaceAll('Tenant-Safe Channel Partitioning', 'Tenant Partitioning'),
      ),
    'Tenant-Safe Channel Partitioning',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});

test('checker enforces protected production path scan', () => {
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base/api-gateway');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'deployment.yaml'), 'API_GATEWAY_OBSERVABILITY_ENABLED\n');
  }, 'API_GATEWAY_OBSERVABILITY_ENABLED');
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/helm/veyviz-hub');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(join(protectedDir, 'values.yaml'), 'NATS_SERVERS\n');
  }, 'NATS_SERVERS');
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-5f-recordings-db-user-secret-validation.mjs';
const artifactPath = 'artifacts/architecture/phase-5f-recordings-db-user-secret-validation.json';
const reportPath = 'docs/architecture/phase-5f-recordings-db-user-secret-validation.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-5f-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 5F validation files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 5F evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 5F recordings DB user secret validation check passed/);
});

test('artifact records recordings-only validation rollout', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '5F');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.deepEqual(artifact.servicesTouched, ['recordings-service']);
  assert.deepEqual(artifact.deploymentsTouched, ['recordings-service']);
  assert.deepEqual(artifact.namespacesTouched, ['veyviz-qa']);
});

test('checker rejects missing rollout and opt-in evidence', () => {
  for (const key of [
    'deploymentPatchApplied',
    'recordingsDbOptInEnabled',
    'recordingsDatabaseIsolationModeEnvPresent',
    'recordingsDatabaseClusterRefEnvPresent',
    'recordingsMongoUriEnvPresent',
    'recordingsMongoDbEnvPresent',
    'imageBuiltForQaValidation',
    'recordingsRolloutReady',
    'multiTenancyEnforced',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = false)), key);
  }
});

test('checker rejects forbidden drift and live side effects', () => {
  for (const key of [
    'otherServicesTouched',
    'kubernetesSecretsCreatedOrChanged',
    'secretValuesDecoded',
    'secretValuesPrinted',
    'secretValuesPersistedInRepo',
    'imagePushed',
    'imageChangedInCluster',
    'sourceChanged',
    'deploymentManifestChanged',
    'productionConfigChanged',
    'tenantSemanticsChanged',
    'tenantAuthorizationChanged',
    'externalContractsChanged',
    'dbMigrationPerformed',
    'dbSeedPerformed',
    'dbDeletePerformed',
    'iamChanged',
    'publicIngressCreated',
    'loadBalancerServiceCreated',
    'nodePortServiceCreated',
    'dnsOrTlsChanged',
    'natsOrServiceMeshAdded',
    'cqrsOrObservabilityAdded',
    'rollbackPerformed',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
});

test('checker enforces secret metadata and refs', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.secretsValidatedMetadataOnly = ['veyviz-qa-recordings-mongo-user']),
      ),
    'secretsValidatedMetadataOnly',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.recordingsMongoUserSecretRef.name = 'qa-reports-mongo-auth'),
      ),
    'recordingsMongoUserSecretRef',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.recordingsMongoPasswordSecretMount.name = 'qa-reports-mongo-auth'),
      ),
    'recordingsMongoPasswordSecretMount',
  );
});

test('checker enforces TCP health statuses', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.liveStatus = 'warn')),
    'health.live',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.readyStatus = 'warn')),
    'health.ready',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.recordingsTcpHealth.deepStatus = 'pass')),
    'health.deep',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(
        fixture,
        (artifact) => (artifact.recordingsTcpHealth.deepRequiredChecksPass = false),
      ),
    'deepRequiredChecksPass',
  );
});

test('checker rejects secret-looking fragments and protected-path markers', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nredis://example\n`),
    'redis://',
  );
  expectFailure((fixture) => {
    const protectedDir = join(fixture.dir, 'deploy/k8s/base');
    mkdirSync(protectedDir, { recursive: true });
    writeFileSync(
      join(protectedDir, 'deployment.yaml'),
      'phase-5f-recordings-db-user-secret-validation\n',
    );
  }, 'phase-5f-recordings-db-user-secret-validation');
});

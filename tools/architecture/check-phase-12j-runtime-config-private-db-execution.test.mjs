import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-12j-runtime-config-private-db-execution.mjs';
const artifactPath = 'artifacts/architecture/phase-12j-runtime-config-private-db-execution.json';
const reportPath = 'docs/architecture/phase-12j-runtime-config-private-db-execution.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

async function createFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'phase-12j-runtime-config-'));
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function runChecker(fixture) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
    { encoding: 'utf8' },
  );
}

function mutateArtifact(fixture, mutator) {
  const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
  mutator(artifact);
  writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
}

async function expectFailure(mutator, expectedFragment) {
  const fixture = await createFixture();
  try {
    mutator(fixture);
    const result = runChecker(fixture);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(expectedFragment));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 12J runtime-config private DB execution files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 12J runtime-config evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 12J runtime-config private DB execution check passed/);
});

test('artifact records private DB, controller health, and no target mutation', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '12J');
  assert.equal(artifact.sourceMutationPerformed, true);
  assert.equal(artifact.terraformBacked, true);
  assert.equal(artifact.helmBacked, true);
  assert.equal(artifact.durableRuntimeConfigMongoSecretGenerated, true);
  assert.equal(artifact.runtimeConfigMongoSecretLeastPrivilegeBound, true);
  assert.equal(artifact.helmRuntimeConfigCsiWired, true);
  assert.equal(artifact.topologyMongoGrantRemovedFromRuntimeConfigController, true);
  assert.equal(artifact.runtimeConfigPrivateDbCreated, true);
  assert.equal(artifact.runtimeConfigDbName, 'veyviz_runtime_config');
  assert.equal(artifact.runtimeConfigDbUserCreated, true);
  assert.equal(artifact.runtimeConfigControllerDeploymentReady, true);
  assert.equal(artifact.runtimeConfigControllerServiceType, 'ClusterIP');
  assert.equal(artifact.runtimeConfigControllerHealthStatus, 'pass');
  assert.equal(artifact.runtimeConfigControllerStatusReason, 'NoTargetsRequested');
  assert.deepEqual(artifact.runtimeConfigActiveTargetsRequested, []);
  assert.equal(artifact.runtimeConfigTargetWorkloadMutationPerformed, false);
  assert.equal(artifact.runtimeConfigWorkloadConsumersPresent, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects fake workload success or production readiness', async () => {
  await expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.runtimeConfigWorkloadConsumersPresent = true;
      }),
    'runtimeConfigWorkloadConsumersPresent',
  );
  await expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.runtimeConfigTargetWorkloadMutationPerformed = true;
      }),
    'runtimeConfigTargetWorkloadMutationPerformed',
  );
  await expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.terraformBacked = false;
      }),
    'terraformBacked',
  );
  await expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.helmRuntimeConfigCsiWired = false;
      }),
    'helmRuntimeConfigCsiWired',
  );
  await expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.topologyMongoGrantRemovedFromRuntimeConfigController = false;
      }),
    'topologyMongoGrantRemovedFromRuntimeConfigController',
  );
  await expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.productionReady = true;
      }),
    'productionReady',
  );
});

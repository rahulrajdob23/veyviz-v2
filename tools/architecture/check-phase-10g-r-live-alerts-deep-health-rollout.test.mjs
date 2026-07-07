import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-10g-r-live-alerts-deep-health-rollout.mjs';
const artifactPath = 'artifacts/architecture/phase-10g-r-live-alerts-deep-health-rollout.json';
const reportPath = 'docs/architecture/phase-10g-r-live-alerts-deep-health-rollout.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-10g-r-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(fixture, env = {}) {
  return spawnSync(
    process.execPath,
    [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
    { encoding: 'utf8', env: { ...process.env, ...env } },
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

test('Phase 10G-R files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 10G-R rollout artifact', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 10G-R live alerts deep health rollout check passed/);
});

test('artifact records required rollout truth and guardrails', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '10G-R');
  assert.equal(artifact.baseBranch, 'codex/direct-execution-round-integration');
  assert.equal(artifact.targetEnvironment.projectId, 'veyviz-qa');
  assert.equal(artifact.targetService, 'alerts-service');
  assert.equal(artifact.liveMutationApproved, true);
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.mutationScope, 'veyviz-qa only');
  assert.equal(artifact.imageBuiltAndPushed, true);
  assert.equal(artifact.deploymentPatchedByDigest, true);
  assert.equal(artifact.environmentPreserved, true);
  assert.equal(artifact.alertsHealthLive, 'pass');
  assert.equal(artifact.alertsHealthReady, 'pass');
  assert.equal(artifact.alertsHealthDeep, 'warn');
  assert.equal(artifact.alertSeedingPerformed, false);
  assert.equal(artifact.realNotificationSent, false);
  assert.equal(artifact.publicMediaExposed, false);
  assert.equal(artifact.authOrTenantShortcutUsed, false);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects unsafe live mutation drift', () => {
  for (const [key, value] of [
    ['alertSeedingPerformed', true],
    ['realNotificationSent', true],
    ['publicMediaExposed', true],
    ['authOrTenantShortcutUsed', true],
    ['secretValuesPrinted', true],
    ['productionReady', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }
});

test('checker requires digest patch, env preservation, rollout, and health proof', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => (artifact.deploymentPatchedByDigest = false)),
    'deploymentPatchedByDigest',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.kubernetes.envSpecHashAfter = 'different';
      }),
    'environment must be preserved',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.kubernetes.rollout.readyReplicas = 0;
      }),
    'readyReplicas',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.healthProof.ready.status = 'warn';
      }),
    'healthProof.ready.status',
  );
});

test('warn deep health must classify remaining warning', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.remainingWarnings = [];
      }),
    'remainingWarnings',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        delete artifact.remainingWarnings[0].blocker;
      }),
    'blocker',
  );
});

test('checker rejects forbidden fragments', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});

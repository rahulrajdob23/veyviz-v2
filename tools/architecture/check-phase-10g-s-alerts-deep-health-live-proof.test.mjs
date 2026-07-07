import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-10g-s-alerts-deep-health-live-proof.mjs';
const artifactPath = 'artifacts/architecture/phase-10g-s-alerts-deep-health-live-proof.json';
const reportPath = 'docs/architecture/phase-10g-s-alerts-deep-health-live-proof.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-10g-s-${process.pid}-${Date.now()}-${Math.random()}`);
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
    [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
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

test('Phase 10G-S files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 10G-S alerts deep health live proof', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 10G-S alerts deep health live proof check passed/);
});

test('artifact records required live proof and safety fields', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '10G-S');
  assert.equal(artifact.liveMutationPerformed, true);
  assert.equal(artifact.alertsDeploymentPatched, true);
  assert.equal(artifact.alertsRolloutReady, true);
  assert.equal(artifact.websocketGatewayProofFlagPresent, true);
  assert.equal(artifact.alertsDeepHealthLiveProofExecuted, true);
  assert.equal(artifact.alertsHealthLive, 'pass');
  assert.equal(artifact.alertsHealthReady, 'pass');
  assert.equal(artifact.alertsHealthDeep, 'pass');
  assert.deepEqual(artifact.remainingWarnings, []);
  assert.equal(artifact.notificationSent, false);
  assert.equal(artifact.publicMediaExposed, false);
  assert.equal(artifact.alertSeedingPerformed, false);
  assert.equal(artifact.authTenantShortcutUsed, false);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.productionReady, false);
});

test('checker rejects missing rollout and health proof', () => {
  for (const [key, value] of [
    ['liveMutationPerformed', false],
    ['alertsDeploymentPatched', false],
    ['alertsRolloutReady', false],
    ['websocketGatewayProofFlagPresent', false],
    ['alertsDeepHealthLiveProofExecuted', false],
    ['alertsHealthLive', 'warn'],
    ['alertsHealthReady', 'warn'],
    ['alertsHealthDeep', 'warn'],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }
});

test('checker rejects unsafe drift', () => {
  for (const [key, value] of [
    ['notificationSent', true],
    ['publicMediaExposed', true],
    ['alertSeedingPerformed', true],
    ['authTenantShortcutUsed', true],
    ['secretValuesPrinted', true],
    ['productionReady', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }
});

test('checker requires empty warnings and deep reason codes', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.remainingWarnings = [{ reasonCode: 'stale-warning' }];
      }),
    'remainingWarnings',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.liveHealthProbe.deepPassingReasonCodes =
          artifact.liveHealthProbe.deepPassingReasonCodes.filter(
            (code) => code !== 'alerts-websocket-route-ownership-proof-carried-forward',
          );
      }),
    'alerts-websocket-route-ownership-proof-carried-forward',
  );
});

test('checker rejects forbidden fragments', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-10g-alerts-deep-health-closure.mjs';
const artifactPath = 'artifacts/architecture/phase-10g-alerts-deep-health-closure.json';
const reportPath = 'docs/architecture/phase-10g-alerts-deep-health-closure.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-10g-${process.pid}-${Date.now()}-${Math.random()}`);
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

test('Phase 10G files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 10G alerts deep health closure', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 10G alerts deep health closure check passed/);
});

test('artifact records required closure and safety fields', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '10G');
  assert.equal(artifact.alertsDeepWarnClassified, true);
  assert.equal(artifact.alertsDeepHealthBefore, 'warn');
  assert.equal(artifact.alertsDeepHealthAfter, 'pass');
  assert.deepEqual(artifact.remainingWarnings, []);
  assert.equal(artifact.redisFanoutProofCarriedForward, true);
  assert.equal(artifact.watchlistProofCarriedForward, true);
  assert.equal(artifact.websocketGatewayProofCarriedForward, true);
  assert.equal(artifact.mediaSigningProofCarriedForward, true);
  assert.equal(artifact.notificationNoSendProofCarriedForward, true);
  assert.equal(artifact.alertsHealthLive, 'pass');
  assert.equal(artifact.alertsHealthReady, 'pass');
  assert.equal(artifact.alertsHealthDeep, 'pass');
  assert.equal(artifact.notificationSent, false);
  assert.equal(artifact.publicMediaExposed, false);
  assert.equal(artifact.secretValuesPrinted, false);
  assert.equal(artifact.productionReady, false);
});

test('warn artifacts must classify every remaining warning', () => {
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.alertsDeepHealthAfter = 'warn';
        artifact.alertsHealthDeep = 'warn';
        artifact.remainingWarnings = [];
      }),
    'remainingWarnings',
  );
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.alertsDeepHealthAfter = 'warn';
        artifact.alertsHealthDeep = 'warn';
        artifact.remainingWarnings = [
          {
            reasonCode: 'alerts-websocket-route-ownership-requires-gateway-proof',
            criticality: 'required',
          },
        ];
      }),
    'blocker',
  );
});

test('checker rejects unsafe drift and missing carried-forward proof', () => {
  for (const [key, value] of [
    ['alertsDeepWarnClassified', false],
    ['redisFanoutProofCarriedForward', false],
    ['watchlistProofCarriedForward', false],
    ['websocketGatewayProofCarriedForward', false],
    ['mediaSigningProofCarriedForward', false],
    ['notificationNoSendProofCarriedForward', false],
    ['notificationSent', true],
    ['publicMediaExposed', true],
    ['secretValuesPrinted', true],
    ['productionReady', true],
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = value)), key);
  }
});

test('checker rejects forbidden fragments', () => {
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});

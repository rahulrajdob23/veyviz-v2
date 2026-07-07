import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11g-direct-lpr-traffic-switch.mjs';
const artifactPath = 'artifacts/architecture/phase-11g-direct-lpr-traffic-switch.json';
const reportPath = 'docs/architecture/phase-11g-direct-lpr-traffic-switch.md';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

async function createFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'phase-11g-'));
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

test('Phase 11G parked direct LPR traffic switch files exist', () => {
  for (const filePath of [checkerPath, artifactPath, reportPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current parked Phase 11G no-switch evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11G parked direct LPR traffic switch check passed/);
});

test('artifact records that direct LPR traffic switch is parked', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '11G');
  assert.equal(artifact.status, 'parked');
  assert.equal(artifact.lprTrafficSwitched, false);
  assert.equal(artifact.apiGatewayRoutesUpdated, false);
  assert.equal(artifact.lprServiceTargetUsed, false);
  assert.equal(artifact.lprPrivateDbUsed, false);
  assert.equal(artifact.legacyAnalyticsCompatibilityPreserved, true);
  assert.equal(artifact.analyticsLprCodeDeleted, false);
  assert.equal(artifact.analyticsLprCollectionsDeleted, false);
  assert.equal(artifact.tenantAuthPreserved, true);
  assert.equal(artifact.nativeLprHandlersPrivateOnly, true);
  assert.equal(artifact.productionReady, false);
});

test('artifact documents canonical analytics commands and forbidden gateway commands', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.blockers, []);
  for (const command of [
    'analytics.lnpr_events',
    'analytics.lnpr_stats',
    'analytics.lpr_visit_sessions',
    'analytics.lpr_visit_session',
    'analytics.lpr_visit_summary',
    'analytics.lpr_vehicle_policies.list',
    'analytics.lpr_purposes.list',
  ]) {
    assert.ok(artifact.canonicalGatewayCommands.includes(command), `${command} must remain public`);
  }
  for (const command of ['lpr.lnpr_events', 'lpr.visit_sessions', 'lpr.purposes.list']) {
    assert.ok(artifact.forbiddenGatewayCommands.includes(command), `${command} must stay private`);
  }
});

test('checker rejects drift back to direct LPR switch fields', async () => {
  for (const key of [
    'lprTrafficSwitched',
    'apiGatewayRoutesUpdated',
    'lprServiceTargetUsed',
    'lprPrivateDbUsed',
  ]) {
    await expectFailure(
      (fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)),
      key,
    );
  }
  await expectFailure(
    (fixture) => mutateArtifact(fixture, (artifact) => (artifact.status = 'switched')),
    'status',
  );
});

test('checker rejects missing no-switch report language', async () => {
  await expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace(
          'No API Gateway traffic switch is approved for product readiness.',
          'Direct switch approved.',
        ),
      ),
    'No API Gateway traffic switch',
  );
});

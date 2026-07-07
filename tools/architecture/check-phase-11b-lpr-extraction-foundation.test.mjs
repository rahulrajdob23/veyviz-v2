import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11b-lpr-extraction-foundation.mjs';
const artifactPath = 'artifacts/architecture/phase-11b-lpr-extraction-foundation.json';
const reportPath = 'docs/architecture/phase-11b-lpr-extraction-foundation.md';
const lprControllerPath = 'services/analytics/src/domains/lpr/lpr.controller.ts';
const lprCommandsPath = 'services/analytics/src/domains/lpr/lpr.commands.ts';
const analyticsControllerPath = 'services/analytics/src/domains/analytics/analytics.controller.ts';
const lprModulePath = 'services/analytics/src/modules/lpr.module.ts';

const expectedLprCommands = [
  'analytics.lnpr_events',
  'analytics.lnpr_stats',
  'analytics.lpr_visit_sessions',
  'analytics.lpr_visit_session',
  'analytics.lpr_visit_summary',
  'analytics.lpr_vehicle_policies.list',
  'analytics.lpr_vehicle_policies.upsert',
  'analytics.lpr_vehicle_policies.delete',
  'analytics.lpr_purposes.list',
  'analytics.lpr_purposes.replace',
  'analytics.lpr_visit_sessions.visitor_log',
  'analytics.lpr_visit_sessions.authority_flag',
  'analytics.lpr_recognitions.ingest',
  'analytics.lpr_visit_sessions.rebuild',
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function readReport() {
  return readFileSync(reportPath, 'utf8');
}

function createFixture() {
  const dir = join(tmpdir(), `phase-11b-${process.pid}-${Date.now()}-${Math.random()}`);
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
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(escapeRegExp(expectedFragment)));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 11B LPR foundation files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    reportPath,
    lprControllerPath,
    lprCommandsPath,
    analyticsControllerPath,
    lprModulePath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11B LPR extraction foundation', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11B LPR extraction foundation passed/);
});

test('artifact records no live, API, DB, Redis, or route mutation', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '11B');
  assert.equal(artifact.objective, 'lpr-extraction-foundation');
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.publicApiBehaviorChanged, false);
  assert.equal(artifact.routeChangesPerformed, false);
  assert.equal(artifact.dbChangePerformed, false);
  assert.equal(artifact.redisStreamMutationPerformed, false);
  assert.equal(artifact.jetStreamCqrsDecision, 'deferred');
});

test('artifact preserves legacy analytics command compatibility under LPR ownership', () => {
  const artifact = readArtifact();
  assert.equal(artifact.owner, 'lpr-service');
  assert.deepEqual(artifact.legacyAnalyticsCompatibilityCommands, expectedLprCommands);
  assert.deepEqual(artifact.lprOwnedCommands, expectedLprCommands);
  assert.equal(artifact.moduleFile, lprModulePath);
  assert.equal(artifact.commandContractFile, lprCommandsPath);
});

test('source assigns LPR commands to the LPR controller only', () => {
  const lprController = readFileSync(lprControllerPath, 'utf8');
  const commandContract = readFileSync(lprCommandsPath, 'utf8');

  assert.match(lprController, /LPR_COMMANDS/);
  assert.match(lprController, /LPR_COMPATIBILITY_COMMANDS/);

  for (const command of expectedLprCommands) {
    const commandPattern = new RegExp(escapeRegExp(command));
    assert.match(commandContract, commandPattern);
  }
});

test('checker rejects mutation flags, missing commands, report gaps, and secrets', () => {
  for (const key of [
    'liveMutationPerformed',
    'publicApiBehaviorChanged',
    'routeChangesPerformed',
    'dbChangePerformed',
    'redisStreamMutationPerformed',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }
  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.lprOwnedCommands = artifact.lprOwnedCommands.slice(1);
      }),
    'analytics.lnpr_events',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('Future LPR Service Extraction Criteria', 'Future Criteria'),
      ),
    'Future LPR Service Extraction Criteria',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});

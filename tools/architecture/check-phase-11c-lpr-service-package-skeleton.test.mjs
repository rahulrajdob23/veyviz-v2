import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-11c-lpr-service-package-skeleton.mjs';
const artifactPath = 'artifacts/architecture/phase-11c-lpr-service-package-skeleton.json';
const reportPath = 'docs/architecture/phase-11c-lpr-service-package-skeleton.md';
const packagePath = 'services/lpr/package.json';
const mainPath = 'services/lpr/src/main.ts';
const modulePath = 'services/lpr/src/lpr.module.ts';
const healthPath = 'services/lpr/src/health/lpr-health.controller.ts';
const contractsPath = 'services/lpr/src/contracts/lpr-command-contracts.ts';
const healthSpecPath = 'services/lpr/src/health/lpr-health.controller.spec.ts';
const contractsSpecPath = 'services/lpr/src/contracts/lpr-command-contracts.spec.ts';

const expectedCompatibilityCommands = [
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
  const dir = join(tmpdir(), `phase-11c-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readReport());
  return { dir, artifact, report };
}

function runChecker(args = []) {
  return spawnSync(process.execPath, [checkerPath, ...args], { encoding: 'utf8' });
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
    const result = runChecker(['--artifact', fixture.artifact, '--report', fixture.report]);
    assert.notEqual(result.status, 0, 'checker should fail');
    assert.match(`${result.stdout}\n${result.stderr}`, new RegExp(escapeRegExp(expectedFragment)));
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('Phase 11C LPR service package skeleton files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    reportPath,
    packagePath,
    mainPath,
    modulePath,
    healthPath,
    contractsPath,
    healthSpecPath,
    contractsSpecPath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 11C LPR service package skeleton', () => {
  const result = runChecker();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 11C LPR service package skeleton passed/);
});

test('artifact records no runtime traffic, gateway, DB, Redis, or production mutation', () => {
  const artifact = readArtifact();
  assert.equal(artifact.phase, '11C');
  assert.equal(artifact.lprServiceSkeletonCreated, true);
  assert.equal(artifact.runtimeTrafficSwitched, false);
  assert.equal(artifact.apiGatewayChanged, false);
  assert.equal(artifact.dbMigrationPerformed, false);
  assert.equal(artifact.redisStreamChanged, false);
  assert.equal(artifact.legacyAnalyticsCompatibilityPreserved, true);
  assert.equal(artifact.jetstreamDecision, 'deferred');
  assert.equal(artifact.cqrsDecision, 'deferred');
  assert.equal(artifact.productionReady, false);
});

test('artifact preserves legacy analytics compatibility commands for future LPR extraction', () => {
  const artifact = readArtifact();
  assert.deepEqual(artifact.legacyAnalyticsCompatibilityCommands, expectedCompatibilityCommands);
  assert.equal(artifact.packageFile, packagePath);
  assert.equal(artifact.moduleFile, modulePath);
  assert.equal(artifact.healthControllerFile, healthPath);
  assert.equal(artifact.commandContractFile, contractsPath);
});

test('source exposes package skeleton without registering runtime LPR command handlers', () => {
  const moduleSource = readFileSync(modulePath, 'utf8');
  const healthSource = readFileSync(healthPath, 'utf8');
  const contractsSource = readFileSync(contractsPath, 'utf8');

  assert.match(moduleSource, /LprHealthController/);
  assert.match(healthSource, /serviceId:\s*'lpr'/);
  assert.doesNotMatch(contractsSource, /@MessagePattern/);
  assert.doesNotMatch(healthSource, /@MessagePattern/);

  for (const command of expectedCompatibilityCommands) {
    assert.match(contractsSource, new RegExp(escapeRegExp(command)));
  }
});

test('checker rejects mutation flags, missing commands, report gaps, and secrets', () => {
  for (const key of [
    'runtimeTrafficSwitched',
    'apiGatewayChanged',
    'dbMigrationPerformed',
    'redisStreamChanged',
    'productionReady',
  ]) {
    expectFailure((fixture) => mutateArtifact(fixture, (artifact) => (artifact[key] = true)), key);
  }

  expectFailure(
    (fixture) =>
      mutateArtifact(fixture, (artifact) => {
        artifact.legacyAnalyticsCompatibilityCommands =
          artifact.legacyAnalyticsCompatibilityCommands.slice(1);
      }),
    'analytics.lnpr_events',
  );
  expectFailure(
    (fixture) =>
      writeFileSync(
        fixture.report,
        readReport().replace('## Runtime Boundary', '## Boundary'),
      ),
    'Runtime Boundary',
  );
  expectFailure(
    (fixture) => writeFileSync(fixture.report, `${readReport()}\nBEGIN PRIVATE KEY\n`),
    'forbidden fragment',
  );
});

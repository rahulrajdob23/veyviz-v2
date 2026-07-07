import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-recordings-db-opt-in-source.mjs';
const artifactPath = 'artifacts/architecture/phase-5a-recordings-db-opt-in-result.json';
const reportPath = 'docs/architecture/phase-5a-recordings-db-opt-in-result.md';
const recordingsModulePath = 'services/recordings/src/config/mongo.module.ts';
const recordingsDockerfilePath = 'services/recordings/Dockerfile';

function readArtifact() {
  return JSON.parse(readFileSync(artifactPath, 'utf8'));
}

function createFixture() {
  const dir = join(tmpdir(), `phase-5a-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  const artifact = join(dir, 'artifact.json');
  const report = join(dir, 'report.md');
  writeFileSync(artifact, `${JSON.stringify(readArtifact(), null, 2)}\n`);
  writeFileSync(report, readFileSync(reportPath, 'utf8'));
  return { dir, artifact, report };
}

function mutateArtifact(fixture, mutator) {
  const artifact = JSON.parse(readFileSync(fixture.artifact, 'utf8'));
  mutator(artifact);
  writeFileSync(fixture.artifact, `${JSON.stringify(artifact, null, 2)}\n`);
}

function assertContains(source, expectedFragment, label) {
  assert.match(
    source,
    new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    `${label} must include ${expectedFragment}`,
  );
}

test('Phase 5A files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    reportPath,
    recordingsModulePath,
    recordingsDockerfilePath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker passes current Phase 5A evidence', () => {
  const result = spawnSync(process.execPath, [checkerPath], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Phase 5A recordings DB opt-in source check passed/);
});

test('recordings resolver contains required opt-in and legacy branches', () => {
  const source = readFileSync(recordingsModulePath, 'utf8');

  for (const fragment of [
    'resolveRecordingsMongoConnectionOptions',
    'RECORDINGS_DATABASE_CONFIG_OPT_IN',
    "requireServiceDatabaseConfigSchema('recordings')",
    'validateServiceDatabaseConfigEnvironment',
    "fileKeys: ['MONGO_URI_FILE']",
    "valueKeys: ['MONGO_URI']",
    'DEFAULT_URI',
    "fileKeys: ['RECORDINGS_MONGO_URI_FILE']",
    "valueKeys: ['RECORDINGS_MONGO_URI']",
    'RECORDINGS_MONGO_DB',
    'RECORDINGS database configuration is invalid:',
  ]) {
    assertContains(source, fragment, recordingsModulePath);
  }
});

test('recordings Dockerfile wires data-authority without changing runtime shape', () => {
  const source = readFileSync(recordingsDockerfilePath, 'utf8');

  for (const fragment of [
    'FROM node:20-alpine AS builder',
    'COPY libs/data-authority/package.json libs/data-authority/package.json',
    '--filter @veyviz/data-authority...',
    'COPY libs/data-authority ./libs/data-authority',
    'pnpm --filter @veyviz/data-authority build',
    'FROM node:20-alpine AS runner',
    'CMD ["node", "dist/main.js"]',
  ]) {
    assertContains(source, fragment, recordingsDockerfilePath);
  }
});

test('artifact records Phase 5A flags and exact service allow/block lists', () => {
  const artifact = readArtifact();

  assert.equal(artifact.phase, '5A');
  assert.equal(artifact.defaultBehaviorChanged, false);
  assert.equal(artifact.legacyPathPreserved, true);
  assert.equal(artifact.sharedMongoFallbackRemoved, false);
  assert.equal(artifact.productionPromotionApproved, false);
  assert.equal(artifact.liveMutationPerformed, false);
  assert.deepEqual(artifact.allowedDbOptInRuntimeServices, ['reports', 'recordings']);
  assert.equal(artifact.newDbOptInRuntimeService, 'recordings');
  for (const service of [
    'alerts',
    'topology',
    'analytics',
    'watchlist',
    'forensics',
    'lpr',
    'operations-ledger',
    'device-identity',
    'runtime-config',
    'legal',
    'policy-audit',
  ]) {
    assert.equal(artifact.blockedDbOptInRuntimeServices.includes(service), true);
  }
});

test('checker source rejects secret-looking fragments and protected production markers', () => {
  const source = readFileSync(checkerPath, 'utf8');

  for (const fragment of [
    'SECRET_LOOKING_FRAGMENTS',
    'BEGIN PRIVATE KEY',
    'mongodb://',
    'PROTECTED_PRODUCTION_PATHS',
    'REPORTS_DATABASE_CONFIG_OPT_IN',
    'reports-db-opt-in',
  ]) {
    assertContains(source, fragment, checkerPath);
  }
});

test('checker fails when artifact flags drift', () => {
  const fixture = createFixture();
  try {
    mutateArtifact(fixture, (artifact) => {
      artifact.liveMutationPerformed = true;
    });
    const result = spawnSync(
      process.execPath,
      [checkerPath, '--artifact', fixture.artifact, '--report', fixture.report],
      { encoding: 'utf8' },
    );
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /liveMutationPerformed/);
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

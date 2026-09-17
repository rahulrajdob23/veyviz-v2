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

test('recordings resolver delegates to the shared fail-closed authority', () => {
  const source = readFileSync(recordingsModulePath, 'utf8');

  for (const fragment of [
    'resolveRecordingsMongoConnectionOptions',
    "from '@veyviz/shared/dist/config/service-mongo'",
    'resolveServiceMongoAuthority',
    "serviceName: 'Recordings'",
    "envPrefix: 'RECORDINGS'",
    "defaultDatabase: 'veyviz_prod_recordings'",
    'useFactory: resolveRecordingsMongoConnectionOptions',
  ]) {
    assertContains(source, fragment, recordingsModulePath);
  }

  assert.doesNotMatch(source, /RECORDINGS_DATABASE_CONFIG_OPT_IN/);
  assert.doesNotMatch(source, /resolveLegacyRecordingsMongoConnectionOptions/);
  assert.doesNotMatch(source, /\bMONGO_URI(?:_FILE)?\b/);
  assert.doesNotMatch(source, /\bMONGO_DB\b/);
});

test('recordings Dockerfile wires shared authority with one immutable Node digest', () => {
  const source = readFileSync(recordingsDockerfilePath, 'utf8');

  for (const fragment of [
    'COPY libs/shared/package.json libs/shared/package.json',
    '--filter @veyviz/shared...',
    'COPY libs/shared ./libs/shared',
    'pnpm --filter @veyviz/shared build',
    'CMD ["node", "dist/main.js"]',
  ]) {
    assertContains(source, fragment, recordingsDockerfilePath);
  }

  const stages = [...source.matchAll(/^FROM node@sha256:([a-f0-9]{64}) AS (builder|runner)$/gm)];
  assert.equal(stages.length, 2);
  assert.deepEqual(stages.map((match) => match[2]).sort(), ['builder', 'runner']);
  assert.equal(stages[0][1], stages[1][1]);
  assert.doesNotMatch(source, /^FROM node:[^\s]+/m);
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
  assertContains(source, 'requireDigestPinnedNodeStages', checkerPath);
  assertContains(source, 'Generic MONGO_URI fallback is forbidden in production', checkerPath);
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

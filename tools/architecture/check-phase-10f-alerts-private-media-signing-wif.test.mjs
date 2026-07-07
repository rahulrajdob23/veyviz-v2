import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';

const checkerPath = 'tools/architecture/check-phase-10f-alerts-private-media-signing-wif.mjs';

function makeDir() {
  const dir = join(tmpdir(), `phase-10f-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(join(dir, 'artifacts/architecture'), { recursive: true });
  mkdirSync(join(dir, 'docs/architecture'), { recursive: true });
  return dir;
}

function artifact(overrides = {}) {
  return {
    phase: '10F',
    alertsWorkloadIdentityConfigured: true,
    alertsServiceAccountAnnotated: true,
    privateMediaSigningStatus: 'pass',
    privateMediaBucketPublicAccess: 'prevented',
    signedUrlGenerated: false,
    publicMediaExposed: false,
    secretValuesPrinted: false,
    secretKeyJsonCreated: false,
    secretKeyJsonCommitted: false,
    broadStorageAdminGranted: false,
    publicIngressCreated: false,
    alertsHealthLive: 'pass',
    alertsHealthReady: 'pass',
    alertsHealthDeep: 'warn',
    productionReady: false,
    ...overrides,
  };
}

function writeFixture(dir, value) {
  writeFileSync(
    join(dir, 'artifacts/architecture/phase-10f-alerts-private-media-signing-wif.json'),
    `${JSON.stringify(value, null, 2)}\n`,
  );
  writeFileSync(
    join(dir, 'docs/architecture/phase-10f-alerts-private-media-signing-wif.md'),
    [
      '# Phase 10F Alerts Private Media Signing WIF',
      'Alerts Workload Identity is configured',
      'Private media signing status',
      'productionReady=false',
      'No public media was exposed.',
      'Rollback',
    ].join('\n'),
  );
}

function runChecker(dir) {
  return spawnSync(
    process.execPath,
    [
      checkerPath,
      '--artifact',
      join(dir, 'artifacts/architecture/phase-10f-alerts-private-media-signing-wif.json'),
      '--report',
      join(dir, 'docs/architecture/phase-10f-alerts-private-media-signing-wif.md'),
    ],
    { cwd: process.cwd(), encoding: 'utf8' },
  );
}

test('valid 10F WIF evidence passes', () => {
  const dir = makeDir();
  writeFixture(dir, artifact());
  const result = runChecker(dir);
  assert.equal(result.status, 0, result.stderr);
});

test('checker rejects public exposure and signed URL drift', () => {
  const dir = makeDir();
  writeFixture(dir, artifact({ signedUrlGenerated: true, publicMediaExposed: true }));
  const result = runChecker(dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /signedUrlGenerated|publicMediaExposed/);
});

test('checker rejects secret-looking fragments', () => {
  const dir = makeDir();
  writeFixture(dir, artifact({ note: 'private_key' }));
  const result = runChecker(dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /forbidden fragment/);
});

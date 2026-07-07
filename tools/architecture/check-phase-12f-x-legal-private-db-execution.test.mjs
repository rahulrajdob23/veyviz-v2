import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';

const checkerPath = 'tools/architecture/check-phase-12f-x-legal-private-db-execution.mjs';

function makeDir() {
  const dir = join(tmpdir(), `phase-12f-x-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(join(dir, 'artifacts/architecture'), { recursive: true });
  mkdirSync(join(dir, 'docs/architecture'), { recursive: true });
  return dir;
}

function artifact(overrides = {}) {
  return {
    phase: '12F-X',
    legalPrivateDbCreated: true,
    legalDbUserCreated: true,
    legalServiceUsesPrivateDb: true,
    cloudSqlPrivateIpOnly: true,
    legalKubernetesSecretCreated: true,
    temporaryAdminSecretDeleted: true,
    leastPrivilegeGrantsApplied: true,
    legalHealthLive: 'pass',
    legalHealthReady: 'warn',
    legalHealthDeep: 'warn',
    topologyTrafficSwitched: false,
    topologyCompatibilityPreserved: true,
    legalDataMigrationPerformed: false,
    policyAuditBehaviorChanged: false,
    apiGatewayRouteSwitched: false,
    secretValuesPrinted: false,
    secretValuesCommitted: false,
    rawTenantPayloadsCommitted: false,
    productionReady: false,
    ...overrides,
  };
}

function writeFixture(dir, value) {
  writeFileSync(
    join(dir, 'artifacts/architecture/phase-12f-x-legal-private-db-execution.json'),
    `${JSON.stringify(value, null, 2)}\n`,
  );
  writeFileSync(
    join(dir, 'docs/architecture/phase-12f-x-legal-private-db-execution.md'),
    [
      '# Phase 12F-X Legal Private DB Execution',
      'veyviz_legal',
      'veyviz_legal_app',
      'productionReady=false',
      'No topology traffic switch.',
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
      join(dir, 'artifacts/architecture/phase-12f-x-legal-private-db-execution.json'),
      '--report',
      join(dir, 'docs/architecture/phase-12f-x-legal-private-db-execution.md'),
    ],
    { cwd: process.cwd(), encoding: 'utf8' },
  );
}

test('valid 12F-X legal DB execution evidence passes', () => {
  const dir = makeDir();
  writeFixture(dir, artifact());
  const result = runChecker(dir);
  assert.equal(result.status, 0, result.stderr);
});

test('checker rejects topology switch and secret drift', () => {
  const dir = makeDir();
  writeFixture(dir, artifact({ topologyTrafficSwitched: true, secretValuesCommitted: true }));
  const result = runChecker(dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /topologyTrafficSwitched|secretValuesCommitted/);
});

test('checker rejects connection-string fragments', () => {
  const dir = makeDir();
  writeFixture(dir, artifact({ note: 'postgres://user:pass@example/db' }));
  const result = runChecker(dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /forbidden fragment/);
});

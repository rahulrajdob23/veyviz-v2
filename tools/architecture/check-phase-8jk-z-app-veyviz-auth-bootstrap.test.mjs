import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';

const checkerPath = 'tools/architecture/check-phase-8jk-z-app-veyviz-auth-bootstrap.mjs';

function makeDir() {
  const dir = join(tmpdir(), `phase-8jk-z-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(dir, 'artifacts/architecture'), { recursive: true });
  mkdirSync(join(dir, 'docs/architecture'), { recursive: true });
  return dir;
}

function writeValidFixture(dir, overrides = {}) {
  const artifact = {
    phase: '8JK-Z',
    objective: 'app.veyviz.com public web/auth bootstrap before 8J/8K/8L execution',
    projectId: 'veyviz-qa',
    namespace: 'veyviz-qa',
    liveMutationPerformed: true,
    staticIpReserved: true,
    staticIpName: 'app-veyviz-com-ip',
    staticIpAddress: '8.233.159.30',
    dnsActionRequired: 'A app.veyviz.com -> 8.233.159.30',
    dnsObserved: { matchesStaticIp: false },
    publicIngressCreated: true,
    managedCertificateCreated: true,
    managedCertificateStatus: 'Provisioning',
    ingressAddress: '8.233.159.30',
    ingressBackendsHealthy: { web: true, keycloak: true },
    keycloakBootstrap: {
      realKeycloakUsed: true,
      realmsCreatedOrUpdated: ['qa-tenant-a', 'qa-tenant-b'],
      tenantUsersCreatedOrUpdated: ['tenant-a-read-only-user', 'tenant-b-read-only-user'],
      tenantATokenStatusViaPortForward: 200,
      tenantBTokenStatusViaPortForward: 200,
    },
    webBootstrap: {
      nextAuthUrl: 'https://app.veyviz.com',
      keycloakPublicBaseUrl: 'https://app.veyviz.com/keycloak',
    },
    phase8J8K8LExecution: {
      readyFor8J8K8LExecution: false,
      executionStatus: 'blocked',
      exactBlocker: 'DNS for app.veyviz.com still resolves to the old address.',
      tenantAReadOnlyStorageStateCreated: false,
      tenantBReadOnlyStorageStateCreated: false,
      commandsRun: [],
    },
    forbiddenMutationStatus: {
      authBypassAdded: false,
      authDisabled: false,
      tenantShortcutAdded: false,
      appSourceChanged: false,
      secretManifestCommitted: false,
      storageStatesCommitted: false,
    },
    validationCommands: [
      'node --test tools/architecture/check-phase-8jk-z-app-veyviz-auth-bootstrap.test.mjs',
      'node tools/architecture/check-phase-8jk-z-app-veyviz-auth-bootstrap.mjs',
      'git diff --check',
      'git diff --cached --check',
      'node tools/security/secret-hygiene-check.mjs',
    ],
    ...overrides,
  };
  writeFileSync(
    join(dir, 'artifacts/architecture/phase-8jk-z-app-veyviz-auth-bootstrap.json'),
    `${JSON.stringify(artifact, null, 2)}\n`,
  );
  writeFileSync(
    join(dir, 'docs/architecture/phase-8jk-z-app-veyviz-auth-bootstrap.md'),
    [
      '# Phase 8JK-Z App Veyviz Auth Bootstrap',
      'readyFor8J8K8LExecution=false',
      'DNS_ACTION_REQUIRED:',
      'A app.veyviz.com -> 8.233.159.30',
      'ManagedCertificate/app-veyviz-com',
      '8J/8K/8L were not executed.',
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
      join(dir, 'artifacts/architecture/phase-8jk-z-app-veyviz-auth-bootstrap.json'),
      '--report',
      join(dir, 'docs/architecture/phase-8jk-z-app-veyviz-auth-bootstrap.md'),
    ],
    { cwd: process.cwd(), encoding: 'utf8' },
  );
}

test('valid Phase 8JK-Z blocked bootstrap evidence passes', () => {
  const dir = makeDir();
  writeValidFixture(dir);
  const result = runChecker(dir);
  assert.equal(result.status, 0, result.stderr);
});

test('checker rejects claiming 8J/8K/8L readiness before DNS auth works', () => {
  const dir = makeDir();
  writeValidFixture(dir, {
    phase8J8K8LExecution: {
      readyFor8J8K8LExecution: true,
      executionStatus: 'pass',
      exactBlocker: '',
      tenantAReadOnlyStorageStateCreated: true,
      tenantBReadOnlyStorageStateCreated: true,
      commandsRun: ['fake'],
    },
  });
  const result = runChecker(dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /readyFor8J8K8LExecution/);
});

test('checker rejects committed token-looking evidence', () => {
  const dir = makeDir();
  writeValidFixture(dir, { note: 'Bearer abc' });
  const result = runChecker(dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /forbidden fragment/);
});

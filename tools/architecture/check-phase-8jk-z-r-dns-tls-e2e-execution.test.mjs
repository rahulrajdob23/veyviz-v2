import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';

const checkerPath = 'tools/architecture/check-phase-8jk-z-r-dns-tls-e2e-execution.mjs';

function makeDir() {
  const dir = join(tmpdir(), `phase-8jk-z-r-${process.pid}-${Date.now()}-${Math.random()}`);
  mkdirSync(join(dir, 'artifacts/architecture'), { recursive: true });
  mkdirSync(join(dir, 'docs/architecture'), { recursive: true });
  return dir;
}

function validArtifact(overrides = {}) {
  return {
    phase: '8JK-Z-R',
    domain: 'hub.veyviz.com',
    expectedStaticIp: '8.233.159.30',
    dnsResolvedToExpectedIp: false,
    dnsActionRequired: 'A hub.veyviz.com -> 8.233.159.30',
    managedCertificateReady: false,
    publicHttpsWebReady: false,
    publicHttpsKeycloakReady: false,
    tenantAReadOnlyStorageStateCreated: false,
    tenantBReadOnlyStorageStateCreated: false,
    storageStatesCommitted: false,
    secretValuesPrinted: false,
    phase8JExecuted: false,
    phase8JResult: 'blocked',
    phase8KExecuted: false,
    phase8KResult: 'blocked',
    phase8LExecuted: false,
    phase8LResult: 'blocked',
    blocker: 'hub.veyviz.com still resolves to the old address.',
    authDisabled: false,
    tenantSemanticShortcutAdded: false,
    productionReady: false,
    readinessExecutionCommands: [],
    validationCommands: [
      'node --test tools/architecture/check-phase-8jk-z-r-dns-tls-e2e-execution.test.mjs',
      'node tools/architecture/check-phase-8jk-z-r-dns-tls-e2e-execution.mjs',
      'pnpm run contracts:check',
      'pnpm run contracts:test',
      'pnpm run contracts:guardrails',
      'node tools/security/secret-hygiene-check.mjs',
      'node tools/security/docker-build-context-check.mjs',
      'git diff --check',
      'git diff --cached --check',
    ],
    ...overrides,
  };
}

function writeFixture(dir, artifact) {
  writeFileSync(
    join(dir, 'artifacts/architecture/phase-8jk-z-r-dns-tls-e2e-execution.json'),
    `${JSON.stringify(artifact, null, 2)}\n`,
  );
  writeFileSync(
    join(dir, 'docs/architecture/phase-8jk-z-r-dns-tls-e2e-execution.md'),
    [
      '# Phase 8JK-Z-R DNS/TLS E2E Execution',
      artifact.dnsResolvedToExpectedIp
        ? '8J and 8K passed; 8L executed and failed.'
        : 'No 8J, 8K, or 8L execution is claimed.',
      'DNS_ACTION_REQUIRED:',
      'A hub.veyviz.com -> 8.233.159.30',
      'productionReady=false',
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
      join(dir, 'artifacts/architecture/phase-8jk-z-r-dns-tls-e2e-execution.json'),
      '--report',
      join(dir, 'docs/architecture/phase-8jk-z-r-dns-tls-e2e-execution.md'),
    ],
    { cwd: process.cwd(), encoding: 'utf8' },
  );
}

test('blocked DNS/TLS evidence passes when execution is not claimed', () => {
  const dir = makeDir();
  writeFixture(dir, validArtifact());
  const result = runChecker(dir);
  assert.equal(result.status, 0, result.stderr);
});

test('checker rejects fake E2E execution while DNS is unresolved', () => {
  const dir = makeDir();
  writeFixture(
    dir,
    validArtifact({
      phase8JExecuted: true,
      phase8JResult: 'pass',
      tenantAReadOnlyStorageStateCreated: true,
    }),
  );
  const result = runChecker(dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /phase8JExecuted|tenantAReadOnlyStorageStateCreated/);
});

test('checker rejects secret-looking report fragments', () => {
  const dir = makeDir();
  writeFixture(dir, validArtifact({ note: 'Bearer abc' }));
  const result = runChecker(dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /forbidden fragment/);
});

test('ready DNS/TLS evidence allows executed 8J/8K pass and 8L fail', () => {
  const dir = makeDir();
  writeFixture(
    dir,
    validArtifact({
      dnsResolvedToExpectedIp: true,
      dnsResolvedAddress: '8.233.159.30',
      ingressAddress: '8.233.159.30',
      managedCertificateReady: true,
      managedCertificateStatus: 'Active',
      managedCertificateDomainStatus: 'Active',
      publicHttpsWebReady: true,
      publicHttpsKeycloakReady: true,
      tenantAReadOnlyStorageStateCreated: true,
      tenantBReadOnlyStorageStateCreated: true,
      phase8JExecuted: true,
      phase8JResult: 'pass',
      phase8KExecuted: true,
      phase8KResult: 'pass',
      phase8LExecuted: true,
      phase8LResult: 'fail',
      phase8LFailure: 'Chromium closed during the soak loop before completion.',
      blocker: undefined,
      readinessExecutionCommands: [
        {
          command:
            'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/product-wide-readiness.spec.ts --project=chromium',
          status: 'passed',
        },
        {
          command:
            'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/tenant-negative-auth-regression.spec.ts --project=chromium',
          status: 'passed',
        },
        {
          command:
            'pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/load-soak-baseline.spec.ts --project=chromium',
          status: 'failed',
        },
      ],
    }),
  );
  const result = runChecker(dir);
  assert.equal(result.status, 0, result.stderr);
});

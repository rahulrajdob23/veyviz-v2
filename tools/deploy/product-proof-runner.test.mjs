import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildBoundRunEnvironment,
  buildProductProofPlan,
  formatPlan,
  normalizeChildEnv,
  resolveSpawnCommand,
  validateCompletePlan,
  validateRunEnvironment,
} from './product-proof-runner.mjs';

const BASE_ENV = {
  E2E_WEB_BASE_URL: 'https://hub.veyviz.com',
  E2E_DEFAULT_TENANT: 'tenant-a',
  E2E_PROD_ADMIN_USERNAME: 'admin-a@example.test',
  E2E_PROD_ADMIN_PASSWORD: 'admin-password',
  E2E_PROD_VIEWER_USERNAME: 'viewer-a@example.test',
  E2E_PROD_VIEWER_PASSWORD: 'viewer-password',
};

test('binds proof URLs and namespace to the selected deployment target', () => {
  const env = buildBoundRunEnvironment(BASE_ENV, {
    baseUrl: 'https://app.customer.example/',
    namespace: 'customer-prod',
  });

  assert.equal(env.E2E_WEB_BASE_URL, 'https://app.customer.example');
  assert.equal(env.RUNTIME_BASE_URL, 'https://app.customer.example');
  assert.equal(env.RUNTIME_GATEWAY_HEALTH_URL, 'https://app.customer.example/api/healthz');
  assert.equal(env.RUNTIME_LOGIN_URL, 'https://app.customer.example/login');
  assert.equal(env.E2E_K8S_NAMESPACE, 'customer-prod');
});

test('complete proof fails closed when tenant or mutation entries are skipped', () => {
  const incomplete = validateCompletePlan(buildProductProofPlan({
    env: BASE_ENV,
    allowMutationTests: false,
  }));
  assert.equal(incomplete.valid, false);
  assert.ok(incomplete.skipped.includes('tenant-b-prod-matrix'));
  assert.ok(incomplete.skipped.includes('live-device-mutation-matrix'));

  const completeEnv = {
    ...BASE_ENV,
    E2E_TENANT_B: 'tenant-b',
    E2E_TENANT_B_ADMIN_USERNAME: 'admin-b@example.test',
    E2E_TENANT_B_ADMIN_PASSWORD: 'admin-b-password',
    E2E_TENANT_B_VIEWER_USERNAME: 'viewer-b@example.test',
    E2E_TENANT_B_VIEWER_PASSWORD: 'viewer-b-password',
  };
  assert.equal(validateCompletePlan(buildProductProofPlan({
    env: completeEnv,
    allowMutationTests: true,
  })).valid, true);
});
test('requires live base URL, tenant, and admin/viewer credentials before run mode', () => {
  const validation = validateRunEnvironment({});

  assert.equal(validation.valid, false);
  assert.deepEqual(validation.missing, [
    'E2E_WEB_BASE_URL',
    'E2E_DEFAULT_TENANT',
    'E2E_PROD_ADMIN_USERNAME',
    'E2E_PROD_ADMIN_PASSWORD',
    'E2E_PROD_VIEWER_USERNAME',
    'E2E_PROD_VIEWER_PASSWORD',
  ]);
  assert.match(validation.message, /Set required env before --run/);
});

test('builds a deterministic read-only product proof plan by default', () => {
  const plan = buildProductProofPlan({ env: BASE_ENV, allowMutationTests: false });

  assert.equal(plan.entries[0].id, 'runtime-edge');
  const playwrightEntry = plan.entries.find((entry) => entry.id === 'auth-entry');
  assert.equal(playwrightEntry?.command, 'npx');
  assert.equal(playwrightEntry?.args?.[0], 'pnpm@9.12.3');
  assert.deepEqual(
    plan.entries.filter((entry) => entry.status === 'run').map((entry) => entry.area),
    [
      'runtime/edge',
      'auth/prod matrix',
      'session security',
      'alerts/recordings/topology/settings/reports/operations ledger',
      'analytics/LNPR',
      'live/media',
      'forensics disabled-mode',
      'watchlist',
    ],
  );
  assert.equal(
    plan.entries.find((entry) => entry.id === 'live-device-mutation-matrix')?.status,
    'skipped',
  );
  assert.match(
    plan.entries.find((entry) => entry.id === 'live-device-mutation-matrix')?.reason ?? '',
    /E2E_PROD_MUTATION_TESTS=1/,
  );
});

test('adds tenant B proof only when tenant B credentials are complete', () => {
  const incompleteTenantB = buildProductProofPlan({
    env: {
      ...BASE_ENV,
      E2E_TENANT_B: 'tenant-b',
      E2E_TENANT_B_ADMIN_USERNAME: 'admin-b@example.test',
    },
  });

  assert.equal(
    incompleteTenantB.entries.find((entry) => entry.id === 'tenant-b-prod-matrix')?.status,
    'skipped',
  );
  assert.match(
    incompleteTenantB.entries.find((entry) => entry.id === 'tenant-b-prod-matrix')?.reason ?? '',
    /E2E_TENANT_B_ADMIN_PASSWORD/,
  );

  const completeTenantB = buildProductProofPlan({
    env: {
      ...BASE_ENV,
      E2E_TENANT_B: 'tenant-b',
      E2E_TENANT_B_ADMIN_USERNAME: 'admin-b@example.test',
      E2E_TENANT_B_ADMIN_PASSWORD: 'admin-b-password',
      E2E_TENANT_B_VIEWER_USERNAME: 'viewer-b@example.test',
      E2E_TENANT_B_VIEWER_PASSWORD: 'viewer-b-password',
    },
  });

  const tenantB = completeTenantB.entries.find((entry) => entry.id === 'tenant-b-prod-matrix');
  assert.equal(tenantB?.status, 'run');
  assert.equal(tenantB?.env?.E2E_DEFAULT_TENANT, 'tenant-b');
  assert.equal(tenantB?.env?.E2E_PROD_ADMIN_USERNAME, 'admin-b@example.test');
  const grepIndex = tenantB?.args?.indexOf('--grep') ?? -1;
  assert.notEqual(grepIndex, -1);
  assert.equal(tenantB?.args?.[grepIndex + 1], 'admin can sign in|viewer can sign in');
});

test('adds service-client mTLS LNPR ingest proof before LNPR UI proof when mutations are enabled', () => {
  const plan = buildProductProofPlan({ env: BASE_ENV, allowMutationTests: true });
  const ids = plan.entries.map((entry) => entry.id);

  assert.ok(ids.includes('service-client-lnpr-ingest'));
  assert.ok(
    ids.indexOf('service-client-lnpr-ingest') < ids.indexOf('analytics-lnpr'),
    'machine ingest proof must create a real LPR row before the LNPR UI proof inspects rows',
  );
  const entry = plan.entries.find((candidate) => candidate.id === 'service-client-lnpr-ingest');
  assert.equal(entry?.status, 'run');
  assert.deepEqual(entry?.args?.slice(0, 7), [
    'pnpm@9.12.3',
    '--filter',
    '@veyviz/web',
    'exec',
    'playwright',
    'test',
    'tests/e2e/prod-lnpr-ingest.spec.ts',
  ]);
});

test('runs live mutation proof against the GKE runtime-config backend by default', () => {
  const plan = buildProductProofPlan({ env: BASE_ENV, allowMutationTests: true });
  const entry = plan.entries.find((candidate) => candidate.id === 'live-device-mutation-matrix');

  assert.equal(entry?.status, 'run');
  assert.equal(entry?.env?.E2E_RUNTIME_PROOF_BACKEND, 'gke');
  assert.equal(entry?.env?.E2E_K8S_NAMESPACE, 'veyviz-prod');
});

test('uses a shell-safe grep token for the live media readonly proof', () => {
  const plan = buildProductProofPlan({ env: BASE_ENV, allowMutationTests: true });
  const entry = plan.entries.find((candidate) => candidate.id === 'live-media-readonly');
  const grepIndex = entry?.args?.indexOf('--grep') ?? -1;

  assert.notEqual(grepIndex, -1);
  assert.equal(entry?.args?.[grepIndex + 1], 'admin.*can.*sign.*in');
});

test('formatPlan prints run and skipped entries without exposing credential values', () => {
  const plan = buildProductProofPlan({ env: BASE_ENV });
  const text = formatPlan(plan);

  assert.match(text, /RUN runtime-edge/);
  assert.match(text, /npx pnpm@9\.12\.3 --filter @veyviz\/web/);
  assert.match(text, /SKIP live-device-mutation-matrix/);
  assert.doesNotMatch(text, /admin-password|viewer-password/);
});

test('normalizes child process env values for Windows-safe spawning', () => {
  assert.deepEqual(normalizeChildEnv({ TOKEN: 'secret\r\n', NUL: 'a\u0000b', EMPTY: '' }), {
    TOKEN: 'secret',
    NUL: 'ab',
    EMPTY: '',
  });
});

test('spawns Windows cmd shims through the shell', () => {
  assert.deepEqual(resolveSpawnCommand('npx', 'win32'), {
    command: 'npx.cmd',
    shell: true,
  });
  assert.deepEqual(resolveSpawnCommand('node', 'win32'), {
    command: 'node',
    shell: false,
  });
  assert.deepEqual(resolveSpawnCommand('pnpm', 'linux'), {
    command: 'pnpm',
    shell: false,
  });
});

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-reports-db-opt-in-validation-pack.mjs';
const markdownPath = 'docs/architecture/reports-db-opt-in-nonprod-validation.md';
const jsonPath = 'artifacts/architecture/reports-db-opt-in-nonprod-validation.json';
const specPath = 'services/reports/src/config/mongo.module.spec.ts';

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

test('reports DB opt-in validation pack files exist', () => {
  for (const filePath of [checkerPath, markdownPath, jsonPath, specPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('validation pack checker enforces non-production and deployment boundaries', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
    'PRODUCTION_REFERENCE_SCAN_PATHS',
    'FORBIDDEN_PRODUCTION_REFERENCE_FRAGMENTS',
    'REPORTS_DATABASE_CONFIG_OPT_IN',
    'reports-db-opt-in',
    'overlays/reports-db-opt-in/nonprod',
    'REPORTS_MONGO_URI_FILE',
    'REPORTS_MONGO_URI',
    'not deployment config',
    'production config is unchanged',
    'DB isolation does not replace tenant authorization',
    'no AI/service-client/mTLS/Redis contract change',
    'deploy/k8s/overlays/reports-db-opt-in/nonprod',
    '.env.vm.example',
    'docker-compose.vm.yml',
    'deploy/k8s/kustomization.yaml',
    'deploy/k8s/base',
    'deploy/k8s/argocd',
    'deploy/k8s/overlays/env',
    'deploy/k8s/overlays/platform-core',
    'deploy/k8s/overlays/cells',
    'deploy/k8s/overlays/tenants',
    'deploy/k8s/overlays/README.md',
    'deploy/helm',
    'deploy/terraform',
    'isAllowedDeploymentOptInPath',
  ]) {
    assert.match(
      checkerSource,
      new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `checker must enforce ${expectedFragment}`,
    );
  }
});

test('validation pack markdown documents opt-in keys and safety warnings', () => {
  const markdown = readRequiredSource(markdownPath);

  for (const expectedFragment of [
    'non-production validation pack only',
    'not deployment config',
    'production config is unchanged',
    'REPORTS_DATABASE_CONFIG_OPT_IN',
    'REPORTS_MONGO_URI_FILE',
    'REPORTS_MONGO_URI',
    'REPORTS_MONGO_DB',
    'inline URI is not preferred for production',
    'unset REPORTS_DATABASE_CONFIG_OPT_IN',
    'DB isolation does not replace tenant authorization',
    'no AI/service-client/mTLS/Redis contract change',
    'pnpm --filter @veyviz/reports run build',
    'pnpm --filter @veyviz/reports run test -- mongo.module.spec.ts --runInBand',
    'pnpm run architecture:guardrails',
    'pnpm run contracts:guardrails',
  ]) {
    assert.match(
      markdown,
      new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
      `markdown must include ${expectedFragment}`,
    );
  }
});

test('validation pack JSON records no runtime or deployment changes', () => {
  const artifact = JSON.parse(readRequiredSource(jsonPath));

  assert.equal(artifact.phase, '3E');
  assert.equal(artifact.service, 'reports');
  assert.equal(artifact.runtimeWiringChanged, false);
  assert.equal(artifact.productionConfigChanged, false);
  assert.equal(artifact.deploymentChanged, false);
  assert.equal(artifact.optInFlag, 'REPORTS_DATABASE_CONFIG_OPT_IN');
  assert.equal(artifact.allowedOnlyForNonProductionValidation, true);
  assert.equal(artifact.rollback, 'unset REPORTS_DATABASE_CONFIG_OPT_IN');
  assert.deepEqual(artifact.alternativeKeys, ['REPORTS_MONGO_URI']);

  for (const requiredKey of [
    'REPORTS_DATABASE_CONFIG_OPT_IN',
    'REPORTS_DATABASE_ISOLATION_MODE',
    'REPORTS_DATABASE_CLUSTER_REF',
    'REPORTS_MONGO_URI_FILE',
    'REPORTS_MONGO_DB',
    'REPORTS_MONGO_USER',
    'REPORTS_MONGO_PASSWORD_FILE',
  ]) {
    assert.ok(artifact.requiredKeys.includes(requiredKey), `${requiredKey} must be listed`);
  }
});

test('reports resolver spec covers required Phase 3E behavior', () => {
  const specSource = readRequiredSource(specPath);

  for (const expectedFragment of [
    'resolveReportsMongoConnectionOptions',
    'uses legacy fallback when opt-in is absent',
    'uses legacy global file and DB env when opt-in is absent',
    'supports REPORTS_MONGO_URI_FILE in opt-in mode',
    'supports inline REPORTS_MONGO_URI alternative in opt-in mode',
    'rejects missing opt-in connection URI configuration',
    'rejects development shared-dev-database without allow flag',
    'falls back to legacy config for allowed development shared-dev-database',
    'rejects production shared-dev-database even when allow flag is set',
    'applies global shared-dev-database and rejects it in production',
    'lets service-specific isolation override global isolation',
  ]) {
    assert.match(
      specSource,
      new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `spec must cover ${expectedFragment}`,
    );
  }
});

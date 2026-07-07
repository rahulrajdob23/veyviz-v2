import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-4a-runtime-health-readiness-source.mjs';
const artifactPath = 'artifacts/architecture/phase-4a-runtime-health-readiness-result.json';
const reportPath = 'docs/architecture/phase-4a-runtime-health-readiness-result.md';
const reportsHealthPath = 'services/reports/src/health/reports-health.controller.ts';
const apiGatewayHealthPath = 'services/api-gateway/src/health/gateway-health.controller.ts';
const oidcGuardPath = 'services/api-gateway/src/auth/oidc.guard.ts';
const legalGuardPath = 'services/api-gateway/src/auth/legal-acceptance.guard.ts';

const requiredCheckerFragments = [
  '4A-C',
  'reports-and-api-gateway-runtime-health-readiness-first',
  'servicesImplemented',
  'reportsTcpHealthCommands',
  'apiGatewayHttpHealthPaths',
  'apiHealthCompatibilityPreserved',
  'apiGatewayBackwardCompatibleHealthPreserved',
  'apiGatewayPublicPathAllowlistChanged',
  'apiGatewayPublicPathAllowlistChangeScope',
  'publicHealthAllowlistExact',
  'serviceSourceChanged',
  'HealthResponse',
  'tenantSafety',
  'externalContractSafety',
  'tenantDataExposed',
  'tenantAuthorizationBypassed',
  'crossTenantVisibilityClaimed',
  'externalContractsChangedByHealth',
  'secretsExposedByHealth',
  'mongoose-not-connected',
  'reports-db-opt-in-config-missing',
  'cors-allowed-origins-missing',
  'reports-downstream-config-missing',
  'reports-deep-check-not-implemented',
  'tenantDataExposed: false',
  'tenantAuthorizationBypassed: false',
  'crossTenantVisibilityClaimed: false',
  'externalContractsChanged: false',
  'serviceClientSecretsExposed: false',
  'redisCredentialsExposed: false',
  'mtlsMaterialExposed: false',
  'internalTokensExposed: false',
  'kubernetesProbeChanged',
  'deploymentChanged',
  'BEGIN PRIVATE KEY',
  'eyJ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'reports-db-opt-in',
];

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

function assertContains(source, expectedFragment, label) {
  assert.match(
    source,
    new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    `${label} must include ${expectedFragment}`,
  );
}

test('Phase 4A-C runtime health readiness files exist', () => {
  for (const filePath of [
    checkerPath,
    artifactPath,
    reportPath,
    reportsHealthPath,
    apiGatewayHealthPath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker enforces runtime source, tenant, external, secret, and production gates', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const fragment of requiredCheckerFragments) {
    assertContains(checkerSource, fragment, 'checker');
  }
});

test('artifact records 4A-C services and no deploy/probe/live mutation', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.phase, '4A-C');
  assert.deepEqual(artifact.servicesImplemented, ['reports', 'api-gateway']);
  assert.equal(artifact.runtimeBehaviorChanged, true);
  assert.equal(artifact.serviceSourceChanged, true);
  assert.equal(artifact.runtimeSourceOnly, true);
  assert.equal(artifact.deploymentChanged, false);
  assert.equal(artifact.kubernetesProbeChanged, false);
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.productionConfigChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.externalContractsChanged, false);
  assert.equal(artifact.apiGatewayBackwardCompatibleHealthPreserved, true);
  assert.equal(artifact.apiGatewayPublicPathAllowlistChanged, true);
  assert.deepEqual(artifact.apiGatewayPublicPathAllowlistChangeScope, [
    '/health/live',
    '/health/ready',
    '/health/deep',
  ]);
  assert.equal(artifact.tenantDataExposed, false);
  assert.equal(artifact.tenantAuthorizationBypassed, false);
  assert.equal(artifact.crossTenantVisibilityClaimed, false);
  assert.equal(artifact.externalContractsChangedByHealth, false);
  assert.equal(artifact.secretsExposedByHealth, false);
});

test('reports source implements canonical TCP health commands with HealthResponse safety', () => {
  const source = readRequiredSource(reportsHealthPath);

  for (const fragment of [
    '@MessagePattern({ cmd: HEALTH_LIVE_COMMAND })',
    '@MessagePattern({ cmd: HEALTH_READY_COMMAND })',
    '@MessagePattern({ cmd: HEALTH_DEEP_COMMAND })',
    'HealthResponse',
    'tenantSafety',
    'externalContractSafety',
    'tenantDataExposed: false',
    'externalContractsChanged: false',
    'mongoose-not-connected',
    'reports-db-opt-in-config-missing',
  ]) {
    assertContains(source, fragment, 'reports health source');
  }
});

test('api-gateway source implements canonical HTTP health paths with HealthResponse safety', () => {
  const source = readRequiredSource(apiGatewayHealthPath);

  for (const fragment of [
    '@Get(HEALTH_LIVE_PATH)',
    '@Get(HEALTH_READY_PATH)',
    '@Get(HEALTH_DEEP_PATH)',
    'HealthResponse',
    'tenantSafety',
    'externalContractSafety',
    'tenantDataExposed: false',
    'externalContractsChanged: false',
    'cors-allowed-origins-missing',
    'reports-downstream-config-missing',
    'reports-deep-check-not-implemented',
  ]) {
    assertContains(source, fragment, 'api-gateway health source');
  }
});

test('public health allowlists include only exact new health paths', () => {
  for (const filePath of [oidcGuardPath, legalGuardPath]) {
    const source = readRequiredSource(filePath);
    for (const path of ['/health/live', '/health/ready', '/health/deep']) {
      assertContains(source, `'${path}'`, filePath);
    }
    assert.equal(source.includes("'/health'"), false);
    assert.equal(source.includes('/health/'), true);
  }
});

test('report documents compatibility, boundaries, rollback, and audit criteria', () => {
  const source = readRequiredSource(reportPath);

  for (const fragment of [
    'Phase 4A-C',
    '/api/health compatibility',
    'Public Health Allowlist Scope',
    'Tenant Safety Behavior',
    'External Contract Safety Behavior',
    'Deployment-Neutral Readiness',
    'Rollback Note',
    'Audit Criteria',
  ]) {
    assertContains(source, fragment, 'report');
  }
});

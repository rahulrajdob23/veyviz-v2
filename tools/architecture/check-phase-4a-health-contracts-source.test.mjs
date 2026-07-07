import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-phase-4a-health-contracts-source.mjs';
const contractPath = 'libs/contracts/src/health/health-contract.ts';
const healthIndexPath = 'libs/contracts/src/health/index.ts';
const rootIndexPath = 'libs/contracts/src/index.ts';
const artifactPath = 'artifacts/architecture/phase-4a-health-contracts-source-guardrails.json';
const reportPath = 'docs/architecture/phase-4a-health-contracts-source-guardrails.md';

const requiredServices = [
  'api-gateway',
  'reports',
  'alerts',
  'recordings',
  'analytics',
  'topology',
  'watchlist',
  'forensics',
  'lpr',
  'operations-ledger',
  'device-identity',
  'runtime-config',
];

const requiredCheckerFragments = [
  '4A-B',
  'sourceContractsOnly',
  'runtimeBehaviorChanged',
  'serviceSourceChanged',
  'deploymentChanged',
  'liveMutationPerformed',
  'productionConfigChanged',
  'tenantSemanticsChanged',
  'externalContractsChanged',
  'newRuntimeEndpointsImplemented',
  'kubernetesProbeChanged',
  'tenantAuthMiddlewareChanged',
  'HEALTH_LIVE_PATH',
  'HEALTH_READY_PATH',
  'HEALTH_DEEP_PATH',
  'HEALTH_LIVE_COMMAND',
  'HEALTH_READY_COMMAND',
  'HEALTH_DEEP_COMMAND',
  'HEALTH_SCHEMA_VERSION',
  'HealthResponse',
  'HealthTenantSafety',
  'HealthExternalContractSafety',
  'Record<string, unknown>',
  'Record<string, any>',
  ' any',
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

test('Phase 4A-B health source guardrail files exist', () => {
  for (const filePath of [
    checkerPath,
    contractPath,
    healthIndexPath,
    rootIndexPath,
    artifactPath,
    reportPath,
  ]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('checker enforces source contracts, tenant safety, external safety, secret, and production path gates', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of requiredCheckerFragments) {
    assertContains(checkerSource, expectedFragment, 'checker');
  }
});

test('contract exports HTTP path constants and TCP command constants', () => {
  const contractSource = readRequiredSource(contractPath);

  for (const expectedFragment of [
    "export const HEALTH_LIVE_PATH = '/health/live' as const;",
    "export const HEALTH_READY_PATH = '/health/ready' as const;",
    "export const HEALTH_DEEP_PATH = '/health/deep' as const;",
    "export const HEALTH_LIVE_COMMAND = 'health.live' as const;",
    "export const HEALTH_READY_COMMAND = 'health.ready' as const;",
    "export const HEALTH_DEEP_COMMAND = 'health.deep' as const;",
  ]) {
    assertContains(contractSource, expectedFragment, 'contract');
  }
});

test('contract exports HealthResponse with tenant and external safety blocks', () => {
  const contractSource = readRequiredSource(contractPath);

  for (const expectedFragment of [
    'export interface HealthResponse',
    'readonly tenantSafety: HealthTenantSafety;',
    'readonly externalContractSafety: HealthExternalContractSafety;',
    'readonly tenantDataExposed: false;',
    'readonly tenantAuthorizationBypassed: false;',
    'readonly crossTenantVisibilityClaimed: false;',
    'readonly externalContractsChanged: false;',
    'readonly serviceClientSecretsExposed: false;',
    'readonly redisCredentialsExposed: false;',
    'readonly mtlsMaterialExposed: false;',
    'readonly internalTokensExposed: false;',
  ]) {
    assertContains(contractSource, expectedFragment, 'contract');
  }
});

test('contract rejects arbitrary metadata shapes', () => {
  const contractSource = readRequiredSource(contractPath);

  assert.equal(contractSource.includes('Record<string, unknown>'), false);
  assert.equal(contractSource.includes('Record<string, any>'), false);
  assert.equal(contractSource.includes(' any'), false);
  assertContains(
    contractSource,
    'Record<HealthSafeMetadataKey, string | number | boolean>',
    'contract',
  );
});

test('contract enforces required service IDs', () => {
  const contractSource = readRequiredSource(contractPath);

  for (const serviceId of requiredServices) {
    assertContains(contractSource, `'${serviceId}'`, 'contract');
  }
});

test('contracts root export exists', () => {
  assertContains(
    readRequiredSource(healthIndexPath),
    "export * from './health-contract';",
    'health index',
  );
  assertContains(readRequiredSource(rootIndexPath), "export * from './health';", 'root index');
});

test('artifact records source-only phase and no runtime/deployment mutation', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  assert.equal(artifact.phase, '4A-B');
  assert.equal(artifact.sourceContractsOnly, true);
  assert.equal(artifact.runtimeBehaviorChanged, false);
  assert.equal(artifact.serviceSourceChanged, false);
  assert.equal(artifact.deploymentChanged, false);
  assert.equal(artifact.liveMutationPerformed, false);
  assert.equal(artifact.productionConfigChanged, false);
  assert.equal(artifact.tenantSemanticsChanged, false);
  assert.equal(artifact.externalContractsChanged, false);
  assert.equal(artifact.newRuntimeEndpointsImplemented, false);
  assert.equal(artifact.kubernetesProbeChanged, false);
  assert.equal(artifact.tenantAuthMiddlewareChanged, false);
});

test('artifact records health paths, commands, and safety requirements', () => {
  const artifact = JSON.parse(readRequiredSource(artifactPath));

  for (const path of ['/health/live', '/health/ready', '/health/deep']) {
    assert.equal(artifact.healthHttpPaths.includes(path), true);
  }
  for (const command of ['health.live', 'health.ready', 'health.deep']) {
    assert.equal(artifact.healthTcpCommands.includes(command), true);
  }
  assert.equal(artifact.tenantSafetyRequired, true);
  assert.equal(artifact.externalContractSafetyRequired, true);
  assert.equal(artifact.arbitraryResponseDetailsAllowed, false);
});

test('report documents source-only boundary, tenant safety, external safety, no endpoints, and no probes', () => {
  const reportSource = readRequiredSource(reportPath);

  for (const expectedFragment of [
    'Source-Only Boundary',
    'tenant safety',
    'external contract safety',
    'No runtime health endpoints',
    'No Kubernetes probe changes',
    'External AI services must not call internal Nest TCP services directly',
    'DB isolation does not replace tenant authorization',
  ]) {
    assertContains(reportSource, expectedFragment, 'report');
  }
});

test('artifact, report, and contract do not contain committed credential material', () => {
  const forbiddenFragments = [
    'BEGIN PRIVATE KEY',
    'eyJ',
    '.eyJ',
    'password=',
    'token=',
    'secretPayload',
    'kubeconfig',
    'mongodb://',
    'mongodb+srv://',
  ];

  for (const filePath of [artifactPath, reportPath, contractPath]) {
    const source = readRequiredSource(filePath);
    for (const forbiddenFragment of forbiddenFragments) {
      assert.equal(
        source.includes(forbiddenFragment),
        false,
        `${filePath} must not include ${forbiddenFragment}`,
      );
    }
  }
});

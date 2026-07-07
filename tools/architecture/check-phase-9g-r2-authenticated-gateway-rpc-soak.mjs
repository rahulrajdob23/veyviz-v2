#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const ARTIFACT_PATH = 'artifacts/architecture/phase-9g-r2-authenticated-gateway-rpc-soak.json';
const REPORT_PATH = 'docs/architecture/phase-9g-r2-authenticated-gateway-rpc-soak.md';
const SPEC_PATH = 'apps/web/tests/e2e/product-readiness/gateway-alert-types-rpc-soak.spec.ts';

const errors = [];
const secretFragments = [
  'BEGIN PRIVATE KEY',
  'Bearer ',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'Set-Cookie',
];

function readRequired(path) {
  if (!existsSync(path)) {
    errors.push(`Missing required file: ${path}`);
    return '';
  }
  return readFileSync(path, 'utf8');
}

function requireValue(actual, expected, label) {
  if (actual !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}.`);
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const specSource = readRequired(SPEC_PATH);
const artifact = artifactSource ? JSON.parse(artifactSource) : undefined;

if (artifact) {
  requireValue(artifact.phase, '9G-R2', 'phase');
  requireValue(
    artifact.authenticatedGatewayRpcSoakExecuted,
    true,
    'authenticatedGatewayRpcSoakExecuted',
  );
  requireValue(artifact.gatewayPath, 'alert-types', 'gatewayPath');
  requireValue(
    artifact.publicProductPath,
    'https://app.veyviz.com/web-api/alert-types',
    'publicProductPath',
  );
  requireValue(artifact.apiGatewayTargetPath, '/api/alert-types', 'apiGatewayTargetPath');
  requireValue(artifact.rounds, 60, 'rounds');
  requireValue(artifact.requestCount, 60, 'requestCount');
  requireValue(
    artifact.authenticatedReadOnlyRouteStatus,
    'pass',
    'authenticatedReadOnlyRouteStatus',
  );
  requireValue(JSON.stringify(artifact.statusCodes), JSON.stringify([200]), 'statusCodes');
  requireValue(JSON.stringify(artifact.bodyKinds), JSON.stringify(['json']), 'bodyKinds');
  requireValue(artifact.http5xxCount, 0, 'http5xxCount');
  requireValue(artifact.timeoutCount, 0, 'timeoutCount');
  requireValue(artifact.legalPreconditionCount, 0, 'legalPreconditionCount');
  requireValue(artifact.tenantALegalAcceptanceSatisfied, true, 'tenantALegalAcceptanceSatisfied');
  requireValue(artifact.tenantBLegalAcceptanceSatisfied, true, 'tenantBLegalAcceptanceSatisfied');
  requireValue(artifact.tenantAProductAccessAllowed, true, 'tenantAProductAccessAllowed');
  requireValue(artifact.tenantBProductAccessAllowed, true, 'tenantBProductAccessAllowed');
  requireValue(artifact.secretSafeBrowserFetchHarness, true, 'secretSafeBrowserFetchHarness');
  requireValue(artifact.sessionEndpointLandingUsed, true, 'sessionEndpointLandingUsed');
  requireValue(artifact.timeoutPolicyObserved, true, 'timeoutPolicyObserved');
  requireValue(artifact.typedErrorEnvelopeObserved, true, 'typedErrorEnvelopeObserved');
  requireValue(artifact.circuitBreakerPolicyObserved, true, 'circuitBreakerPolicyObserved');
  requireValue(artifact.tenantSemanticsChanged, false, 'tenantSemanticsChanged');
  requireValue(artifact.writeMethodsUsed, false, 'writeMethodsUsed');
  requireValue(artifact.storageStatesCommitted, false, 'storageStatesCommitted');
  requireValue(artifact.secretValuesPrinted, false, 'secretValuesPrinted');
  requireValue(artifact.authDisabled, false, 'authDisabled');
  requireValue(artifact.tenantSemanticShortcutAdded, false, 'tenantSemanticShortcutAdded');
  requireValue(artifact.productionReady, false, 'productionReady');
  if (!Number.isFinite(artifact.p95LatencyMs) || artifact.p95LatencyMs <= 0) {
    errors.push('p95LatencyMs must be a positive number.');
  }
  if (!Array.isArray(artifact.samples) || artifact.samples.length === 0) {
    errors.push('samples must be a non-empty array.');
  }
}

for (const fragment of [
  'Phase 9G-R2',
  'authenticatedReadOnlyRouteStatus: pass',
  'legalPreconditionCount: 0',
  'secretSafeBrowserFetchHarness: true',
  'sessionEndpointLandingUsed: true',
  'gateway-alert-types-rpc-soak.spec.ts',
  'storageStatesCommitted: false',
  'productionReady: false',
]) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include ${fragment}`);
}

for (const fragment of [
  '/web-api/legal/me',
  '/web-api/legal/accept',
  '/web-api/alert-types',
  '/api/auth/session',
  'page.evaluate',
  "credentials: 'include'",
  "GATEWAY_ALERT_TYPES_SOAK_ROUNDS ?? '60'",
  'E2E_TENANT_A_USERNAME',
  'E2E_TENANT_B_USERNAME',
]) {
  if (!specSource.includes(fragment)) errors.push(`${SPEC_PATH} must include ${fragment}`);
}

if (specSource.includes('context().request.fetch')) {
  errors.push(`${SPEC_PATH} must not use context().request.fetch for authenticated reads.`);
}

for (const [path, source] of [
  [ARTIFACT_PATH, artifactSource],
  [REPORT_PATH, reportSource],
  [SPEC_PATH, specSource],
]) {
  for (const fragment of secretFragments) {
    if (source.includes(fragment)) errors.push(`${path} contains forbidden fragment: ${fragment}`);
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

console.log('Phase 9G-R2 authenticated gateway RPC soak check passed.');

#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const ARTIFACT_PATH = 'artifacts/architecture/phase-11g-r2-authenticated-lpr-public-smoke.json';
const REPORT_PATH = 'docs/architecture/phase-11g-r2-authenticated-lpr-public-smoke.md';
const SPEC_PATH = 'apps/web/tests/e2e/product-readiness/lpr-public-smoke.spec.ts';
const REQUIRED_ROUTES = [
  '/web-api/analytics/lpr-visit-summary',
  '/web-api/lpr/purposes',
  '/web-api/analytics/lnpr-stats',
  '/web-api/analytics/lpr-visit-sessions',
  '/web-api/lpr/vehicle-policies',
];
const errors = [];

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
  requireValue(artifact.phase, '11G-R2', 'phase');
  requireValue(artifact.liveProofPassed, false, 'liveProofPassed');
  requireValue(artifact.liveMutationType, 'not-run-no-deploy', 'liveMutationType');
  requireValue(
    artifact.authenticatedLprPublicSmokeExecuted,
    false,
    'authenticatedLprPublicSmokeExecuted',
  );
  requireValue(artifact.routeSmokeStatus, 'not-run-no-deploy', 'routeSmokeStatus');
  requireValue(artifact.lprTrafficSwitched, false, 'lprTrafficSwitched');
  requireValue(artifact.lprServiceTargetUsed, false, 'lprServiceTargetUsed');
  requireValue(artifact.lprPrivateDbUsed, false, 'lprPrivateDbUsed');
  requireValue(
    artifact.legacyAnalyticsCompatibilityPreserved,
    true,
    'legacyAnalyticsCompatibilityPreserved',
  );
  requireValue(artifact.writeMethodsUsed, false, 'writeMethodsUsed');
  requireValue(artifact.tenantAuthPreserved, true, 'tenantAuthPreserved');
  requireValue(artifact.webHtml404Observed, false, 'webHtml404Observed');
  requireValue(artifact.oidcMismatchObserved, false, 'oidcMismatchObserved');
  requireValue(artifact.legalPreconditionObserved, false, 'legalPreconditionObserved');
  requireValue(artifact.secretSafeBrowserFetchHarness, true, 'secretSafeBrowserFetchHarness');
  requireValue(artifact.sessionEndpointLandingUsed, true, 'sessionEndpointLandingUsed');
  requireValue(artifact.secretValuesPrinted, false, 'secretValuesPrinted');
  requireValue(artifact.storageStatesCommitted, false, 'storageStatesCommitted');
  requireValue(artifact.productionReady, false, 'productionReady');
  requireValue(JSON.stringify(artifact.routesPassed), JSON.stringify([]), 'routesPassed');
  requireValue(JSON.stringify(artifact.routesFailed), JSON.stringify([]), 'routesFailed');
  if (!Array.isArray(artifact.routeResults) || artifact.routeResults.length !== 0) {
    errors.push('routeResults must be empty when route smoke is not rerun.');
  }
}

for (const fragment of [
  'Phase 11G-R2',
  'does not claim a fresh live',
  'routeSmokeStatus: not-run-no-deploy',
  'lprTrafficSwitched: false',
  'lpr-public-smoke.spec.ts`: not run',
  'legalPreconditionObserved: false',
  'secretSafeBrowserFetchHarness: true',
  'sessionEndpointLandingUsed: true',
  'lpr-public-smoke.spec.ts',
  'productionReady: false',
]) {
  if (!reportSource.includes(fragment)) errors.push(`${REPORT_PATH} must include ${fragment}`);
}

for (const fragment of [
  '/web-api/legal/me',
  '/web-api/legal/accept',
  '/api/auth/session',
  'page.evaluate',
  "credentials: 'include'",
  ...REQUIRED_ROUTES,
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
  for (const fragment of [
    'BEGIN PRIVATE KEY',
    'Bearer ',
    '.eyJ',
    'password=',
    'token=',
    'Set-Cookie',
  ]) {
    if (source.includes(fragment)) errors.push(`${path} contains forbidden fragment: ${fragment}`);
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

console.log('Phase 11G-R2 authenticated LPR public smoke check passed.');

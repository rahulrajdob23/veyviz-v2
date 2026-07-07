#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-11g-r-authenticated-lpr-public-smoke.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-11g-r-authenticated-lpr-public-smoke.md';
const SPEC_PATH =
  args.get('--spec') ?? 'apps/web/tests/e2e/product-readiness/lpr-public-smoke.spec.ts';

const requiredRoutes = [
  '/web-api/analytics/lpr-visit-summary',
  '/web-api/lpr/purposes',
  '/web-api/analytics/lnpr-stats',
  '/web-api/analytics/lpr-visit-sessions',
  '/web-api/lpr/vehicle-policies',
];

const reportFragments = [
  'Phase 11G-R',
  'Authenticated LPR Public Smoke',
  'authenticatedLprPublicSmokeExecuted: true',
  'lprTrafficSwitched: false',
  'lprServiceTargetUsed: false',
  'lprPrivateDbUsed: false',
  'legacyAnalyticsCompatibilityPreserved: true',
  'writeMethodsUsed: false',
  'tenantAuthPreserved: true',
  'routeSmokeStatus: fail',
  'storageStatesCommitted: false',
  'productionReady: false',
  'API_GATEWAY_ROUTE_GROUPS=core,alerts,reports,analytics',
  'No API Gateway direct LPR traffic switch',
];

const forbiddenFragments = [
  '"productionReady": true',
  '"writeMethodsUsed": true',
  '"storageStatesCommitted": true',
  '"secretValuesPrinted": true',
  '"noAuthBypass": false',
  '"noTenantShortcut": false',
  'BEGIN PRIVATE KEY',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'Bearer ',
  'client_secret',
  'Set-Cookie',
];

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 11G-R file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequired(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function exact(value, expected, path) {
  if (value !== expected) {
    errors.push(`${path} must be ${JSON.stringify(expected)}.`);
  }
}

function nonEmpty(value, path) {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${path} must be a non-empty array.`);
  }
}

function validation(artifact, key) {
  exact(artifact?.validations?.[key]?.passed, true, `validations.${key}.passed`);
  if (typeof artifact?.validations?.[key]?.command !== 'string') {
    errors.push(`validations.${key}.command must be a string.`);
  }
}

function includesAll(source, filePath, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

function scanForbidden(source, filePath) {
  for (const fragment of forbiddenFragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const specSource = readRequired(SPEC_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  exact(artifact.phase, '11G-R', 'phase');
  exact(
    artifact.objective,
    'authenticated-lpr-public-smoke-with-analytics-compatibility',
    'objective',
  );
  exact(artifact.authenticatedLprPublicSmokeExecuted, true, 'authenticatedLprPublicSmokeExecuted');
  exact(artifact.lprTrafficSwitched, false, 'lprTrafficSwitched');
  exact(artifact.lprServiceTargetUsed, false, 'lprServiceTargetUsed');
  exact(artifact.lprPrivateDbUsed, false, 'lprPrivateDbUsed');
  exact(
    artifact.legacyAnalyticsCompatibilityPreserved,
    true,
    'legacyAnalyticsCompatibilityPreserved',
  );
  exact(artifact.writeMethodsUsed, false, 'writeMethodsUsed');
  exact(artifact.tenantAuthPreserved, true, 'tenantAuthPreserved');
  if (!['pass', 'partial', 'fail'].includes(artifact.routeSmokeStatus)) {
    errors.push('routeSmokeStatus must be pass, partial, or fail.');
  }
  exact(artifact.secretValuesPrinted, false, 'secretValuesPrinted');
  exact(artifact.storageStatesCommitted, false, 'storageStatesCommitted');
  exact(artifact.productionReady, false, 'productionReady');
  exact(artifact.liveMetadataCorrectionPerformed, true, 'liveMetadataCorrectionPerformed');
  exact(artifact.apiGatewayRouteGroupsBefore, 'core,alerts,reports', 'apiGatewayRouteGroupsBefore');
  exact(
    artifact.apiGatewayRouteGroupsAfter,
    'core,alerts,reports,analytics',
    'apiGatewayRouteGroupsAfter',
  );
  exact(artifact.apiGatewayRolloutReady, true, 'apiGatewayRolloutReady');
  exact(artifact.guardrails?.noAuthBypass, true, 'guardrails.noAuthBypass');
  exact(artifact.guardrails?.noTenantShortcut, true, 'guardrails.noTenantShortcut');
  exact(artifact.guardrails?.noLprWrites, true, 'guardrails.noLprWrites');
  exact(artifact.guardrails?.noRecognitionsIngest, true, 'guardrails.noRecognitionsIngest');
  exact(artifact.guardrails?.noPolicyUpsertDelete, true, 'guardrails.noPolicyUpsertDelete');
  exact(
    artifact.guardrails?.analyticsCompatibilityDeleted,
    false,
    'guardrails.analyticsCompatibilityDeleted',
  );

  for (const route of requiredRoutes) {
    if (!artifact.routesFailed?.some((entry) => entry.route === route)) {
      errors.push(`routesFailed must include ${route}`);
    }
  }
  if (!Array.isArray(artifact.routesPassed)) {
    errors.push('routesPassed must be an array.');
  }
  nonEmpty(artifact.routesFailed, 'routesFailed');
  nonEmpty(artifact.blockers, 'blockers');

  for (const key of [
    'playwrightLprSmoke',
    'phase11gRCheckerTest',
    'phase11gRChecker',
    'apiGatewayBuild',
    'lprBuild',
    'contractsCheck',
    'contractsTest',
    'secretHygiene',
    'diffCheck',
    'cachedDiffCheck',
  ]) {
    validation(artifact, key);
  }
}

includesAll(reportSource, REPORT_PATH, reportFragments);
includesAll(specSource, SPEC_PATH, [
  '/web-api/legal/me',
  '/web-api/legal/accept',
  '/api/auth/session',
  'page.evaluate',
  "credentials: 'include'",
  'lpr-public-smoke-summary',
  ...requiredRoutes,
]);

for (const forbidden of ['request.post(', 'request.put(', 'request.patch(', 'request.delete(']) {
  if (specSource.includes(forbidden)) {
    errors.push(`${SPEC_PATH} contains forbidden write request helper: ${forbidden}`);
  }
}

for (const [filePath, source] of [
  [ARTIFACT_PATH, artifactSource],
  [REPORT_PATH, reportSource],
  [SPEC_PATH, specSource],
]) {
  scanForbidden(source, filePath);
}

if (errors.length) {
  console.error('Phase 11G-R authenticated LPR public smoke check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 11G-R authenticated LPR public smoke check passed.');

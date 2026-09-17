#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-9g-r-authenticated-gateway-rpc-soak-rerun.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-9g-r-authenticated-gateway-rpc-soak-rerun.md';
const SPEC_PATH =
  args.get('--spec') ?? 'apps/web/tests/e2e/product-readiness/gateway-alert-types-rpc-soak.spec.ts';

const errors = [];

const requiredReportFragments = [
  'Phase 9G-R',
  'Authenticated Gateway RPC Soak Re-run',
  'authenticatedGatewayRpcSoakExecuted: true',
  'gatewayPath: alert-types',
  'authenticatedReadOnlyRouteStatus: fail',
  'rounds: 60',
  'requestCount: 60',
  'gatewayHealthLive: pass',
  'gatewayHealthReady: pass',
  'gatewayHealthDeep: warn',
  'timeoutPolicyObserved: true',
  'typedErrorEnvelopeObserved: true',
  'circuitBreakerPolicyObserved: true',
  'tenantSemanticsChanged: false',
  'writeMethodsUsed: false',
  'storageStatesCommitted: false',
  'secretValuesPrinted: false',
  'productionReady: false',
  'No write methods, auth bypass, tenant shortcut',
];

const forbiddenFragments = [
  '"tenantSemanticsChanged": true',
  '"productionReady": true',
  '"writeMethodsUsed": true',
  '"storageStatesCommitted": true',
  '"secretValuesPrinted": true',
  '"tenantBypassUsed": true',
  '"authShortcutUsed": true',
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

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 9G-R file: ${filePath}`);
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

function nonEmptyString(value, path) {
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${path} must be a non-empty string.`);
  }
}

function nonEmptyArray(value, path) {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${path} must be a non-empty array.`);
  }
}

function validation(artifact, key) {
  exact(artifact?.validations?.[key]?.passed, true, `validations.${key}.passed`);
  nonEmptyString(artifact?.validations?.[key]?.command, `validations.${key}.command`);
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
  exact(artifact.phase, '9G-R', 'phase');
  exact(
    artifact.objective,
    'authenticated-gateway-rpc-soak-rerun-after-public-api-routing',
    'objective',
  );
  exact(artifact.authenticatedGatewayRpcSoakExecuted, true, 'authenticatedGatewayRpcSoakExecuted');
  exact(artifact.gatewayPath, 'alert-types', 'gatewayPath');
  if (!['pass', 'partial', 'fail'].includes(artifact.authenticatedReadOnlyRouteStatus)) {
    errors.push('authenticatedReadOnlyRouteStatus must be pass, partial, or fail.');
  }
  exact(artifact.rounds, 60, 'rounds');
  exact(artifact.requestCount, 60, 'requestCount');
  exact(artifact.http5xxCount, 0, 'http5xxCount');
  exact(artifact.timeoutCount, 0, 'timeoutCount');
  if (!Number.isFinite(artifact.p95LatencyMs) || artifact.p95LatencyMs < 0) {
    errors.push('p95LatencyMs must be a non-negative number.');
  }
  exact(artifact.gatewayHealthLive, 'pass', 'gatewayHealthLive');
  exact(artifact.gatewayHealthReady, 'pass', 'gatewayHealthReady');
  if (!['pass', 'warn'].includes(artifact.gatewayHealthDeep)) {
    errors.push('gatewayHealthDeep must be pass or warn.');
  }
  exact(artifact.timeoutPolicyObserved, true, 'timeoutPolicyObserved');
  exact(artifact.typedErrorEnvelopeObserved, true, 'typedErrorEnvelopeObserved');
  exact(artifact.circuitBreakerPolicyObserved, true, 'circuitBreakerPolicyObserved');
  exact(artifact.tenantSemanticsChanged, false, 'tenantSemanticsChanged');
  exact(artifact.writeMethodsUsed, false, 'writeMethodsUsed');
  exact(artifact.storageStatesCommitted, false, 'storageStatesCommitted');
  exact(artifact.secretValuesPrinted, false, 'secretValuesPrinted');
  exact(artifact.productionReady, false, 'productionReady');

  exact(artifact.scope?.readOnly, true, 'scope.readOnly');
  exact(artifact.scope?.liveMutation, false, 'scope.liveMutation');
  exact(artifact.scope?.tenantBypassUsed, false, 'scope.tenantBypassUsed');
  exact(artifact.scope?.authShortcutUsed, false, 'scope.authShortcutUsed');
  exact(artifact.scope?.writeMethodsUsed, false, 'scope.writeMethodsUsed');
  exact(artifact.scope?.storageStatePersisted, false, 'scope.storageStatePersisted');

  exact(artifact.authenticatedPublicRoute?.method, 'GET', 'authenticatedPublicRoute.method');
  exact(
    artifact.authenticatedPublicRoute?.url,
    'https://app.veyviz.com/api/alert-types',
    'authenticatedPublicRoute.url',
  );
  exact(
    artifact.authenticatedPublicRoute?.tenantReadOnlySessionEstablished,
    true,
    'authenticatedPublicRoute.tenantReadOnlySessionEstablished',
  );
  exact(artifact.authenticatedPublicRoute?.rounds, 60, 'authenticatedPublicRoute.rounds');
  exact(
    artifact.authenticatedPublicRoute?.requestCount,
    60,
    'authenticatedPublicRoute.requestCount',
  );
  exact(
    artifact.authenticatedPublicRoute?.http5xxCount,
    0,
    'authenticatedPublicRoute.http5xxCount',
  );
  exact(
    artifact.authenticatedPublicRoute?.timeoutCount,
    0,
    'authenticatedPublicRoute.timeoutCount',
  );
  nonEmptyArray(artifact.authenticatedPublicRoute?.statuses, 'authenticatedPublicRoute.statuses');
  nonEmptyArray(artifact.authenticatedPublicRoute?.samples, 'authenticatedPublicRoute.samples');
  nonEmptyString(artifact.authenticatedPublicRoute?.failure, 'authenticatedPublicRoute.failure');

  exact(artifact.health?.live?.passed, true, 'health.live.passed');
  exact(artifact.health?.ready?.passed, true, 'health.ready.passed');
  exact(artifact.health?.deep?.passed, true, 'health.deep.passed');
  exact(artifact.health?.live?.bodyStatus, 'pass', 'health.live.bodyStatus');
  exact(artifact.health?.ready?.bodyStatus, 'pass', 'health.ready.bodyStatus');
  exact(artifact.health?.deep?.bodyStatus, artifact.gatewayHealthDeep, 'health.deep.bodyStatus');

  exact(
    artifact.typedErrorEnvelopeEvidence?.path,
    '/api/alert-types',
    'typedErrorEnvelopeEvidence.path',
  );
  exact(
    artifact.typedErrorEnvelopeEvidence?.statusCode,
    401,
    'typedErrorEnvelopeEvidence.statusCode',
  );
  nonEmptyString(
    artifact.typedErrorEnvelopeEvidence?.problemTitle,
    'typedErrorEnvelopeEvidence.problemTitle',
  );
  exact(
    artifact.typedErrorEnvelopeEvidence?.bodyKind,
    'json',
    'typedErrorEnvelopeEvidence.bodyKind',
  );

  exact(
    artifact.sourcePolicyEvidence?.sourceFile,
    'services/api-gateway/src/services/alert-types.service.ts',
    'sourcePolicyEvidence.sourceFile',
  );
  nonEmptyArray(
    artifact.sourcePolicyEvidence?.timeoutPolicyFragments,
    'sourcePolicyEvidence.timeoutPolicyFragments',
  );
  nonEmptyArray(
    artifact.sourcePolicyEvidence?.circuitBreakerFragments,
    'sourcePolicyEvidence.circuitBreakerFragments',
  );
  nonEmptyArray(
    artifact.sourcePolicyEvidence?.typedErrorFragments,
    'sourcePolicyEvidence.typedErrorFragments',
  );

  for (const key of [
    'playwrightGatewaySoak',
    'phase9gRCheckerTest',
    'phase9gRChecker',
    'contractsCheck',
    'contractsTest',
    'secretHygiene',
    'diffCheck',
    'cachedDiffCheck',
  ]) {
    validation(artifact, key);
  }

  nonEmptyArray(artifact.commandsRun, 'commandsRun');
  nonEmptyArray(artifact.blockers, 'blockers');
  nonEmptyArray(artifact.residualRisks, 'residualRisks');
}

includesAll(reportSource, REPORT_PATH, requiredReportFragments);

// Re-anchored 2026-08-13. The first four fragments named a Playwright APIRequestContext soak
// driven by a bearer token in E2E_GATEWAY_RPC_ACCESS_TOKEN. No such spec exists on this branch -
// the soak runs in the browser against the BFF with the session cookie, which is the same intent
// (authenticated, read-only, alert-types) through a different mechanism. The old fragments never
// matched, and nothing noticed because this file's test was registered in no script.
includesAll(specSource, SPEC_PATH, [
  "requestJson(page, '/web-api/alert-types')",
  "credentials: 'include'",
  'gateway-alert-types-rpc-soak-summary',
  // The soak's read-only guarantee rests on this default: every call that omits a method is a
  // GET. If the default ever changes, the two-argument calls below stop meaning what the
  // per-call rule assumes they mean, so it is asserted rather than trusted.
  "method: 'GET' | 'POST' = 'GET',",
]);

// READ-ONLY, ENFORCED AGAINST THE MECHANISM THE SPEC ACTUALLY USES.
//
// The previous rule forbade `request.post(` / `request.put(` / `request.patch(` /
// `request.delete(` - Playwright APIRequestContext helpers that appear nowhere in this spec, so
// the loop could never fire. Everything here goes through `requestJson(page, path, method)` ->
// `page.evaluate` -> `fetch`, and the spec already performs a real POST to /web-api/legal/accept.
// Measured: inserting `await requestJson(page, '/web-api/alert-types', 'POST');` beside the
// asserted GET left the old gate at 5/5 pass, exit 0.
//
// So the rule is now per call site: any requestJson call carrying an explicit method must be the
// legal-acceptance POST. Everything else must omit the argument and take the GET default.
const ALLOWED_WRITE_CALL = { path: '/web-api/legal/accept', method: 'POST' };
const REQUEST_JSON_CALL =
  /requestJson[^(]*\(\s*page\s*,\s*(['"`])([^'"`]+)\1\s*,\s*(['"`])([^'"`]+)\3/gu;

for (const match of specSource.matchAll(REQUEST_JSON_CALL)) {
  const [, , routePath, , method] = match;
  if (method === 'GET') continue;
  if (routePath === ALLOWED_WRITE_CALL.path && method === ALLOWED_WRITE_CALL.method) continue;
  errors.push(
    `${SPEC_PATH} issues a non-read request in a read-only soak: requestJson(page, '${routePath}', '${method}'). ` +
      `The only write this spec may make is ${ALLOWED_WRITE_CALL.method} ${ALLOWED_WRITE_CALL.path}.`,
  );
}

for (const [filePath, source] of [
  [ARTIFACT_PATH, artifactSource],
  [REPORT_PATH, reportSource],
  [SPEC_PATH, specSource],
]) {
  scanForbidden(source, filePath);
}

if (errors.length) {
  console.error('Phase 9G-R authenticated gateway RPC soak rerun check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 9G-R authenticated gateway RPC soak rerun check passed.');

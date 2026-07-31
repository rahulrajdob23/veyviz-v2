#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-9g-authenticated-gateway-rpc-soak.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-9g-authenticated-gateway-rpc-soak.md';

const REQUIRED_COMMAND_FRAGMENTS = [
  'node --test tools/architecture/check-phase-9g-authenticated-gateway-rpc-soak.test.mjs',
  'node tools/architecture/check-phase-9g-authenticated-gateway-rpc-soak.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 9G',
  'Authenticated Gateway RPC Soak',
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
  'No write methods, auth bypass, tenant shortcut, public ingress mutation, or storage-state commit was used.',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  '.eyJ',
  'password=',
  'token=',
  'secretPayload',
  'kubeconfig',
  'mongodb://',
  'mongodb+srv://',
  'redis://',
  'rediss://',
  'Bearer ',
  'client_secret',
  'Set-Cookie',
];

const FORBIDDEN_FRAGMENTS = [
  '"tenantSemanticsChanged": true',
  '"productionReady": true',
  '"writeMethodsUsed": true',
  '"storageStatesCommitted": true',
  '"secretValuesPrinted": true',
  '"tenantBypassUsed": true',
  '"authShortcutUsed": true',
  'kubectl set image',
  'kubectl rollout restart',
  'helm upgrade',
  'terraform apply',
  '.env.vm',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 9G file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequiredFile(filePath);
  if (!source) return undefined;
  try {
    return JSON.parse(source);
  } catch (error) {
    errors.push(`${filePath} is invalid JSON: ${error.message}`);
    return undefined;
  }
}

function requireExactValue(value, expected, path) {
  if (value !== expected) {
    errors.push(`${path} must be ${JSON.stringify(expected)}.`);
  }
}

function requireString(value, path) {
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${path} must be a non-empty string.`);
    return '';
  }
  return value;
}

function requireNonEmptyArray(value, path) {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${path} must be a non-empty array.`);
    return [];
  }
  return value;
}

function requirePassedValidation(result, key) {
  requireExactValue(result?.validations?.[key]?.passed, true, `validations.${key}.passed`);
  requireString(result?.validations?.[key]?.command, `validations.${key}.command`);
}

function requireHealth(result, key, expectedStatus) {
  requireExactValue(result?.health?.[key]?.passed, true, `health.${key}.passed`);
  requireExactValue(result?.health?.[key]?.statusCode, 200, `health.${key}.statusCode`);
  requireExactValue(result?.health?.[key]?.bodyStatus, expectedStatus, `health.${key}.bodyStatus`);
  requireString(result?.health?.[key]?.path, `health.${key}.path`);
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbiddenFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (source.includes(fragment)) {
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

if (result) {
  requireExactValue(result.phase, '9G', 'phase');
  requireExactValue(result.objective, 'authenticated-gateway-rpc-soak', 'objective');
  requireExactValue(
    result.authenticatedGatewayRpcSoakExecuted,
    true,
    'authenticatedGatewayRpcSoakExecuted',
  );
  requireExactValue(result.gatewayPath, 'alert-types', 'gatewayPath');
  if (!['pass', 'partial', 'fail'].includes(result.authenticatedReadOnlyRouteStatus)) {
    errors.push('authenticatedReadOnlyRouteStatus must be pass, partial, or fail.');
  }
  requireExactValue(result.rounds, 60, 'rounds');
  requireExactValue(result.requestCount, 60, 'requestCount');
  requireExactValue(result.http5xxCount, 0, 'http5xxCount');
  requireExactValue(result.timeoutCount, 0, 'timeoutCount');
  if (!Number.isFinite(result.p95LatencyMs) || result.p95LatencyMs <= 0) {
    errors.push('p95LatencyMs must be a positive number.');
  }
  requireExactValue(result.gatewayHealthLive, 'pass', 'gatewayHealthLive');
  requireExactValue(result.gatewayHealthReady, 'pass', 'gatewayHealthReady');
  if (!['pass', 'warn'].includes(result.gatewayHealthDeep)) {
    errors.push('gatewayHealthDeep must be pass or warn.');
  }
  requireExactValue(result.timeoutPolicyObserved, true, 'timeoutPolicyObserved');
  requireExactValue(result.typedErrorEnvelopeObserved, true, 'typedErrorEnvelopeObserved');
  requireExactValue(result.circuitBreakerPolicyObserved, true, 'circuitBreakerPolicyObserved');
  requireExactValue(result.tenantSemanticsChanged, false, 'tenantSemanticsChanged');
  requireExactValue(result.writeMethodsUsed, false, 'writeMethodsUsed');
  requireExactValue(result.storageStatesCommitted, false, 'storageStatesCommitted');
  requireExactValue(result.secretValuesPrinted, false, 'secretValuesPrinted');
  requireExactValue(result.productionReady, false, 'productionReady');
  requireExactValue(result.scope?.readOnly, true, 'scope.readOnly');
  requireExactValue(result.scope?.liveMutation, false, 'scope.liveMutation');
  requireExactValue(result.scope?.tenantBypassUsed, false, 'scope.tenantBypassUsed');
  requireExactValue(result.scope?.authShortcutUsed, false, 'scope.authShortcutUsed');
  requireExactValue(result.scope?.writeMethodsUsed, false, 'scope.writeMethodsUsed');
  requireExactValue(result.scope?.storageStatePersisted, false, 'scope.storageStatePersisted');

  requireExactValue(
    result.authenticatedPublicRoute?.method,
    'GET',
    'authenticatedPublicRoute.method',
  );
  requireExactValue(
    result.authenticatedPublicRoute?.url,
    'https://hub.veyviz.com/api/alert-types',
    'authenticatedPublicRoute.url',
  );
  requireExactValue(
    result.authenticatedPublicRoute?.tenantReadOnlySessionEstablished,
    true,
    'authenticatedPublicRoute.tenantReadOnlySessionEstablished',
  );
  requireExactValue(result.authenticatedPublicRoute?.rounds, 60, 'authenticatedPublicRoute.rounds');
  requireExactValue(
    result.authenticatedPublicRoute?.requestCount,
    60,
    'authenticatedPublicRoute.requestCount',
  );
  requireExactValue(
    result.authenticatedPublicRoute?.http5xxCount,
    0,
    'authenticatedPublicRoute.http5xxCount',
  );
  requireExactValue(
    result.authenticatedPublicRoute?.timeoutCount,
    0,
    'authenticatedPublicRoute.timeoutCount',
  );
  requireNonEmptyArray(
    result.authenticatedPublicRoute?.statuses,
    'authenticatedPublicRoute.statuses',
  );
  requireNonEmptyArray(
    result.authenticatedPublicRoute?.samples,
    'authenticatedPublicRoute.samples',
  );
  requireString(result.authenticatedPublicRoute?.failure, 'authenticatedPublicRoute.failure');

  requireHealth(result, 'live', 'pass');
  requireHealth(result, 'ready', 'pass');
  requireHealth(result, 'deep', result.gatewayHealthDeep);

  requireExactValue(
    result.typedErrorEnvelopeEvidence?.path,
    '/api/alert-types',
    'typedErrorEnvelopeEvidence.path',
  );
  requireExactValue(
    result.typedErrorEnvelopeEvidence?.statusCode,
    401,
    'typedErrorEnvelopeEvidence.statusCode',
  );
  requireString(
    result.typedErrorEnvelopeEvidence?.problemTitle,
    'typedErrorEnvelopeEvidence.problemTitle',
  );

  requireExactValue(
    result.sourcePolicyEvidence?.sourceFile,
    'services/api-gateway/src/services/alert-types.service.ts',
    'sourcePolicyEvidence.sourceFile',
  );
  requireNonEmptyArray(
    result.sourcePolicyEvidence?.timeoutPolicyFragments,
    'sourcePolicyEvidence.timeoutPolicyFragments',
  );
  requireNonEmptyArray(
    result.sourcePolicyEvidence?.circuitBreakerFragments,
    'sourcePolicyEvidence.circuitBreakerFragments',
  );
  requireNonEmptyArray(
    result.sourcePolicyEvidence?.typedErrorFragments,
    'sourcePolicyEvidence.typedErrorFragments',
  );

  for (const key of [
    'phase9gCheckerTest',
    'phase9gChecker',
    'contractsCheck',
    'contractsTest',
    'secretHygiene',
    'diffCheck',
    'cachedDiffCheck',
  ]) {
    requirePassedValidation(result, key);
  }

  for (const fragment of REQUIRED_COMMAND_FRAGMENTS) {
    const hasFragment = Object.values(result.validations ?? {}).some((entry) =>
      String(entry?.command ?? '').includes(fragment),
    );
    if (!hasFragment) errors.push(`validations must include command fragment: ${fragment}`);
  }

  requireNonEmptyArray(result.commandsRun, 'commandsRun');
  requireNonEmptyArray(result.liveRouteBlockers, 'liveRouteBlockers');
  requireNonEmptyArray(result.residualRisks, 'residualRisks');
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);

for (const [filePath, source] of [
  [ARTIFACT_PATH, artifactSource],
  [REPORT_PATH, reportSource],
]) {
  scanForbiddenFragments(filePath, source, SECRET_LOOKING_FRAGMENTS);
  scanForbiddenFragments(filePath, source, FORBIDDEN_FRAGMENTS);
}

if (errors.length) {
  console.error('Phase 9G authenticated gateway RPC soak check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 9G authenticated gateway RPC soak check passed.');

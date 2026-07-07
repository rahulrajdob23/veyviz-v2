#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-9f-gateway-rpc-runtime-soak.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-9f-gateway-rpc-runtime-soak.md';

const REQUIRED_COMMAND_FRAGMENTS = [
  'node --test tools/architecture/check-phase-9f-gateway-rpc-runtime-soak.test.mjs',
  'node tools/architecture/check-phase-9f-gateway-rpc-runtime-soak.mjs',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 9F',
  'Gateway RPC Runtime Soak',
  'gatewayRpcRuntimeSoakExecuted: true',
  'gatewayHealthLive: pass',
  'gatewayHealthReady: pass',
  'gatewayHealthDeep: warn',
  'alertTypesRouteAuthenticated: false',
  'timeoutPolicyObserved: true',
  'publicUrlChanged: false',
  'tenantSemanticsChanged: false',
  'productionReady: false',
  'No deployment mutation was performed',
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
];

const FORBIDDEN_FRAGMENTS = [
  '"publicUrlChanged": true',
  '"tenantSemanticsChanged": true',
  '"productionReady": true',
  '"deploymentMutation": true',
  '"sourceMutation": true',
  'kubectl set image',
  'kubectl rollout restart',
  'helm upgrade',
  'terraform apply',
  '.env.vm',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 9F file: ${filePath}`);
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
  const samples = requireNonEmptyArray(result?.health?.[key]?.samples, `health.${key}.samples`);
  for (const [index, sample] of samples.entries()) {
    requireExactValue(sample.statusCode, 200, `health.${key}.samples.${index}.statusCode`);
    requireExactValue(sample.bodyStatus, expectedStatus, `health.${key}.samples.${index}.bodyStatus`);
  }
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
  requireExactValue(result.phase, '9F', 'phase');
  requireExactValue(result.objective, 'gateway-rpc-runtime-soak', 'objective');
  requireExactValue(result.gatewayRpcRuntimeSoakExecuted, true, 'gatewayRpcRuntimeSoakExecuted');
  requireExactValue(result.gatewayHealthLive, 'pass', 'gatewayHealthLive');
  requireExactValue(result.gatewayHealthReady, 'pass', 'gatewayHealthReady');
  if (!['pass', 'warn'].includes(result.gatewayHealthDeep)) {
    errors.push('gatewayHealthDeep must be "pass" or "warn".');
  }
  requireExactValue(result.alertTypesRouteAuthenticated, false, 'alertTypesRouteAuthenticated');
  requireString(result.alertTypesRouteAuthBlocker, 'alertTypesRouteAuthBlocker');
  requireExactValue(result.timeoutPolicyObserved, true, 'timeoutPolicyObserved');
  requireExactValue(result.publicUrlChanged, false, 'publicUrlChanged');
  requireExactValue(result.tenantSemanticsChanged, false, 'tenantSemanticsChanged');
  requireExactValue(result.productionReady, false, 'productionReady');
  requireExactValue(result.scope?.readOnly, true, 'scope.readOnly');
  requireExactValue(result.scope?.sourceMutation, false, 'scope.sourceMutation');
  requireExactValue(result.scope?.deploymentMutation, false, 'scope.deploymentMutation');
  requireExactValue(result.environment?.projectId, 'veyviz-qa', 'environment.projectId');
  requireExactValue(result.environment?.namespace, 'veyviz-qa', 'environment.namespace');
  requireExactValue(result.environment?.serviceExposure, 'ClusterIP', 'environment.serviceExposure');

  requireHealth(result, 'live', 'pass');
  requireHealth(result, 'ready', 'pass');
  if (result.gatewayHealthDeep === 'pass') {
    requireHealth(result, 'deep', 'pass');
  } else {
    requireHealth(result, 'deep', 'warn');
  }

  const alertRoute = result.alertTypesRoute;
  requireExactValue(alertRoute?.path, '/api/alert-types', 'alertTypesRoute.path');
  requireExactValue(alertRoute?.probeType, 'unauthenticated', 'alertTypesRoute.probeType');
  requireExactValue(alertRoute?.statusCode, 401, 'alertTypesRoute.statusCode');
  requireExactValue(alertRoute?.presentBehindAuth, true, 'alertTypesRoute.presentBehindAuth');
  requireExactValue(alertRoute?.tenantBypassUsed, false, 'alertTypesRoute.tenantBypassUsed');
  requireExactValue(alertRoute?.authShortcutUsed, false, 'alertTypesRoute.authShortcutUsed');
  requireNonEmptyArray(alertRoute?.samples, 'alertTypesRoute.samples');

  requireExactValue(result.timeoutPolicyEvidence?.sourceFile, 'services/api-gateway/src/services/alert-types.service.ts', 'timeoutPolicyEvidence.sourceFile');
  requireNonEmptyArray(result.timeoutPolicyEvidence?.fragments, 'timeoutPolicyEvidence.fragments');

  for (const key of [
    'phase9fCheckerTest',
    'phase9fChecker',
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
  console.error('Phase 9F gateway RPC runtime soak check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 9F gateway RPC runtime soak check passed.');

#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-9e-api-gateway-rpc-runtime-rollout.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-9e-api-gateway-rpc-runtime-rollout.md';

const REQUIRED_COMMAND_FRAGMENTS = [
  'node --test tools/architecture/check-phase-9e-api-gateway-rpc-runtime-rollout.test.mjs',
  'node tools/architecture/check-phase-9e-api-gateway-rpc-runtime-rollout.mjs',
  'pnpm --filter @veyviz/api-gateway run build',
  'pnpm --filter @veyviz/internal-rpc run build',
  'pnpm run contracts:check',
  'pnpm run contracts:test',
  'node tools/security/secret-hygiene-check.mjs',
  'git diff --check',
  'git diff --cached --check',
];

const REQUIRED_HEALTH_KEYS = ['live', 'ready', 'deep'];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 9E',
  'API Gateway RPC Runtime Rollout',
  'Project: `veyviz-qa`',
  'Namespace: `veyviz-qa`',
  'Deployment: `api-gateway`',
  'Live mutation: `veyviz-qa only`',
  'apiGatewayImageBuiltAndPushed: true',
  'apiGatewayDeploymentPatched: true',
  'apiGatewayRolloutReady: true',
  'internalRpcAdoptionLive: true',
  'gatewayHealthLive: pass',
  'gatewayHealthReady: pass',
  'gatewayHealthDeep: warn',
  'publicUrlChanged: false',
  'tenantSemanticsChanged: false',
  'Rollback',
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
  'publicUrlChanged: `true`',
  'tenantSemanticsChanged: `true`',
  'NodePort',
  'LoadBalancer',
  'Ingress created',
  'deploy/helm/veyviz-hub/values-prod',
  '.env.vm',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 9E file: ${filePath}`);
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

function requireDigest(digest, path) {
  if (!/^sha256:[a-f0-9]{64}$/.test(String(digest ?? ''))) {
    errors.push(`${path} must be an immutable sha256 digest.`);
  }
}

function requireImageUri(uri, digest) {
  const value = requireString(uri, 'image.uri');
  if (!value.startsWith('asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway@')) {
    errors.push('image.uri must use the approved veyviz-qa api-gateway repository by digest.');
  }
  if (value.includes(':latest')) {
    errors.push('image.uri must not use latest.');
  }
  if (digest && !value.endsWith(digest)) {
    errors.push('image.uri must end with image.digest.');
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
  requireExactValue(result.phase, '9E', 'phase');
  requireExactValue(
    result.objective,
    'api-gateway-rpc-runtime-rollout',
    'objective',
  );
  requireExactValue(result.liveMutationApproved, true, 'liveMutationApproved');
  requireExactValue(result.liveMutationScope, 'veyviz-qa only', 'liveMutationScope');
  requireExactValue(
    result.apiGatewayImageBuiltAndPushed,
    true,
    'apiGatewayImageBuiltAndPushed',
  );
  requireExactValue(
    result.apiGatewayDeploymentPatched,
    true,
    'apiGatewayDeploymentPatched',
  );
  requireExactValue(result.apiGatewayRolloutReady, true, 'apiGatewayRolloutReady');
  requireExactValue(result.internalRpcAdoptionLive, true, 'internalRpcAdoptionLive');
  requireExactValue(result.gatewayHealthLive, 'pass', 'gatewayHealthLive');
  requireExactValue(result.gatewayHealthReady, 'pass', 'gatewayHealthReady');
  if (!['pass', 'warn'].includes(result.gatewayHealthDeep)) {
    errors.push('gatewayHealthDeep must be "pass" or "warn".');
  }
  requireExactValue(result.publicUrlChanged, false, 'publicUrlChanged');
  requireExactValue(result.tenantSemanticsChanged, false, 'tenantSemanticsChanged');
  requireExactValue(result.productionReady, false, 'productionReady');
  requireExactValue(result.environment?.projectId, 'veyviz-qa', 'environment.projectId');
  requireExactValue(result.environment?.cluster, 'veyviz-qa-gke-asia-south1', 'environment.cluster');
  requireExactValue(result.environment?.region, 'asia-south1', 'environment.region');
  requireExactValue(result.environment?.namespace, 'veyviz-qa', 'environment.namespace');
  requireExactValue(result.environment?.serviceExposure, 'ClusterIP', 'environment.serviceExposure');
  requireExactValue(result.image?.name, 'api-gateway', 'image.name');
  requireDigest(result.image?.digest, 'image.digest');
  requireImageUri(result.image?.uri, result.image?.digest);
  requireExactValue(result.rollout?.deployment, 'api-gateway', 'rollout.deployment');
  requireExactValue(result.rollout?.container, 'api-gateway', 'rollout.container');
  requireExactValue(result.rollout?.patchedByDigest, true, 'rollout.patchedByDigest');
  requireExactValue(result.rollout?.preservedEnv, true, 'rollout.preservedEnv');
  requireExactValue(result.rollout?.status, 'passed', 'rollout.status');

  for (const key of REQUIRED_HEALTH_KEYS) {
    requireExactValue(result.health?.[key]?.passed, true, `health.${key}.passed`);
    requireExactValue(result.health?.[key]?.statusCode, 200, `health.${key}.statusCode`);
    requireString(result.health?.[key]?.path, `health.${key}.path`);
  }
  if (!['pass', 'warn'].includes(String(result.health?.deep?.bodyStatus ?? ''))) {
    errors.push('health.deep.bodyStatus must be "pass" or "warn".');
  }

  for (const key of [
    'phase9eCheckerTest',
    'phase9eChecker',
    'apiGatewayBuild',
    'internalRpcBuild',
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

  requireNonEmptyArray(result.rollback?.commands, 'rollback.commands');
  requireNonEmptyArray(result.rollback?.notes, 'rollback.notes');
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
  console.error('Phase 9E API Gateway RPC runtime rollout check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 9E API Gateway RPC runtime rollout check passed.');

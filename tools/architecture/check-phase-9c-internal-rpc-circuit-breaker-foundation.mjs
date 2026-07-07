#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-9c-internal-rpc-circuit-breaker-foundation.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-9c-internal-rpc-circuit-breaker-foundation.md';
const INTERNAL_RPC_ROOT = args.get('--internal-rpc-root') ?? 'libs/internal-rpc/src';

const REQUIRED_TRUE_FLAGS = [
  'internalRpcCircuitBreakerFoundationAdded',
  'timeoutPolicyDefined',
  'retryBudgetDefined',
  'circuitBreakerStateDefined',
  'typedErrorEnvelopeDefined',
  'traceMetadataDefined',
];

const REQUIRED_FALSE_FLAGS = ['runtimeAdoptionPerformed', 'liveMutationPerformed'];

const REQUIRED_ARRAYS = [
  'sourceFiles',
  'foundationCapabilities',
  'forbiddenChanges',
  'validationCommands',
  'residualRisks',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 9C',
  'Internal RPC Circuit Breaker Foundation',
  'Source-Only Boundary',
  'Timeout Policy',
  'Retry Budget',
  'Circuit Breaker State',
  'Typed Error Envelope',
  'Trace Metadata',
  'runtimeAdoptionPerformed: false',
  'liveMutationPerformed: false',
];

const REQUIRED_SOURCE_FRAGMENTS = [
  'sendWithTimeout',
  'RpcTimeoutPolicy',
  'RetryBudget',
  'CircuitBreakerState',
  'CircuitBreakerSnapshot',
  'RpcErrorEnvelope',
  'InternalRpcTraceContext',
  'correlationId',
  'causationId',
  'traceparent',
];

const FORBIDDEN_SOURCE_FRAGMENTS = [
  'services/api-gateway',
  'apps/web',
  'deploy/',
  'kubectl',
  'helm upgrade',
  '"runtimeAdoptionPerformed": true',
  '"liveMutationPerformed": true',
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
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 9C file: ${filePath}`);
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

function requireExactValue(result, key, expected) {
  if (result?.[key] !== expected) {
    errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireNonEmptyArray(result, key) {
  if (!Array.isArray(result?.[key]) || result[key].length === 0) {
    errors.push(`${key} must be a non-empty array.`);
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
  requireExactValue(result, 'phase', '9C');
  requireExactValue(result, 'objective', 'internal-rpc-circuit-breaker-foundation');
  for (const key of REQUIRED_TRUE_FLAGS) requireExactValue(result, key, true);
  for (const key of REQUIRED_FALSE_FLAGS) requireExactValue(result, key, false);
  for (const key of REQUIRED_ARRAYS) requireNonEmptyArray(result, key);
}

const sourcePaths = [
  `${INTERNAL_RPC_ROOT}/index.ts`,
  `${INTERNAL_RPC_ROOT}/types.ts`,
  `${INTERNAL_RPC_ROOT}/errors.ts`,
  `${INTERNAL_RPC_ROOT}/circuit-breaker.ts`,
  `${INTERNAL_RPC_ROOT}/execute.ts`,
];
const source = sourcePaths.map((filePath) => readRequiredFile(filePath)).join('\n');

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(INTERNAL_RPC_ROOT, source, REQUIRED_SOURCE_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, FORBIDDEN_SOURCE_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, FORBIDDEN_SOURCE_FRAGMENTS);

if (errors.length) {
  console.error('Phase 9C internal RPC circuit breaker foundation check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 9C internal RPC circuit breaker foundation check passed.');

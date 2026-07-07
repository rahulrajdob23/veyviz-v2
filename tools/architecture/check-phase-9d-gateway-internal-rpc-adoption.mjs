#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-9d-gateway-internal-rpc-adoption.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-9d-gateway-internal-rpc-adoption.md';
const CONTROLLER_PATH =
  args.get('--controller') ??
  'services/api-gateway/src/api/alert-types/alert-types.controller.ts';
const CONTRACT_PATH =
  args.get('--contract') ??
  'services/api-gateway/src/api/alert-types/alert-types.service-contract.ts';
const SERVICE_PATH =
  args.get('--service') ?? 'services/api-gateway/src/services/alert-types.service.ts';

const REQUIRED_TRUE_FLAGS = [
  'internalRpcFoundationAdopted',
  'timeoutPolicyUsed',
  'typedErrorEnvelopeUsed',
  'traceMetadataForwarded',
  'circuitBreakerPolicyPrepared',
];

const REQUIRED_FALSE_FLAGS = [
  'publicUrlChanged',
  'tenantSemanticsChanged',
  'productionReady',
];

const REQUIRED_ARRAYS = [
  'sourceFiles',
  'foundationCapabilitiesUsed',
  'forbiddenChanges',
  'validationCommands',
  'residualRisks',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 9D',
  'Gateway Internal RPC Adoption',
  'gatewayPath: alert-types',
  'internalRpcFoundationAdopted: true',
  'timeoutPolicyUsed: true',
  'typedErrorEnvelopeUsed: true',
  'traceMetadataForwarded: true',
  'circuitBreakerPolicyPrepared: true',
  'publicUrlChanged: false',
  'tenantSemanticsChanged: false',
  'productionReady: false',
];

const REQUIRED_CONTROLLER_FRAGMENTS = [
  "@Controller('api/alert-types')",
  '@Tenant() tenantId: string',
  '@Headers()',
  'toGatewayOptions',
  'traceparent',
  'tracestate',
  'requestId',
  'correlationId',
];

const REQUIRED_CONTRACT_FRAGMENTS = [
  'AlertTypesGatewayContract',
  'AlertTypesGatewayOptions',
  'InternalRpcTraceContext',
];

const REQUIRED_SERVICE_FRAGMENTS = [
  'sendNestTcpInternalRpc',
  'CircuitBreaker',
  'timeoutPolicy',
  'toRpcErrorEnvelope',
  'InternalRpcError',
  'trace,',
  'alert-types.list',
  'alert-types.create',
  'alert-types.load-defaults',
  'alert-types.update',
  'alert-types.delete',
  'ALERT_TYPES_INTERNAL_RPC_TIMEOUT_MS',
  'api-gateway.alert-types',
];

const FORBIDDEN_SOURCE_FRAGMENTS = [
  "@Controller('api/taxonomy')",
  "@Controller('api/alert-taxonomy')",
  'auth.middleware',
  'tenant.middleware',
  'kubectl',
  'helm upgrade',
  'deploy-code.ps1',
  '"publicUrlChanged": true',
  '"tenantSemanticsChanged": true',
  '"productionReady": true',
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
    errors.push(`Missing required Phase 9D file: ${filePath}`);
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
const controllerSource = readRequiredFile(CONTROLLER_PATH);
const contractSource = readRequiredFile(CONTRACT_PATH);
const serviceSource = readRequiredFile(SERVICE_PATH);
const result = readJson(ARTIFACT_PATH);

if (result) {
  requireExactValue(result, 'phase', '9D');
  requireExactValue(result, 'objective', 'gateway-internal-rpc-adoption');
  requireExactValue(result, 'gatewayPath', 'alert-types');
  for (const key of REQUIRED_TRUE_FLAGS) requireExactValue(result, key, true);
  for (const key of REQUIRED_FALSE_FLAGS) requireExactValue(result, key, false);
  for (const key of REQUIRED_ARRAYS) requireNonEmptyArray(result, key);
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(CONTROLLER_PATH, controllerSource, REQUIRED_CONTROLLER_FRAGMENTS);
requireFragments(CONTRACT_PATH, contractSource, REQUIRED_CONTRACT_FRAGMENTS);
requireFragments(SERVICE_PATH, serviceSource, REQUIRED_SERVICE_FRAGMENTS);

for (const [filePath, source] of [
  [ARTIFACT_PATH, artifactSource],
  [REPORT_PATH, reportSource],
  [CONTROLLER_PATH, controllerSource],
  [CONTRACT_PATH, contractSource],
  [SERVICE_PATH, serviceSource],
]) {
  scanForbiddenFragments(filePath, source, SECRET_LOOKING_FRAGMENTS);
  scanForbiddenFragments(filePath, source, FORBIDDEN_SOURCE_FRAGMENTS);
}

if (errors.length) {
  console.error('Phase 9D gateway internal RPC adoption check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 9D gateway internal RPC adoption check passed.');

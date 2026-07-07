#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-9b-api-gateway-thinning-continuation.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-9b-api-gateway-thinning-continuation.md';
const ROUTE_GUARDRAIL_PATH =
  args.get('--route-guardrail') ??
  'services/api-gateway/src/api/alert-types/alert-types.controller.spec.ts';
const CONTROLLER_PATH =
  args.get('--controller') ?? 'services/api-gateway/src/api/alert-types/alert-types.controller.ts';
const SERVICE_CONTRACT_PATH =
  args.get('--service-contract') ??
  'services/api-gateway/src/api/alert-types/alert-types.service-contract.ts';
const API_DOMAIN_MODULE_PATH =
  args.get('--api-domain-module') ?? 'services/api-gateway/src/api-domain.module.ts';

const THIN_GATEWAY_ALLOWED_RESPONSIBILITIES = [
  'auth',
  'tenant resolution',
  'permission checks',
  'routing',
  'validation',
  'error translation',
];

const REQUIRED_ARRAYS = [
  'thinGatewayAllowedResponsibilities',
  'serviceBackedContracts',
  'thinGatewayGuardrails',
  'routeGroupGuardrails',
  'directBusinessLogicGuardrails',
  'refactorDecisions',
  'forbiddenChanges',
  'validationCommands',
  'residualRisks',
];

const REQUIRED_FALSE_FLAGS = [
  'liveMutationPerformed',
  'publicUrlChanged',
  'tenantSemanticsChanged',
  'authMiddlewareChanged',
  'tenantMiddlewareChanged',
  'packageJsonChanged',
  'deployChanged',
  'productionReady',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 9B',
  'API Gateway Thinning Continuation',
  'Service-Backed Contract',
  'Route Group Guardrail',
  'Direct Logic Block',
  'Public URL Stability',
  'Tenant Semantic Stability',
  'What Was Not Changed',
  'liveMutationPerformed: false',
  'publicUrlChanged: false',
  'tenantSemanticsChanged: false',
  'productionReady: false',
];

const REQUIRED_ROUTE_GUARDRAIL_FRAGMENTS = [
  'api/alert-types',
  'keeps public route metadata and tenant forwarding pinned to the service contract',
  'AlertTypesGatewayContract',
  'service.list',
  'service.create',
  'service.loadDefaults',
  'service.update',
  'service.delete',
  'tenant-a',
  'alerts.types.configure',
];

const REQUIRED_CONTRACT_FRAGMENTS = [
  'abstract class AlertTypesGatewayContract',
  'list(tenantId: string)',
  'create(',
  'loadDefaults(',
  'update(',
  'delete(id: string, tenantId: string)',
];

const REQUIRED_CONTROLLER_FRAGMENTS = [
  "@Controller('api/alert-types')",
  '@Tenant() tenantId: string',
  'AlertTypesGatewayContract',
  'this.service.list(tenantId)',
  'this.service.create(body, tenantId)',
  'this.service.loadDefaults(body, tenantId)',
  'this.service.update(params.id, body, tenantId)',
  'this.service.delete(params.id, tenantId)',
];

const REQUIRED_API_DOMAIN_FRAGMENTS = [
  'AlertTypesController',
  'AlertTypesGatewayContract',
  'AlertTypesService',
  'provide: AlertTypesGatewayContract',
  'useExisting: AlertTypesService',
];

const FORBIDDEN_CONTROLLER_FRAGMENTS = [
  'ClientProxy',
  'firstValueFrom',
  'createInternalTcpClient',
  'sendNestTcpInternalRpc',
  'alert-types.list',
  'alert-types.create',
  'alert-types.load-defaults',
  'alert-types.update',
  'alert-types.delete',
  'INTERNAL_SERVICE_TOKEN',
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

const SOURCE_MUTATION_MARKERS = [
  '"liveMutationPerformed": true',
  '"publicUrlChanged": true',
  '"tenantSemanticsChanged": true',
  '"authMiddlewareChanged": true',
  '"tenantMiddlewareChanged": true',
  '"packageJsonChanged": true',
  '"deployChanged": true',
  '"productionReady": true',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 9B file: ${filePath}`);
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

function requireArray(result, key) {
  if (!Array.isArray(result?.[key])) {
    errors.push(`${key} must be an array.`);
  }
}

function requireNonEmptyArray(result, key) {
  requireArray(result, key);
  if (Array.isArray(result?.[key]) && result[key].length === 0) {
    errors.push(`${key} must not be empty.`);
  }
}

function requireObjectEntriesHaveLocation(result, key) {
  const value = result?.[key];
  if (!Array.isArray(value)) return;
  for (const [index, entry] of value.entries()) {
    if (!entry || typeof entry !== 'object') {
      errors.push(`${key}[${index}] must be an object.`);
      continue;
    }
    if (!entry.file || typeof entry.file !== 'string') {
      errors.push(`${key}[${index}].file must be a source path.`);
    }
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
const routeGuardrailSource = readRequiredFile(ROUTE_GUARDRAIL_PATH);
const controllerSource = readRequiredFile(CONTROLLER_PATH);
const contractSource = readRequiredFile(SERVICE_CONTRACT_PATH);
const apiDomainSource = readRequiredFile(API_DOMAIN_MODULE_PATH);
const result = readJson(ARTIFACT_PATH);

if (result) {
  requireExactValue(result, 'phase', '9B');
  requireExactValue(result, 'objective', 'api-gateway-thinning-continuation');

  for (const key of REQUIRED_FALSE_FLAGS) requireExactValue(result, key, false);
  for (const key of REQUIRED_ARRAYS) requireNonEmptyArray(result, key);

  if (
    JSON.stringify(result.thinGatewayAllowedResponsibilities) !==
    JSON.stringify(THIN_GATEWAY_ALLOWED_RESPONSIBILITIES)
  ) {
    errors.push('thinGatewayAllowedResponsibilities must match the Phase 9B allowed list.');
  }

  requireObjectEntriesHaveLocation(result, 'serviceBackedContracts');
  requireObjectEntriesHaveLocation(result, 'thinGatewayGuardrails');
  requireObjectEntriesHaveLocation(result, 'routeGroupGuardrails');
  requireObjectEntriesHaveLocation(result, 'directBusinessLogicGuardrails');

  const hasContract = result.serviceBackedContracts?.some(
    (entry) =>
      entry.file === SERVICE_CONTRACT_PATH || entry.contract === 'AlertTypesGatewayContract',
  );
  if (!hasContract) {
    errors.push('serviceBackedContracts must reference AlertTypesGatewayContract.');
  }

  const hasControllerGuardrail = result.routeGroupGuardrails?.some(
    (entry) =>
      entry.file === ROUTE_GUARDRAIL_PATH ||
      entry.file === 'services/api-gateway/src/api/alert-types/alert-types.controller.spec.ts',
  );
  if (!hasControllerGuardrail) {
    errors.push(
      'routeGroupGuardrails must reference services/api-gateway/src/api/alert-types/alert-types.controller.spec.ts.',
    );
  }

  const hasModuleGuardrail = result.routeGroupGuardrails?.some(
    (entry) =>
      entry.file === API_DOMAIN_MODULE_PATH ||
      entry.file === 'services/api-gateway/src/api-domain.module.ts',
  );
  if (!hasModuleGuardrail) {
    errors.push(
      'routeGroupGuardrails must reference services/api-gateway/src/api-domain.module.ts.',
    );
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(ROUTE_GUARDRAIL_PATH, routeGuardrailSource, REQUIRED_ROUTE_GUARDRAIL_FRAGMENTS);
requireFragments(SERVICE_CONTRACT_PATH, contractSource, REQUIRED_CONTRACT_FRAGMENTS);
requireFragments(CONTROLLER_PATH, controllerSource, REQUIRED_CONTROLLER_FRAGMENTS);
requireFragments(API_DOMAIN_MODULE_PATH, apiDomainSource, REQUIRED_API_DOMAIN_FRAGMENTS);
scanForbiddenFragments(CONTROLLER_PATH, controllerSource, FORBIDDEN_CONTROLLER_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SOURCE_MUTATION_MARKERS);
scanForbiddenFragments(REPORT_PATH, reportSource, SOURCE_MUTATION_MARKERS);

if (errors.length) {
  console.error('Phase 9B API gateway thinning continuation check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 9B API gateway thinning continuation check passed.');

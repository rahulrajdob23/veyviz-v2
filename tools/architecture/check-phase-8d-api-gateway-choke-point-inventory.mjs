#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-8d-api-gateway-choke-point-inventory.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-8d-api-gateway-choke-point-inventory.md';

const THIN_GATEWAY_ALLOWED_RESPONSIBILITIES = [
  'auth',
  'tenant resolution',
  'permission checks',
  'routing',
  'validation',
  'error translation',
];

const REQUIRED_ARRAYS = [
  'routeGroups',
  'directBusinessControllers',
  'crossDomainImports',
  'mongoModelsInGateway',
  'redisPublishersInGateway',
  'directClientSends',
  'domainLogicMoveCandidates',
  'requiredRemediationPhases',
];

const REQUIRED_NON_EMPTY_ARRAYS = [
  'routeGroups',
  'directBusinessControllers',
  'crossDomainImports',
  'redisPublishersInGateway',
  'directClientSends',
  'domainLogicMoveCandidates',
  'requiredRemediationPhases',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 8D',
  'API Gateway Choke Point Inventory',
  'Gateway Choke Point Findings',
  'Route Groups',
  'Direct Business Controllers',
  'Cross-Domain Imports',
  'Mongoose Models In Gateway',
  'Redis Publishers In Gateway',
  'Direct Client Sends',
  'Domain Logic Move Candidates',
  'Required Remediation Phases',
  'What Was Not Changed',
  'liveMutationPerformed: false',
  'productionReady: false',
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
  '"productionReady": true',
  '"serviceSourceChanged": true',
  '"deploymentManifestChanged": true',
  '"tenantAuthorizationChanged": true',
  '"tenantSemanticsChanged": true',
  '"dbMutationPerformed": true',
  '"iamChanged": true',
];

const VALID_STATUSES = new Set(['critical', 'high', 'medium', 'low']);

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 8D file: ${filePath}`);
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
    if (entry.line !== undefined && (!Number.isInteger(entry.line) || entry.line < 1)) {
      errors.push(`${key}[${index}].line must be a positive integer when present.`);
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
const result = readJson(ARTIFACT_PATH);

if (result) {
  requireExactValue(result, 'phase', '8D');
  requireExactValue(result, 'liveMutationPerformed', false);
  requireExactValue(result, 'productionReady', false);

  if (!VALID_STATUSES.has(result.gatewayChokePointStatus)) {
    errors.push('gatewayChokePointStatus must be critical, high, medium, or low.');
  }

  for (const key of REQUIRED_ARRAYS) requireArray(result, key);
  for (const key of REQUIRED_NON_EMPTY_ARRAYS) requireNonEmptyArray(result, key);

  if (
    JSON.stringify(result.thinGatewayAllowedResponsibilities) !==
    JSON.stringify(THIN_GATEWAY_ALLOWED_RESPONSIBILITIES)
  ) {
    errors.push('thinGatewayAllowedResponsibilities must match the Phase 8D allowed list.');
  }

  requireObjectEntriesHaveLocation(result, 'directBusinessControllers');
  requireObjectEntriesHaveLocation(result, 'crossDomainImports');
  requireObjectEntriesHaveLocation(result, 'mongoModelsInGateway');
  requireObjectEntriesHaveLocation(result, 'redisPublishersInGateway');
  requireObjectEntriesHaveLocation(result, 'directClientSends');
  requireObjectEntriesHaveLocation(result, 'domainLogicMoveCandidates');

  if (Array.isArray(result.directClientSends) && result.directClientSends.length < 3) {
    errors.push('directClientSends must inventory the observed direct client.send choke points.');
  }
  if (Array.isArray(result.mongoModelsInGateway) && result.mongoModelsInGateway.length !== 0) {
    errors.push('mongoModelsInGateway must reflect the Phase 8D probe result: no direct Mongoose hits.');
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SOURCE_MUTATION_MARKERS);
scanForbiddenFragments(REPORT_PATH, reportSource, SOURCE_MUTATION_MARKERS);

if (errors.length) {
  console.error('Phase 8D API gateway choke point inventory check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 8D API gateway choke point inventory check passed.');

#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-12a-topology-split-foundation.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12a-topology-split-foundation.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const TARGET_BOUNDARIES = [
  'legal-service',
  'policy-audit-service',
  'device-identity-service',
  'runtime-config-service',
];

const REQUIRED_BOUNDARIES = {
  legal: {
    currentOwner: 'topology-service',
    targetOwner: 'legal-service',
    modulePath: 'services/topology/src/modules/legal-boundary.module.ts',
    exports: ['LegalService'],
  },
  policyAudit: {
    currentOwner: 'topology-service',
    targetOwner: 'policy-audit-service',
    modulePath: 'services/topology/src/modules/policy-audit-boundary.module.ts',
    exports: ['PolicyAuditService'],
  },
  deviceIdentity: {
    currentOwner: 'topology-service',
    targetOwner: 'device-identity-service',
    modulePath: 'services/topology/src/modules/device-identity-boundary.module.ts',
    exports: [
      'DevicesService',
      'DeviceCaService',
      'ServiceClientsService',
      'ServiceClientCaService',
      'IntegrationSubscriptionsService',
    ],
  },
  runtimeConfig: {
    currentOwner: 'topology-service request authority',
    targetOwner: 'runtime-config-service',
    reconcilerOwner: 'runtime-config-controller',
    modulePath: 'services/topology/src/modules/runtime-config-boundary.module.ts',
    exports: ['RuntimeConfigRefreshService'],
  },
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12A Topology Split Foundation',
  'Objective',
  'Legal Boundary',
  'Policy Audit Boundary',
  'Device Identity Boundary',
  'Runtime Config Boundary',
  'Target Boundaries',
  'What Was Not Changed',
  'Validation',
  'Residual Risks',
  'Production ready: `false`.',
  'Live mutation performed: `false`.',
  'External route changed: `false`.',
  'mTLS or certificate behavior changed: `false`.',
  'First extraction candidate: `legal-service`.',
  'runtime-config-controller',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN CERTIFICATE',
  'eyJ',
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

const PROTECTED_PATHS = [
  'services/topology/src',
  'services/api-gateway/src',
  'apps/web',
  'services/runtime-config-controller',
  'deploy',
  'package.json',
  'pnpm-lock.yaml',
];

const FORBIDDEN_MUTATION_MARKERS = [
  'PHASE_12A_LIVE_MUTATION',
  'PHASE_12A_CERT_SOURCE_MUTATION',
  'PHASE_12A_EXTERNAL_ROUTE_MUTATION',
  'PHASE_12A_SECRET_OR_IAM_MUTATION',
];

const ALLOWED_EXACT_CHANGED_PATHS = new Set([
  normalize('artifacts/architecture/phase-12a-topology-split-foundation.json'),
  normalize('docs/architecture/phase-12a-topology-split-foundation.md'),
  normalize('tools/architecture/check-phase-12a-topology-split-foundation.mjs'),
  normalize('tools/architecture/check-phase-12a-topology-split-foundation.test.mjs'),
]);

const ALLOWED_CHANGED_PREFIXES = [normalize('services/topology/src/')];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12A file: ${filePath}`);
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

function requireValue(result, key, expected) {
  if (result?.[key] !== expected) {
    errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

function requireArray(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  if (JSON.stringify(actual) !== JSON.stringify(expectedValues)) {
    errors.push(`${key} must be exactly ${expectedValues.join(' | ')}.`);
  }
}

function requireBoundary(result, key, expected) {
  const boundary = result?.boundaries?.[key];
  if (!boundary || typeof boundary !== 'object' || Array.isArray(boundary)) {
    errors.push(`boundaries.${key} must be an object.`);
    return;
  }
  for (const [field, value] of Object.entries(expected)) {
    if (field === 'exports') {
      requireArray({ exports: boundary.exports }, 'exports', value);
      continue;
    }
    if (boundary[field] !== value) {
      errors.push(`boundaries.${key}.${field} must be ${JSON.stringify(value)}.`);
    }
  }
  if (typeof boundary.phase12AChange !== 'string' || !boundary.phase12AChange.trim()) {
    errors.push(`boundaries.${key}.phase12AChange must describe the future-only change.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbiddenFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

function listFiles(path) {
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) return [];
  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === '.next' ||
      entry.name === 'coverage'
    ) {
      continue;
    }
    const child = join(path, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(child));
    else if (entry.isFile()) files.push(child);
  }
  return files;
}

function scanProtectedPaths() {
  for (const protectedPath of PROTECTED_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, FORBIDDEN_MUTATION_MARKERS);
    }
  }
}

function isAllowedChangedPath(changedPath) {
  return (
    ALLOWED_EXACT_CHANGED_PATHS.has(changedPath) ||
    ALLOWED_CHANGED_PREFIXES.some((prefix) => changedPath.startsWith(prefix))
  );
}

function requireOnlyOwnedGitChanges() {
  if (PROTECTED_ROOT !== '.') return;
  if (process.env.PHASE_12A_ENFORCE_OWNED_GIT !== '1') return;
  const result = spawnSync('git', ['status', '--porcelain=v1'], { encoding: 'utf8' });
  if (result.status !== 0) return;
  const changedPaths = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^.. /, '').replace(/^.* -> /, ''))
    .map((line) => normalize(line));
  for (const changedPath of changedPaths) {
    if (!isAllowedChangedPath(changedPath)) {
      errors.push(`Phase 12A changed non-owned path: ${changedPath}`);
    }
  }
}

function requireBoundarySource(boundary) {
  const modulePath = boundary.modulePath;
  const source = readRequiredFile(modulePath);
  if (!source) return;
  for (const exportedProvider of boundary.exports) {
    if (!source.includes(exportedProvider)) {
      errors.push(`${modulePath} must include exported provider ${exportedProvider}.`);
    }
  }
  if (!source.includes('exports:')) {
    errors.push(`${modulePath} must export its boundary providers.`);
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireValue(result, 'phase', '12A');
requireValue(result, 'liveMutationPerformed', false);
requireValue(result, 'productionReady', false);
requireValue(result, 'externalRouteChanged', false);
requireValue(result, 'mtlsOrCertificateBehaviorChanged', false);
requireValue(result, 'firstExtractionCandidate', 'legal-service');
requireValue(result, 'currentService', 'topology-service');
requireArray(result, 'targetBoundaries', TARGET_BOUNDARIES);

for (const [key, expected] of Object.entries(REQUIRED_BOUNDARIES)) {
  requireBoundary(result, key, expected);
  requireBoundarySource(expected);
}

const topologyModuleSource = readRequiredFile('services/topology/src/modules/topology.module.ts');
for (const moduleName of [
  'LegalBoundaryModule',
  'PolicyAuditBoundaryModule',
  'DeviceIdentityBoundaryModule',
  'RuntimeConfigBoundaryModule',
]) {
  if (!topologyModuleSource.includes(moduleName)) {
    errors.push(`topology.module.ts must import ${moduleName}.`);
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedPaths();
requireOnlyOwnedGitChanges();

if (errors.length) {
  console.error('Phase 12A topology split foundation check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12A topology split foundation check passed.');

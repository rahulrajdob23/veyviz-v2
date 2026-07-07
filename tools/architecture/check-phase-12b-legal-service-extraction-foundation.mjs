#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12b-legal-service-extraction-foundation.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-12b-legal-service-extraction-foundation.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const LEGAL_COMMANDS = [
  'legal.documents.current',
  'legal.acceptance.status',
  'legal.acceptance.accept',
  'legal.acceptance.audit.list',
];

const LEGAL_DOCUMENT_TYPES = [
  'terms_and_conditions',
  'privacy_policy',
  'ai_acceptable_use_policy',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12B Legal Service Extraction Foundation',
  'Objective',
  'Legal Boundary',
  'Commands',
  'Behavior Preserved',
  'Policy Audit Dependency',
  'Future Extraction Requirements',
  'What Was Not Changed',
  'Validation',
  'Residual Risks',
  'Production ready: `false`.',
  'Live mutation performed: `false`.',
  'External route changed: `false`.',
  'Tenant semantics changed: `false`.',
  'Route or command renamed: `false`.',
  'mTLS or certificate behavior changed: `false`.',
  'Secret or IAM mutated: `false`.',
  'Target service: `legal-service`.',
  'policy-audit-service',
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
  'PHASE_12B_LIVE_MUTATION',
  'PHASE_12B_CERT_SOURCE_MUTATION',
  'PHASE_12B_EXTERNAL_ROUTE_MUTATION',
  'PHASE_12B_SECRET_OR_IAM_MUTATION',
  'PHASE_12B_DEVICE_IDENTITY_MUTATION',
  'PHASE_12B_SERVICE_CLIENT_MUTATION',
];

const ALLOWED_EXACT_CHANGED_PATHS = new Set(
  [
    'artifacts/architecture/phase-12b-legal-service-extraction-foundation.json',
    'docs/architecture/phase-12b-legal-service-extraction-foundation.md',
    'tools/architecture/check-phase-12b-legal-service-extraction-foundation.mjs',
    'tools/architecture/check-phase-12b-legal-service-extraction-foundation.test.mjs',
    'services/topology/src/modules/legal-boundary.module.ts',
    'services/topology/src/services/legal.service.ts',
    'services/topology/src/domains/topology/topology.controller.ts',
  ].map((path) => normalize(path)),
);

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12B file: ${filePath}`);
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

function requireOnlyOwnedGitChanges() {
  if (PROTECTED_ROOT !== '.') return;
  if (process.env.PHASE_12B_ENFORCE_OWNED_GIT !== '1') return;
  const result = spawnSync('git', ['status', '--porcelain=v1'], { encoding: 'utf8' });
  if (result.status !== 0) return;
  const changedPaths = result.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.slice(3))
    .filter(Boolean)
    .map((line) => line.replace(/^.* -> /, ''))
    .map((line) => normalize(line));
  for (const changedPath of changedPaths) {
    if (!ALLOWED_EXACT_CHANGED_PATHS.has(changedPath)) {
      errors.push(`Phase 12B changed non-owned path: ${changedPath}`);
    }
  }
}

function requireLegalBoundarySource(result) {
  const boundary = result?.legalBoundary;
  if (!boundary || typeof boundary !== 'object' || Array.isArray(boundary)) {
    errors.push('legalBoundary must be an object.');
    return;
  }

  for (const [key, expected] of [
    ['currentOwner', 'topology-service'],
    ['targetOwner', 'legal-service'],
    ['modulePath', 'services/topology/src/modules/legal-boundary.module.ts'],
    ['servicePath', 'services/topology/src/services/legal.service.ts'],
    ['controllerPath', 'services/topology/src/domains/topology/topology.controller.ts'],
  ]) {
    if (boundary[key] !== expected) {
      errors.push(`legalBoundary.${key} must be ${JSON.stringify(expected)}.`);
    }
  }

  requireArray(boundary, 'commands', LEGAL_COMMANDS);
  requireArray(boundary, 'documentTypes', LEGAL_DOCUMENT_TYPES);
  requireArray(boundary, 'exports', ['LegalService']);
  requireArray(boundary, 'dataModels', ['LegalDocumentEntity', 'LegalAcceptanceEntity']);

  if (boundary.policyAuditDependency?.preserved !== true) {
    errors.push('legalBoundary.policyAuditDependency.preserved must be true.');
  }
  if (boundary.policyAuditDependency?.futureOwner !== 'policy-audit-service') {
    errors.push('legalBoundary.policyAuditDependency.futureOwner must be policy-audit-service.');
  }

  const moduleSource = readRequiredFile(boundary.modulePath);
  const serviceSource = readRequiredFile(boundary.servicePath);
  const controllerSource = readRequiredFile(boundary.controllerPath);

  requireFragments(boundary.modulePath, moduleSource, [
    'LEGAL_BOUNDARY_OWNERSHIP',
    'LEGAL_SERVICE_OWNERSHIP',
    'exports: [LegalService]',
  ]);
  requireFragments(boundary.servicePath, serviceSource, [
    'LEGAL_SERVICE_COMMANDS',
    'LEGAL_SERVICE_OWNERSHIP',
    'policyAuditDependency',
    'LegalDocumentEntity',
    'LegalAcceptanceEntity',
  ]);
  requireFragments(boundary.controllerPath, controllerSource, [
    'legalDocumentsCurrent',
    'legalAcceptanceStatus',
    'legalAcceptanceAccept',
    'legalAcceptanceAuditList',
    'legal.documents.current',
    'legal.acceptance.status',
    'legal.acceptance.accept',
    'legal.acceptance.audit.list',
  ]);
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireValue(result, 'phase', '12B');
requireValue(result, 'liveMutationPerformed', false);
requireValue(result, 'productionReady', false);
requireValue(result, 'externalRouteChanged', false);
requireValue(result, 'tenantSemanticsChanged', false);
requireValue(result, 'routeOrCommandRenamed', false);
requireValue(result, 'mtlsOrCertificateBehaviorChanged', false);
requireValue(result, 'secretOrIamMutated', false);
requireValue(result, 'currentService', 'topology-service');
requireValue(result, 'targetService', 'legal-service');
requireLegalBoundarySource(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedPaths();
requireOnlyOwnedGitChanges();

if (errors.length) {
  console.error('Phase 12B legal service extraction foundation check failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12B legal service extraction foundation check passed.');

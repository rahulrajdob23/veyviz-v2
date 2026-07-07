#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-5e-db-opt-in-expansion-decision.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-5e-db-opt-in-expansion-decision.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '5E',
  objective: 'decide-next-db-opt-in-service-or-hold-expansion-gate',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  decisionScope: 'read-only-db-opt-in-expansion-decision',
  liveMutationPerformed: false,
  qaInspectionOnly: true,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  secretValuesPersistedInRepo: false,
  secretCreatedOrChanged: false,
  dbMigrationPerformed: false,
  dbSeedPerformed: false,
  dbDeletePerformed: false,
  dbUserCreatedOrChanged: false,
  kubernetesApplyPatchDeletePerformed: false,
  dockerBuildOrPushPerformed: false,
  productionConfigChanged: false,
  deploymentManifestChanged: false,
  sourceChanged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  multiTenancyEnforced: true,
  externalContractsChanged: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  dnsOrTlsChanged: false,
  iamChanged: false,
  natsOrServiceMeshAdded: false,
  cqrsAdded: false,
  expansionDecision: 'hold',
  expansionApproved: false,
  expansionDeferred: true,
  expansionRejected: false,
  nextServiceApproved: null,
};

const ALLOWED_SERVICES = ['reports', 'recordings'];
const BLOCKED_SERVICES = [
  'alerts',
  'topology',
  'analytics',
  'watchlist',
  'forensics',
  'lpr',
  'operations-ledger',
  'device-identity',
  'runtime-config',
  'legal',
  'policy-audit',
];

const REQUIRED_NEXT_APPROVALS = [
  'choosing the next DB opt-in service',
  'service source changes',
  'secret metadata or value creation',
  'DB user creation',
  'Kubernetes deployment patch',
  'Docker build or push',
  'production promotion',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 5E',
  'Objective',
  'Decision',
  'Expansion is held.',
  'Read-Only Scope',
  'Services',
  'Safety',
  'Next Approval Required For',
  'Rollback Plan',
  'Audit Criteria',
  '`reports`',
  '`recordings`',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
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
];

const PROTECTED_PATHS = [
  'services',
  'apps',
  'libs',
  'deploy',
  '.env.vm.example',
  'docker-compose.vm.yml',
  'pnpm-lock.yaml',
];

const PROTECTED_MARKERS = [
  'phase-5e-db-opt-in-expansion-decision',
  'decide-next-db-opt-in-service-or-hold-expansion-gate',
  'expansionDecision',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 5E file: ${filePath}`);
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

function requireExactValues(result) {
  if (!result) return;
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (result[key] !== expected) {
      errors.push(`${key} must be ${JSON.stringify(expected)}.`);
    }
  }
}

function requireExactArray(result, key, expectedValues) {
  const actual = result?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${key} must be an array.`);
    return;
  }
  const sortedActual = [...actual].sort();
  const sortedExpected = [...expectedValues].sort();
  if (JSON.stringify(sortedActual) !== JSON.stringify(sortedExpected)) {
    errors.push(`${key} must be exactly ${expectedValues.join(', ')}.`);
  }
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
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
    if (entry.isDirectory()) {
      files.push(...listFiles(child));
    } else if (entry.isFile()) {
      files.push(child);
    }
  }
  return files;
}

function scanProtectedPaths() {
  for (const protectedPath of PROTECTED_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PROTECTED_MARKERS);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'qaResourcesAllowedToMutate', []);
requireExactArray(result, 'allowedDbOptInRuntimeServicesRemain', ALLOWED_SERVICES);
requireExactArray(result, 'newDbOptInRuntimeServicesApproved', []);
requireExactArray(result, 'blockedPendingSeparateApproval', BLOCKED_SERVICES);
requireExactArray(result, 'nextApprovalRequiredFor', REQUIRED_NEXT_APPROVALS);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedPaths();

if (errors.length) {
  console.error('Phase 5E DB opt-in expansion decision check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 5E DB opt-in expansion decision check passed.');

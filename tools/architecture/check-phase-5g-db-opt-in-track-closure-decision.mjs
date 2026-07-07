#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-5g-db-opt-in-track-closure-decision.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-5g-db-opt-in-track-closure-decision.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '5G',
  objective: 'db-opt-in-track-closure-and-next-expansion-boundary-decision',
  liveMutationPerformed: false,
  dbOptInTrackClosedForReportsAndRecordings: true,
  reportsDbOptInApproved: true,
  recordingsDbOptInApproved: true,
  recordingsSourceOptInComplete: true,
  recordingsQaRuntimeValidationComplete: true,
  recordingsLeastPrivilegeSecretExecutionComplete: true,
  recordingsRuntimeRevalidationComplete: true,
  nextDbOptInServiceApproved: null,
  expansionStatus: 'hold',
  expansionApproved: false,
  sharedMongoFallbackRemoved: false,
  sharedMongoFallbackRemovalApproved: false,
  productionPromotionApproved: false,
  productionConfigChanged: false,
  serviceSourceChanged: false,
  deploymentManifestChanged: false,
  dbMigrationPerformed: false,
  dbUserCreated: false,
  secretCreatedOrChanged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  publicIngressCreated: false,
  natsOrServiceMeshAdded: false,
  cqrsOrObservabilityAdded: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  secretValuesPersistedInRepo: false,
  dockerBuildOrPushPerformed: false,
  kubernetesMutationPerformed: false,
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

const NEXT_TRACK_CANDIDATES = [
  'observability foundation',
  'DB expansion decision after observability evidence',
  'QA cleanup/teardown decision',
  'public QA ingress only if explicitly approved',
  'production promotion only if explicitly approved',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 5G',
  'Objective',
  'Closure Decision',
  'Reports DB Opt-In Status',
  'Recordings DB Opt-In Status',
  'Recordings Least-Privilege Validation Status',
  'Allowed DB Opt-In Services',
  'Blocked DB Opt-In Services',
  'Expansion Decision',
  'Why Expansion Is Held',
  'Shared Mongo Fallback Status',
  'Production Promotion Status',
  'Tenant Safety',
  'External Contract Safety',
  'What Was Not Changed',
  'Next-Track Candidates',
  'Rollback Note',
  'Audit Criteria',
  '`reports`',
  '`recordings`',
  'Expansion status: `hold`',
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
  '.env.vm.example',
  'docker-compose.vm.yml',
  'deploy/k8s/kustomization.yaml',
  'deploy/k8s/base',
  'deploy/k8s/argocd',
  'deploy/k8s/overlays/env',
  'deploy/k8s/overlays/platform-core',
  'deploy/k8s/overlays/cells',
  'deploy/k8s/overlays/tenants',
  'deploy/helm',
  'deploy/terraform',
];

const PROTECTED_PRODUCTION_MARKERS = ['REPORTS_DATABASE_CONFIG_OPT_IN', 'reports-db-opt-in'];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 5G file: ${filePath}`);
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

function scanProtectedProductionPaths() {
  for (const protectedPath of PROTECTED_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PROTECTED_PRODUCTION_MARKERS);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'allowedDbOptInRuntimeServices', ALLOWED_SERVICES);
requireExactArray(result, 'blockedDbOptInRuntimeServices', BLOCKED_SERVICES);
requireExactArray(result, 'nextTrackCandidates', NEXT_TRACK_CANDIDATES);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 5G DB opt-in track closure decision check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 5G DB opt-in track closure decision check passed.');

#!/usr/bin/env node
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-5c-recordings-db-user-secret-plan.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-5c-recordings-db-user-secret-plan.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '5C',
  objective: 'recordings-least-privilege-db-user-and-secret-plan',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  planOnly: true,
  qaOnly: true,
  liveMutationPerformed: false,
  mutationScope: 'none',
  databaseCreated: false,
  databaseDeleted: false,
  dbMigrationPerformed: false,
  dbUserCreated: false,
  dbUserDeleted: false,
  secretCreatedOrChanged: false,
  secretPopulated: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  secretManagerAccessed: false,
  iamChanged: false,
  productionConfigChanged: false,
  deploymentChanged: false,
  deploymentManifestChanged: false,
  serviceSourceChanged: false,
  packageLockChanged: false,
  imageBuiltOrPushed: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  tenantDataQueried: false,
  tenantDataMoved: false,
  tenantDataSeeded: false,
  tenantDataDeleted: false,
  tenantDataExported: false,
  externalContractsChanged: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  natsOrServiceMeshAdded: false,
  cqrsOrObservabilityAdded: false,
  cleanupOrTeardownPerformed: false,
  servicePlanned: 'recordings',
  previousAllowedServicePreserved: 'reports',
  sharedMongoFallbackRemoved: false,
  recordingsOptInResolverAlreadyExists: true,
  plannedDatabaseName: 'veyviz_recordings_health',
  plannedDatabaseUserRole: 'recordings-readwrite-qa-only',
  plannedCredentialOwner: 'operator-managed',
  operatorVerificationOnly: true,
  operatorMustCreateDbUserOutOfBand: true,
  operatorMustPopulateSecretsOutOfBand: true,
  operatorMustNotPrintOrPersistSecretValues: true,
};

const REQUIRED_SECRET_NAMES = [
  'veyviz-qa-recordings-mongo-user',
  'veyviz-qa-recordings-mongo-password',
];

const REQUIRED_SECRET_KEYS = ['username', 'password'];

const REQUIRED_RUNTIME_ENV_REFERENCES = [
  'RECORDINGS_DATABASE_CONFIG_OPT_IN',
  'RECORDINGS_MONGO_URI_FILE',
  'RECORDINGS_MONGO_DB',
  'RECORDINGS_MONGO_USER',
  'RECORDINGS_MONGO_PASSWORD_FILE',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 5C',
  'Objective',
  'Plan-Only Scope',
  'Planned Credential Metadata',
  'Operator Instructions',
  'Tenant Safety',
  'External Contract Safety',
  'What Was Not Changed',
  'Rollback Plan',
  'Audit Criteria',
  'veyviz-qa-recordings-mongo-user',
  'veyviz-qa-recordings-mongo-password',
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

const PROTECTED_PRODUCTION_PATHS = [
  '.env.vm.example',
  'docker-compose.vm.yml',
  'deploy',
  'services',
  'apps',
  'libs',
];

// Installed and build output, never repository source. The protected-path scan reads every
// file it lists, so walking these makes the check take hours instead of milliseconds in a
// worktree that has run an install. The markers below only ever appear in first-party
// source, so excluding them removes no coverage: the mutation test in
// check-phase-5c-recordings-db-user-secret-plan.test.mjs plants a marker under
// deploy/k8s/base and still turns the check red.
const NON_SOURCE_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
  '.turbo',
]);

const PROTECTED_MUTATION_MARKERS = [
  'veyviz-qa-recordings-mongo-user',
  'veyviz-qa-recordings-mongo-password',
  'recordings-readwrite-qa-only',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 5C file: ${filePath}`);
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

function requireNestedSafety(result) {
  if (result?.tenantSafety?.tenantDataInspectionRequired !== false) {
    errors.push('tenantSafety.tenantDataInspectionRequired must be false.');
  }
  if (result?.tenantSafety?.tenantPayloadsPrinted !== false) {
    errors.push('tenantSafety.tenantPayloadsPrinted must be false.');
  }
  if (result?.tenantSafety?.tenantAuthorizationBypassed !== false) {
    errors.push('tenantSafety.tenantAuthorizationBypassed must be false.');
  }
  if (result?.externalContractSafety?.apiContractChanged !== false) {
    errors.push('externalContractSafety.apiContractChanged must be false.');
  }
  if (result?.externalContractSafety?.externalToInternalTcpContractCreated !== false) {
    errors.push('externalContractSafety.externalToInternalTcpContractCreated must be false.');
  }
  if (result?.externalContractSafety?.publicExposureChanged !== false) {
    errors.push('externalContractSafety.publicExposureChanged must be false.');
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
  const stat = lstatSync(path);
  if (stat.isFile()) return [path];
  if (!stat.isDirectory()) return [];
  const files = [];
  for (const entry of readdirSync(path)) {
    if (NON_SOURCE_DIRECTORIES.has(entry)) continue;
    const child = join(path, entry);
    const childStat = lstatSync(child);
    if (childStat.isDirectory()) {
      files.push(...listFiles(child));
    } else if (childStat.isFile()) {
      files.push(child);
    }
  }
  return files;
}

function scanProtectedPaths() {
  for (const protectedPath of PROTECTED_PRODUCTION_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PROTECTED_MUTATION_MARKERS);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireExactArray(result, 'qaResourcesAllowedToMutate', []);
requireExactArray(result, 'plannedSecretNames', REQUIRED_SECRET_NAMES);
requireExactArray(result, 'plannedSecretKeys', REQUIRED_SECRET_KEYS);
requireExactArray(result, 'plannedRuntimeEnvReferences', REQUIRED_RUNTIME_ENV_REFERENCES);
requireNestedSafety(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedPaths();

if (errors.length) {
  console.error('Phase 5C recordings DB user and secret plan check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 5C recordings DB user and secret plan check passed.');

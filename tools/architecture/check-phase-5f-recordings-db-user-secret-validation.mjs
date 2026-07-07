#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-5f-recordings-db-user-secret-validation.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-5f-recordings-db-user-secret-validation.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '5F',
  objective: 'qa-recordings-least-privilege-db-user-runtime-validation-and-evidence',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: true,
  mutationScope: 'qa-recordings-service-validation-rollout-only',
  deploymentPatched: 'recordings-service',
  deploymentPatchType: 'pod-template-validation-annotation',
  deploymentPatchApplied: true,
  validationAnnotation: 'veyviz.com/phase-5f-validation',
  otherServicesTouched: false,
  kubernetesSecretsCreatedOrChanged: false,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  secretValuesPersistedInRepo: false,
  recordingsDbOptInEnabled: true,
  recordingsDatabaseConfigOptInEnv: 'RECORDINGS_DATABASE_CONFIG_OPT_IN',
  recordingsDatabaseIsolationModeEnvPresent: true,
  recordingsDatabaseClusterRefEnvPresent: true,
  recordingsMongoUriEnvPresent: true,
  recordingsMongoDbEnvPresent: true,
  qaReportsMongoAuthReferencedForExistingQaSecretSource: true,
  imageBuiltForQaValidation: true,
  imagePushed: false,
  imageChangedInCluster: false,
  recordingsImageDigest: 'sha256:e6160a95f0a45b564c3442986f06e2264b938841128b63405c434a12e7fbdaf3',
  recordingsRolloutReady: true,
  recordingsReadyReplicas: 1,
  recordingsUpdatedReplicas: 1,
  recordingsAvailableReplicas: 1,
  recordingsServiceType: 'ClusterIP',
  recordingsExternalIpPresent: false,
  sourceChanged: false,
  deploymentManifestChanged: false,
  productionConfigChanged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  multiTenancyEnforced: true,
  externalContractsChanged: false,
  dbMigrationPerformed: false,
  dbSeedPerformed: false,
  dbDeletePerformed: false,
  iamChanged: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  dnsOrTlsChanged: false,
  natsOrServiceMeshAdded: false,
  cqrsOrObservabilityAdded: false,
  rollbackPerformed: false,
};

const REQUIRED_SERVICES = ['recordings-service'];
const REQUIRED_NAMESPACES = ['veyviz-qa'];
const REQUIRED_SECRETS = [
  'veyviz-qa-recordings-mongo-user',
  'veyviz-qa-recordings-mongo-password',
  'qa-reports-mongo-auth',
];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 5F',
  'Objective',
  'Live Runtime Scope',
  'Secret Metadata',
  'Opt-In Metadata',
  'Rollout Evidence',
  'TCP Health Evidence',
  'What Was Not Changed',
  'Rollback Plan',
  'Audit Criteria',
  'veyviz-qa-recordings-mongo-user',
  'veyviz-qa-recordings-mongo-password',
  'qa-reports-mongo-auth',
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
  'apps',
  'libs',
  'deploy',
  '.env.vm.example',
  'docker-compose.vm.yml',
  'pnpm-lock.yaml',
];

const PROTECTED_MARKERS = [
  'phase-5f-recordings-db-user-secret-validation',
  'qa-recordings-service-validation-rollout-only',
  'veyviz-recordings-phase5f-db-opt-in',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 5F file: ${filePath}`);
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

function requireSecretMetadata(result) {
  const observed = result?.secretKeysObserved ?? {};
  if (
    JSON.stringify(observed['veyviz-qa-recordings-mongo-user']) !== JSON.stringify(['username'])
  ) {
    errors.push('recordings user secret must expose only username key.');
  }
  if (
    JSON.stringify(observed['veyviz-qa-recordings-mongo-password']) !== JSON.stringify(['password'])
  ) {
    errors.push('recordings password secret must expose only password key.');
  }
  for (const key of ['MONGO_INITDB_ROOT_PASSWORD', 'MONGO_INITDB_ROOT_USERNAME', 'MONGO_URI']) {
    if (!observed['qa-reports-mongo-auth']?.includes(key)) {
      errors.push(`qa-reports-mongo-auth metadata must include ${key}.`);
    }
  }
  if (result?.recordingsMongoUserSecretRef?.name !== 'veyviz-qa-recordings-mongo-user') {
    errors.push('recordingsMongoUserSecretRef must use recordings user secret.');
  }
  if (result?.recordingsMongoUserSecretRef?.key !== 'username') {
    errors.push('recordingsMongoUserSecretRef must use username key.');
  }
  if (result?.recordingsMongoPasswordSecretMount?.name !== 'veyviz-qa-recordings-mongo-password') {
    errors.push('recordingsMongoPasswordSecretMount must use recordings password secret.');
  }
  if (result?.recordingsMongoPasswordSecretMount?.key !== 'password') {
    errors.push('recordingsMongoPasswordSecretMount must use password key.');
  }
}

function requireHealth(result) {
  const health = result?.recordingsTcpHealth;
  if (!health) {
    errors.push('recordingsTcpHealth is required.');
    return;
  }
  if (health.liveStatus !== 'pass') errors.push('health.live must be pass.');
  if (health.readyStatus !== 'pass') errors.push('health.ready must be pass.');
  if (health.deepStatus !== 'warn') errors.push('health.deep must be warn for Phase 5F evidence.');
  for (const key of [
    'liveRequiredChecksPass',
    'readyRequiredChecksPass',
    'deepRequiredChecksPass',
    'deepOptionalStorageWarnOnly',
    'tenantSafetyFalseFieldsPresent',
    'externalContractSafetyFalseFieldsPresent',
  ]) {
    if (health[key] !== true) errors.push(`recordingsTcpHealth.${key} must be true.`);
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
requireExactArray(result, 'servicesTouched', REQUIRED_SERVICES);
requireExactArray(result, 'deploymentsTouched', REQUIRED_SERVICES);
requireExactArray(result, 'namespacesTouched', REQUIRED_NAMESPACES);
requireExactArray(result, 'secretsValidatedMetadataOnly', REQUIRED_SECRETS);
requireSecretMetadata(result);
requireHealth(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedPaths();

if (errors.length) {
  console.error('Phase 5F recordings DB user secret validation check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 5F recordings DB user secret validation check passed.');

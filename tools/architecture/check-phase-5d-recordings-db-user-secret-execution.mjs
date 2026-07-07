#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-5d-recordings-db-user-secret-execution.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-5d-recordings-db-user-secret-execution.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '5D',
  objective: 'qa-recordings-least-privilege-db-user-and-secret-execution',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: true,
  mutationScope: 'qa-recordings-db-user-secret-and-recordings-deployment-only',
  serviceValidated: 'recordings',
  deploymentPatched: 'recordings-service',
  dbUserCreatedOrUpdated: true,
  dbUserName: 'veyviz_recordings_app',
  dbUserRole: 'readWrite',
  dbUserRoleDb: 'veyviz_recordings_health',
  databaseName: 'veyviz_recordings_health',
  dbMigrationPerformed: false,
  dbSeedPerformed: false,
  dbDeletePerformed: false,
  secretCreatedOrChanged: true,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  secretValuesPersistedInRepo: false,
  recordingsDbOptInEnabled: true,
  recordingsDatabaseIsolationMode: 'logical-db-per-service',
  recordingsDatabaseClusterRef: 'qa-recordings-mongodb',
  recordingsMongoDb: 'veyviz_recordings_health',
  recordingsMongoInlineTargetUsed: true,
  recordingsMongoUriFileRemoved: true,
  legacyRootMongoSecretMountRemoved: true,
  imageBuilt: true,
  imagePushed: true,
  imageDigest: 'sha256:e6160a95f0a45b564c3442986f06e2264b938841128b63405c434a12e7fbdaf3',
  imagePinnedByDigest: true,
  previousRecordingsImageDigest:
    'sha256:820b910aa07421111ded1577af283ddf8fb399f2a6a1caedce019a6e85e8a6ac',
  recordingsRolloutReady: true,
  recordingsReadyReplicas: 1,
  recordingsUpdatedReplicas: 1,
  recordingsServiceType: 'ClusterIP',
  serviceSourceChanged: true,
  deploymentChanged: true,
  deploymentManifestChanged: false,
  productionConfigChanged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  tenantDataQueried: false,
  tenantDataMoved: false,
  tenantDataSeeded: false,
  tenantDataDeleted: false,
  tenantDataExported: false,
  otherServicesTouched: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  dnsOrTlsChanged: false,
  iamChangedOutsideThisSecret: false,
  natsOrServiceMeshAdded: false,
  cqrsOrObservabilityAdded: false,
  rollbackPerformed: false,
};

const REQUIRED_SERVICES = ['recordings-service'];
const REQUIRED_NAMESPACES = ['veyviz-qa'];
const REQUIRED_SECRETS = ['veyviz-qa-recordings-mongo-user', 'veyviz-qa-recordings-mongo-password'];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 5D',
  'Objective',
  'Live Mutation Scope',
  'Source Change',
  'Secret Handling',
  'Deployment Evidence',
  'TCP Health Evidence',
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

const PROTECTED_PATHS = [
  'apps',
  'libs',
  'deploy',
  '.env.vm.example',
  'docker-compose.vm.yml',
  'pnpm-lock.yaml',
];

const PROTECTED_MARKERS = [
  'veyviz-qa-recordings-mongo-user',
  'veyviz-qa-recordings-mongo-password',
  'phase5d-db-optin',
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 5D file: ${filePath}`);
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
    errors.push('user secret metadata must expose only username key.');
  }
  if (
    JSON.stringify(observed['veyviz-qa-recordings-mongo-password']) !== JSON.stringify(['password'])
  ) {
    errors.push('password secret metadata must expose only password key.');
  }
  if (result?.recordingsMongoUserSecretRef?.name !== 'veyviz-qa-recordings-mongo-user') {
    errors.push('recordingsMongoUserSecretRef must use veyviz-qa-recordings-mongo-user.');
  }
  if (result?.recordingsMongoUserSecretRef?.key !== 'username') {
    errors.push('recordingsMongoUserSecretRef must use username key.');
  }
  if (result?.recordingsMongoPasswordSecretRef?.name !== 'veyviz-qa-recordings-mongo-password') {
    errors.push('recordingsMongoPasswordSecretRef must use veyviz-qa-recordings-mongo-password.');
  }
  if (result?.recordingsMongoPasswordSecretRef?.key !== 'password') {
    errors.push('recordingsMongoPasswordSecretRef must use password key.');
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
  if (health.deepStatus !== 'pass' && health.deepStatus !== 'warn') {
    errors.push('health.deep must be pass or warn.');
  }
  if (health.deepRequiredChecksPass !== true) {
    errors.push('health.deep required checks must pass.');
  }
  if (health.tenantSafetyFalseFieldsPresent !== true) {
    errors.push('tenant safety false fields must be present.');
  }
  if (health.externalContractSafetyFalseFieldsPresent !== true) {
    errors.push('external contract safety false fields must be present.');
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
requireExactArray(result, 'secretsTouched', REQUIRED_SECRETS);
requireSecretMetadata(result);
requireHealth(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedPaths();

if (errors.length) {
  console.error('Phase 5D recordings DB user secret execution check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 5D recordings DB user secret execution check passed.');

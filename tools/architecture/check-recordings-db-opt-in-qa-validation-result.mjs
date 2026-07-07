#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-5b-recordings-db-opt-in-qa-validation-result.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-5b-recordings-db-opt-in-qa-validation-result.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_VALUES = {
  phase: '5B',
  objective: 'qa-recordings-db-opt-in-runtime-validation-and-evidence',
  projectId: 'veyviz-qa',
  cluster: 'veyviz-qa-gke-asia-south1',
  namespace: 'veyviz-qa',
  expectedAccount: 'quadbridgeltd@gmail.com',
  liveMutationPerformed: true,
  mutationScope: 'qa-recordings-service-db-opt-in-validation-only',
  serviceValidated: 'recordings',
  deploymentPatched: 'recordings-service',
  serviceTouched: 'recordings-service',
  imageBuiltAndPushed: true,
  imagePinnedByDigest: true,
  latestTagUsed: false,
  recordingsDeploymentPatched: true,
  recordingsRolloutReady: true,
  recordingsDbOptInEnabled: true,
  recordingsOptInEnv: 'RECORDINGS_DATABASE_CONFIG_OPT_IN',
  recordingsIsolationMode: 'logical-db-per-service',
  recordingsClusterRef: 'qa-recordings-mongodb',
  recordingsMongoDb: 'veyviz_recordings_health',
  recordingsMongoUser: 'veyviz_recordings_app',
  recordingsMongoUriFile: '/run/secrets/veyviz/recordings-mongo-uri',
  recordingsMongoPasswordFile: '/run/secrets/veyviz/recordings-mongo-password',
  secretKeyNamesInspectedOnly: true,
  secretValuesDecoded: false,
  secretValuesPrinted: false,
  secretCreatedOrChanged: false,
  secretManagerAccessed: false,
  secretSource: 'qa-reports-mongo-auth',
  qaTemporaryMongoUsed: true,
  leastPrivilegeDbUserValidated: false,
  futureLeastPrivilegeDbUserRequired: true,
  apiGatewayTouched: false,
  reportsTouched: false,
  topologyTouched: false,
  alertsTouched: false,
  productionConfigChanged: false,
  deploymentManifestChanged: false,
  serviceSourceChanged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  dbMigrationPerformed: false,
  dbUserCreated: false,
  tenantDataMoved: false,
  tenantDataSeeded: false,
  tenantDataDeleted: false,
  tenantDataExported: false,
  publicIngressCreated: false,
  loadBalancerServiceCreated: false,
  nodePortServiceCreated: false,
  natsOrServiceMeshAdded: false,
  rollbackPerformed: false,
};

const REQUIRED_SECRET_KEYS = ['MONGO_URI', 'MONGO_INITDB_ROOT_PASSWORD'];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 5B',
  'Objective',
  'Live Mutation Scope',
  'Image Tag And Digest',
  'Recordings Deployment Patch',
  'Recordings Opt-In Env',
  'Secret Key Source Rules',
  'QA Temporary Mongo Caveat',
  'Least-Privilege DB User Not Validated',
  'Recordings Health Validation',
  'Tenant Safety',
  'External Contract Safety',
  'What Was Not Changed',
  'Rollback Note',
  'Audit Criteria',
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
const PRODUCTION_MARKERS = ['REPORTS_DATABASE_CONFIG_OPT_IN', 'reports-db-opt-in'];
const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 5B file: ${filePath}`);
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

function requireSecretKeys(result) {
  const actual = result?.secretKeysUsed;
  if (!Array.isArray(actual)) {
    errors.push('secretKeysUsed must be an array.');
    return;
  }
  for (const key of REQUIRED_SECRET_KEYS) {
    if (!actual.includes(key)) {
      errors.push(`secretKeysUsed must include ${key}.`);
    }
  }
}

function requireHealth(result) {
  const health = result?.recordingsTcpHealth;
  if (!health) {
    errors.push('recordingsTcpHealth is required.');
    return;
  }
  if (health.liveStatus !== 'pass') errors.push('recordings liveStatus must be pass.');
  if (health.readyStatus !== 'pass') errors.push('recordings readyStatus must be pass.');
  if (health.deepStatus !== 'pass' && health.deepStatus !== 'warn') {
    errors.push('recordings deepStatus must be pass or warn.');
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
  for (const entry of readdirSync(path)) {
    const child = join(path, entry);
    const childStat = statSync(child);
    if (childStat.isDirectory()) {
      files.push(...listFiles(child));
    } else if (childStat.isFile()) {
      files.push(child);
    }
  }
  return files;
}

function scanProtectedProductionPaths() {
  for (const protectedPath of PROTECTED_PRODUCTION_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PRODUCTION_MARKERS);
    }
  }
}

const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const result = readJson(ARTIFACT_PATH);

requireExactValues(result);
requireSecretKeys(result);
requireHealth(result);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 5B recordings DB opt-in QA validation check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 5B recordings DB opt-in QA validation check passed.');

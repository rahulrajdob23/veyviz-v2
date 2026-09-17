#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const RECORDINGS_MONGO_MODULE = 'services/recordings/src/config/mongo.module.ts';
const RECORDINGS_SPEC = 'services/recordings/src/config/mongo.module.spec.ts';
const RECORDINGS_PACKAGE = 'services/recordings/package.json';
const RECORDINGS_DOCKERFILE = 'services/recordings/Dockerfile';
const REPORTS_MONGO_MODULE = 'services/reports/src/config/mongo.module.ts';
const SHARED_MONGO_AUTHORITY = 'libs/shared/src/config/service-mongo.ts';
const API_GATEWAY_ROOT = 'services/api-gateway';
const ARTIFACT_PATH =
  args.get('--artifact') ?? 'artifacts/architecture/phase-5a-recordings-db-opt-in-result.json';
const REPORT_PATH =
  args.get('--report') ?? 'docs/architecture/phase-5a-recordings-db-opt-in-result.md';
const PROTECTED_ROOT = args.get('--protected-root') ?? '.';

const REQUIRED_RECORDINGS_MODULE_FRAGMENTS = [
  'resolveRecordingsMongoConnectionOptions',
  // Deep path is deliberate: the barrel is `export *` CommonJS, ~14 MB RSS per process.
  "from '@veyviz/shared/dist/config/service-mongo'",
  'resolveServiceMongoAuthority',
  "serviceName: 'Recordings'",
  "envPrefix: 'RECORDINGS'",
  "defaultDatabase: 'veyviz_prod_recordings'",
  'getConfig: (key) => configService.get<string>(key)',
  "readFile: readFile ?? ((filePath) => readFileSync(filePath, 'utf8'))",
  'useFactory: resolveRecordingsMongoConnectionOptions',
];

const REQUIRED_SPEC_FRAGMENTS = [
  'reads the mounted Recordings authority URI',
  'rejects generic shared fallback in production',
  'uses a service-owned local database outside production',
  'Generic MONGO_URI fallback is forbidden',
  'veyviz_prod_recordings',
];

const REQUIRED_DOCKERFILE_FRAGMENTS = [
  'COPY libs/shared/package.json libs/shared/package.json',
  '--filter @veyviz/shared...',
  'COPY libs/shared ./libs/shared',
  'pnpm --filter @veyviz/shared build',
  'pnpm --filter @veyviz/recordings build',
  'CMD ["node", "dist/main.js"]',
];

const REQUIRED_SHARED_AUTHORITY_FRAGMENTS = [
  'export function resolveServiceMongoAuthority',
  '_MONGO_URI_FILE',
  '_MONGO_URI',
  '_MONGO_DB',
  'Generic MONGO_URI fallback is forbidden in production',
  'service-owned URI database',
];

const REQUIRED_ARTIFACT_VALUES = {
  phase: '5A',
  objective: 'recordings-db-opt-in-resolver-and-expansion-gate',
  runtimeBehaviorChanged: true,
  defaultBehaviorChanged: false,
  serviceSourceChanged: true,
  serviceImplemented: 'recordings',
  dbOptInRequired: true,
  optInEnv: 'RECORDINGS_DATABASE_CONFIG_OPT_IN',
  legacyPathPreserved: true,
  sharedMongoFallbackRemoved: false,
  productionPromotionApproved: false,
  liveMutationPerformed: false,
  deploymentChanged: false,
  productionConfigChanged: false,
  tenantSemanticsChanged: false,
  tenantAuthorizationChanged: false,
  externalContractsChanged: false,
  dbMigrationPerformed: false,
  dbUserCreated: false,
  secretCreatedOrChanged: false,
  natsOrServiceMeshAdded: false,
  newDbOptInRuntimeService: 'recordings',
  tenantDataMoved: false,
  tenantDataSeeded: false,
  tenantDataDeleted: false,
  tenantDataExported: false,
};

const REQUIRED_ALLOWED_SERVICES = ['reports', 'recordings'];
const REQUIRED_BLOCKED_SERVICES = [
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
const REQUIRED_ENV_KEYS = [
  'RECORDINGS_DATABASE_ISOLATION_MODE',
  'RECORDINGS_DATABASE_CLUSTER_REF',
  'RECORDINGS_MONGO_URI_FILE',
  'RECORDINGS_MONGO_DB',
  'RECORDINGS_MONGO_USER',
  'RECORDINGS_MONGO_PASSWORD_FILE',
];
const REQUIRED_URI_ALTERNATIVES = ['RECORDINGS_MONGO_URI_FILE', 'RECORDINGS_MONGO_URI'];

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 5A',
  'Objective',
  'Why Recordings Is Next',
  'Default Legacy Behavior Preserved',
  'Opt-In Behavior',
  'Required Env Keys',
  'URI-Or-URI_FILE Alternatives',
  'Expansion Gate Update',
  'Blocked Services',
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

function toPosixPath(filePath) {
  return normalize(filePath).split(sep).join('/');
}

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 5A file: ${filePath}`);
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

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

function requireDigestPinnedNodeStages(filePath, source) {
  const stages = [...source.matchAll(/^FROM node@sha256:([a-f0-9]{64}) AS (builder|runner)$/gm)];
  if (stages.length !== 2) {
    errors.push(filePath + ' must define exactly digest-pinned Node builder and runner stages.');
    return;
  }

  const byName = new Map(stages.map((match) => [match[2], match[1]]));
  if (!byName.has('builder') || !byName.has('runner')) {
    errors.push(filePath + ' must include both builder and runner Node stages.');
  }
  if (byName.get('builder') !== byName.get('runner')) {
    errors.push(filePath + ' must use the same immutable Node digest in both stages.');
  }
  if (/^FROM node:[^\s]+/m.test(source)) {
    errors.push(filePath + ' must not use a mutable Node tag.');
  }
}

function requireExactValues(object, expectedValues, label) {
  if (!object) return;
  for (const [key, expected] of Object.entries(expectedValues)) {
    if (object[key] !== expected) {
      errors.push(`${label} must set ${key}: ${JSON.stringify(expected)}.`);
    }
  }
}

function requireArrayEquals(object, key, expectedValues, label) {
  const actual = object?.[key];
  if (!Array.isArray(actual)) {
    errors.push(`${label} must set ${key} as an array.`);
    return;
  }
  if (actual.length !== expectedValues.length) {
    errors.push(`${label} ${key} must contain exactly ${expectedValues.join(', ')}.`);
    return;
  }
  for (const expected of expectedValues) {
    if (!actual.includes(expected)) {
      errors.push(`${label} ${key} must include: ${expected}`);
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

function isDataAuthorityImport(source) {
  return (
    /from\s+['"]@veyviz\/data-authority['"]/.test(source) ||
    /import\s*\([^)]*['"]@veyviz\/data-authority['"][^)]*\)/.test(source) ||
    /require\s*\(\s*['"]@veyviz\/data-authority['"]\s*\)/.test(source)
  );
}

function scanRuntimeDataAuthorityImports() {
  for (const filePath of listFiles('services')) {
    const posixPath = toPosixPath(filePath);
    const source = readFileSync(filePath, 'utf8');
    if (!isDataAuthorityImport(source)) {
      continue;
    }
    errors.push(`Runtime service source must use the shared authority resolver: ${posixPath}`);
  }
}

function scanApiGatewayForPhase5ADrift() {
  for (const filePath of listFiles(API_GATEWAY_ROOT)) {
    const source = readFileSync(filePath, 'utf8');
    if (
      source.includes('RECORDINGS_DATABASE_CONFIG_OPT_IN') ||
      source.includes("requireServiceDatabaseConfigSchema('recordings')") ||
      isDataAuthorityImport(source)
    ) {
      errors.push(
        `API Gateway source must not change for Phase 5A DB opt-in: ${toPosixPath(filePath)}`,
      );
    }
  }
}

function scanProtectedProductionPaths() {
  for (const protectedPath of PROTECTED_PRODUCTION_PATHS) {
    for (const filePath of listFiles(join(PROTECTED_ROOT, protectedPath))) {
      const source = readFileSync(filePath, 'utf8');
      scanForbiddenFragments(filePath, source, PRODUCTION_MARKERS);
    }
  }
}

const recordingsModuleSource = readRequiredFile(RECORDINGS_MONGO_MODULE);
const recordingsSpecSource = readRequiredFile(RECORDINGS_SPEC);
const recordingsPackageSource = readRequiredFile(RECORDINGS_PACKAGE);
const recordingsDockerfileSource = readRequiredFile(RECORDINGS_DOCKERFILE);
const reportsModuleSource = readRequiredFile(REPORTS_MONGO_MODULE);
const sharedMongoAuthoritySource = readRequiredFile(SHARED_MONGO_AUTHORITY);
const artifactSource = readRequiredFile(ARTIFACT_PATH);
const reportSource = readRequiredFile(REPORT_PATH);
const artifact = readJson(ARTIFACT_PATH);

requireFragments(
  RECORDINGS_MONGO_MODULE,
  recordingsModuleSource,
  REQUIRED_RECORDINGS_MODULE_FRAGMENTS,
);
requireFragments(RECORDINGS_SPEC, recordingsSpecSource, REQUIRED_SPEC_FRAGMENTS);
requireFragments(RECORDINGS_DOCKERFILE, recordingsDockerfileSource, REQUIRED_DOCKERFILE_FRAGMENTS);
requireDigestPinnedNodeStages(RECORDINGS_DOCKERFILE, recordingsDockerfileSource);
requireFragments(RECORDINGS_PACKAGE, recordingsPackageSource, ['"@veyviz/shared": "workspace:*"']);
requireFragments(REPORTS_MONGO_MODULE, reportsModuleSource, [
  'resolveReportsMongoConnectionOptions',
  'resolveServiceMongoAuthority',
  "envPrefix: 'REPORTS'",
]);
requireFragments(
  SHARED_MONGO_AUTHORITY,
  sharedMongoAuthoritySource,
  REQUIRED_SHARED_AUTHORITY_FRAGMENTS,
);

requireExactValues(artifact, REQUIRED_ARTIFACT_VALUES, 'Phase 5A artifact');
requireArrayEquals(
  artifact,
  'allowedDbOptInRuntimeServices',
  REQUIRED_ALLOWED_SERVICES,
  'Phase 5A artifact',
);
requireArrayEquals(
  artifact,
  'blockedDbOptInRuntimeServices',
  REQUIRED_BLOCKED_SERVICES,
  'Phase 5A artifact',
);
requireArrayEquals(artifact, 'recordingsRequiredEnvKeys', REQUIRED_ENV_KEYS, 'Phase 5A artifact');
requireArrayEquals(
  artifact,
  'recordingsUriAlternatives',
  REQUIRED_URI_ALTERNATIVES,
  'Phase 5A artifact',
);
requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
scanForbiddenFragments(ARTIFACT_PATH, artifactSource, SECRET_LOOKING_FRAGMENTS);
scanForbiddenFragments(REPORT_PATH, reportSource, SECRET_LOOKING_FRAGMENTS);
scanRuntimeDataAuthorityImports();
scanApiGatewayForPhase5ADrift();
scanProtectedProductionPaths();

if (errors.length) {
  console.error('Phase 5A recordings DB opt-in source check failed:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('Phase 5A recordings DB opt-in source check passed.');

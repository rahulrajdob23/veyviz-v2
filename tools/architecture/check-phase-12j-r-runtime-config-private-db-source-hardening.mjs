#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) {
  args.set(process.argv[index], process.argv[index + 1]);
}

const ARTIFACT_PATH =
  args.get('--artifact') ??
  'artifacts/architecture/phase-12j-r-runtime-config-private-db-source-hardening.json';
const REPORT_PATH =
  args.get('--report') ??
  'docs/architecture/phase-12j-r-runtime-config-private-db-source-hardening.md';
const SOURCE_PATH =
  args.get('--source') ?? 'services/runtime-config-controller/src/topology-source.ts';
const TEST_PATH =
  args.get('--test-source') ?? 'services/runtime-config-controller/test/topology-source.test.mjs';

const REQUIRED_VALUES = {
  phase: '12J-R',
  objective: 'runtime-config-private-db-source-hardening',
  sourceMutationPerformed: true,
  liveMutationPerformed: false,
  dbMutationPerformed: false,
  runtimeConfigPrivateDbSourceHardened: true,
  runtimeConfigMongoUriFilePreferred: true,
  runtimeConfigMongoUriPreferred: true,
  runtimeConfigMongoDbPreferred: true,
  genericMongoFallbackPreserved: true,
  defaultPrivateDbTarget: 'veyviz_runtime_config',
  defaultPrivateDbUriUsesPrivateDb: true,
  runtimeConfigLiveDbExecutionCarriedForwardFrom12J: true,
  secretValuesPrinted: false,
  storageStatesCommitted: false,
  rawTenantPayloadsCommitted: false,
  tenantSemanticsChanged: false,
  productionReady: false,
};

const REQUIRED_REPORT_FRAGMENTS = [
  'Phase 12J-R',
  'runtime-config-private-db-source-hardening',
  'RUNTIME_CONFIG_MONGO_URI_FILE',
  'RUNTIME_CONFIG_MONGO_URI',
  'RUNTIME_CONFIG_MONGO_DB',
  'veyviz_runtime_config',
  'live mutation',
  'productionReady=false',
];

const SECRET_LOOKING_FRAGMENTS = [
  'BEGIN PRIVATE KEY',
  'BEGIN RSA PRIVATE KEY',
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

const errors = [];

function readRequired(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required Phase 12J-R file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function readJson(filePath) {
  const source = readRequired(filePath);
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
    if (!source.includes(fragment)) errors.push(`${filePath} must include: ${fragment}`);
  }
}

function scanForbiddenFragments(filePath, source) {
  for (const fragment of SECRET_LOOKING_FRAGMENTS) {
    if (source.includes(fragment))
      errors.push(`${filePath} contains forbidden fragment: ${fragment}`);
  }
}

const artifactSource = readRequired(ARTIFACT_PATH);
const reportSource = readRequired(REPORT_PATH);
const source = readRequired(SOURCE_PATH);
const testSource = readRequired(TEST_PATH);
const artifact = readJson(ARTIFACT_PATH);

if (artifact) {
  for (const [key, expected] of Object.entries(REQUIRED_VALUES)) {
    if (artifact[key] !== expected) errors.push(`${key} must be ${JSON.stringify(expected)}.`);
  }
}

requireFragments(REPORT_PATH, reportSource, REQUIRED_REPORT_FRAGMENTS);
requireFragments(SOURCE_PATH, source, [
  "DEFAULT_RUNTIME_CONFIG_MONGO_DB = 'veyviz_runtime_config'",
  'DEFAULT_RUNTIME_CONFIG_MONGO_URI',
  'env.RUNTIME_CONFIG_MONGO_URI_FILE',
  'env.RUNTIME_CONFIG_MONGO_URI',
  'env.RUNTIME_CONFIG_MONGO_DB',
  'DEFAULT_RUNTIME_CONFIG_MONGO_DB',
]);
requireFragments(TEST_PATH, testSource, [
  'DEFAULT_RUNTIME_CONFIG_MONGO_DB',
  'DEFAULT_RUNTIME_CONFIG_MONGO_URI',
  'defaults to runtime-config private DB URI',
  'defaults to runtime-config private DB when URI has no DB',
]);

scanForbiddenFragments(ARTIFACT_PATH, artifactSource);
scanForbiddenFragments(REPORT_PATH, reportSource);

if (errors.length) {
  console.error('Phase 12J-R runtime-config private DB source hardening failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log('Phase 12J-R runtime-config private DB source hardening passed.');

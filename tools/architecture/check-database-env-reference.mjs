#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { generateDatabaseEnvReference } from './generate-database-env-reference.mjs';

const EXAMPLE_PATH = 'docs/architecture/generated/service-database-env.example';
const MARKDOWN_PATH = 'docs/architecture/generated/service-database-env-reference.md';
const JSON_PATH = 'artifacts/architecture/latest/service-database-env-reference.json';

const REQUIRED_NORMALIZED_KEYS = [
  'VEYVIZ_DATABASE_ISOLATION_MODE',
  'ALLOW_SHARED_DEV_DATABASE',
  'ALERTS_DATABASE_ISOLATION_MODE',
  'ALERTS_DATABASE_CLUSTER_REF',
  'ALERTS_MONGO_DB',
  'ALERTS_MONGO_USER',
  'ANALYTICS_MONGO_URI_FILE',
  'TOPOLOGY_MONGO_URI_FILE',
  'OPERATIONS_LEDGER_MONGO_URI_FILE',
  'DEVICE_IDENTITY_DB_URL_FILE',
  'LEGAL_MONGO_URI_FILE',
  'POLICY_AUDIT_DB_URL_FILE',
];

const FORBIDDEN_GENERATED_PATTERNS = [
  /mongodb:\/\/mongo:27017\/veyviz/,
  /MONGO_DB=veyviz(?:\r?\n|$)/,
  /change-me/i,
  /__REPLACE_ME__/,
  /password=/i,
  /PASSWORD=/,
];

const REQUIRED_DOC_FRAGMENTS = [
  /reference-only/i,
  /not loaded into runtime/i,
  /tenant authorization/i,
  /logical-db-per-service/,
];

const RUNTIME_GUARDED_PATHS = [
  'services',
  'apps',
  'deploy',
  'docker-compose.vm.yml',
  '.env.vm.example',
];

const RUNTIME_REFERENCE_PATTERNS = [
  'service-database-env.example',
  'service-database-env-reference',
  'service-database-env-reference.json',
  'generate-database-env-reference',
  'check-database-env-reference',
  'validateServiceDatabaseConfigEnvironment',
  'service-database-config',
];

const ALLOWED_OPT_IN_RUNTIME_FILES = new Set([
  'services/reports/src/config/mongo.module.ts',
  'services/recordings/src/config/mongo.module.ts',
]);
const ALLOWED_OPT_IN_RUNTIME_PATTERNS = new Set(['validateServiceDatabaseConfigEnvironment']);

const errors = [];

function readExistingFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing generated file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function listFiles(path) {
  if (!existsSync(path)) {
    return [];
  }

  const stats = statSync(path);
  if (stats.isFile()) {
    return [path];
  }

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

    const childPath = join(path, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(childPath));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|json|ya?ml|env|txt|md)$/.test(entry.name)) {
      files.push(childPath);
    }
  }
  return files;
}

const { model, outputs } = generateDatabaseEnvReference();

for (const [filePath, expectedContents] of Object.entries(outputs)) {
  const actualContents = readExistingFile(filePath);
  if (actualContents && actualContents !== expectedContents) {
    errors.push(`Generated database env reference is stale: ${filePath}`);
  }
}

const example = readExistingFile(EXAMPLE_PATH);
const markdown = readExistingFile(MARKDOWN_PATH);
const json = readExistingFile(JSON_PATH);
const generatedOutput = [example, markdown, json].join('\n');

for (const requiredKey of model.requiredEnvKeys) {
  if (!example.includes(`${requiredKey}=`)) {
    errors.push(`Generated env example is missing required DB env key: ${requiredKey}`);
  }
}

for (const requiredKey of REQUIRED_NORMALIZED_KEYS) {
  if (!example.includes(`${requiredKey}=`) && !generatedOutput.includes(`"${requiredKey}"`)) {
    errors.push(`Generated DB env reference is missing normalized key: ${requiredKey}`);
  }
}

for (const pattern of FORBIDDEN_GENERATED_PATTERNS) {
  if (pattern.test(generatedOutput)) {
    errors.push(`Generated DB env reference contains forbidden value pattern: ${pattern}`);
  }
}

for (const pattern of REQUIRED_DOC_FRAGMENTS) {
  if (!pattern.test(markdown) || !pattern.test(example)) {
    errors.push(`Generated DB env docs must include required wording: ${pattern}`);
  }
}

try {
  const artifact = JSON.parse(json);
  if (artifact.runtimeWiringChanged !== false) {
    errors.push('Generated JSON artifact must set runtimeWiringChanged: false.');
  }
} catch (error) {
  errors.push(`Generated JSON artifact is invalid JSON: ${error.message}`);
}

for (const guardedPath of RUNTIME_GUARDED_PATHS) {
  for (const filePath of listFiles(guardedPath)) {
    const source = readFileSync(filePath, 'utf8');
    const normalizedFilePath = filePath.replace(/\\/g, '/');
    for (const pattern of RUNTIME_REFERENCE_PATTERNS) {
      if (source.includes(pattern)) {
        if (
          ALLOWED_OPT_IN_RUNTIME_FILES.has(normalizedFilePath) &&
          ALLOWED_OPT_IN_RUNTIME_PATTERNS.has(pattern)
        ) {
          continue;
        }

        errors.push(
          `Generated DB env reference must not be runtime-wired: ${filePath} contains ${pattern}`,
        );
      }
    }
  }
}

if (errors.length) {
  console.error('database env reference check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('database env reference check PASSED');
console.log(`- services: ${model.services.length}`);
console.log(`- required env keys: ${model.requiredEnvKeys.length}`);
console.log(`- generated files: ${model.generatedFiles.length}`);

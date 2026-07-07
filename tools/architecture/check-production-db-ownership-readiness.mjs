#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, sep } from 'node:path';

const schemaPath = 'libs/data-authority/src/service-database-config.ts';
const reportsMongoModule = 'services/reports/src/config/mongo.module.ts';
const recordingsMongoModule = 'services/recordings/src/config/mongo.module.ts';
const requiredDocs = [
  'docs/adr/ADR-observability-rollout.md',
  'docs/adr/ADR-database-ownership-roadmap.md',
  'docs/operations/production-observability-runbook.md',
  'docs/operations/production-observability-proof.md',
  'docs/operations/database-ownership-runbook.md',
  'docs/product-readiness/db-ownership-migration-production-proof.md',
];
const requiredProofArtifacts = [
  'artifacts/ops-proof/observability-source-proof.json',
  'artifacts/ops-proof/db-ownership-migration-source-proof.json',
  'artifacts/ops-proof/BLOCKED-runtime-observability-proof.json',
  'artifacts/ops-proof/BLOCKED-db-restore-proof.json',
];
const migrationPlanServices = ['LPR', 'Operations Ledger', 'notifications', 'report delivery'];
const errors = [];

function toPosixPath(filePath) {
  return normalize(filePath).split(sep).join('/');
}

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required file: ${filePath}`);
    return '';
  }
  return readFileSync(filePath, 'utf8');
}

function listFiles(path) {
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  if (stat.isFile()) return [path];
  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.next', 'coverage'].includes(entry.name)) {
      continue;
    }
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(child));
    } else if (/\.(ts|mjs|md|yml|yaml|json|env|example)$/.test(entry.name)) {
      files.push(child);
    }
  }
  return files;
}

function requireFragments(filePath, source, fragments) {
  for (const fragment of fragments) {
    if (!source.includes(fragment)) {
      errors.push(`${filePath} must include: ${fragment}`);
    }
  }
}

function inventorySharedMongoFallbacks() {
  const matches = [];
  for (const filePath of listFiles('services')) {
    const posix = toPosixPath(filePath);
    if (!posix.endsWith('mongo.module.ts') && !posix.endsWith('mongoose.module.ts')) {
      continue;
    }
    const source = readFileSync(filePath, 'utf8');
    if (
      source.includes('MONGO_URI') ||
      source.includes('MONGO_DB') ||
      source.includes('mongodb://mongo:27017/veyviz') ||
      source.includes("['mongodb://mongo:27017', 'veyviz']")
    ) {
      matches.push(posix);
    }
  }
  return matches.sort();
}

const schemaSource = readRequiredFile(schemaPath);
requireFragments(schemaPath, schemaSource, [
  'validateServiceDatabaseOwnershipEnvironment',
  'requireMountedSecretsInProduction',
  'logicalDatabaseName',
  'logicalUserName',
  'requireExactProductionValue',
  'findInlineSecretAlternative',
]);

requireFragments(reportsMongoModule, readRequiredFile(reportsMongoModule), [
  'REPORTS_DATABASE_CONFIG_OPT_IN',
  'validateServiceDatabaseConfigEnvironment',
]);
requireFragments(recordingsMongoModule, readRequiredFile(recordingsMongoModule), [
  'RECORDINGS_DATABASE_CONFIG_OPT_IN',
  'validateServiceDatabaseConfigEnvironment',
]);

const fallbackInventory = inventorySharedMongoFallbacks();
if (!fallbackInventory.includes('services/reports/src/config/mongo.module.ts')) {
  errors.push('Shared Mongo fallback inventory must include reports Mongo module.');
}
if (!fallbackInventory.includes('services/recordings/src/config/mongo.module.ts')) {
  errors.push('Shared Mongo fallback inventory must include recordings Mongo module.');
}

for (const docPath of requiredDocs) {
  const source = readRequiredFile(docPath);
  requireFragments(docPath, source, [
    'No live migration',
    'No collector deployment',
    'No Helm or Terraform mutation',
  ]);
}

for (const artifactPath of requiredProofArtifacts) {
  const source = readRequiredFile(artifactPath);
  if (!source) continue;
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    errors.push(`${artifactPath} must be parseable JSON: ${error.message}`);
    continue;
  }
  if (parsed.productionMutation !== false) {
    errors.push(`${artifactPath} must set productionMutation=false.`);
  }
  const serialized = JSON.stringify(parsed);
  for (const fragment of ['source', 'No live migration', 'No Helm or Terraform mutation']) {
    if (!serialized.includes(fragment)) {
      errors.push(`${artifactPath} must include: ${fragment}`);
    }
  }
}

const dbRoadmap = readRequiredFile('docs/adr/ADR-database-ownership-roadmap.md');
for (const service of migrationPlanServices) {
  if (!dbRoadmap.includes(service)) {
    errors.push(`Database ownership roadmap must include migration plan for ${service}.`);
  }
}

const dbRunbook = readRequiredFile('docs/operations/database-ownership-runbook.md');
requireFragments('docs/operations/database-ownership-runbook.md', dbRunbook, [
  'Restore ownership',
  'reports',
  'recordings',
  'shared Mongo fallback inventory',
]);

if (errors.length) {
  console.error('production DB ownership readiness check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('production DB ownership readiness check PASSED');
console.log(`- shared Mongo fallback inventory: ${fallbackInventory.join(', ') || 'none'}`);

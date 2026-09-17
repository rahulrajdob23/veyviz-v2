#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const schemaPath = 'libs/data-authority/src/service-database-config.ts';
const indexPath = 'libs/data-authority/src/index.ts';

const requiredServices = [
  'alerts',
  'analytics',
  'lpr',
  'operations-ledger',
  'topology',
  'device-identity',
  'runtime-config',
  'watchlist',
  'recordings',
  'reports',
  'forensics',
  'legal',
  'policy-audit',
];

const requiredEnvKeys = [
  'ALERTS_DATABASE_ISOLATION_MODE',
  'ALERTS_DATABASE_CLUSTER_REF',
  'ALERTS_MONGO_URI_FILE',
  'ALERTS_MONGO_DB',
  'ALERTS_MONGO_USER',
  'ALERTS_MONGO_PASSWORD_FILE',
  'ANALYTICS_DATABASE_ISOLATION_MODE',
  'ANALYTICS_DATABASE_CLUSTER_REF',
  'ANALYTICS_MONGO_URI_FILE',
  'ANALYTICS_MONGO_DB',
  'ANALYTICS_MONGO_USER',
  'ANALYTICS_MONGO_PASSWORD_FILE',
  'LPR_DATABASE_ISOLATION_MODE',
  'LPR_DATABASE_CLUSTER_REF',
  'LPR_MONGO_URI_FILE',
  'LPR_MONGO_DB',
  'LPR_MONGO_USER',
  'LPR_MONGO_PASSWORD_FILE',
  'OPERATIONS_LEDGER_DATABASE_ISOLATION_MODE',
  'OPERATIONS_LEDGER_DATABASE_CLUSTER_REF',
  'OPERATIONS_LEDGER_MONGO_URI_FILE',
  'OPERATIONS_LEDGER_MONGO_DB',
  'OPERATIONS_LEDGER_MONGO_USER',
  'OPERATIONS_LEDGER_MONGO_PASSWORD_FILE',
  'TOPOLOGY_DATABASE_ISOLATION_MODE',
  'TOPOLOGY_DATABASE_CLUSTER_REF',
  'TOPOLOGY_MONGO_URI_FILE',
  'TOPOLOGY_MONGO_DB',
  'TOPOLOGY_MONGO_USER',
  'TOPOLOGY_MONGO_PASSWORD_FILE',
  'DEVICE_IDENTITY_DATABASE_ISOLATION_MODE',
  'DEVICE_IDENTITY_DATABASE_CLUSTER_REF',
  'DEVICE_IDENTITY_DB_URL_FILE',
  'DEVICE_IDENTITY_DB_NAME',
  'DEVICE_IDENTITY_DB_USER',
  'DEVICE_IDENTITY_DB_PASSWORD_FILE',
  'RUNTIME_CONFIG_DATABASE_ISOLATION_MODE',
  'RUNTIME_CONFIG_DATABASE_CLUSTER_REF',
  'RUNTIME_CONFIG_MONGO_URI_FILE',
  'RUNTIME_CONFIG_MONGO_DB',
  'RUNTIME_CONFIG_MONGO_USER',
  'RUNTIME_CONFIG_MONGO_PASSWORD_FILE',
  'WATCHLIST_DATABASE_ISOLATION_MODE',
  'WATCHLIST_DATABASE_CLUSTER_REF',
  'WATCHLIST_MONGO_URI_FILE',
  'WATCHLIST_MONGO_DB',
  'WATCHLIST_MONGO_USER',
  'WATCHLIST_MONGO_PASSWORD_FILE',
  'RECORDINGS_DATABASE_ISOLATION_MODE',
  'RECORDINGS_DATABASE_CLUSTER_REF',
  'RECORDINGS_MONGO_URI_FILE',
  'RECORDINGS_MONGO_DB',
  'RECORDINGS_MONGO_USER',
  'RECORDINGS_MONGO_PASSWORD_FILE',
  'REPORTS_DATABASE_ISOLATION_MODE',
  'REPORTS_DATABASE_CLUSTER_REF',
  'REPORTS_MONGO_URI_FILE',
  'REPORTS_MONGO_DB',
  'REPORTS_MONGO_USER',
  'REPORTS_MONGO_PASSWORD_FILE',
  'FORENSICS_DATABASE_ISOLATION_MODE',
  'FORENSICS_DATABASE_CLUSTER_REF',
  'FORENSICS_DB_URL_FILE',
  'FORENSICS_DB_NAME',
  'FORENSICS_DB_USER',
  'FORENSICS_DB_PASSWORD_FILE',
  'LEGAL_DATABASE_ISOLATION_MODE',
  'LEGAL_DATABASE_CLUSTER_REF',
  'LEGAL_MONGO_URI_FILE',
  'LEGAL_MONGO_DB',
  'LEGAL_MONGO_USER',
  'LEGAL_MONGO_PASSWORD_FILE',
  'POLICY_AUDIT_DATABASE_ISOLATION_MODE',
  'POLICY_AUDIT_DATABASE_CLUSTER_REF',
  'POLICY_AUDIT_DB_URL_FILE',
  'POLICY_AUDIT_DB_NAME',
  'POLICY_AUDIT_DB_USER',
  'POLICY_AUDIT_DB_PASSWORD_FILE',
];

const requiredSchemaFragments = [
  'GLOBAL_DATABASE_ISOLATION_MODE_ENV',
  'ALLOW_SHARED_DEV_DATABASE_ENV',
  '_DATABASE_ISOLATION_MODE',
  '_DATABASE_CLUSTER_REF',
  '_MONGO_URI',
  '_MONGO_URI_FILE',
  '_MONGO_DB',
  '_MONGO_USER',
  '_MONGO_PASSWORD',
  '_MONGO_PASSWORD_FILE',
  '_MONGO_TLS_MODE',
  '_DB_URL',
  '_DB_URL_FILE',
  '_DB_NAME',
  '_DB_USER',
  '_DB_PASSWORD',
  '_DB_PASSWORD_FILE',
  '_DB_SSLMODE',
  'effectiveIsolation',
  'hasConnectionAlternative',
  'connection-uri-file',
  'connection-uri',
  'connection-url-file',
  'connection-url',
  'requestedIsolation ?? globalIsolation ?? schema.defaultIsolationMode',
  'shared-dev-database is not allowed in production',
  'requested shared-dev-database without ALLOW_SHARED_DEV_DATABASE=true',
];

const forbiddenActiveRequiredNameFragments = [
  'LEGAL_DB_URL_FILE',
  'LEGAL_DB_NAME',
  'LEGAL_DB_USER',
  'LEGAL_DB_PASSWORD_FILE',
  "_DATABASE_ISOLATION'",
  '_DATABASE_ISOLATION`',
  '"_DATABASE_ISOLATION"',
  "_DB_CLUSTER_REF'",
  '_DB_CLUSTER_REF`',
  '"_DB_CLUSTER_REF"',
  "_MONGO_DATABASE'",
  '_MONGO_DATABASE`',
  '"_MONGO_DATABASE"',
  "_MONGO_USERNAME'",
  '_MONGO_USERNAME`',
  '"_MONGO_USERNAME"',
];

const guardedRuntimePaths = [
  'services',
  'apps',
  'deploy',
  'docker-compose.vm.yml',
  '.env.vm.example',
];

const forbiddenRuntimePatterns = [
  'service-database-config',
  'SERVICE_DATABASE_CONFIG_SCHEMAS',
  'requireServiceDatabaseConfigSchema',
  'validateServiceDatabaseConfigEnvironment',
  'SERVICE_DATABASE_CONFIG_RUNTIME_GUARDRAIL',
];

const allowedOptInRuntimeFiles = new Set([
  'services/reports/src/config/mongo.module.ts',
  'services/recordings/src/config/mongo.module.ts',
]);
const allowedOptInRuntimePatterns = new Set([
  'requireServiceDatabaseConfigSchema',
  'validateServiceDatabaseConfigEnvironment',
]);

const forbiddenSchemaPatterns = [
  /process\.env/,
  /from\s+['"]node:fs['"]/,
  /from\s+['"]fs['"]/,
  /@nestjs/,
  /mongoose/,
  /from\s+['"]pg['"]/,
  /dotenv/,
];

const errors = [];

function readRequiredFile(filePath) {
  if (!existsSync(filePath)) {
    errors.push(`Missing required file: ${filePath}`);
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
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|json|ya?ml|env|txt)$/.test(entry.name)) {
      files.push(childPath);
    }
  }
  return files;
}

const schemaSource = readRequiredFile(schemaPath);
const indexSource = readRequiredFile(indexPath);

if (!/legal:\s*mongoEnv\('LEGAL'\)/.test(schemaSource)) {
  errors.push('Legal reference schema must match the active Mongo owner.');
}

if (!schemaSource.includes('SERVICE_DATABASE_CONFIG_SCHEMAS')) {
  errors.push('Schema module must export SERVICE_DATABASE_CONFIG_SCHEMAS.');
}

if (!schemaSource.includes('ServiceDatabaseConfigSchema')) {
  errors.push('Schema module must export ServiceDatabaseConfigSchema.');
}

if (!schemaSource.includes('requireServiceDatabaseConfigSchema')) {
  errors.push('Schema module must export requireServiceDatabaseConfigSchema.');
}

if (!schemaSource.includes('validateServiceDatabaseConfigEnvironment')) {
  errors.push('Schema module must include startup validation helper scaffolding.');
}

if (!schemaSource.includes('schema-only-not-runtime-wired')) {
  errors.push('Schema module must explicitly mark Phase 3B as schema-only, not runtime wired.');
}

if (!schemaSource.includes('tenantId')) {
  errors.push('Schema module must preserve tenantId requirements.');
}

if (!/service[- ]client/i.test(schemaSource)) {
  errors.push('Schema module must preserve service-client tenant binding requirements.');
}

if (!indexSource.includes("export * from './service-database-config'")) {
  errors.push('data-authority index must export service-database-config.');
}

for (const service of requiredServices) {
  if (!schemaSource.includes(`'${service}'`) && !schemaSource.includes(`"${service}"`)) {
    errors.push(`Missing service database config schema for ${service}.`);
  }
}

for (const envKey of requiredEnvKeys) {
  if (!schemaSource.includes(envKey)) {
    errors.push(`Missing service database config env key: ${envKey}`);
  }
}

for (const fragment of requiredSchemaFragments) {
  if (!schemaSource.includes(fragment)) {
    errors.push(`Missing normalized service database config fragment: ${fragment}`);
  }
}

for (const fragment of forbiddenActiveRequiredNameFragments) {
  if (schemaSource.includes(fragment)) {
    errors.push(`Schema module still uses old active env name fragment: ${fragment}`);
  }
}

for (const pattern of forbiddenSchemaPatterns) {
  if (pattern.test(schemaSource)) {
    errors.push(`Schema module must remain pure TypeScript; forbidden pattern found: ${pattern}`);
  }
}

for (const guardedPath of guardedRuntimePaths) {
  for (const filePath of listFiles(guardedPath)) {
    const source = readFileSync(filePath, 'utf8');
    const normalizedFilePath = filePath.replace(/\\/g, '/');
    for (const pattern of forbiddenRuntimePatterns) {
      if (source.includes(pattern)) {
        if (
          allowedOptInRuntimeFiles.has(normalizedFilePath) &&
          allowedOptInRuntimePatterns.has(pattern)
        ) {
          continue;
        }

        errors.push(
          `Database config schema runtime usage is only allowed in reports/recordings Mongo modules: ${filePath} contains ${pattern}`,
        );
      }
    }
  }
}

if (errors.length) {
  console.error('database config schema check FAILED');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('database config schema check PASSED');
console.log(`- required services: ${requiredServices.length}`);
console.log(`- required env keys: ${requiredEnvKeys.length}`);
console.log(`- guarded runtime surfaces: ${guardedRuntimePaths.length}`);

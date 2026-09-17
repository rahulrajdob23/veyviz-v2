import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const checkerPath = 'tools/architecture/check-database-config-schema.mjs';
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

const requiredMongoEnvKeys = [
  'ALERTS_DATABASE_ISOLATION_MODE',
  'ALERTS_DATABASE_CLUSTER_REF',
  'ALERTS_MONGO_URI_FILE',
  'ALERTS_MONGO_DB',
  'ALERTS_MONGO_USER',
  'ALERTS_MONGO_PASSWORD_FILE',
  'ANALYTICS_DATABASE_ISOLATION_MODE',
  'ANALYTICS_MONGO_URI_FILE',
  'LPR_MONGO_URI_FILE',
  'OPERATIONS_LEDGER_DATABASE_ISOLATION_MODE',
  'OPERATIONS_LEDGER_MONGO_URI_FILE',
  'TOPOLOGY_DATABASE_ISOLATION_MODE',
  'TOPOLOGY_MONGO_URI_FILE',
  'RUNTIME_CONFIG_MONGO_URI_FILE',
  'WATCHLIST_MONGO_URI_FILE',
  'RECORDINGS_MONGO_URI_FILE',
  'REPORTS_MONGO_URI_FILE',
  'LEGAL_DATABASE_ISOLATION_MODE',
  'LEGAL_MONGO_URI_FILE',
  'LEGAL_MONGO_DB',
];

const requiredPostgresEnvKeys = [
  'DEVICE_IDENTITY_DATABASE_ISOLATION_MODE',
  'DEVICE_IDENTITY_DB_URL_FILE',
  'FORENSICS_DB_PASSWORD_FILE',
  'POLICY_AUDIT_DATABASE_ISOLATION_MODE',
  'POLICY_AUDIT_DB_URL_FILE',
];

const forbiddenActiveEnvNames = [
  'ALERTS_DATABASE_ISOLATION',
  'ALERTS_DB_CLUSTER_REF',
  'ALERTS_MONGO_DATABASE',
  'ALERTS_MONGO_USERNAME',
];

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

test('database config schema checker covers every authority and safety guardrail', () => {
  const checkerSource = readRequiredSource(checkerPath);

  assert.match(checkerSource, /service-database-config\.ts/);
  assert.match(checkerSource, /SERVICE_DATABASE_CONFIG_SCHEMAS/);
  assert.match(checkerSource, /database config schema check FAILED/);

  for (const service of requiredServices) {
    assert.match(
      checkerSource,
      new RegExp(`['"]${service}['"]`),
      `checker must mention service ${service}`,
    );
  }

  for (const guardedPath of [
    'services',
    'apps',
    'deploy',
    'docker-compose.vm.yml',
    '.env.vm.example',
  ]) {
    assert.match(
      checkerSource,
      new RegExp(guardedPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `checker must guard ${guardedPath}`,
    );
  }
});

test('service database config schema exports service-specific environment contracts', () => {
  const schemaSource = readRequiredSource(schemaPath);
  const indexSource = readRequiredSource(indexPath);

  assert.match(schemaSource, /GLOBAL_DATABASE_ISOLATION_MODE_ENV/);
  assert.match(schemaSource, /ALLOW_SHARED_DEV_DATABASE_ENV/);
  assert.match(schemaSource, /VEYVIZ_DATABASE_ISOLATION_MODE/);
  assert.match(schemaSource, /ALLOW_SHARED_DEV_DATABASE/);
  assert.match(schemaSource, /export\s+type\s+ServiceDatabaseConfigSchema/);
  assert.match(schemaSource, /export\s+const\s+SERVICE_DATABASE_CONFIG_SCHEMAS/);
  assert.match(schemaSource, /export\s+function\s+requireServiceDatabaseConfigSchema/);
  assert.match(schemaSource, /tenantId/);
  assert.match(schemaSource, /service-client|service client/i);
  assert.match(indexSource, /service-database-config/);

  for (const service of requiredServices) {
    assert.match(
      schemaSource,
      new RegExp(`['"]${service}['"]`),
      `schema must mention service ${service}`,
    );
  }

  for (const envKey of [...requiredMongoEnvKeys, ...requiredPostgresEnvKeys]) {
    assert.match(schemaSource, new RegExp(envKey), `schema must mention ${envKey}`);
  }

  assert.doesNotMatch(schemaSource, /process\.env/);
});

test('service database config schema uses normalized active env names only', () => {
  const schemaSource = readRequiredSource(schemaPath);
  const requiredKeysMatch = schemaSource.match(
    /export const SERVICE_DATABASE_CONFIG_REQUIRED_ENV_KEYS = \[([\s\S]*?)\] as const;/,
  );
  assert.ok(requiredKeysMatch, 'schema must export SERVICE_DATABASE_CONFIG_REQUIRED_ENV_KEYS');
  const requiredKeysBlock = requiredKeysMatch[1];

  assert.match(requiredKeysBlock, /ALERTS_DATABASE_ISOLATION_MODE/);
  assert.match(requiredKeysBlock, /ALERTS_DATABASE_CLUSTER_REF/);
  assert.match(requiredKeysBlock, /ALERTS_MONGO_DB/);
  assert.match(requiredKeysBlock, /ALERTS_MONGO_USER/);

  for (const forbiddenName of forbiddenActiveEnvNames) {
    assert.doesNotMatch(
      requiredKeysBlock,
      new RegExp(`['"]${forbiddenName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`),
      `required keys must not use old active name ${forbiddenName}`,
    );
  }
});

test('Legal scaffold uses Mongo keys without claiming the separate reference credentials are active', () => {
  const source = readRequiredSource(schemaPath);
  assert.match(source, /legal:\s*mongoEnv\('LEGAL'\)/);
  assert.doesNotMatch(source, /LEGAL_DB_(?:URL_FILE|NAME|USER|PASSWORD_FILE)/);
  assert.match(source, /illustrative separate user\/password\/cluster keys/);
  assert.match(source, /startupValidationStage: 'schema-only-not-runtime-wired'/);
  const checker = readRequiredSource(checkerPath);
  assert.match(checker, /Legal reference schema must match the active Mongo owner/);
  assert.match(checker, /LEGAL_DB_URL_FILE/);
});

test('shared-dev validation contract is explicit and production-safe', () => {
  const schemaSource = readRequiredSource(schemaPath);

  assert.match(schemaSource, /_DATABASE_ISOLATION_MODE/);
  assert.match(
    schemaSource,
    /const globalIsolation = env\[GLOBAL_DATABASE_ISOLATION_MODE_ENV\]\?\.trim\(\)/,
  );
  assert.match(schemaSource, /const effectiveIsolation =/);
  assert.match(
    schemaSource,
    /requestedIsolation \?\? globalIsolation \?\? schema\.defaultIsolationMode/,
  );
  assert.match(schemaSource, /effectiveIsolation === DEVELOPMENT_DATABASE_ISOLATION/);
  assert.match(schemaSource, /envKey:\s*GLOBAL_DATABASE_ISOLATION_MODE_ENV/);
  assert.match(schemaSource, /shared-dev-database is not allowed in production/);
  assert.match(
    schemaSource,
    /requested shared-dev-database without ALLOW_SHARED_DEV_DATABASE=true/,
  );
  assert.match(schemaSource, /allowSharedDevelopmentDatabase/);
  assert.match(schemaSource, /runtimeEnvironment === 'production'/);
});

test('connection file and inline connection values are validation alternatives', () => {
  const schemaSource = readRequiredSource(schemaPath);

  assert.match(schemaSource, /function hasConnectionAlternative/);
  assert.match(schemaSource, /connection-uri-file/);
  assert.match(schemaSource, /connection-uri/);
  assert.match(schemaSource, /connection-url-file/);
  assert.match(schemaSource, /connection-url/);
  assert.match(schemaSource, /schema\.optionalEnv\.some/);
  assert.match(schemaSource, /hasConnectionAlternative\(schema, envKey, env\)/);
});

test('checker enforces normalized names and runtime usage stays reports-and-recordings-only', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const expectedFragment of [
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
  ]) {
    assert.match(
      checkerSource,
      new RegExp(expectedFragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `checker must require ${expectedFragment}`,
    );
  }

  for (const oldNamePattern of [
    "_DATABASE_ISOLATION'",
    "_DB_CLUSTER_REF'",
    "_MONGO_DATABASE'",
    "_MONGO_USERNAME'",
  ]) {
    assert.match(
      checkerSource,
      new RegExp(oldNamePattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `checker must reject old active name pattern ${oldNamePattern}`,
    );
  }

  for (const guardedPath of [
    'services',
    'apps',
    'deploy',
    'docker-compose.vm.yml',
    '.env.vm.example',
  ]) {
    assert.match(
      checkerSource,
      new RegExp(guardedPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `checker must keep runtime unwired for ${guardedPath}`,
    );
  }

  assert.match(checkerSource, /allowedOptInRuntimeFiles/);
  assert.match(checkerSource, /services\/reports\/src\/config\/mongo\.module\.ts/);
  assert.match(checkerSource, /services\/recordings\/src\/config\/mongo\.module\.ts/);
  assert.match(checkerSource, /allowedOptInRuntimePatterns/);
  assert.match(checkerSource, /requireServiceDatabaseConfigSchema/);
  assert.match(checkerSource, /validateServiceDatabaseConfigEnvironment/);
  assert.match(
    checkerSource,
    /Database config schema runtime usage is only allowed in reports\/recordings Mongo modules/,
  );
});

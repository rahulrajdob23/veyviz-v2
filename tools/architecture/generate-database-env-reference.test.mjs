import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { generateDatabaseEnvReference } from './generate-database-env-reference.mjs';

const generatorPath = 'tools/architecture/generate-database-env-reference.mjs';
const checkerPath = 'tools/architecture/check-database-env-reference.mjs';
const examplePath = 'docs/architecture/generated/service-database-env.example';
const markdownPath = 'docs/architecture/generated/service-database-env-reference.md';
const jsonPath = 'artifacts/architecture/latest/service-database-env-reference.json';

function readRequiredFile(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

test('Phase 3C database env reference files exist', () => {
  for (const filePath of [generatorPath, checkerPath, examplePath, markdownPath, jsonPath]) {
    assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  }
});

test('generated example contains normalized global and service database keys', () => {
  const example = readRequiredFile(examplePath);

  for (const expectedKey of [
    'VEYVIZ_DATABASE_ISOLATION_MODE=logical-db-per-service',
    'ALLOW_SHARED_DEV_DATABASE=false',
    'ALERTS_DATABASE_ISOLATION_MODE=logical-db-per-service',
    'ALERTS_DATABASE_CLUSTER_REF=shared-managed-mongodb',
    'ALERTS_MONGO_DB="veyviz_alerts"',
    'ALERTS_MONGO_USER=veyviz_alerts_app',
    'ANALYTICS_MONGO_URI_FILE=/var/run/secrets/veyviz/db/analytics-mongo-uri',
    'TOPOLOGY_MONGO_URI_FILE=/var/run/secrets/veyviz/db/topology-mongo-uri',
    'REPORTS_MONGO_DB="veyviz_reports"',
    'FORENSICS_DB_NAME=forensics',
    'OPERATIONS_LEDGER_MONGO_URI_FILE=/var/run/secrets/veyviz/db/operations-ledger-mongo-uri',
    'DEVICE_IDENTITY_DB_URL_FILE=/var/run/secrets/veyviz/db/device-identity-db-url',
    'LEGAL_MONGO_URI_FILE=/var/run/secrets/veyviz/db/legal-mongo-uri',
    'LEGAL_MONGO_DB="veyviz_legal"',
    'POLICY_AUDIT_DB_URL_FILE=/var/run/secrets/veyviz/db/policy-audit-db-url',
  ]) {
    assert.match(
      example,
      new RegExp(expectedKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      `generated example must contain ${expectedKey}`,
    );
  }
});

test('generated outputs do not contain live DB values or plaintext secret placeholders', () => {
  const generatedOutput = [
    readRequiredFile(examplePath),
    readRequiredFile(markdownPath),
    readRequiredFile(jsonPath),
  ].join('\n');

  assert.doesNotMatch(generatedOutput, /mongodb:\/\/mongo:27017\/veyviz/);
  assert.doesNotMatch(generatedOutput, /MONGO_DB=veyviz(?:\r?\n|$)/);
  assert.doesNotMatch(generatedOutput, /change-me/i);
  assert.doesNotMatch(generatedOutput, /__REPLACE_ME__/);
  assert.doesNotMatch(generatedOutput, /password=/i);
  assert.doesNotMatch(generatedOutput, /PASSWORD=/);
});

test('generated markdown states the runtime and tenant-authorization boundary', () => {
  const markdown = readRequiredFile(markdownPath);

  assert.match(markdown, /reference-only/i);
  assert.match(markdown, /not loaded into runtime/i);
  assert.match(markdown, /tenant authorization/i);
  assert.match(markdown, /logical-db-per-service/);
});

test('generated JSON artifact records no runtime wiring change', () => {
  const artifact = JSON.parse(readRequiredFile(jsonPath));

  assert.equal(artifact.runtimeWiringChanged, false);
  assert.ok(Array.isArray(artifact.globalKeys), 'globalKeys must be an array');
  assert.ok(Array.isArray(artifact.services), 'services must be an array');
  assert.ok(Array.isArray(artifact.requiredEnvKeys), 'requiredEnvKeys must be an array');
  assert.ok(Array.isArray(artifact.generatedFiles), 'generatedFiles must be an array');
});

test('Legal generated inventory is Mongo with canonical reference keys and labelled assumptions', () => {
  const { model, outputs } = generateDatabaseEnvReference();
  const legal = model.services.find((entry) => entry.serviceId === 'legal');
  assert.equal(legal.provider, 'mongodb');
  assert.equal(legal.logicalDatabaseName, 'veyviz_legal');
  assert.deepEqual(legal.catalogSecretRefs, ['LEGAL_MONGO_URI_FILE']);
  assert.ok(legal.env.some((entry) => entry.key === 'LEGAL_MONGO_URI_FILE'));
  assert.ok(
    legal.env.some((entry) => entry.key === 'LEGAL_MONGO_DB' && entry.value === 'veyviz_legal'),
  );
  assert.doesNotMatch(JSON.stringify(legal), /LEGAL_DB_(?:URL_FILE|NAME|USER|PASSWORD_FILE)/);
  assert.equal(model.runtimeWiringChanged, false);
  assert.match(model.referenceAssumptions, /not observed roles, clusters or mounts/);
  assert.match(model.referenceAssumptions, /not current startup requirements/);
  for (const [path, contents] of Object.entries(outputs)) {
    assert.equal(
      readRequiredFile(path),
      contents,
      'generated file must match canonical model: ' + path,
    );
  }
  const checker = readRequiredFile(checkerPath);
  assert.match(checker, /LEGAL_MONGO_URI_FILE/);
  assert.doesNotMatch(checker, /'LEGAL_DB_URL_FILE'/);
});

test('generator and checker stay source-only and do not import runtime service modules', () => {
  const source = [readRequiredFile(generatorPath), readRequiredFile(checkerPath)].join('\n');

  assert.doesNotMatch(source, /from\s+['"]services\//);
  assert.doesNotMatch(source, /from\s+['"]apps\//);
  assert.doesNotMatch(source, /from\s+['"]services\/.*mongo\.module/);
  assert.doesNotMatch(source, /@nestjs/);
  assert.doesNotMatch(source, /mongoose/);
});

test('checker allows generated-reference validation helper only in reports opt-in module', () => {
  const checkerSource = readRequiredFile(checkerPath);
  const allowedSetMatch = checkerSource.match(
    /const ALLOWED_OPT_IN_RUNTIME_PATTERNS = new Set\(\[([\s\S]*?)\]\);/,
  );

  assert.match(checkerSource, /ALLOWED_OPT_IN_RUNTIME_FILES/);
  assert.match(checkerSource, /services\/reports\/src\/config\/mongo\.module\.ts/);
  assert.match(checkerSource, /services\/recordings\/src\/config\/mongo\.module\.ts/);
  assert.match(checkerSource, /ALLOWED_OPT_IN_RUNTIME_PATTERNS/);
  assert.match(checkerSource, /validateServiceDatabaseConfigEnvironment/);
  assert.ok(allowedSetMatch, 'checker must declare opt-in allowlist set');
  assert.match(allowedSetMatch[1], /validateServiceDatabaseConfigEnvironment/);
  assert.doesNotMatch(allowedSetMatch[1], /service-database-env\.example/);
  assert.doesNotMatch(allowedSetMatch[1], /service-database-env-reference/);
  assert.doesNotMatch(allowedSetMatch[1], /service-database-config/);
});

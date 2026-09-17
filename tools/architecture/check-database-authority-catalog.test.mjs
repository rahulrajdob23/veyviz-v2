import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { checkDatabaseAuthorityCatalog } from './check-database-authority-catalog.mjs';
import { extractServiceAuthorities } from './generate-database-env-reference.mjs';

const checkerPath = 'tools/architecture/check-database-authority-catalog.mjs';
const catalogPath = 'libs/data-authority/src/database-authority.ts';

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

const requiredModes = [
  'shared-dev-database',
  'logical-db-per-service',
  'dedicated-domain-cluster',
  'dedicated-service-cluster',
];

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

test('database authority checker covers every required service and isolation mode', () => {
  const checkerSource = readRequiredSource(checkerPath);

  for (const service of requiredServices) {
    assert.match(
      checkerSource,
      new RegExp(`['"]${service}['"]`),
      `checker must mention service ${service}`,
    );
  }

  for (const mode of requiredModes) {
    assert.match(
      checkerSource,
      new RegExp(`['"]${mode}['"]`),
      `checker must mention isolation mode ${mode}`,
    );
  }
});

test('database authority catalog exports required metadata and isolation modes', () => {
  const catalogSource = readRequiredSource(catalogPath);

  assert.match(catalogSource, /export\s+const\s+SERVICE_DATABASE_AUTHORITIES/);
  assert.match(catalogSource, /export\s+const\s+PRODUCTION_DEFAULT_DATABASE_ISOLATION/);

  for (const mode of requiredModes) {
    assert.match(
      catalogSource,
      new RegExp(`['"]${mode}['"]`),
      `catalog must mention isolation mode ${mode}`,
    );
  }
});

function legalOwnerSources() {
  return {
    legalStartup: readRequiredSource('services/legal/src/config/mongo.module.ts'),
    legalModule: readRequiredSource('services/legal/src/legal.module.ts'),
    mongoResolver: readRequiredSource('libs/shared/src/config/service-mongo.ts'),
  };
}

function changeLegal(source, change) {
  let changed = false;
  const result = source.replace(
    /(^  \{\r?\n    serviceId: 'legal',)([\s\S]*?)(^  \},)/m,
    (_, start, body, end) => {
      changed = true;
      return start + change(body) + end;
    },
  );
  assert.ok(changed, 'fixture must target only the Legal entry');
  return result;
}

test('Legal catalog agrees with the active standalone Mongo source and only its URI-file reference', () => {
  const source = readRequiredSource(catalogPath);
  assert.deepEqual(checkDatabaseAuthorityCatalog(source, legalOwnerSources()), []);
  const legal = extractServiceAuthorities(source).find((entry) => entry.serviceId === 'legal');
  assert.equal(legal.provider, 'mongodb');
  assert.equal(legal.logicalDatabaseName, 'veyviz_legal');
  assert.deepEqual(legal.catalogSecretRefs, ['LEGAL_MONGO_URI_FILE']);
});

test('Legal provider validation cannot borrow a later service provider or accept a missing field', () => {
  const source = readRequiredSource(catalogPath);
  const changed = changeLegal(source, (body) =>
    body.replace("provider: 'mongodb'", "provider: 'postgresql'"),
  );
  assert.ok(
    checkDatabaseAuthorityCatalog(changed, legalOwnerSources()).some((error) =>
      error.includes('legal must use mongodb'),
    ),
  );
  const missing = changeLegal(source, (body) => body.replace("    provider: 'mongodb',", ''));
  assert.ok(
    checkDatabaseAuthorityCatalog(missing, legalOwnerSources()).some((error) =>
      error.includes('Missing provider for database authority: legal'),
    ),
  );
});

test('Legal source/catalog database and active credential reference drift fail without runtime access', () => {
  const source = readRequiredSource(catalogPath);
  for (const changed of [
    changeLegal(source, (body) =>
      body.replace("logicalDatabaseName: 'veyviz_legal'", "logicalDatabaseName: 'wrong_owner'"),
    ),
    changeLegal(source, (body) => body.replace("'LEGAL_MONGO_URI_FILE'", "'LEGAL_DB_URL_FILE'")),
  ]) {
    assert.ok(checkDatabaseAuthorityCatalog(changed, legalOwnerSources()).length > 0);
  }
  const owner = legalOwnerSources();
  assert.ok(
    checkDatabaseAuthorityCatalog(source, {
      ...owner,
      legalStartup: owner.legalStartup.replace(
        "defaultDatabase: 'veyviz_legal'",
        "defaultDatabase: 'wrong_owner'",
      ),
    }).some((error) => error.includes('Legal catalog database must match')),
  );
  assert.ok(
    checkDatabaseAuthorityCatalog(source, { ...owner, legalModule: '' }).some((error) =>
      error.includes('active LEGAL Mongo owner'),
    ),
  );
});

test('Legal metadata repair preserves the separate Analytics reference name and existing startup binding', () => {
  const analytics = extractServiceAuthorities(readRequiredSource(catalogPath)).find(
    (entry) => entry.serviceId === 'analytics',
  );
  assert.equal(analytics.logicalDatabaseName, 'veyviz_analytics');
  const startup = readRequiredSource('services/analytics/src/config/mongo.module.ts');
  assert.match(startup, /defaultDatabase:\s*'veyviz_prod_analytics'/);
  // Reference metadata is not a migration instruction for the existing, differently named binding.
});

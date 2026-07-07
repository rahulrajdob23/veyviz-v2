import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const reportsMongoModulePath = 'services/reports/src/config/mongo.module.ts';
const servicesPath = 'services';

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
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
    } else if (entry.name === 'mongo.module.ts') {
      files.push(childPath);
    }
  }

  return files;
}

test('reports Mongo module exposes explicit opt-in resolver entrypoint', () => {
  const source = readRequiredSource(reportsMongoModulePath);

  assert.match(source, /from\s+['"]@veyviz\/data-authority['"]/);
  assert.match(source, /requireServiceDatabaseConfigSchema/);
  assert.match(source, /validateServiceDatabaseConfigEnvironment/);
  assert.match(source, /export function resolveReportsMongoConnectionOptions/);
  assert.match(source, /REPORTS_DATABASE_CONFIG_OPT_IN_ENV/);
  assert.match(
    source,
    /if\s*\(\s*!isTruthyEnvFlag\(env\[REPORTS_DATABASE_CONFIG_OPT_IN_ENV\]\)\s*\)\s*{\s*return resolveLegacyReportsMongoConnectionOptions\(configService, env, readFile\);/s,
  );
  assert.match(
    source,
    /return resolveOptInReportsMongoConnectionOptions\(configService, env, readFile\);/,
  );
});

test('reports legacy branch keeps existing global Mongo fallback contract', () => {
  const source = readRequiredSource(reportsMongoModulePath);

  assert.match(source, /function resolveLegacyReportsMongoConnectionOptions/);
  assert.match(source, /const DEFAULT_URI = ['"]mongodb:\/\/mongo:27017\/veyviz['"]/);
  assert.match(source, /MONGO_URI_FILE/);
  assert.match(source, /MONGO_URI/);
  assert.match(source, /MONGO_DB/);
  assert.match(source, /['"]veyviz['"]/);
});

test('reports opt-in branch validates service-specific DB config keys', () => {
  const source = readRequiredSource(reportsMongoModulePath);

  assert.match(source, /requireServiceDatabaseConfigSchema\(['"]reports['"]\)/);
  assert.match(source, /validateServiceDatabaseConfigEnvironment/);

  for (const expectedKey of [
    'REPORTS_DATABASE_ISOLATION_MODE',
    'REPORTS_DATABASE_CLUSTER_REF',
    'REPORTS_MONGO_URI_FILE',
    'REPORTS_MONGO_URI',
    'REPORTS_MONGO_DB',
    'REPORTS_MONGO_USER',
    'REPORTS_MONGO_PASSWORD',
    'REPORTS_MONGO_PASSWORD_FILE',
    'REPORTS_MONGO_TLS_MODE',
    'ALLOW_SHARED_DEV_DATABASE',
    'VEYVIZ_DATABASE_ISOLATION_MODE',
    'NODE_ENV',
  ]) {
    assert.match(source, new RegExp(expectedKey), `reports opt-in path must use ${expectedKey}`);
  }

  assert.match(source, /fileKeys:\s*\['REPORTS_MONGO_URI_FILE'\]/);
  assert.match(source, /valueKeys:\s*\['REPORTS_MONGO_URI'\]/);
});

test('reports opt-in validation depends on data-authority URI alternative support', () => {
  const reportsSource = readRequiredSource(reportsMongoModulePath);
  const schemaSource = readRequiredSource('libs/data-authority/src/service-database-config.ts');

  assert.match(reportsSource, /REPORTS_MONGO_URI_FILE/);
  assert.match(reportsSource, /REPORTS_MONGO_URI/);
  assert.match(schemaSource, /function hasConnectionAlternative/);
  assert.match(schemaSource, /connection-uri-file/);
  assert.match(schemaSource, /connection-uri/);
});

test('reports Mongoose factory delegates only to the resolver', () => {
  const source = readRequiredSource(reportsMongoModulePath);

  assert.match(
    source,
    /useFactory:\s*\(configService:\s*ConfigService\)\s*=>\s*{\s*return resolveReportsMongoConnectionOptions\(configService\);\s*}/s,
  );
});

test('only reports and recordings service Mongo modules import data-authority', () => {
  const allowedMongoModulePaths = new Set([
    reportsMongoModulePath,
    'services/recordings/src/config/mongo.module.ts',
  ]);
  const mongoModulePaths = listFiles(servicesPath).filter(
    (filePath) => !allowedMongoModulePaths.has(filePath.replace(/\\/g, '/')),
  );

  assert.ok(mongoModulePaths.length > 0, 'expected to scan service Mongo modules');

  for (const filePath of mongoModulePaths) {
    const source = readRequiredSource(filePath);
    assert.doesNotMatch(
      source,
      /@veyviz\/data-authority/,
      `${filePath} must not import @veyviz/data-authority`,
    );
  }
});

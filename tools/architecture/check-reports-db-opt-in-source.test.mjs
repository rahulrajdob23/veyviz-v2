import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const reportsMongoModulePath = 'services/reports/src/config/mongo.module.ts';

function readRequiredSource(filePath) {
  assert.equal(existsSync(filePath), true, `${filePath} must exist`);
  return readFileSync(filePath, 'utf8');
}

function listMongoModules(path) {
  if (!existsSync(path)) return [];
  if (statSync(path).isFile()) return path.endsWith('mongo.module.ts') ? [path] : [];

  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', 'dist', '.next', 'coverage'].includes(entry.name)) return [];
    return listMongoModules(join(path, entry.name));
  });
}

test('reports Mongo module delegates to the shared service-owned authority resolver', () => {
  const source = readRequiredSource(reportsMongoModulePath);

  // The deep path is deliberate: the `@veyviz/shared` barrel is `export *` CommonJS
  // and costs ~14 MB RSS per process (measured; see the comment in the module itself).
  assert.match(source, /from\s+'@veyviz\/shared\/dist\/config\/service-mongo'/);
  assert.match(source, /resolveServiceMongoAuthority/);
  assert.match(source, /export function resolveReportsMongoConnectionOptions/);
  assert.match(source, /serviceName:\s*'Reports'/);
  assert.match(source, /envPrefix:\s*'REPORTS'/);
  assert.match(source, /defaultDatabase:\s*'veyviz_prod_reports'/);
  assert.match(source, /getConfig:\s*\(key\)\s*=>\s*configService\.get<string>\(key\)/);
});

test('reports Mongo module rejects the removed global Mongo fallback contract', () => {
  const source = readRequiredSource(reportsMongoModulePath);

  assert.doesNotMatch(source, /resolveLegacyReportsMongoConnectionOptions/);
  assert.doesNotMatch(source, /REPORTS_DATABASE_CONFIG_OPT_IN/);
  assert.doesNotMatch(source, /mongodb:\/\/mongo:27017\/veyviz/);
  assert.doesNotMatch(source, /\bMONGO_URI(?:_FILE)?\b/);
  assert.doesNotMatch(source, /\bMONGO_DB\b/);
});

test('reports Mongoose factory delegates only to the authority resolver', () => {
  const source = readRequiredSource(reportsMongoModulePath);

  assert.match(source, /useFactory:\s*resolveReportsMongoConnectionOptions/);
});

test('service Mongo modules do not bypass shared authority through data-authority', () => {
  const mongoModulePaths = listMongoModules('services');
  assert.ok(mongoModulePaths.length > 0, 'expected to scan service Mongo modules');

  for (const filePath of mongoModulePaths) {
    assert.doesNotMatch(
      readRequiredSource(filePath),
      /@veyviz\/data-authority/,
      `${filePath} must not import @veyviz/data-authority`,
    );
  }
});

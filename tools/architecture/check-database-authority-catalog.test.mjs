import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(currentDir, 'dashboardPolicy.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: sourcePath,
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports }, { filename: sourcePath });
const policy = module.exports;

test('Dashboard preserves authoritative totals and never converts unknown to zero', () => {
  const complete = {
    availability: 'available',
    completeness: 'complete',
    total: 13,
    returned: 2,
    displayed: 2,
  };
  assert.equal(policy.dashboardTotalLabel(complete), '13');
  assert.equal(policy.dashboardSectionSummary(complete), 'Showing 2 of 13');
  const partial = { availability: 'partial', completeness: 'partial', returned: 2, displayed: 2 };
  assert.equal(policy.dashboardTotalLabel(partial), 'Not available');
  assert.equal(policy.dashboardSectionSummary(partial), 'Showing 2; total unavailable');
});

test('Dashboard distinguishes retryable failure from denied access', () => {
  assert.equal(
    policy.dashboardFailureMessage({ code: 'NETWORK_ERROR', retryable: true }),
    'Dashboard data could not be loaded. Try again.',
  );
  assert.equal(
    policy.dashboardFailureMessage({ code: 'HTTP_403', retryable: false }),
    'Dashboard data is not available for this account.',
  );
});

test('Dashboard reports an expired session as expiry, not as a permission denial', () => {
  assert.equal(
    policy.dashboardFailureMessage({ code: 'HTTP_401', retryable: false }),
    'Your session has expired. Sign in again to continue.',
  );
});

test('Dashboard actions carry exact typed destinations instead of search-field guessing', () => {
  assert.equal(
    JSON.stringify(policy.dashboardDestination('analytics')),
    JSON.stringify({ pathname: '/analytics' }),
  );
  assert.equal(
    JSON.stringify(policy.dashboardDestination('online')),
    JSON.stringify({
      pathname: '/(tabs)/live',
      params: { status: 'online' },
    }),
  );
  assert.equal(
    JSON.stringify(policy.dashboardDestination('attention')),
    JSON.stringify({
      pathname: '/(tabs)/live',
      params: { attention: 'true' },
    }),
  );
  assert.equal(
    JSON.stringify(policy.dashboardDestination('incidents')),
    JSON.stringify({
      pathname: '/(tabs)/alerts',
      params: { status: 'new,ack', incident: 'active' },
    }),
  );
  assert.equal(
    JSON.stringify(policy.dashboardDestination('recordings')),
    JSON.stringify({ pathname: '/(tabs)/recordings' }),
  );
});

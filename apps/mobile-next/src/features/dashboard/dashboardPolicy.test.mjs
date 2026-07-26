import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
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
// Node's own loader only strips TypeScript types unflagged from ~22.18/23.6
// onward, and this repo's declared floor is Node >=20.10.0. Cross-file
// relative imports are therefore transpiled and evaluated the same way the
// primary module above is, instead of asking Node's loader to resolve them.
const nodeRequire = createRequire(sourcePath);
const require = (specifier) => {
  if (!specifier.startsWith('.')) return nodeRequire(specifier);
  const depPath = path.resolve(path.dirname(sourcePath), `${specifier}.ts`);
  const depCompiled = ts.transpileModule(fs.readFileSync(depPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: depPath,
  }).outputText;
  const depModule = { exports: {} };
  vm.runInNewContext(
    depCompiled,
    { module: depModule, exports: depModule.exports, require: nodeRequire },
    { filename: depPath },
  );
  return depModule.exports;
};
vm.runInNewContext(
  compiled,
  { module, exports: module.exports, require },
  { filename: sourcePath },
);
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

test('a metric tile states a known total once and explains an unknown one', () => {
  // Seen on device: an "Online 4" tile captioned "Showing 0 of 4", which reads
  // as a contradiction. Nothing is listed on a tile, so the count is the whole
  // story whenever the owner gave us a total.
  const knownTotalNothingListed = {
    availability: 'available',
    completeness: 'complete',
    total: 4,
    returned: 0,
    displayed: 0,
  };
  assert.equal(policy.dashboardTileCaption(knownTotalNothingListed), undefined);

  const unknownTotal = {
    availability: 'partial',
    completeness: 'partial',
    returned: 5,
    displayed: 5,
  };
  assert.equal(policy.dashboardTileCaption(unknownTotal), 'Showing 5; total unavailable');

  const denied = { availability: 'denied', completeness: 'complete', returned: 0, displayed: 0 };
  assert.equal(policy.dashboardTileCaption(denied), 'Not available for this account');
});

test('Dashboard distinguishes retryable failure from denied access', () => {
  assert.equal(
    policy.dashboardFailureMessage({ code: 'NETWORK_ERROR', retryable: true }),
    'Dashboard data could not be loaded. Check your connection and retry.',
  );
  assert.equal(
    policy.dashboardFailureMessage({ code: 'HTTP_403', retryable: false }),
    'Dashboard data is not available for this account.',
  );
});

test('Dashboard reports only a server-stated session expiry, never a bare 401', () => {
  assert.equal(
    policy.dashboardFailureMessage({ code: 'MOBILE_SESSION_EXPIRED', retryable: false }),
    'Your session has expired. Sign in again.',
  );
  assert.equal(
    policy.dashboardFailureMessage({ code: 'HTTP_401', retryable: false }),
    'Dashboard data could not be loaded. Retry.',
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

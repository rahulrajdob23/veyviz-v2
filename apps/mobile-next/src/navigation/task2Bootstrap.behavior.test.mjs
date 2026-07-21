import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function loadRoutePolicy() {
  const sourcePath = path.join(currentDir, 'bootstrapRoutePolicy.ts');
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports }, { filename: sourcePath });
  return module.exports;
}

test('bootstrap routes fail closed until session, tenant, and site are established', () => {
  const { resolveBootstrapRoute } = loadRoutePolicy();
  const readyScope = { status: 'ready', siteId: 'site-a' };
  const authenticated = { status: 'authenticated', session: { tenantId: 'tenant-a' } };
  const cases = [
    [{ status: 'signed-out' }, readyScope, { kind: 'redirect', href: '/login' }],
    [
      { status: 'error', failure: 'offline' },
      readyScope,
      { kind: 'redirect', href: '/offline' },
    ],
    [
      { status: 'error', failure: 'expired' },
      readyScope,
      { kind: 'redirect', href: '/session-expired' },
    ],
    [
      { status: 'authenticated', session: { tenantId: ' ' } },
      readyScope,
      { kind: 'redirect', href: '/tenant' },
    ],
    [authenticated, { status: 'ready', siteId: null }, { kind: 'redirect', href: '/site' }],
    [authenticated, { status: 'error', siteId: null }, { kind: 'redirect', href: '/offline' }],
    [authenticated, readyScope, { kind: 'redirect', href: '/(tabs)/dashboard' }],
  ];

  for (const [session, scope, expected] of cases) {
    const actual = JSON.parse(JSON.stringify(resolveBootstrapRoute(session, scope)));
    assert.deepEqual(actual, expected);
  }
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

function loadTypeScriptModule(filePath, cache = new Map()) {
  const normalized = path.resolve(filePath);
  if (cache.has(normalized)) {
    return cache.get(normalized).exports;
  }

  const source = fs.readFileSync(normalized, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      skipLibCheck: true,
    },
  }).outputText;

  const module = { exports: {} };
  cache.set(normalized, module);

  const localRequire = (specifier) => {
    if (specifier.startsWith('.')) {
      return loadTypeScriptModule(path.resolve(path.dirname(normalized), `${specifier}.ts`), cache);
    }
    return require(specifier);
  };

  Function('require', 'module', 'exports', '__DEV__', compiled)(
    localRequire,
    module,
    module.exports,
    true,
  );
  return module.exports;
}

const { isProofStartScreenEnabled, resolveProofStartScreen } = loadTypeScriptModule(
  path.join(currentDir, 'proofStartScreen.ts'),
);

test('uses A02 as the default native start screen', () => {
  assert.equal(resolveProofStartScreen(undefined, true), 'a02-sign-in-redesigned');
});

test('allows phase-1 screens only for development proof captures', () => {
  assert.equal(isProofStartScreenEnabled('c01-dashboard-operator-center', true), true);
  assert.equal(resolveProofStartScreen('c01-dashboard-operator-center', true), 'c01-dashboard-operator-center');
  assert.equal(resolveProofStartScreen('d01-live-grid-high-visibility', true), 'd01-live-grid-high-visibility');
});

test('does not allow proof start screens outside development', () => {
  assert.equal(isProofStartScreenEnabled('c01-dashboard-operator-center', false), false);
  assert.equal(resolveProofStartScreen('c01-dashboard-operator-center', false), 'a02-sign-in-redesigned');
});

test('does not allow phase-2 admin/reference screens as proof start screens', () => {
  assert.equal(isProofStartScreenEnabled('h14-user-role-management', true), false);
  assert.equal(resolveProofStartScreen('h14-user-role-management', true), 'a02-sign-in-redesigned');
  assert.equal(resolveProofStartScreen('h16-watchlist-admin', true), 'a02-sign-in-redesigned');
  assert.equal(resolveProofStartScreen('h17-audit-log', true), 'a02-sign-in-redesigned');
});

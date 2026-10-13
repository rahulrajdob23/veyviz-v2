import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// useAlerts.ts is a React hook - it pulls in ServicesContext.tsx and the rest
// of the app's dependency graph, which the shared vm-realm loader
// (mobileMediaTestLoader.mjs) cannot follow because it only resolves `.ts`,
// not `.tsx`. Loading the real hook needs a real React render, which the
// render-test suite covers via AlertsListScreen. What CAN be proven here in
// isolation is the one pure rule this file adds: `readTotal` never turns a
// missing or malformed server count into a guess. This test transpiles the
// real function straight out of the source file, so a change to the rule
// here fails this test rather than only showing up once ResourceBoundary.tsx
// is later wired to read it.
const filePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'useAlerts.ts');
const source = fs.readFileSync(filePath, 'utf8');
const match = source.match(/export function readTotal[\s\S]*?\r?\n}\r?\n/);
assert.ok(match, 'readTotal must still exist, exported, in useAlerts.ts');

const compiled = ts.transpileModule(match[0], {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const context = { exports: {} };
vm.createContext(context);
vm.runInContext(compiled, context);
const { readTotal } = context.exports;

test('readTotal trusts a real finite number from the server rollup', () => {
  assert.equal(readTotal({ total: 78 }), 78);
});

test('readTotal stays unknown rather than guessing when the field is missing', () => {
  assert.equal(readTotal(undefined), null);
  assert.equal(readTotal({}), null);
});

test('readTotal stays unknown when the server sends something that is not a real count', () => {
  assert.equal(readTotal({ total: '78' }), null);
  assert.equal(readTotal({ total: Number.POSITIVE_INFINITY }), null);
  assert.equal(readTotal({ total: null }), null);
});

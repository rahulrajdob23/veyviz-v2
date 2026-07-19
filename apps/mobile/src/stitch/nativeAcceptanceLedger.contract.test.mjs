import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { NATIVE_STITCH_ACCEPTANCE } from './nativeAcceptanceLedger.mjs';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(currentDir, '../..');
const nodeRequire = createRequire(import.meta.url);

function loadTypeScriptModule(sourcePath, cache = new Map()) {
  const resolvedPath = path.resolve(sourcePath);
  if (cache.has(resolvedPath)) return cache.get(resolvedPath).exports;
  const compiled = ts.transpileModule(fs.readFileSync(resolvedPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: resolvedPath,
  }).outputText;
  const module = { exports: {} };
  cache.set(resolvedPath, module);
  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) return nodeRequire(specifier);
    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    return loadTypeScriptModule(fs.existsSync(candidate) ? candidate : `${candidate}.ts`, cache);
  };
  vm.runInContext(
    compiled,
    vm.createContext({ module, exports: module.exports, require: localRequire }),
    { filename: resolvedPath },
  );
  return module.exports;
}

const registry = loadTypeScriptModule(path.join(currentDir, 'screenRegistry.ts'));

function normalized(values) {
  return [...values].sort((left, right) => left.localeCompare(right));
}

test('all 47 authoritative Stitch screens have an explicit native acceptance disposition', () => {
  const registeredIds = Object.keys(registry.SCREENS);
  const acceptedIds = Object.keys(NATIVE_STITCH_ACCEPTANCE);
  assert.equal(registeredIds.length, 47);
  assert.deepEqual(normalized(acceptedIds), normalized(registeredIds));

  for (const screenId of registeredIds) {
    const row = NATIVE_STITCH_ACCEPTANCE[screenId];
    assert.equal(row.controlAuthority, 'screenRegistry.SCREEN_ACTIONS');
    assert.equal(
      row.phoneVisualEvidence,
      'artifacts/mobile-v1/native-device-proof/stitch-ui-20260719/f22/screens-accepted',
    );
    assert.equal(
      row.tabletVisualEvidence,
      'artifacts/mobile-v1/native-device-proof/stitch-ui-20260719/tablet/screens-accepted',
    );
    assert.ok(
      fs.existsSync(path.join(mobileRoot, row.nativeSurface)),
      `${screenId}: ${row.nativeSurface}`,
    );
    assert.ok(row.nativeState.length > 5, `${screenId}: missing native state description`);
    assert.ok(
      ['implemented', 'shared-native-state', 'external-authority', 'contract-blocked'].includes(
        row.implementationStatus,
      ),
    );
  }
});

test('every registered design control has a deterministic action or truthful unavailable route', () => {
  for (const screenId of Object.keys(registry.SCREENS)) {
    const actions = registry.SCREEN_ACTIONS[screenId];
    assert.ok(Array.isArray(actions) && actions.length > 0, `${screenId}: no control actions`);
    const keys = new Set();
    for (const action of actions) {
      assert.ok(action.key && !keys.has(action.key), `${screenId}: duplicate or empty action key`);
      keys.add(action.key);
      assert.ok(
        ['navigate', 'back', 'native', 'disabled'].includes(action.behavior),
        `${screenId}/${action.key}: invalid behavior`,
      );
      if (action.behavior === 'navigate')
        assert.ok(registry.SCREENS[action.target], `${screenId}/${action.key}: unknown target`);
      if (action.behavior === 'native')
        assert.ok(action.nativeAction, `${screenId}/${action.key}: missing native action`);
      if (action.phase === 'backend-pending') {
        assert.equal(action.behavior, 'navigate');
        assert.equal(action.target, 'i05-permission-denied');
      }
    }
  }
});

test('native runtime does not substitute Stitch HTML, screenshots, or WebViews for native screens', () => {
  const nativeRoot = path.join(mobileRoot, 'src/native');
  const pending = [nativeRoot];
  while (pending.length) {
    const next = pending.pop();
    for (const entry of fs.readdirSync(next, { withFileTypes: true })) {
      const resolved = path.join(next, entry.name);
      if (entry.isDirectory()) pending.push(resolved);
      else if (/\.(?:ts|tsx)$/.test(entry.name)) {
        const source = fs.readFileSync(resolved, 'utf8');
        assert.doesNotMatch(
          source,
          /react-native-webview|<WebView|runtimeScreenAssets\.generated|assets\/stitch-source/,
        );
      }
    }
  }
});

test('phase-2 references stay truthful instead of fabricating unsupported owner data or mutations', () => {
  for (const [screenId, screen] of Object.entries(registry.SCREENS)) {
    if (screen.phase !== 'phase-2-reference') continue;
    assert.equal(NATIVE_STITCH_ACCEPTANCE[screenId].implementationStatus, 'contract-blocked');
  }
});

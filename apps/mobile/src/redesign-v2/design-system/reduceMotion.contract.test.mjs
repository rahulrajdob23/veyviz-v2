import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// This mechanism (state/ReduceMotionContext.tsx) is untestable through
// mobileMediaTestLoader.mjs's plain nodeRequire('react-native') - the real
// react-native package uses Flow syntax node cannot parse outside Metro. So
// this loader supplies its own fake 'react-native' with a controllable
// AccessibilityInfo, and renders the real provider/hook through
// react-test-renderer to prove the actual React wiring, not just the source text.
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

function loadReduceMotionModule(accessibilityInfoMock) {
  const filePath = path.resolve(currentDir, '../state/ReduceMotionContext.tsx');
  const compiled = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filePath,
  }).outputText;
  const moduleObj = { exports: {} };
  const localRequire = (specifier) => {
    if (specifier === 'react-native') return { AccessibilityInfo: accessibilityInfoMock };
    if (specifier === 'react') return React;
    return nodeRequire(specifier);
  };
  const context = vm.createContext({
    module: moduleObj,
    exports: moduleObj.exports,
    require: localRequire,
    console,
  });
  vm.runInContext(compiled, context, { filename: filePath });
  return moduleObj.exports;
}

function makeAccessibilityInfoMock(initial) {
  let listener;
  let removed = false;
  return {
    isReduceMotionEnabled: () => Promise.resolve(initial),
    addEventListener: (_event, callback) => {
      listener = callback;
      return {
        remove: () => {
          removed = true;
          listener = undefined;
        },
      };
    },
    emit(next) {
      if (listener) listener(next);
    },
    get unsubscribed() {
      return removed;
    },
  };
}

function Probe({ onRead }) {
  onRead(useReduceMotionRef.current());
  return null;
}

// Assigned per-test so Probe always calls the hook belonging to the module
// instance under test (each test loads a fresh vm-isolated copy).
const useReduceMotionRef = { current: () => false };

function ModalAnimationProbe({ base, onRead }) {
  onRead(useModalAnimationTypeRef.current(base));
  return null;
}

const useModalAnimationTypeRef = { current: () => 'slide' };

test('the OS reduce-motion setting reaches the hook, and resolveDuration then zeroes', async () => {
  const motion = loadServiceModule('../redesign-v2/design-system/motion.ts');
  const mock = makeAccessibilityInfoMock(true);
  const { ReduceMotionProvider, useReduceMotion } = loadReduceMotionModule(mock);
  useReduceMotionRef.current = useReduceMotion;

  let observed;
  await act(async () => {
    ReactTestRenderer.create(
      React.createElement(
        ReduceMotionProvider,
        null,
        React.createElement(Probe, { onRead: (v) => (observed = v) }),
      ),
    );
  });

  assert.equal(observed, true);
  assert.equal(motion.resolveDuration(motion.duration.base, observed), 0);
});

test('before the OS has answered, motion reads as enabled rather than flickering to reduced', () => {
  const pending = new Promise(() => undefined); // never resolves within this test
  const mock = {
    isReduceMotionEnabled: () => pending,
    addEventListener: () => ({ remove: () => undefined }),
  };
  const { ReduceMotionProvider, useReduceMotion } = loadReduceMotionModule(mock);
  useReduceMotionRef.current = useReduceMotion;

  let observed;
  act(() => {
    ReactTestRenderer.create(
      React.createElement(
        ReduceMotionProvider,
        null,
        React.createElement(Probe, { onRead: (v) => (observed = v) }),
      ),
    );
  });

  assert.equal(observed, false);
});

test('a mid-session change to reduce-motion is honoured, and unmount unsubscribes', async () => {
  const mock = makeAccessibilityInfoMock(false);
  const { ReduceMotionProvider, useReduceMotion } = loadReduceMotionModule(mock);
  useReduceMotionRef.current = useReduceMotion;

  let observed;
  let renderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      React.createElement(
        ReduceMotionProvider,
        null,
        React.createElement(Probe, { onRead: (v) => (observed = v) }),
      ),
    );
  });
  assert.equal(observed, false);

  await act(async () => {
    mock.emit(true);
  });
  assert.equal(observed, true);

  act(() => {
    renderer.unmount();
  });
  assert.equal(mock.unsubscribed, true);
});

test("useModalAnimationType turns every sheet's animation off when the OS setting is on", async () => {
  const mock = makeAccessibilityInfoMock(true);
  const { ReduceMotionProvider, useModalAnimationType } = loadReduceMotionModule(mock);
  useModalAnimationTypeRef.current = useModalAnimationType;

  let slideCase;
  let fadeCase;
  await act(async () => {
    ReactTestRenderer.create(
      React.createElement(
        ReduceMotionProvider,
        null,
        React.createElement(ModalAnimationProbe, { onRead: (v) => (slideCase = v) }),
        React.createElement(ModalAnimationProbe, { base: 'fade', onRead: (v) => (fadeCase = v) }),
      ),
    );
  });

  // Whatever base animation a sheet asks for, reduce-motion collapses it to
  // 'none' - the one behaviour every Modal-based sheet needs, tested once
  // here instead of once per sheet.
  assert.equal(slideCase, 'none');
  assert.equal(fadeCase, 'none');
});

test('useModalAnimationType passes the base animation through when reduce-motion is off', async () => {
  const mock = makeAccessibilityInfoMock(false);
  const { ReduceMotionProvider, useModalAnimationType } = loadReduceMotionModule(mock);
  useModalAnimationTypeRef.current = useModalAnimationType;

  let slideCase;
  let fadeCase;
  await act(async () => {
    ReactTestRenderer.create(
      React.createElement(
        ReduceMotionProvider,
        null,
        React.createElement(ModalAnimationProbe, { onRead: (v) => (slideCase = v) }),
        React.createElement(ModalAnimationProbe, { base: 'fade', onRead: (v) => (fadeCase = v) }),
      ),
    );
  });

  assert.equal(slideCase, 'slide');
  assert.equal(fadeCase, 'fade');
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function loadModule(sourcePath, requireImpl = () => ({})) {
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(
    compiled,
    { module, exports: module.exports, require: requireImpl, Promise, Set },
    { filename: sourcePath },
  );
  return module.exports;
}

const sessionPolicy = loadModule(path.join(currentDir, 'SessionProvider.tsx'), (specifier) =>
  specifier === 'react' ? { __esModule: true, default: { createContext: () => ({}) } } : {},
);
test('terminal session failures clear authority and every protected local store', async () => {
  for (const failure of ['expired', 'restore-failed']) {
    const calls = [];
    const result = await sessionPolicy.purgeTerminalSessionAuthority(failure, {
      clearLocalAuthority: async () => calls.push('authority'),
      purgeProtectedState: async () => calls.push('protected-state'),
    });
    assert.equal(result.complete, true);
    assert.equal(result.skipped, false);
    assert.deepEqual(new Set(calls), new Set(['authority', 'protected-state']));
  }
});

test('offline restoration preserves bounded session and protected local state', async () => {
  const calls = [];
  const result = await sessionPolicy.purgeTerminalSessionAuthority('offline', {
    clearLocalAuthority: async () => calls.push('authority'),
    purgeProtectedState: async () => calls.push('protected-state'),
  });
  assert.equal(result.complete, true);
  assert.equal(result.skipped, true);
  assert.deepEqual(calls, []);
});

test('wrong-tenant and invalid-session codes are terminal', () => {
  assert.equal(sessionPolicy.sessionFailure('MOBILE_AUTHORITY_MISMATCH'), 'expired');
  assert.equal(sessionPolicy.sessionFailure('MOBILE_INVALID_AUTH_SESSION'), 'expired');
  assert.equal(sessionPolicy.isTerminalSessionFailure('expired'), true);
  assert.equal(sessionPolicy.isTerminalSessionFailure('restore-failed'), true);
  assert.equal(sessionPolicy.isTerminalSessionFailure('offline'), false);
});

test('Live ownership stops for signed-out and terminal errors', () => {
  const livePolicy = loadModule(
    path.join(currentDir, '../features/live/LiveLifecycleBridge.tsx'),
    (specifier) =>
      specifier === '../../providers/SessionProvider'
        ? { isTerminalSessionFailure: sessionPolicy.isTerminalSessionFailure }
        : {},
  );
  assert.equal(livePolicy.sessionRequiresLiveShutdown('signed-out', null), true);
  assert.equal(livePolicy.sessionRequiresLiveShutdown('error', 'expired'), true);
  assert.equal(livePolicy.sessionRequiresLiveShutdown('error', 'restore-failed'), true);
  assert.equal(livePolicy.sessionRequiresLiveShutdown('error', 'offline'), false);
  assert.equal(livePolicy.sessionRequiresLiveShutdown('authenticated', null), false);
});

test('Live ownership resumes when a new session authenticates in the foreground', () => {
  // Signing out shuts the coordinator down. Signing back in as another tenant
  // without leaving the app left the Live tab stuck on "Starting live view" on
  // a Galaxy F22 until the app was force-stopped, because nothing woke it.
  const livePolicy = loadModule(
    path.join(currentDir, '../features/live/LiveLifecycleBridge.tsx'),
    (specifier) =>
      specifier === '../../providers/SessionProvider'
        ? { isTerminalSessionFailure: sessionPolicy.isTerminalSessionFailure }
        : {},
  );
  assert.equal(livePolicy.sessionRequiresLiveResume('authenticated', 'active'), true);
  assert.equal(livePolicy.sessionRequiresLiveResume('authenticated', 'background'), false);
  assert.equal(livePolicy.sessionRequiresLiveResume('signed-out', 'active'), false);
  assert.equal(livePolicy.sessionRequiresLiveResume('loading', 'active'), false);
});

test('protected routes hide during restore and redirect on authority failure', () => {
  const layoutPolicy = loadModule(path.resolve(currentDir, '../../app/_layout.tsx'), (specifier) =>
    specifier === 'react/jsx-runtime' ? { jsx: () => null, jsxs: () => null } : {},
  );
  const cases = [
    [{ status: 'loading' }, '(tabs)', { allow: false }],
    [{ status: 'signed-out' }, '(tabs)', { allow: false, href: '/tenant' }],
    [{ status: 'error', failure: 'offline' }, '(tabs)', { allow: false, href: '/offline' }],
    [
      { status: 'error', failure: 'restore-failed' },
      'alert',
      { allow: false, href: '/session-expired' },
    ],
    [
      { status: 'authenticated', session: { tenantId: 'tenant-a' } },
      'notifications',
      { allow: true },
    ],
    [{ status: 'error', failure: 'expired' }, 'session-expired', { allow: true }],
  ];
  for (const [session, rootSegment, expected] of cases) {
    const actual = layoutPolicy.resolveProtectedRouteGuard(session, rootSegment);
    assert.deepEqual({ ...actual }, expected);
  }
});

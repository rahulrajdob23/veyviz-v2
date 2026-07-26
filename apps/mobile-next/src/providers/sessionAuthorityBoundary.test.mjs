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

test('a server-stated expiry still purges and still says the session expired', () => {
  // Case (a): a reason the server actually names keeps the original behaviour.
  assert.equal(sessionPolicy.sessionFailure('MOBILE_SESSION_EXPIRED'), 'expired');
  assert.equal(sessionPolicy.isTerminalSessionFailure('expired'), true);
  assert.equal(
    sessionPolicy.userSafeSessionMessage('MOBILE_SESSION_EXPIRED'),
    'Your session has expired. Sign in again to continue.',
  );
});

test('a bare 403 is a permission denial, not a reason to sign a working operator out', async () => {
  // Case (b): HTTP_403 means authenticated but not permitted. Purging the
  // session here would be a real defect -- it would sign out an operator
  // whose session is otherwise perfectly valid.
  assert.equal(sessionPolicy.sessionFailure('HTTP_403'), 'denied');
  assert.equal(sessionPolicy.isTerminalSessionFailure('denied'), false);
  const calls = [];
  const result = await sessionPolicy.purgeTerminalSessionAuthority('denied', {
    clearLocalAuthority: async () => calls.push('authority'),
    purgeProtectedState: async () => calls.push('protected-state'),
  });
  assert.equal(result.skipped, true);
  assert.deepEqual(calls, []);
  assert.doesNotMatch(sessionPolicy.userSafeSessionMessage('HTTP_403'), /expired/i);
});

test('a bare 401 may still re-authenticate but must not claim a diagnosis it was never told', () => {
  // Case (c): a bare HTTP_401 still triggers re-authentication -- the one
  // action that might help -- but the copy may not assert "your session has
  // expired" as an untold diagnosis the way it did before this fix.
  assert.equal(sessionPolicy.sessionFailure('HTTP_401'), 'restore-failed');
  assert.equal(sessionPolicy.isTerminalSessionFailure('restore-failed'), true);
  assert.doesNotMatch(sessionPolicy.userSafeSessionMessage('HTTP_401'), /expired/i);
  assert.equal(
    sessionPolicy.userSafeSessionMessage('HTTP_401'),
    'Your session could not be restored. Please sign in again.',
  );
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

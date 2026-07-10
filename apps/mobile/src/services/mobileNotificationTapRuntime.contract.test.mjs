import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function loadRuntime() {
  const sourcePath = path.join(currentDir, 'mobileNotificationTapRuntime.ts');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, require: () => ({}) });
  vm.runInContext(compiled, context, { filename: sourcePath });
  return module.exports.NativeNotificationTapRuntime;
}

const session = {
  accessToken: 'access-redacted',
  refreshToken: 'refresh-redacted',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
};

test('defers a cold tap until auth and navigates only to the backend-resolved target', async () => {
  const NativeNotificationTapRuntime = loadRuntime();
  let storedSession = null;
  const calls = [];
  const runtime = new NativeNotificationTapRuntime({
    sessionRuntime: { loadSession: async () => storedSession },
    api: {
      resolveNotification: async (authenticatedSession, notificationId) => {
        calls.push({ authenticatedSession, notificationId });
        return {
          ok: true,
          data: { target: { resourceType: 'alert', resourceId: 'alert-9' } },
          meta: {},
        };
      },
    },
  });

  assert.deepEqual(
    JSON.parse(JSON.stringify(await runtime.handleColdStartTap({ notificationId: 'notification-1' }))),
    { status: 'deferred', notificationId: 'notification-1', source: 'cold' },
  );
  assert.equal(calls.length, 0);

  storedSession = session;
  assert.deepEqual(
    JSON.parse(JSON.stringify(await runtime.resumeDeferredTapAfterAuthentication(session))),
    {
      status: 'resolved',
      notificationId: 'notification-1',
      target: {
        resourceType: 'alert',
        resourceId: 'alert-9',
        screenId: 'e03-alert-detail-investigation',
      },
    },
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].authenticatedSession, session);
});

test('ignores invalid taps and backend responses without a permitted target', async () => {
  const NativeNotificationTapRuntime = loadRuntime();
  let calls = 0;
  const runtime = new NativeNotificationTapRuntime({
    sessionRuntime: { loadSession: async () => session },
    api: {
      resolveNotification: async () => {
        calls += 1;
        return { ok: true, data: { target: { resourceType: 'admin', resourceId: 'user-1' } }, meta: {} };
      },
    },
  });

  assert.deepEqual(
    JSON.parse(JSON.stringify(await runtime.handleWarmTap({ notificationId: '../unsafe' }))),
    { status: 'ignored', reason: 'invalid-notification-id' },
  );
  assert.equal(calls, 0);

  assert.deepEqual(
    JSON.parse(JSON.stringify(await runtime.handleWarmTap({ notificationId: 'notification-2' }))),
    { status: 'ignored', reason: 'no-permitted-target' },
  );
  assert.equal(calls, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(await runtime.resumeDeferredTapAfterAuthentication(session))),
    { status: 'ignored', reason: 'no-pending-tap' },
  );
});

test('retains retryable resolution failures but clears denied taps', async () => {
  const NativeNotificationTapRuntime = loadRuntime();
  let retryable = true;
  const runtime = new NativeNotificationTapRuntime({
    sessionRuntime: { loadSession: async () => session },
    api: {
      resolveNotification: async () => ({
        ok: false,
        error: {
          code: retryable ? 'MOBILE_UPSTREAM_UNAVAILABLE' : 'MOBILE_PERMISSION_DENIED',
          message: 'Resolution unavailable.',
          retryable,
        },
        meta: {},
      }),
    },
  });

  const retryResult = await runtime.handleWarmTap({ notificationId: 'notification-3' });
  assert.equal(retryResult.status, 'error');
  retryable = false;
  const deniedResult = await runtime.resumeDeferredTapAfterAuthentication(session);
  assert.equal(deniedResult.status, 'error');
  assert.deepEqual(
    JSON.parse(JSON.stringify(await runtime.resumeDeferredTapAfterAuthentication(session))),
    { status: 'ignored', reason: 'no-pending-tap' },
  );
});

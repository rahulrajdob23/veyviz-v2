import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function loadCoordinator() {
  const cache = new Map();
  function load(sourcePath) {
    if (cache.has(sourcePath)) return cache.get(sourcePath).exports;
    const source = fs.readFileSync(sourcePath, 'utf8');
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      fileName: sourcePath,
    }).outputText;
    const module = { exports: {} };
    cache.set(sourcePath, module);
    const context = vm.createContext({
      module,
      exports: module.exports,
      require(specifier) {
        if (specifier === 'expo-notifications') return {};
        if (specifier.startsWith('.')) {
          return load(path.resolve(path.dirname(sourcePath), `${specifier}.ts`));
        }
        throw new Error(`Unexpected dependency: ${specifier}`);
      },
      URL,
      WeakSet,
    });
    vm.runInContext(compiled, context, { filename: sourcePath });
    return module.exports;
  }
  return load(path.join(currentDir, 'nativePushCoordinator.ts')).NativePushCoordinator;
}

function loadLifecycle() {
  const sourcePath = path.join(currentDir, 'nativePushLifecycle.ts');
  const source = fs.readFileSync(sourcePath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, URL, WeakSet });
  vm.runInContext(compiled, context, { filename: sourcePath });
  return module.exports;
}

function notification(notificationId, extraData = {}) {
  return {
    request: {
      identifier: `request-${notificationId}`,
      content: {
        title: 'Motion detected',
        body: 'Camera 7',
        data: { notificationId, ...extraData },
      },
    },
  };
}

function createHarness(
  lastResponse = null,
  resolvedTarget = undefined,
  permission = {
    current: { status: 'granted', granted: true },
    requested: { status: 'granted', granted: true },
  },
  options = {},
) {
  let foregroundListener;
  let responseListener;
  const removed = [];
  const calls = [];
  const routes = [];
  const foregroundEvents = [];
  const tapResults = [];
  const notifications = {
    async getPermissionsAsync() {
      calls.push('get-permission');
      if (permission.current instanceof Error) throw permission.current;
      return permission.current;
    },
    async requestPermissionsAsync() {
      calls.push('request-permission');
      if (permission.requested instanceof Error) throw permission.requested;
      return permission.requested;
    },
    addNotificationReceivedListener(listener) {
      foregroundListener = listener;
      return { remove: () => removed.push('foreground') };
    },
    addNotificationResponseReceivedListener(listener) {
      if (options.responseListenerError) throw options.responseListenerError;
      responseListener = listener;
      return { remove: () => removed.push('response') };
    },
    async getLastNotificationResponseAsync() {
      if (options.getLastNotificationResponse) {
        return options.getLastNotificationResponse();
      }
      return lastResponse;
    },
    async clearLastNotificationResponseAsync() {
      calls.push('clear-response');
    },
  };
  const registrationRuntime = {
    async registerCurrentDevice(session) {
      calls.push({ register: session });
      if (options.registerCurrentDevice) return options.registerCurrentDevice(session);
      return { ok: true, data: {}, meta: {} };
    },
    async unregisterCurrentDevice(session) {
      calls.push({ unregister: session });
      if (options.unregisterCurrentDevice) return options.unregisterCurrentDevice(session);
      return { ok: true, data: {}, meta: {} };
    },
  };
  const tapRuntime = {
    async handleColdStartTap(tap) {
      calls.push({ cold: tap });
      if (options.handleColdTap) return options.handleColdTap(tap);
      return { status: 'deferred', notificationId: tap.notificationId, source: 'cold' };
    },
    async handleWarmTap(tap) {
      calls.push({ warm: tap });
      if (options.handleWarmTap) return options.handleWarmTap(tap);
      return {
        status: 'resolved',
        notificationId: tap.notificationId,
        target: resolvedTarget ?? {
          resourceType: 'camera',
          resourceId: 'camera-from-resolver',
          screenId: 'd05-camera-detail',
        },
      };
    },
    async resumeDeferredTapAfterAuthentication(authenticatedSession) {
      calls.push('resume');
      if (options.resumeDeferredTapAfterAuthentication) {
        return options.resumeDeferredTapAfterAuthentication(authenticatedSession);
      }
      return { status: 'ignored', reason: 'no-pending-tap' };
    },
    clearDeferredTap() {
      calls.push('clear-deferred');
    },
  };
  const NativePushCoordinator = loadCoordinator();
  const coordinator = new NativePushCoordinator({
    enabled: options.enabled ?? true,
    deviceRegistrationRuntime: registrationRuntime,
    notificationTapRuntime: tapRuntime,
    notifications,
    onNavigate: (target) => routes.push(target),
    onForegroundNotification: (event) => foregroundEvents.push(event),
    onTapResult: (result) => tapResults.push(result),
  });
  return {
    coordinator,
    calls,
    routes,
    removed,
    foregroundEvents,
    tapResults,
    emitForeground: (value) => foregroundListener(value),
    emitResponse: (value) => responseListener(value),
  };
}

const session = {
  accessToken: 'access-redacted',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
};

test('fresh and provider-disabled coordinators reconcile server opt-out idempotently', async () => {
  const fresh = createHarness();
  const freshResult = await fresh.coordinator.authenticate(session, { pushOptIn: false });
  assert.equal(freshResult.ok, true);
  assert.equal(fresh.calls.filter((call) => call.unregister).length, 1);

  const disabled = createHarness(null, undefined, undefined, { enabled: false });
  const disabledResult = await disabled.coordinator.authenticate(session, { pushOptIn: false });
  assert.equal(disabledResult.ok, true);
  assert.equal(disabled.calls.filter((call) => call.unregister).length, 0);
  assert.equal(
    disabled.calls.some((call) => call.register),
    false,
  );
});

test('opt-out transport failure is returned and cannot be treated as saved consent', async () => {
  const harness = createHarness(null, undefined, undefined, {
    unregisterCurrentDevice: async () => ({
      ok: false,
      error: { code: 'MOBILE_UPSTREAM_UNAVAILABLE', message: 'offline', retryable: true },
      meta: {},
    }),
  });
  const result = await harness.coordinator.authenticate(session, { pushOptIn: false });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UPSTREAM_UNAVAILABLE');
});

test('requests device registration only after authenticated opt-in', async () => {
  const harness = createHarness();

  await harness.coordinator.authenticate(session, { pushOptIn: false });
  assert.equal(
    harness.calls.some((call) => call?.register),
    false,
  );

  await harness.coordinator.authenticate(session, { pushOptIn: true });
  assert.equal(harness.calls.filter((call) => call?.register).length, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(harness.calls.find((call) => call?.register).register)),
    session,
  );
});

test('prompts once when permission can be requested and does not double-register a session', async () => {
  const harness = createHarness(null, undefined, {
    current: { status: 'undetermined', canAskAgain: true },
    requested: { status: 'granted', granted: true },
  });

  const first = await harness.coordinator.authenticate(session, { pushOptIn: true });
  const second = await harness.coordinator.authenticate(session, { pushOptIn: true });

  assert.equal(first.ok, true);
  assert.equal(second, first);
  assert.equal(harness.calls.filter((call) => call?.register).length, 1);
  assert.equal(harness.calls.filter((call) => call === 'request-permission').length, 1);
});

test('does not prompt or register after a terminal permission denial', async () => {
  const harness = createHarness(null, undefined, {
    current: { status: 'denied', canAskAgain: false },
    requested: { status: 'granted' },
  });

  assert.equal(await harness.coordinator.authenticate(session, { pushOptIn: true }), undefined);
  assert.equal(harness.calls.includes('request-permission'), false);
  assert.equal(
    harness.calls.some((call) => call?.register),
    false,
  );
});

test('fails closed when native permission state is unavailable', async () => {
  const harness = createHarness(null, undefined, {
    current: new Error('notifications unavailable'),
    requested: { status: 'granted' },
  });

  assert.equal(await harness.coordinator.authenticate(session, { pushOptIn: true }), undefined);
  assert.equal(
    harness.calls.some((call) => call?.register),
    false,
  );
});

test('routes warm taps only to the exact BFF-resolved target', async () => {
  const harness = createHarness();
  await harness.coordinator.start();

  harness.emitResponse({
    notification: notification('notification-7', {
      cameraId: 'payload-camera-must-not-route',
      alertId: 'payload-alert-must-not-route',
    }),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(JSON.parse(JSON.stringify(harness.routes)), [
    {
      resourceType: 'camera',
      resourceId: 'camera-from-resolver',
      screenId: 'd05-camera-detail',
    },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(harness.calls.find((call) => call?.warm))), {
    warm: { notificationId: 'notification-7' },
  });
});

test('forwards exact alert, camera, recording, and LNPR resolver targets', async () => {
  const targets = [
    {
      resourceType: 'alert',
      resourceId: 'alert-1',
      screenId: 'e03-alert-detail-investigation',
    },
    {
      resourceType: 'camera',
      resourceId: 'camera-1',
      screenId: 'd05-camera-detail',
    },
    {
      resourceType: 'recording',
      resourceId: 'recording-1',
      screenId: 'g01-recordings-browser',
    },
    {
      resourceType: 'lnpr',
      resourceId: 'visit-1',
      screenId: 'f04-plate-visit-detail-standard',
    },
  ];

  for (const target of targets) {
    const harness = createHarness(null, target);
    await harness.coordinator.start();
    harness.emitResponse({ notification: notification(`notification-${target.resourceType}`) });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(JSON.parse(JSON.stringify(harness.routes)), [target]);
  }
});

test('treats report lifecycle taps as terminal informational results without navigation', async () => {
  const harness = createHarness(null, undefined, undefined, {
    handleWarmTap: async (tap) => ({
      status: 'informational',
      notificationId: tap.notificationId,
      resourceType: 'report-delivery',
    }),
  });
  await harness.coordinator.start();
  harness.emitResponse({ notification: notification('notification-report') });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(JSON.parse(JSON.stringify(harness.routes)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(harness.tapResults)), [
    {
      status: 'informational',
      notificationId: 'notification-report',
      resourceType: 'report-delivery',
    },
  ]);
  assert.ok(harness.calls.some((call) => call?.warm?.notificationId === 'notification-report'));
});

test('captures a cold tap for deferred auth and emits sanitized foreground content', async () => {
  const harness = createHarness({ notification: notification('notification-cold') });
  await harness.coordinator.start();
  harness.emitForeground(notification('notification-live', { pushToken: 'must-not-be-forwarded' }));
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(JSON.parse(JSON.stringify(harness.calls.find((call) => call?.cold))), {
    cold: { notificationId: 'notification-cold' },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(harness.foregroundEvents)), [
    {
      notificationId: 'notification-live',
      title: 'Motion detected',
      body: 'Camera 7',
    },
  ]);
});

test('normalizes supported notification deep links and rejects payload routing hints', async () => {
  const harness = createHarness();
  await harness.coordinator.start();
  harness.emitResponse({
    notification: notification(undefined, {
      url: 'veyviz://notifications/notification-from-link',
      resourceId: 'untrusted-resource',
    }),
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(JSON.parse(JSON.stringify(harness.calls.find((call) => call?.warm))), {
    warm: { notificationId: 'notification-from-link' },
  });
});

test('accepts an external app link through the public intent boundary', async () => {
  const harness = createHarness();
  await harness.coordinator.start();

  assert.equal(
    harness.coordinator.handleIntent(
      'https://hub.veyviz.com/notifications/notification-from-app-link',
    ),
    true,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(JSON.parse(JSON.stringify(harness.calls.find((call) => call?.warm))), {
    warm: { notificationId: 'notification-from-app-link' },
  });
});

test('rejects and clears an invalid cold-start intent', async () => {
  const harness = createHarness({
    notification: notification('../invalid-notification'),
  });

  await harness.coordinator.start();
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(
    harness.calls.some((call) => call?.cold),
    false,
  );
  assert.equal(harness.calls.includes('clear-response'), true);
});

test('removes listeners and unregisters the current device on logout', async () => {
  const harness = createHarness();
  await harness.coordinator.start();
  await harness.coordinator.logout(session);

  assert.deepEqual(harness.removed.sort(), ['foreground', 'response']);
  assert.equal(harness.calls.filter((call) => call?.unregister).length, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(harness.calls.find((call) => call?.unregister).unregister)),
    session,
  );
  assert.equal(harness.calls.includes('clear-deferred'), true);
});

test('owned source never logs or persists notification credentials', () => {
  const sources = [
    'nativePushCoordinator.ts',
    'nativePushLifecycle.ts',
    'useNativePushCoordinator.ts',
  ]
    .map((file) => fs.readFileSync(path.join(currentDir, file), 'utf8'))
    .join('\n');

  assert.doesNotMatch(sources, /console\./);
  assert.doesNotMatch(sources, /SecureStore|AsyncStorage|setItem/);
  assert.doesNotMatch(sources, /getExpoPushTokenAsync/);
});

test('redacts native push tokens and nested credentials without mutating input', () => {
  const { redactNativePushToken, redactNativePushValue } = loadLifecycle();
  const input = {
    pushToken: 'ExponentPushToken[secret-value]',
    headers: { authorization: 'Bearer access-secret' },
    message: 'delivery failed for ExponentPushToken[secret-value]',
  };

  const redacted = redactNativePushValue(input);
  assert.equal(redactNativePushToken(input.pushToken), '[REDACTED]');
  assert.equal(JSON.stringify(redacted).includes('secret-value'), false);
  assert.equal(JSON.stringify(redacted).includes('access-secret'), false);
  assert.equal(input.pushToken, 'ExponentPushToken[secret-value]');
});

test('normalizes only bounded notification ids from owned app links', () => {
  const { normalizeNativePushIntent } = loadLifecycle();

  assert.deepEqual(
    JSON.parse(
      JSON.stringify(normalizeNativePushIntent('https://hub.veyviz.com/notifications/alert-7')),
    ),
    { notificationId: 'alert-7' },
  );
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(normalizeNativePushIntent({ data: { notification_id: ' alert-8 ' } })),
    ),
    { notificationId: 'alert-8' },
  );
  assert.equal(normalizeNativePushIntent('https://attacker.example/notifications/alert-7'), null);
  assert.equal(normalizeNativePushIntent({ notificationId: '../alert-7' }), null);
});

test('keeps provider operations inert while app-link routing remains active', async () => {
  const harness = createHarness(null, undefined, undefined, { enabled: false });

  assert.equal(await harness.coordinator.authenticate(session, { pushOptIn: true }), undefined);
  assert.equal(await harness.coordinator.requestPermission(), 'unavailable');
  assert.equal(harness.calls.includes('resume'), true);
  assert.equal(harness.coordinator.handleIntent({ notificationId: 'notification-1' }), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(
    harness.calls.some((call) => call?.warm?.notificationId === 'notification-1'),
    true,
  );
  assert.equal(harness.calls.includes('get-permission'), false);
  assert.equal(
    harness.calls.some((call) => call?.register),
    false,
  );
  assert.deepEqual(harness.removed, []);
});

test('keeps explicit registration cleanup available while activation is disabled', async () => {
  const harness = createHarness(null, undefined, undefined, { enabled: false });

  const result = await harness.coordinator.optOut(session);

  assert.equal(result.ok, true);
  assert.equal(harness.calls.filter((call) => call?.unregister).length, 1);
  assert.equal(harness.calls.includes('get-permission'), false);
});

test('rejects registration without exact tenant, device, and bearer session authority', async () => {
  for (const invalidSession of [
    { ...session, tenantId: ' ' },
    { ...session, deviceId: undefined },
    { ...session, accessToken: '' },
  ]) {
    const harness = createHarness();
    const result = await harness.coordinator.authenticate(invalidSession, { pushOptIn: true });

    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'NATIVE_PUSH_SESSION_UNSCOPED');
    assert.equal(
      harness.calls.some((call) => call?.register),
      false,
    );
    assert.equal(harness.calls.includes('get-permission'), false);
    assert.equal(harness.calls.includes('resume'), false);
  }
});

test('unregisters the old tenant scope before registering a new tenant scope', async () => {
  const harness = createHarness();
  const nextSession = {
    ...session,
    accessToken: 'next-access-redacted',
    sessionId: 'session-2',
    tenantId: 'tenant-b',
  };

  await harness.coordinator.authenticate(session, { pushOptIn: true });
  await harness.coordinator.authenticate(nextSession, { pushOptIn: true });

  const transition = harness.calls.filter((call) => call?.register || call?.unregister);
  assert.deepEqual(
    transition.map((call) => [
      call.register ? 'register' : 'unregister',
      (call.register ?? call.unregister).tenantId,
    ]),
    [
      ['register', 'tenant-a'],
      ['unregister', 'tenant-a'],
      ['register', 'tenant-b'],
    ],
  );
});

test('fails closed on a tenant switch when old-scope cleanup fails', async () => {
  let unregisterAttempts = 0;
  const harness = createHarness(null, undefined, undefined, {
    unregisterCurrentDevice: async () => {
      unregisterAttempts += 1;
      return {
        ok: false,
        error: { code: 'HTTP_503', message: 'cleanup unavailable', retryable: true },
        meta: {},
      };
    },
  });
  const nextSession = { ...session, tenantId: 'tenant-b', sessionId: 'session-2' };

  await harness.coordinator.authenticate(session, { pushOptIn: true });
  const result = await harness.coordinator.authenticate(nextSession, { pushOptIn: true });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'HTTP_503');
  assert.equal(unregisterAttempts, 1);
  assert.equal(harness.calls.filter((call) => call?.register).length, 1);
});

test('turning authenticated opt-in off unregisters the known registration', async () => {
  const harness = createHarness();

  await harness.coordinator.authenticate(session, { pushOptIn: true });
  const result = await harness.coordinator.authenticate(session, { pushOptIn: false });

  assert.equal(result.ok, true);
  assert.equal(harness.calls.filter((call) => call?.unregister).length, 1);
});

test('does not clear a deferred tap on listener remount but clears it on logout', async () => {
  const harness = createHarness({ notification: notification('notification-cold') });
  await harness.coordinator.start();
  await new Promise((resolve) => setTimeout(resolve, 0));

  harness.coordinator.stop();
  assert.equal(harness.calls.includes('clear-deferred'), false);

  await harness.coordinator.logout();
  assert.equal(harness.calls.includes('clear-deferred'), true);
});

test('coalesces startup so authentication resumes a pending cold tap in order', async () => {
  let resolveLastResponse;
  const lastResponse = new Promise((resolve) => {
    resolveLastResponse = resolve;
  });
  const harness = createHarness(lastResponse);

  const startup = harness.coordinator.start();
  const authentication = harness.coordinator.authenticate(session, { pushOptIn: false });
  resolveLastResponse({ notification: notification('notification-cold') });
  await Promise.all([startup, authentication]);

  const coldIndex = harness.calls.findIndex((call) => call?.cold);
  const resumeIndex = harness.calls.findIndex((call) => call === 'resume');
  assert.notEqual(coldIndex, -1);
  assert.equal(resumeIndex > coldIndex, true);
});

test('redacts credential-shaped foreground text before handing it to UI code', async () => {
  const harness = createHarness();
  await harness.coordinator.start();
  harness.emitForeground({
    request: {
      content: {
        title: 'Bearer access-secret',
        body: 'ExponentPushToken[push-secret]',
        data: { notificationId: 'notification-live' },
      },
    },
  });

  assert.equal(JSON.stringify(harness.foregroundEvents).includes('access-secret'), false);
  assert.equal(JSON.stringify(harness.foregroundEvents).includes('push-secret'), false);
});

test('bounds nested intent traversal', () => {
  const { normalizeNativePushIntent } = loadLifecycle();
  let value = { notificationId: 'too-deep' };
  for (let depth = 0; depth < 10; depth += 1) value = { data: value };

  assert.equal(normalizeNativePushIntent(value), null);
});

test('does not register when native tap listeners cannot be installed atomically', async () => {
  const harness = createHarness(null, undefined, undefined, {
    responseListenerError: new Error('listener unavailable'),
  });

  const result = await harness.coordinator.authenticate(session, { pushOptIn: true });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'NATIVE_PUSH_UNAVAILABLE');
  assert.deepEqual(harness.removed, ['foreground']);
  assert.equal(
    harness.calls.some((call) => call?.register),
    false,
  );
  assert.equal(harness.calls.includes('get-permission'), false);
});

test('logout cleans the known registered scope even if the caller has already changed tenant', async () => {
  const harness = createHarness();
  await harness.coordinator.authenticate(session, { pushOptIn: true });

  await harness.coordinator.logout({
    ...session,
    accessToken: 'tenant-b-access-redacted',
    tenantId: 'tenant-b',
  });

  const cleanup = harness.calls.find((call) => call?.unregister)?.unregister;
  assert.equal(cleanup.tenantId, 'tenant-a');
  assert.equal(cleanup.accessToken, 'access-redacted');
});

test('deduplicates an in-flight native response across listener remount', async () => {
  let resolveWarmTap;
  let lastResponse = null;
  const warmResult = new Promise((resolve) => {
    resolveWarmTap = resolve;
  });
  const harness = createHarness(null, undefined, undefined, {
    getLastNotificationResponse: () => lastResponse,
    handleColdTap: () => warmResult,
    handleWarmTap: () => warmResult,
  });
  const response = { notification: notification('notification-remount') };

  await harness.coordinator.start();
  lastResponse = response;
  harness.emitResponse(response);
  await new Promise((resolve) => setTimeout(resolve, 0));
  harness.coordinator.stop();
  await harness.coordinator.start();

  resolveWarmTap({
    status: 'resolved',
    notificationId: 'notification-remount',
    target: {
      resourceType: 'camera',
      resourceId: 'camera-from-resolver',
      screenId: 'd05-camera-detail',
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(harness.calls.filter((call) => call?.warm).length, 1);
  assert.equal(harness.calls.filter((call) => call?.cold).length, 0);
  assert.equal(harness.routes.length, 1);
  assert.equal(harness.calls.filter((call) => call === 'clear-response').length, 1);
});

test('retains a deferred cold response until authenticated resolution is terminal', async () => {
  const response = { notification: notification('opaque-notification-deferred') };
  const harness = createHarness(response, undefined, undefined, {
    resumeDeferredTapAfterAuthentication: async () => ({
      status: 'resolved',
      notificationId: 'opaque-notification-deferred',
      target: {
        resourceType: 'alert',
        resourceId: 'alert-authorized',
        screenId: 'e03-alert-detail-investigation',
      },
    }),
  });

  await harness.coordinator.start();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.calls.filter((call) => call === 'clear-response').length, 0);

  await harness.coordinator.authenticate(session, { pushOptIn: false });
  assert.equal(harness.routes.length, 1);
  assert.equal(harness.calls.filter((call) => call === 'clear-response').length, 1);
});

test('retains a retryable native response and clears it only after terminal denial', async () => {
  const response = { notification: notification('opaque-notification-retry') };
  const harness = createHarness(response, undefined, undefined, {
    handleColdTap: async (tap) => ({
      status: 'error',
      notificationId: tap.notificationId,
      error: {
        code: 'MOBILE_UPSTREAM_UNAVAILABLE',
        message: 'Retry later.',
        retryable: true,
      },
    }),
    resumeDeferredTapAfterAuthentication: async () => ({
      status: 'error',
      notificationId: 'opaque-notification-retry',
      error: {
        code: 'MOBILE_PERMISSION_DENIED',
        message: 'Access denied.',
        retryable: false,
      },
    }),
  });

  await harness.coordinator.start();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.calls.filter((call) => call === 'clear-response').length, 0);

  await harness.coordinator.authenticate(session, { pushOptIn: false });
  assert.equal(harness.routes.length, 0);
  assert.equal(harness.calls.filter((call) => call === 'clear-response').length, 1);
});

test('deduplicates the same opaque ID from native response and universal link delivery', async () => {
  let resolveTap;
  let currentResponse = null;
  const tapResult = new Promise((resolve) => {
    resolveTap = resolve;
  });
  const harness = createHarness(null, undefined, undefined, {
    getLastNotificationResponse: () => currentResponse,
    handleWarmTap: () => tapResult,
  });
  const response = { notification: notification('opaque-notification-duplicate') };

  await harness.coordinator.start();
  currentResponse = response;
  harness.emitResponse(response);
  assert.equal(
    harness.coordinator.handleIntent(
      'https://hub.veyviz.com/notifications/opaque-notification-duplicate',
    ),
    true,
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.calls.filter((call) => call?.warm).length, 1);

  resolveTap({
    status: 'resolved',
    notificationId: 'opaque-notification-duplicate',
    target: {
      resourceType: 'camera',
      resourceId: 'camera-authorized',
      screenId: 'd05-camera-detail',
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(harness.routes.length, 1);
  assert.equal(harness.calls.filter((call) => call === 'clear-response').length, 1);
});

test('newer native response supersedes an older in-flight response without stale navigation', async () => {
  const resolvers = new Map();
  let currentResponse = null;
  const harness = createHarness(null, undefined, undefined, {
    getLastNotificationResponse: () => currentResponse,
    handleWarmTap: (tap) =>
      new Promise((resolve) => {
        resolvers.set(tap.notificationId, resolve);
      }),
  });
  const oldResponse = { notification: notification('opaque-notification-old') };
  const newResponse = { notification: notification('opaque-notification-new') };

  await harness.coordinator.start();
  currentResponse = oldResponse;
  harness.emitResponse(oldResponse);
  await new Promise((resolve) => setTimeout(resolve, 0));
  currentResponse = newResponse;
  harness.emitResponse(newResponse);

  resolvers.get('opaque-notification-old')({
    status: 'resolved',
    notificationId: 'opaque-notification-old',
    target: {
      resourceType: 'alert',
      resourceId: 'alert-old',
      screenId: 'e03-alert-detail-investigation',
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(harness.routes.length, 0);
  assert.equal(harness.calls.filter((call) => call === 'clear-response').length, 0);

  resolvers.get('opaque-notification-new')({
    status: 'resolved',
    notificationId: 'opaque-notification-new',
    target: {
      resourceType: 'alert',
      resourceId: 'alert-new',
      screenId: 'e03-alert-detail-investigation',
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.deepEqual(JSON.parse(JSON.stringify(harness.routes)), [
    {
      resourceType: 'alert',
      resourceId: 'alert-new',
      screenId: 'e03-alert-detail-investigation',
    },
  ]);
  assert.equal(harness.calls.filter((call) => call === 'clear-response').length, 1);
});

test('web app links accept only the exact approved production host', () => {
  const { normalizeNativePushIntent } = loadLifecycle();
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        normalizeNativePushIntent('https://hub.veyviz.com/mobile/notifications/alert:1'),
      ),
    ),
    { notificationId: 'alert:1' },
  );
  assert.equal(
    normalizeNativePushIntent('https://rogue.app.veyviz.com/mobile/notifications/alert:1'),
    null,
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';

import { loadServiceModule } from './mobileMediaTestLoader.mjs';

function loadRuntime() {
  // The runtime reaches for expo-secure-store at module scope; every test injects
  // its own storage, so the real native module must never be loaded here.
  return loadServiceModule('mobileNotificationTapRuntime.ts', {
    requireOverrides: { 'expo-secure-store': {} },
  }).NativeNotificationTapRuntime;
}

const session = {
  accessToken: 'access-redacted',
  refreshToken: 'refresh-redacted',
  sessionId: 'session-1',
  principalId: 'principal-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
  expiresAt: '2030-01-01T00:00:00.000Z',
};

function notification(resourceType = 'alert', resourceId = 'resource-1', overrides = {}) {
  return {
    id: 'notification-1',
    type: resourceType,
    tenantId: 'tenant-a',
    title: 'Authorized event',
    message: 'Open securely',
    source: 'Site A',
    resource: { resourceType, resourceId },
    scope: { cameraId: 'camera-1', siteId: 'site-a' },
    category: 'critical',
    severity: 'high',
    read: false,
    ...overrides,
  };
}

function resolution(resourceType = 'alert', resourceId = 'resource-1', overrides = {}) {
  return {
    ok: true,
    data: {
      notification: notification(resourceType, resourceId, overrides.notification),
      target: { resourceType, resourceId },
      ...overrides.data,
    },
    meta: {},
  };
}

function memoryStorage(seed = {}) {
  const values = new Map(Object.entries(seed));
  return {
    values,
    async getItemAsync(key) {
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      values.set(key, value);
    },
    async deleteItemAsync(key) {
      values.delete(key);
    },
  };
}

function runtimeHarness(options = {}) {
  const NativeNotificationTapRuntime = loadRuntime();
  let storedSession = options.session ?? null;
  const calls = [];
  const storage = options.storage ?? memoryStorage();
  const runtime = new NativeNotificationTapRuntime({
    sessionRuntime: { loadSession: async () => storedSession },
    pendingStorage: storage,
    currentSiteId: () => options.currentSiteId ?? 'site-a',
    clock: () => new Date(options.now ?? '2029-01-01T00:00:00.000Z'),
    api: {
      resolveNotification: async (authenticatedSession, notificationId) => {
        calls.push({ authenticatedSession, notificationId });
        const result = await (options.resolve?.(authenticatedSession, notificationId) ?? resolution());
        if (result.ok && !options.preserveNotificationId) return { ...result, data: { ...result.data, notification: { ...result.data.notification, id: notificationId } } };
        return result;
      },
    },
  });
  return {
    runtime,
    storage,
    calls,
    setSession(value) {
      storedSession = value;
    },
  };
}

test('defers an opaque cold link and resumes after authentication independent of push', async () => {
  const harness = runtimeHarness();
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        await harness.runtime.handleColdStartTap({ notificationId: 'notification-1' }),
      ),
    ),
    { status: 'deferred', notificationId: 'notification-1', source: 'cold' },
  );
  assert.equal(harness.calls.length, 0);
  harness.setSession(session);
  const result = await harness.runtime.resumeDeferredTapAfterAuthentication(session);
  assert.equal(result.status, 'resolved');
  assert.deepEqual(JSON.parse(JSON.stringify(result.target)), {
    resourceType: 'alert',
    resourceId: 'resource-1',
    screenId: 'e03-alert-detail-investigation',
    tenantId: 'tenant-a',
    siteId: 'site-a',
  });
  assert.equal(harness.runtime.isResolvedIntentCurrent(result.notificationId, result.completionGeneration), true);
  await harness.runtime.acknowledgeNavigation(result.notificationId, result.completionGeneration);
  assert.equal(harness.storage.values.has('veyviz.mobile.pending-notification.v1'), false);
});

test('a tap during secure storage I/O stays deferred until the authenticated owner resumes it', async () => {
  for (const resumeBeforeWriteCompletes of [true, false]) {
    const storage = memoryStorage();
    const write = storage.setItemAsync;
    let releaseWrite;
    let startWrite;
    const entered = new Promise(resolve => { startWrite = resolve; });
    const waitForWrite = new Promise(resolve => { releaseWrite = resolve; });
    storage.setItemAsync = async (...args) => {
      startWrite();
      await waitForWrite;
      await write(...args);
    };
    const harness = runtimeHarness({ storage });
    const tap = harness.runtime.handleColdStartTap({ notificationId: 'notification-1' });
    await entered;
    harness.setSession(session);
    let resume;
    if (resumeBeforeWriteCompletes) resume = harness.runtime.resumeDeferredTapAfterAuthentication(session);
    releaseWrite();
    assert.equal((await tap).status, 'deferred');
    resume ??= harness.runtime.resumeDeferredTapAfterAuthentication(session);
    const result = await resume;
    assert.equal(result.status, 'resolved');
    assert.equal(harness.calls.length, 1);
    await harness.runtime.acknowledgeNavigation(result.notificationId, result.completionGeneration);
    assert.equal(storage.values.has('veyviz.mobile.pending-notification.v1'), false);
  }
});
test('maps every permitted target kind with exact tenant and site scope', async () => {
  const expectedScreens = {
    alert: 'e03-alert-detail-investigation',
    camera: 'd05-camera-detail',
    recording: 'g01-recordings-browser',
    lnpr: 'f04-plate-visit-detail-standard',
  };
  for (const [kind, screenId] of Object.entries(expectedScreens)) {
    const harness = runtimeHarness({ session, resolve: () => resolution(kind, `${kind}-1`) });
    const result = await harness.runtime.handleWarmTap({ notificationId: `notification-${kind}` });
    assert.equal(result.status, 'resolved');
    assert.deepEqual(JSON.parse(JSON.stringify(result.target)), {
      resourceType: kind,
      resourceId: `${kind}-1`,
      screenId,
      tenantId: 'tenant-a',
      siteId: 'site-a',
    });
  }
});

test('accepts requester-scoped report lifecycle taps as intentional non-navigation', async () => {
  const harness = runtimeHarness({
    session,
    resolve: () =>
      resolution('report-delivery', 'delivery-job-1', {
        notification: {
          type: 'report-delivery',
          source: 'Reports',
          category: 'reports',
          severity: 'warning',
          scope: { cameraId: null, siteId: null },
        },
      }),
  });
  const result = await harness.runtime.handleWarmTap({ notificationId: 'notification-report' });

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    status: 'informational',
    notificationId: 'notification-report',
    resourceType: 'report-delivery',
  });
  assert.equal(harness.storage.values.size, 0);
});

test('restores only the bounded opaque pending id after process restart', async () => {
  const storage = memoryStorage();
  const first = runtimeHarness({ storage });
  await first.runtime.handleColdStartTap({ notificationId: 'opaque-notification' });
  const serialized = [...storage.values.values()][0];
  assert.equal(serialized.includes('resource-1'), false);
  assert.equal(serialized.includes('access-redacted'), false);

  const second = runtimeHarness({ storage, session });
  const result = await second.runtime.resumeDeferredTapAfterAuthentication(session);
  assert.equal(result.status, 'resolved');
  assert.equal(second.calls[0].notificationId, 'opaque-notification');
});

test('requires explicit site switch and re-authorizes after the handoff', async () => {
  const harness = runtimeHarness({ session, currentSiteId: 'site-b' });
  const first = await harness.runtime.handleWarmTap({ notificationId: 'notification-cross-site' });
  assert.equal(first.status, 'site-switch-required');
  assert.equal(first.target.siteId, 'site-a');
  assert.equal(harness.storage.values.size, 1);

  const resumed = await harness.runtime.resumeDeferredTapAfterSiteSwitch(session, 'site-a', { notificationId: first.notificationId, generation: first.intentGeneration });
  assert.equal(resumed.status, 'resolved');
  assert.equal(harness.calls.length, 2);
  await harness.runtime.acknowledgeNavigation(resumed.notificationId, resumed.completionGeneration);
  assert.equal(harness.storage.values.has('veyviz.mobile.pending-notification.v1'), false);
});

test('all-sites scope requires confirmation and a fresh owner read before opening', async () => {
  const harness = runtimeHarness({ session, currentSiteId: '' });
  const result = await harness.runtime.handleWarmTap({ notificationId: 'notification-all-sites' });
  assert.equal(result.status, 'site-switch-required');
  assert.equal(result.target.siteId, 'site-a');
  assert.equal(harness.calls.length, 1);
  assert.equal(harness.storage.values.size, 1);
  assert.equal((await harness.runtime.resumeDeferredTapAfterSiteSwitch(session, 'site-a', { notificationId: result.notificationId, generation: result.intentGeneration })).status, 'resolved');
  assert.equal(harness.calls.length, 2);
});

test('rejects invalid or expired notification time on initial and confirmed reads', async () => {
  for (const expiresAt of ['not-a-date', '2028-01-01T00:00:00.000Z']) {
    const h = runtimeHarness({ session, resolve: () => resolution('alert', 'alert-1', { notification: { expiresAt } }) });
    assert.equal((await h.runtime.handleWarmTap({ notificationId: 'notification-expiry' })).status, 'ignored');
  }
  let reads = 0;
  const h = runtimeHarness({ session, currentSiteId: 'site-b', resolve: () => resolution('alert', 'alert-1', { notification: { expiresAt: ++reads === 1 ? '2030-01-01T00:00:00.000Z' : '2028-01-01T00:00:00.000Z' } }) });
  const first = await h.runtime.handleWarmTap({ notificationId: 'notification-expiry' });
  assert.equal(first.status, 'site-switch-required');
  assert.equal((await h.runtime.resumeDeferredTapAfterSiteSwitch(session, 'site-a', { notificationId: first.notificationId, generation: first.intentGeneration })).status, 'ignored');
});

test('declining an older intent cannot clear or resume a newer one', async () => {
  const h = runtimeHarness({ session, currentSiteId: 'site-b' });
  const old = await h.runtime.handleWarmTap({ notificationId: 'notification-old' });
  const next = await h.runtime.handleWarmTap({ notificationId: 'notification-new' });
  assert.equal(old.status, 'site-switch-required'); assert.equal(next.status, 'site-switch-required');
  await h.runtime.discardDeferredTap(session, { notificationId: old.notificationId, generation: old.intentGeneration });
  assert.equal((await h.runtime.resumeDeferredTapAfterSiteSwitch(session, 'site-a', { notificationId: old.notificationId, generation: old.intentGeneration })).status, 'ignored');
  assert.equal((await h.runtime.resumeDeferredTapAfterSiteSwitch(session, 'site-a', { notificationId: next.notificationId, generation: next.intentGeneration })).status, 'resolved');
});

test('a resolved tap survives navigator replacement until the new owner acknowledges it', async () => {
  let resolveFirst;
  let started;
  const firstRequest = new Promise(resolve => { started = resolve; });
  const harness = runtimeHarness({ session, resolve: () => {
    if (harness.calls.length > 1) return resolution();
    started();
    return new Promise(resolve => { resolveFirst = resolve; });
  } });
  const running = harness.runtime.handleWarmTap({ notificationId: 'notification-a' });
  await firstRequest;
  resolveFirst(resolution());
  assert.equal((await running).status, 'resolved');

  const replacement = await harness.runtime.resumeDeferredTapAfterAuthentication(session);
  assert.equal(replacement.status, 'resolved');
  await harness.runtime.acknowledgeNavigation(replacement.notificationId, replacement.completionGeneration);
  assert.equal((await harness.runtime.resumeDeferredTapAfterAuthentication(session)).status, 'ignored');
  const restarted = runtimeHarness({ session, storage: harness.storage });
  assert.equal((await restarted.runtime.handleColdStartTap({ notificationId: 'notification-a' })).status, 'ignored');
  assert.equal(restarted.calls.length, 0);
});

test('acknowledging an earlier tap during a new arrival keeps the newer pending notification', async () => {
  const storage = memoryStorage();
  let release;
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const originalDelete = storage.deleteItemAsync;
  storage.deleteItemAsync = async key => {
    entered();
    await new Promise(resolve => { release = resolve; });
    await originalDelete(key);
  };
  const harness = runtimeHarness({ session, storage });
  const first = await harness.runtime.handleWarmTap({ notificationId: 'notification-a' });
  const acknowledge = harness.runtime.acknowledgeNavigation(first.notificationId, first.completionGeneration);
  await started;
  const newer = harness.runtime.handleWarmTap({ notificationId: 'notification-b' });
  release();
  await acknowledge;
  const second = await newer;
  assert.equal(second.status, 'resolved');
  assert.equal(harness.runtime.isResolvedIntentCurrent(first.notificationId, first.completionGeneration), false);
  assert.equal(harness.runtime.isResolvedIntentCurrent(second.notificationId, second.completionGeneration), true);
  assert.equal(JSON.parse(storage.values.get('veyviz.mobile.pending-notification.v1')).notificationId, 'notification-b');
});

test('an explicitly discarded native tap does not replay after restart', async () => {
  const harness = runtimeHarness();
  await harness.runtime.handleColdStartTap({ notificationId: 'notification-discard' });
  await harness.runtime.clearDeferredTap(true);
  const restarted = runtimeHarness({ session, storage: harness.storage });
  assert.equal((await restarted.runtime.handleColdStartTap({ notificationId: 'notification-discard' })).status, 'ignored');
  assert.equal(restarted.calls.length, 0);
});
test('rejects cross-tenant and mismatched target responses', async () => {
  const wrongId = runtimeHarness({ session, preserveNotificationId: true, resolve: () => resolution('alert', 'alert-1') });
  assert.equal((await wrongId.runtime.handleWarmTap({ notificationId: 'other-notification' })).status, 'ignored');
  const crossTenant = runtimeHarness({
    session,
    resolve: () => resolution('alert', 'alert-1', { notification: { tenantId: 'tenant-b' } }),
  });
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(await crossTenant.runtime.handleWarmTap({ notificationId: 'notification-x' })),
    ),
    { status: 'ignored', reason: 'cross-tenant-target' },
  );

  const confusedTarget = runtimeHarness({
    session,
    resolve: () => ({
      ...resolution('alert', 'alert-1'),
      data: {
        notification: notification('alert', 'alert-2'),
        target: { resourceType: 'camera', resourceId: 'camera-1' },
      },
    }),
  });
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        await confusedTarget.runtime.handleWarmTap({ notificationId: 'notification-y' }),
      ),
    ),
    { status: 'ignored', reason: 'no-permitted-target' },
  );
});

test('rejects a restored pending tap bound to another account or session', async () => {
  const storage = memoryStorage();
  const first = runtimeHarness({ storage, session, currentSiteId: 'site-b' });
  await first.runtime.handleWarmTap({ notificationId: 'notification-bound' });
  const otherSession = { ...session, principalId: 'principal-2', sessionId: 'session-2' };
  const second = runtimeHarness({ storage, session: otherSession });
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(await second.runtime.resumeDeferredTapAfterAuthentication(otherSession)),
    ),
    { status: 'ignored', reason: 'stale-session' },
  );
  assert.equal(storage.values.size, 0);
});

test('expires stale pending ids and rejects expired sessions before network resolution', async () => {
  const storage = memoryStorage({
    'veyviz.mobile.pending-notification.v1': JSON.stringify({
      version: 1,
      notificationId: 'notification-old',
      source: 'cold',
      createdAt: Date.parse('2028-01-01T00:00:00.000Z'),
    }),
  });
  const stale = runtimeHarness({ storage, session });
  assert.deepEqual(
    JSON.parse(JSON.stringify(await stale.runtime.resumeDeferredTapAfterAuthentication(session))),
    { status: 'ignored', reason: 'no-pending-tap' },
  );

  const expiredSession = { ...session, expiresAt: '2028-01-01T00:00:00.000Z' };
  const expired = runtimeHarness({ session: expiredSession });
  const result = await expired.runtime.handleWarmTap({ notificationId: 'notification-expired' });
  assert.equal(result.status, 'error');
  assert.equal(result.error.code, 'MOBILE_SESSION_EXPIRED');
  assert.equal(expired.calls.length, 0);
});

test('retains retryable failures and clears terminal denial or explicit cancellation', async () => {
  let retryable = true;
  const harness = runtimeHarness({
    session,
    resolve: () => ({
      ok: false,
      error: {
        code: retryable ? 'MOBILE_UPSTREAM_UNAVAILABLE' : 'MOBILE_PERMISSION_DENIED',
        message: 'Resolution unavailable.',
        retryable,
      },
      meta: {},
    }),
  });
  assert.equal(
    (await harness.runtime.handleWarmTap({ notificationId: 'notification-retry' })).status,
    'error',
  );
  assert.equal(harness.storage.values.size, 1);
  retryable = false;
  assert.equal(
    (await harness.runtime.resumeDeferredTapAfterAuthentication(session)).status,
    'error',
  );
  assert.equal(harness.storage.values.size, 0);

  const cancelled = runtimeHarness();
  await cancelled.runtime.handleColdStartTap({ notificationId: 'notification-cancel' });
  await cancelled.runtime.clearDeferredTap();
  assert.equal(cancelled.storage.values.size, 0);
});

test('newer intent supersedes an older in-flight resolver without stale navigation', async () => {
  const NativeNotificationTapRuntime = loadRuntime();
  const resolvers = [];
  const runtime = new NativeNotificationTapRuntime({
    sessionRuntime: { loadSession: async () => session },
    pendingStorage: memoryStorage(),
    currentSiteId: () => 'site-a',
    clock: () => new Date('2029-01-01T00:00:00.000Z'),
    api: {
      resolveNotification: async (_session, id) =>
        new Promise((resolve) => resolvers.push({ id, resolve })),
    },
  });
  const oldResult = runtime.handleWarmTap({ notificationId: 'notification-old' });
  await new Promise((resolve) => setImmediate(resolve));
  const newResult = runtime.handleWarmTap({ notificationId: 'notification-new' });
  await new Promise((resolve) => setImmediate(resolve));
  resolvers[0].resolve(resolution('alert', 'alert-old'));
  assert.deepEqual(JSON.parse(JSON.stringify(await oldResult)), {
    status: 'ignored',
    reason: 'no-pending-tap',
  });
  resolvers[1].resolve(resolution('alert', 'alert-new', { notification: { id: 'notification-new' } }));
  assert.equal((await newResult).status, 'resolved');
});

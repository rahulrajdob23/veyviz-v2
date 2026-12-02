import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const {
  navigationActionForTapResult,
  notificationIdFromResponse,
  startNotificationTapListener,
} = loadServiceModule('../redesign-v2/navigation/notificationTapListener.ts', {
  requireOverrides: {
    '../../services/mobileNotificationTapRuntime': {},
    './linking': loadServiceModule('../redesign-v2/navigation/linking.ts'),
  },
});

function response(notificationId, identifier = 'response-1') {
  return {
    notification: {
      request: { identifier, content: { data: { notificationId } } },
    },
  };
}

function notifications(cold = null) {
  let listener;
  let removed = false;
  let cleared = 0;
  return {
    source: {
      async getLastNotificationResponseAsync() {
        return cold;
      },
      async clearLastNotificationResponseAsync() {
        cleared += 1;
      },
      addNotificationResponseReceivedListener(next) {
        listener = next;
        return { remove: () => (removed = true) };
      },
    },
    warm(value) {
      listener(value);
    },
    state() {
      return { cleared, removed };
    },
  };
}

function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('handles the last response as one bounded cold-start intent without clearing native state', async () => {
  const native = notifications(response('notification-cold'));
  const calls = [];
  const stop = startNotificationTapListener({
    notifications: native.source,
    runtime: {
      async handleColdStartTap(tap) {
        calls.push(['cold', tap]);
        return { status: 'deferred', notificationId: tap.notificationId, source: 'cold' };
      },
      async handleWarmTap() {
        throw new Error('warm handler must not run');
      },
    },
    onResult: (result) => calls.push(['result', result]),
  });
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['cold', { notificationId: 'notification-cold' }],
    [
      'result',
      { status: 'deferred', notificationId: 'notification-cold', source: 'cold' },
    ],
  ]);
  assert.equal(native.state().cleared, 0);
  stop();
  assert.equal(native.state().removed, true);
});

test('keeps a newer warm response when the initial native lookup returns later', async () => {
  const native = notifications();
  const calls = [];
  let complete;
  native.source.getLastNotificationResponseAsync = () => new Promise((resolve) => { complete = resolve; });
  const stop = startNotificationTapListener({
    notifications: native.source,
    runtime: {
      async handleColdStartTap(tap) { calls.push(tap.notificationId); },
      async handleWarmTap(tap) {
        calls.push(tap.notificationId);
        return { status: 'deferred', notificationId: tap.notificationId, source: 'warm' };
      },
    },
    onResult: () => {},
  });
  native.warm(response('new'));
  complete(response('old'));
  await tick();
  assert.deepEqual(calls, ['new']);
  assert.equal(native.state().cleared, 0);
  stop();
});

test('handles a foreground response through the warm tap path', async () => {
  const native = notifications();
  const calls = [];
  startNotificationTapListener({
    notifications: native.source,
    runtime: {
      async handleColdStartTap() {
        throw new Error('cold handler must not run');
      },
      async handleWarmTap(tap) {
        calls.push(tap.notificationId);
        return { status: 'ignored', reason: 'no-permitted-target' };
      },
    },
    onResult: (result) => calls.push(result.status),
  });
  native.warm(response('notification-warm', 'response-warm'));
  await tick();
  assert.deepEqual(calls, ['notification-warm', 'ignored']);
});

test('coalesces duplicate provider envelopes by owner notification ID while preserving distinct IDs', async () => {
  const native = notifications(); const calls = []; let finish;
  startNotificationTapListener({ notifications: native.source, runtime: {
    async handleColdStartTap() { throw new Error('unexpected cold'); },
    async handleWarmTap(tap) { calls.push(tap.notificationId); if (tap.notificationId === 'same') return new Promise(resolve => { finish = resolve; }); return { status: 'deferred', notificationId: tap.notificationId, source: 'warm' }; },
  }, onResult: () => {} });
  native.warm(response('same', 'provider-1')); native.warm(response('same', 'provider-2'));
  assert.deepEqual(calls, ['same']); finish({ status: 'deferred', notificationId: 'same', source: 'warm' }); await tick();
  native.warm(response('same', 'provider-3')); native.warm(response('different', 'provider-4')); await tick();
  assert.deepEqual(calls, ['same', 'different']);
});

test('a confirmed site navigation acknowledges the same notification to the same listener', async () => {
  const native = notifications(); let calls = 0; let listener;
  listener = startNotificationTapListener({ notifications: native.source, runtime: {
    async handleColdStartTap() { throw new Error('unexpected cold'); },
    async handleWarmTap(tap) { calls++; return { status: 'site-switch-required', notificationId: tap.notificationId, intentGeneration: 1, target: { siteId: 'site-a' } }; },
  }, onResult: async result => { if (result.status === 'site-switch-required') listener.markConsumed(result.notificationId); } });
  native.warm(response('note-a', 'provider-1')); await tick();
  native.warm(response('note-a', 'provider-2')); await tick(); assert.equal(calls, 1); listener();
});

test('keeps a queued site navigation in flight until navigation acknowledges or releases it', async () => {
  const native = notifications(); let calls = 0;
  const listener = startNotificationTapListener({ notifications: native.source, runtime: {
    async handleColdStartTap() { throw new Error('unexpected cold'); },
    async handleWarmTap(tap) { calls++; return { status: 'site-switch-required', notificationId: tap.notificationId, intentGeneration: calls, target: { siteId: 'site-a' } }; },
  }, onResult: () => 'pending-navigation' });
  native.warm(response('note-a', 'one')); await tick(); native.warm(response('note-a', 'two')); await tick(); assert.equal(calls, 1);
  listener.release('note-a'); native.warm(response('note-a', 'three')); await tick(); assert.equal(calls, 2);
  listener.markConsumed('note-a'); native.warm(response('note-a', 'four')); await tick(); assert.equal(calls, 2); listener();
});

test('real runtime and listener keep a newer site intent when an older prompt is declined', async () => {
  const Runtime = loadServiceModule('mobileNotificationTapRuntime.ts', { requireOverrides: { 'expo-secure-store': {} } }).NativeNotificationTapRuntime;
  const session = { tenantId: 'tenant-a', principalId: 'actor-a', sessionId: 'session-a' };
  const storage = { value: null, async getItemAsync() { return this.value; }, async setItemAsync(_k, v) { this.value = v; }, async deleteItemAsync() { this.value = null; } };
  const runtime = new Runtime({ pendingStorage: storage, currentSiteId: () => 'site-b', sessionRuntime: { loadSession: async () => session }, api: {
    resolveNotification: async (_session, id) => ({ ok: true, data: { notification: { id, tenantId: 'tenant-a', scope: { siteId: 'site-a' }, resource: { resourceType: 'alert', resourceId: id } }, target: { resourceType: 'alert', resourceId: id } } }),
  } });
  const native = notifications(); let release; let newer; let listener;
  listener = startNotificationTapListener({ notifications: native.source, runtime, onResult: async result => {
    if (result.status !== 'site-switch-required') return;
    if (result.notificationId === 'old') { await new Promise(resolve => { release = resolve; }); await runtime.discardDeferredTap(session, { notificationId: result.notificationId, generation: result.intentGeneration }); }
    else newer = result;
  } });
  native.warm(response('old', 'one')); await tick(); native.warm(response('new', 'two')); await tick();
  assert.equal(newer.notificationId, 'new'); release(); await tick();
  const accepted = await runtime.resumeDeferredTapAfterSiteSwitch(session, 'site-a', { notificationId: newer.notificationId, generation: newer.intentGeneration });
  assert.equal(accepted.status, 'resolved'); assert.equal(accepted.target.resourceId, 'new');
  listener.markConsumed('new'); native.warm(response('new', 'three')); await tick(); listener();
});

test('malformed response data is ignored before it reaches authorization', async () => {
  const malformed = [
    null,
    {},
    response(''),
    response('../notification'),
    { notification: { request: { content: { data: { notificationId: 42 } } } } },
  ];
  for (const value of malformed) assert.equal(notificationIdFromResponse(value), undefined);

  const native = notifications();
  let calls = 0;
  startNotificationTapListener({
    notifications: native.source,
    runtime: {
      async handleColdStartTap() {
        calls += 1;
      },
      async handleWarmTap() {
        calls += 1;
      },
    },
    onResult: () => {
      calls += 1;
    },
  });
  for (const value of malformed) native.warm(value);
  await tick();
  assert.equal(calls, 0);
});

test('only an authorized resolved target becomes the existing nested navigation action', () => {
  assert.equal(
    navigationActionForTapResult({ status: 'ignored', reason: 'cross-tenant-target' }),
    null,
  );
  assert.equal(
    navigationActionForTapResult({
      status: 'error',
      notificationId: 'notification-1',
      error: { code: 'MOBILE_PERMISSION_DENIED', message: 'Denied.', retryable: false },
    }),
    null,
  );
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        navigationActionForTapResult({
          status: 'resolved',
          notificationId: 'notification-1',
          target: {
            resourceType: 'alert',
            resourceId: 'alert-1',
            screenId: 'e03-alert-detail-investigation',
            tenantId: 'tenant-a',
            siteId: 'site-a',
          },
        }),
      ),
    ),
    {
      name: 'Tabs',
      params: {
        screen: 'Alerts',
        params: { screen: 'AlertDetail', params: { alertId: 'alert-1' } },
      },
    },
  );
});

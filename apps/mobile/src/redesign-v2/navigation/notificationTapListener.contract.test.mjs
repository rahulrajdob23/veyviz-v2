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

test('handles the last response as one bounded cold-start intent and clears it', async () => {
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
  assert.equal(native.state().cleared, 1);
  stop();
  assert.equal(native.state().removed, true);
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

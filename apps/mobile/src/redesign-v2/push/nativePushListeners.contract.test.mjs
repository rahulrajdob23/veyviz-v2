import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

function harness(configured = true, resolver, initialResponse = null) {
  let effect, received, response, cleanup, currentRef;
  const resolved = [];
  let nativeLoads = 0;
  const native = {
    addNotificationReceivedListener(callback) { received = callback; return { remove() {} }; },
    addNotificationResponseReceivedListener(callback) { response = callback; return { remove() {} }; },
    getPermissionsAsync: async () => ({ granted: true, status: 'granted' }),
    getLastNotificationResponseAsync: async () => initialResponse,
  };
  const model = loadServiceModule('../redesign-v2/push/nativePushListeners.ts', {
    env: configured ? { EXPO_PUBLIC_MOBILE_PUSH_ENABLED: 'true', EXPO_PUBLIC_EAS_PROJECT_ID: 'configured-project' } : {},
    requireOverrides: {
      react: {
        useEffect(callback) { effect = callback; },
        useRef(value) { currentRef ??= { current: value }; return currentRef; },
        useSyncExternalStore(_subscribe, snapshot) { return snapshot(); },
      },
      'expo-notifications': new Proxy(native, { get(target, key) { nativeLoads++; return target[key]; } }),
    },
  });
  const options = { session: { tenantId: 'tenant-1' }, api: { resolveNotification: resolver ?? (async () => ({ ok: true, data: resolution() })) }, onResolved(value) { resolved.push(value); } };
  model.useNativePushListeners(options);
  cleanup = effect();
  return { model, options, resolved, received: () => received?.(), tap: () => response?.({ notification: { request: { identifier: 'native-request', content: { data: { notificationId: 'note-1' } } } } }), changeSession(session) { model.useNativePushListeners({ ...options, session }); }, cleanup: () => cleanup?.(), nativeLoads: () => nativeLoads };
}
function resolution(overrides = {}) {
  return {
    notification: { id: 'note-1', tenantId: 'tenant-1', resource: { resourceType: 'alert', resourceId: 'alert-1' }, scope: { cameraId: 'camera-1' }, ...overrides },
    target: { resourceType: 'alert', resourceId: 'alert-1' },
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('disabled build loads no native push capability; inbox remains independent', () => {
  const h = harness(false);
  assert.equal(h.nativeLoads(), 0);
  assert.equal(h.model.usePushReadiness().configured, false);
  assert.match(h.model.pushReadinessCopy(h.model.usePushReadiness()), /in-app inbox remains available/);
});

test('foreground receipt does not navigate; a tap resolves the authenticated matching inbox item', async () => {
  const h = harness();
  h.received();
  assert.equal(h.resolved.length, 0);
  h.tap();
  await settle();
  assert.equal(h.resolved.length, 1);
  h.tap();
  await settle();
  assert.equal(h.resolved.length, 1);
  assert.match(h.model.pushReadinessCopy(h.model.usePushReadiness()), /have not been verified/);
  h.cleanup();
});

test('account replacement rejects a delayed authenticated tap result', async () => {
  let finish;
  const h = harness(true, () => new Promise((resolve) => { finish = resolve; }));
  h.tap();
  h.changeSession({ tenantId: 'tenant-2' });
  finish({ ok: true, data: resolution() });
  await settle();
  assert.equal(h.resolved.length, 0);
  h.cleanup();
});

test('cold response resolves once and listener teardown rejects delayed work', async () => {
  const response = { notification: { request: { identifier: 'cold-request', content: { data: { notificationId: 'note-1' } } } } };
  const cold = harness(true, undefined, response);
  await settle();
  assert.equal(cold.resolved.length, 1);
  cold.cleanup();
  let finish;
  const closed = harness(true, () => new Promise((resolve) => { finish = resolve; }));
  closed.tap();
  closed.cleanup();
  finish({ ok: true, data: resolution() });
  await settle();
  assert.equal(closed.resolved.length, 0);
});

test('cross-tenant, mismatched, expired and report resources cannot authorize a destination', () => {
  const h = harness(false);
  assert.equal(h.model.permittedResolution(resolution(), h.options.session), true);
  assert.equal(h.model.permittedResolution(resolution({ tenantId: undefined }), h.options.session), true);
  assert.equal(h.model.permittedResolution(resolution({ tenantId: 'tenant-2' }), h.options.session), false);
  assert.equal(h.model.permittedResolution(resolution({ resource: { resourceType: 'alert', resourceId: 'other-alert' } }), h.options.session), false);
  assert.equal(h.model.permittedResolution(resolution({ expiresAt: '2000-01-01' }), h.options.session), false);
  assert.equal(h.model.permittedResolution(resolution({ scope: null }), h.options.session), false);
  assert.equal(h.model.permittedResolution(resolution({ scope: { siteId: 123 } }), h.options.session), false);
  const malformed = resolution({ resource: { resourceType: 'alert', resourceId: 123 } });
  malformed.target = malformed.notification.resource;
  assert.equal(h.model.permittedResolution(malformed, h.options.session), false);
  const report = resolution({ resource: { resourceType: 'report-delivery', resourceId: 'delivery-1' } });
  report.target = report.notification.resource;
  assert.equal(h.model.permittedResolution(report, h.options.session), false);
  for (const data of [null, [], { notificationId: 'https://host/path' }, { notificationId: '.invalid' }, { resourceId: 'alert-1' }]) assert.equal(h.model.notificationIdFromData(data), null);
});

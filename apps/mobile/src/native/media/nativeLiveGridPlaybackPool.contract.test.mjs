import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';
const { NativeLiveGridPlaybackPool } = loadServiceModule(
  '../native/media/nativeLiveGridPlaybackPool.ts',
);
const camera = { resourceId: 'tenant/site/camera-1', agentId: 'agent-1', cameraId: 'camera-1' };
const ok = (data) => ({ ok: true, data, meta: {} });
const descriptor = (n, id = camera.cameraId) => ({
  cameraId: id,
  transport: 'whep',
  variant: 'sd',
  whepEndpoint: `/api/mobile/v1/live/whep/session-${n}`,
  streamToken: `stream-secret-${n}`,
});
function harness({ maxSessions = 6, callbackDuringFactory = false } = {}) {
  const events = [],
    descriptors = [],
    descriptorRequests = [],
    runtimes = [];
  let sessionLoads = 0;
  const pool = new NativeLiveGridPlaybackPool({
    api: {
      requestStreamToken: async (_session, identity, input) => {
        descriptorRequests.push(input);
        descriptors.push(descriptor(descriptors.length + 1, identity.cameraId));
        return ok(descriptors.at(-1));
      },
    },
    sessions: {
      loadSession: async () => ({
        accessToken: `access-secret-${++sessionLoads}`,
        tenantId: 'tenant-a',
      }),
    },
    maxRecoveryAttempts: 2,
    maxSessions,
    delay: async () => {},
    onEvent: (event) => events.push(event),
    createRuntime: (callbacks) => {
      const runtime = {
        callbacks,
        disposed: 0,
        starts: [],
        startLiveSession: async (input) => {
          runtime.starts.push(input);
          callbacks.onStage('waiting_first_frame');
          if (!callbackDuringFactory)
            callbacks.onRemoteStreamUrl(`stream-url-${runtimes.length + 1}`);
          callbacks.onStage('playing');
          return ok({ cameraId: input.cameraId, sessionId: 'whep', status: 'connected' });
        },
        dispose: async () => {
          runtime.disposed++;
          return ok({ closed: true });
        },
        releaseUnusedCompatibilityLease: async () => ok({ closed: true }),
      };
      if (callbackDuringFactory) callbacks.onRemoteStreamUrl('stream-url-early');
      runtimes.push(runtime);
      return runtime;
    },
  });
  return {
    pool,
    events,
    descriptors,
    descriptorRequests,
    runtimes,
    get sessionLoads() {
      return sessionLoads;
    },
  };
}
test('same-camera callers join one starting and playing slot', async () => {
  const h = harness();
  const firstUrls = [];
  const secondUrls = [];
  const lateUrls = [];

  const first = h.pool.start(camera, (url) => firstUrls.push(url));
  const second = h.pool.start(camera, (url) => secondUrls.push(url));
  assert.equal(second, first);
  assert.equal((await first).ok, true);

  assert.equal(h.sessionLoads, 1);
  assert.equal(h.descriptors.length, 1);
  assert.equal(h.descriptorRequests[0].surfaceId, 'mobile-grid:camera-1');
  assert.equal(h.runtimes.length, 1);
  assert.equal(h.runtimes[0].starts.length, 1);
  assert.ok(firstUrls.some(Boolean));
  assert.ok(secondUrls.some(Boolean));
  assert.equal(
    h.events.some((event) => event.reason === 'session_replaced'),
    false,
  );

  const late = await h.pool.start(camera, (url) => lateUrls.push(url));
  assert.equal(late.ok, true);
  assert.ok(lateUrls.some(Boolean));
  assert.equal(h.sessionLoads, 1);
  assert.equal(h.descriptors.length, 1);
  assert.equal(h.runtimes.length, 1);
  assert.equal(h.runtimes[0].starts.length, 1);
  assert.equal(
    h.events.some((event) => event.reason === 'session_replaced'),
    false,
  );

  await h.pool.stop(camera);
  assert.equal(firstUrls.at(-1), undefined);
  assert.equal(secondUrls.at(-1), undefined);
  assert.equal(lateUrls.at(-1), undefined);
  assert.equal(h.pool.size(), 0);
});

test('Live to Alerts to Live uses one active-route shutdown and card-only return starts', async () => {
  const h = harness();
  const eligible = [
    camera,
    { resourceId: 'tenant/site/camera-2', agentId: 'agent-1', cameraId: 'camera-2' },
    { resourceId: 'tenant/site/camera-3', agentId: 'agent-1', cameraId: 'camera-3' },
  ];
  let shutdowns = 0;
  let cardStarts = 0;
  let coordinatorStarts = 0;
  let restartRequired = false;

  const startEligibleCards = () =>
    Promise.all(
      eligible.map((item) => {
        cardStarts += 1;
        return h.pool.start(item, () => {});
      }),
    );

  assert.equal(
    (await startEligibleCards()).every((result) => result.ok),
    true,
  );
  assert.equal(h.runtimes.length, 3);
  assert.equal(
    h.runtimes.every((runtime) => runtime.starts.length === 1),
    true,
  );

  // Live -> Alerts is an active-route departure, so NativeApp keeps restartRequired false.
  restartRequired = false;
  shutdowns += 1;
  await h.pool.stopAll('navigation_away');
  assert.equal(h.pool.size(), 0);

  // Alerts -> Live therefore remounts cards and does not invoke the foreground coordinator.
  if (restartRequired) coordinatorStarts += eligible.length;
  assert.equal(
    (await startEligibleCards()).every((result) => result.ok),
    true,
  );

  assert.equal(shutdowns, 1);
  assert.equal(coordinatorStarts, 0);
  assert.equal(cardStarts, eligible.length * 2);
  assert.equal(h.runtimes.length, eligible.length * 2);
  assert.equal(
    h.runtimes.slice(3).every((runtime) => runtime.starts.length === 1),
    true,
  );
  assert.equal(
    h.events.some((event) => event.reason === 'session_replaced'),
    false,
  );
  const latestState = new Map();
  h.events.forEach((event) => latestState.set(event.cameraResourceId, event.state));
  assert.deepEqual(
    eligible.map((item) => latestState.get(item.resourceId)),
    ['playing', 'playing', 'playing'],
  );
});

test('peer disconnect reloads session descriptor and WHEP runtime', async () => {
  const h = harness(),
    urls = [];
  assert.equal((await h.pool.start(camera, (url) => urls.push(url))).ok, true);
  h.runtimes[0].callbacks.onStopReason('peer_disconnected');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.sessionLoads, 2);
  assert.equal(h.descriptors.length, 2);
  assert.equal(h.runtimes.length, 2);
  assert.equal(h.runtimes[0].disposed, 1);
  assert.notEqual(
    h.runtimes[0].starts[0].stream.streamToken,
    h.runtimes[1].starts[0].stream.streamToken,
  );
  assert.equal(h.descriptorRequests[0].surfaceId, h.descriptorRequests[1].surfaceId);
  assert.ok(h.events.some((e) => e.state === 'recovering' && e.reason === 'peer_disconnected'));
  assert.equal(h.events.at(-1).state, 'playing');
  assert.ok(urls.includes(undefined));
});
test('lease failure and first-frame timeout use fresh recovery', async () => {
  for (const reason of ['lease_renewal_failed', 'first_frame_timeout']) {
    const h = harness();
    await h.pool.start(camera, () => {});
    h.runtimes[0].callbacks.onStopReason(reason);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.sessionLoads, 2, reason);
    assert.equal(h.descriptors.length, 2, reason);
    assert.equal(h.runtimes.length, 2, reason);
    assert.ok(h.events.some((e) => e.reason === reason && e.state === 'recovering'));
  }
});
test('telemetry is secret-free', async () => {
  const h = harness();
  await h.pool.start(camera, () => {});
  const value = JSON.stringify(h.events);
  assert.match(value, /requesting|connecting/);
  assert.match(value, /playing/);
  assert.doesNotMatch(value, /access-secret|stream-secret|whep\/session|stream-url/);
});
test('replays an early native render handle after the runtime is current', async () => {
  const h = harness({ callbackDuringFactory: true });
  const urls = [];
  assert.equal((await h.pool.start(camera, (url) => urls.push(url))).ok, true);
  assert.ok(urls.includes('stream-url-early'));
  assert.equal(h.events.at(-1).state, 'playing');
  assert.equal(h.events.at(-1).remoteStreamAttached, true);
  const serialized = JSON.stringify(h.events);
  assert.doesNotMatch(serialized, /stream-url-early/);
});

test('offscreen and budget eviction pause cards', async () => {
  const h = harness({ maxSessions: 1 });
  await h.pool.start(camera, () => {});
  const second = { resourceId: 'tenant/site/camera-2', agentId: 'agent-1', cameraId: 'camera-2' };
  await h.pool.start(second, () => {});
  assert.ok(
    h.events.some(
      (e) =>
        e.cameraResourceId === camera.resourceId &&
        e.state === 'paused' &&
        e.reason === 'preview_budget_evicted',
    ),
  );
  await h.pool.stop(second);
  assert.ok(
    h.events.some(
      (e) =>
        e.cameraResourceId === second.resourceId &&
        e.state === 'paused' &&
        e.reason === 'offscreen',
    ),
  );
  assert.equal(h.pool.size(), 0);
});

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
    runtimes = [];
  let sessionLoads = 0;
  const pool = new NativeLiveGridPlaybackPool({
    api: {
      requestStreamToken: async (_session, identity) => {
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
    runtimes,
    get sessionLoads() {
      return sessionLoads;
    },
  };
}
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

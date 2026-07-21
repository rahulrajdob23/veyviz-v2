import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { fileURLToPath } from 'node:url';

const sourcePath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'liveLifecycleCoordinator.ts',
);
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, {
  module,
  exports: module.exports,
  require: (id) => {
    if (id === './liveTelemetry') return { traceMobileLiveEvent: () => {} };
    throw new Error(`unexpected import ${id}`);
  },
  Set,
  Map,
  Promise,
});
const { NativeLiveLifecycleCoordinator } = module.exports;

const camera = (n) => ({ resourceId: `tenant/site/camera-${n}`, cameraId: `camera-${n}` });
const target = (n) => ({ camera: camera(n), onRemoteStreamUrl: () => {} });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function harness({ deferredStop = false, startResult } = {}) {
  const starts = [],
    stops = [],
    stopAll = [],
    states = [],
    traces = [];
  let resolveStop;
  const gate = deferredStop
    ? new Promise((resolve) => {
        resolveStop = resolve;
      })
    : Promise.resolve();
  const pool = {
    start: async (item, observer) => {
      starts.push({ item, observer });
      if (startResult?.ok !== false) observer(`native://${item.cameraId}`);
      return startResult ?? { ok: true };
    },
    stop: async (item, reason) => {
      stops.push({ item, reason });
    },
    stopAll: async (reason) => {
      stopAll.push(reason);
      await gate;
    },
  };
  const coordinator = new NativeLiveLifecycleCoordinator({
    pool,
    onState: (state) => states.push(state),
    trace: (event, context) => traces.push({ event, context }),
  });
  return { coordinator, starts, stops, stopAll, states, traces, resolveStop };
}

test('background closes and coalesced foreground waits before one fresh restart', async () => {
  const h = harness({ deferredStop: true });
  await h.coordinator.setVisibleCameras('live_grid', [target(1)]);
  const background = h.coordinator.handleAppStateChange('background');
  const foregroundA = h.coordinator.handleAppStateChange('active');
  const foregroundB = h.coordinator.handleActivityResume();
  await tick();
  assert.equal(h.starts.length, 1);
  h.resolveStop();
  await Promise.all([background, foregroundA, foregroundB]);
  assert.equal(h.starts.length, 2);
  assert.equal(h.coordinator.activeCount(), 1);
});

test('one camera shared by surfaces is neither duplicated nor falsely offscreen', async () => {
  const h = harness();
  await h.coordinator.setVisibleCameras('dashboard', [target(1)]);
  await h.coordinator.setVisibleCameras('live_grid', [target(1)]);
  await h.coordinator.setVisibleCameras('dashboard', []);
  assert.equal(h.starts.length, 1);
  assert.equal(h.stops.length, 0);
});

test('delivers stream handles and lifecycle snapshots without marking track arrival as playing', async () => {
  const h = harness();
  const urls = [];
  const snapshots = [];
  const unsubscribe = h.coordinator.subscribe((snapshot) => snapshots.push(snapshot));
  await h.coordinator.setVisibleCameras('live_grid', [
    { camera: camera(1), onRemoteStreamUrl: (url) => urls.push(url) },
  ]);
  assert.deepEqual(urls, ['native://camera-1']);
  assert.equal(snapshots.at(-1).state, 'requesting');
  unsubscribe();
});

test('shared preview budget is five and eviction is paused', async () => {
  const h = harness();
  await h.coordinator.setVisibleCameras('live_grid', [1, 2, 3, 4, 5, 6].map(target));
  assert.equal(h.starts.length, 5);
  await h.coordinator.setVisibleCameras('fullscreen', [target(6)]);
  assert.equal(h.starts.length, 6);
  assert.equal(h.stops[0].reason, 'preview_budget_evicted');
  assert.equal(
    h.states.some((state) => state.reason === 'preview_budget_evicted' && state.state === 'paused'),
    true,
  );
});

test('network recovery creates fresh starts', async () => {
  const h = harness();
  await h.coordinator.setVisibleCameras('live_grid', [target(1), target(2)]);
  await h.coordinator.setNetworkAvailable(false);
  assert.equal(h.stopAll.at(-1), 'network_unavailable');
  assert.equal(h.coordinator.snapshot(camera(1).resourceId).state, 'offline');
  await h.coordinator.setNetworkAvailable(true);
  assert.equal(h.starts.length, 4);
});

test('old generation callback cannot mutate the restarted session', async () => {
  const h = harness();
  await h.coordinator.setVisibleCameras('live_grid', [target(1)]);
  const oldObserver = h.starts[0].observer;
  await h.coordinator.handleAppStateChange('background');
  await h.coordinator.handleAppStateChange('active');
  const count = h.states.length;
  oldObserver('native://stale');
  assert.equal(h.states.length, count);
  h.starts[1].observer('native://fresh');
  h.coordinator.handlePlaybackState(camera(1).resourceId, 'playing');
  assert.equal(h.coordinator.snapshot(camera(1).resourceId).state, 'playing');
});

test('permission failure is terminal until manual retry', async () => {
  const h = harness({
    startResult: { ok: false, error: { code: 'MOBILE_PERMISSION_DENIED', retryable: false } },
  });
  await h.coordinator.setVisibleCameras('fullscreen', [target(1)]);
  assert.equal(h.coordinator.snapshot(camera(1).resourceId).reason, 'permission_denied');
  await h.coordinator.handleAppStateChange('background');
  await h.coordinator.handleAppStateChange('active');
  assert.equal(h.starts.length, 1);
  await h.coordinator.retry(camera(1).resourceId);
  assert.equal(h.starts.length, 2);
  assert.equal(h.traces.at(-1).event, 'recovery_failed');
  assert.equal(h.traces.at(-1).context.reason, 'permission_denied');
});

test('emits exact activity, app-state, shutdown and visible-set telemetry', async () => {
  const h = harness();
  await h.coordinator.setVisibleCameras('dashboard', [target(1)]);
  await h.coordinator.handleActivityPause();
  await h.coordinator.handleActivityResume();
  await h.coordinator.handleAppStateChange('background');
  await h.coordinator.handleAppStateChange('active');
  const events = h.traces.map((trace) => trace.event);
  for (const expected of [
    'visible_camera_set_computed',
    'activity_on_pause',
    'activity_on_resume',
    'appstate_background',
    'appstate_active',
    'live_shutdown_started',
    'live_shutdown_completed',
    'recovery_started',
    'recovery_succeeded',
  ])
    assert.equal(events.includes(expected), true, expected);
  assert.equal(JSON.stringify(h.traces).includes('native://'), false);
});

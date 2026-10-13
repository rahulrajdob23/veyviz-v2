import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const module = loadServiceModule('mobileMediaHandoffRuntime.ts');
const session = { accessToken: 'access-secret', tenantId: 'tenant-a' };

function runtime(overrides = {}) {
  let apiCalls = 0;
  const api = new Proxy(
    {},
    {
      get: () => async () => {
        apiCalls += 1;
        throw new Error('unexpected API call');
      },
    },
  );
  const remembered = [];
  const value = new module.NativeMobileMediaHandoffRuntime({
    api,
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async (id, handoff) =>
        remembered.push({ id, handoff }),
    },
    selectionRuntime: {
      resolveSelectionHandle: () => ({ ok: true, data: 'recording-1', meta: {} }),
    },
    ...overrides,
  });
  return { value, apiCalls: () => apiCalls, remembered };
}

test('export download and share hand only the authenticated session and identifiers to native runtime', async () => {
  const calls = [];
  const { value, apiCalls } = runtime({
    exportDownloadRuntime: {
      downloadCompletedExport: async (input) => {
        calls.push(['download', input]);
        return {
          ok: true,
          data: {
            exportId: input.exportId,
            recordingId: input.recordingId,
            status: 'downloaded',
            generatedAt: '2026-07-13T00:00:00.000Z',
          },
          meta: {},
        };
      },
      shareCompletedExport: async (input) => {
        calls.push(['share', input]);
        return {
          ok: true,
          data: {
            exportId: input.exportId,
            recordingId: input.recordingId,
            status: 'shared',
            generatedAt: '2026-07-13T00:00:00.000Z',
          },
          meta: {},
        };
      },
    },
  });
  const downloaded = await value.downloadCompletedRecordingExport({
    recordingId: 'recording-1',
    exportId: 'job-1',
  });
  const shared = await value.shareCompletedRecordingExport({
    recordingId: 'recording-1',
    exportId: 'job-1',
  });
  assert.equal(downloaded.ok, true);
  assert.equal(shared.ok, true);
  assert.equal(apiCalls(), 0);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['download', { session, recordingId: 'recording-1', exportId: 'job-1' }],
    ['share', { session, recordingId: 'recording-1', exportId: 'job-1' }],
  ]);
  assert.doesNotMatch(JSON.stringify(calls), /downloadToken|signed.*url|bucket|object/i);
});

test('starts and polls a bounded non-watermarked MP4 export through the mobile API', async () => {
  const calls = [];
  const { value } = runtime({
    api: {
      startExport: async (...args) => {
        calls.push(['start', ...args]);
        return {
          ok: true,
          data: { id: 'job-1', recordingId: 'recording-1', status: 'queued' },
          meta: {},
        };
      },
      getExportStatus: async (...args) => {
        calls.push(['status', ...args]);
        return {
          ok: true,
          data: {
            id: 'job-1',
            recordingId: 'recording-1',
            status: 'running',
            progress: { percent: 40 },
          },
          meta: {},
        };
      },
    },
    clock: () => new Date('2026-07-13T00:00:00.000Z'),
  });

  const started = await value.startRecordingExport({
    recordingId: 'recording-1',
    format: 'mp4',
    includeWatermark: false,
    idempotencyKey: 'export-key-1',
  });
  const status = await value.getRecordingExportStatus({
    recordingId: 'recording-1',
    exportId: 'job-1',
  });

  assert.equal(started.ok, true);
  assert.equal(started.data.exportId, 'job-1');
  assert.equal(started.data.status, 'queued');
  assert.equal(status.ok, true);
  assert.equal(status.data.status, 'running');
  assert.equal(status.data.progress.percent, 40);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['start', session, 'recording-1', { idempotencyKey: 'export-key-1' }],
    ['status', session, 'recording-1', 'job-1'],
  ]);
  assert.doesNotMatch(JSON.stringify([started, status]), /bucket|object|gs:\/\/|signed.*url/i);
});

test('live playback obtains an SD descriptor and hands it only to the native WHEP runtime', async () => {
  const calls = [];
  const descriptor = {
    cameraId: 'camera-1',
    transport: 'whep',
    variant: 'sd',
    whepEndpoint: '/api/mobile/v1/live/whep/tenants/tenant-a/agents/agent-1/camera-1/sd/whep',
    streamToken: 'short-lived-ticket',
    expiresAt: '2026-07-13T00:01:00.000Z',
    expiresInSec: 60,
  };
  const { value, remembered } = runtime({
    api: {
      requestStreamToken: async (...args) => {
        calls.push(['api', ...args]);
        return { ok: true, data: descriptor, meta: {} };
      },
    },
    liveWhepRuntime: {
      startLiveSession: async (input) => {
        calls.push(['whep', input]);
        return {
          ok: true,
          data: {
            cameraId: 'camera-1',
            sessionId: 'session-1',
            status: 'connected',
            transport: 'whep',
          },
          meta: {},
        };
      },
    },
  });

  const result = await value.prepareLivePlayback({
    cameraId: 'camera-1',
    quality: 'auto',
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.playbackVariant, 'whep');
  assert.equal(result.data.quality, 'sd');
  assert.equal(calls[0][0], 'api');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].slice(1))), [
    session,
    'camera-1',
    { quality: 'sd' },
  ]);
  assert.equal(calls[1][0], 'whep');
  assert.equal(calls[1][1].stream, descriptor);
  assert.deepEqual(JSON.parse(JSON.stringify(remembered)), [
    {
      id: 'live:camera-1',
      handoff: { cameraId: 'camera-1', kind: 'live', status: 'connected' },
    },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /short-lived-ticket|whepEndpoint|url|uri|path/i);
});

test('live playback retries one transient compatibility-start failure', async () => {
  let requests = 0;
  let starts = 0;
  const descriptor = {
    cameraId: 'camera-2',
    transport: 'whep',
    variant: 'sd_h264',
    whepEndpoint: '/api/mobile/v1/live/whep/tenants/tenant-a/agents/agent-1/camera-2/sd_h264/whep',
    streamToken: 'short-lived-ticket',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    expiresInSec: 60,
    compatibilityLease: {
      leaseId: 'sdh_2',
      expiresAt: new Date(Date.now() + 90_000).toISOString(),
      renewAfterMs: 45_000,
    },
  };
  const { value } = runtime({
    api: {
      requestStreamToken: async () => {
        requests += 1;
        return requests === 1
          ? {
              ok: false,
              error: {
                code: 'MOBILE_UPSTREAM_UNAVAILABLE',
                message: 'Compatible stream is preparing.',
                retryable: true,
              },
              meta: {},
            }
          : { ok: true, data: descriptor, meta: {} };
      },
    },
    liveWhepRuntime: {
      startLiveSession: async () => {
        starts += 1;
        return {
          ok: true,
          data: {
            cameraId: 'camera-2',
            sessionId: 'session-2',
            status: 'connected',
            transport: 'whep',
          },
          meta: {},
        };
      },
    },
  });

  const result = await value.prepareLivePlayback({ cameraId: 'camera-2' });

  assert.equal(result.ok, true);
  assert.equal(requests, 2);
  assert.equal(starts, 1);
  assert.doesNotMatch(JSON.stringify(result), /lease|ticket|endpoint/i);
});

test('recording playback opens an authenticated progressive runtime and persists no URL or token', async () => {
  const playbackCalls = [];
  const { value, remembered } = runtime({
    recordingPlaybackRuntime: {
      startPlayback: async (input) => {
        playbackCalls.push(input);
        return { ok: true, data: { recordingId: input.recordingId, status: 'ready' }, meta: {} };
      },
      clear: () => {},
    },
  });
  const result = await value.prepareRecordingPlayback({ selectionHandle: 'opaque-selection' });
  assert.equal(result.ok, true);
  assert.equal(result.data.playbackVariant, 'authenticated-progressive-proxy');
  assert.equal(playbackCalls[0].recordingId, 'recording-1');
  assert.equal(playbackCalls[0].session, session);
  assert.deepEqual(JSON.parse(JSON.stringify(remembered)), [
    {
      id: 'opaque-selection',
      handoff: { recordingId: 'recording-1', kind: 'clip', status: 'ready' },
    },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /access-secret|url|uri|path|token/i);
});

test('original clip download, share, and thumbnail remain distinct actions', async () => {
  const calls = [];
  const state = (status, kind = 'clip') => ({
    ok: true,
    data: {
      recordingId: 'recording-1',
      kind,
      status,
      fileName: `recording-1.${kind === 'clip' ? 'mp4' : 'jpg'}`,
      expiresAt: '2026-07-13T00:05:00.000Z',
      generatedAt: '2026-07-13T00:00:00.000Z',
    },
    meta: {},
  });
  const { value } = runtime({
    recordingMediaRuntime: {
      downloadOriginalClip: async () => {
        calls.push('download');
        return state('downloaded');
      },
      shareOriginalClip: async () => {
        calls.push('share');
        return state('shared');
      },
      cacheThumbnail: async () => {
        calls.push('thumbnail');
        return state('cached', 'thumbnail');
      },
      cleanupExpiredPrivateFiles: async () => {},
      clearPrivateMedia: async () => {},
    },
  });
  assert.equal(
    (await value.downloadOriginalRecordingClip({ selectionHandle: 'opaque' })).data.status,
    'downloaded',
  );
  assert.equal(
    (await value.shareOriginalRecordingClip({ selectionHandle: 'opaque' })).data.status,
    'shared',
  );
  assert.equal(
    (await value.prepareRecordingThumbnail({ selectionHandle: 'opaque' })).data.kind,
    'thumbnail',
  );
  assert.deepEqual(calls, ['download', 'share', 'thumbnail']);
});

test('handoff lifecycle hooks expire or clear private media', async () => {
  const calls = [];
  const { value } = runtime({
    recordingMediaRuntime: {
      cleanupExpiredPrivateFiles: async () => calls.push('expire'),
      clearPrivateMedia: async () => calls.push('clear'),
    },
  });
  await value.handleAppStateChange('active');
  await value.handleAppStateChange('background');
  await value.handleNavigationAway();
  await value.dispose();
  assert.deepEqual(calls, ['expire', 'clear', 'clear', 'clear']);
});

test('safe state strips accidental media secrets', () => {
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        module.stripSensitiveMediaState({
          handoffId: 'opaque',
          resourceType: 'recording',
          resourceId: 'recording-1',
          status: 'ready',
          token: 'secret',
          url: 'https://storage.invalid/private',
          generatedAt: 'now',
        }),
      ),
    ),
    {
      handoffId: 'opaque',
      resourceType: 'recording',
      resourceId: 'recording-1',
      status: 'ready',
      generatedAt: 'now',
    },
  );
});

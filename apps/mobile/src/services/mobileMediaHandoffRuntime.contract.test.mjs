import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

function loadTypeScriptModule(sourcePath, cache = new Map()) {
  const resolvedPath = path.resolve(sourcePath);
  if (cache.has(resolvedPath)) {
    return cache.get(resolvedPath).exports;
  }

  const source = fs.readFileSync(resolvedPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: resolvedPath,
  }).outputText;
  const module = { exports: {} };
  cache.set(resolvedPath, module);

  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) {
      return nodeRequire(specifier);
    }

    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    const candidatePath = fs.existsSync(candidate) ? candidate : `${candidate}.ts`;
    return loadTypeScriptModule(candidatePath, cache);
  };

  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    console,
    Date,
    process: { env: {} },
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

const mediaModule = loadTypeScriptModule(
  path.join(currentDir, 'mobileMediaHandoffRuntime.ts'),
);

const session = {
  accessToken: 'access-token-1',
  refreshToken: 'refresh-token-1',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
};

function ok(data, meta = { requestId: 'req-1' }) {
  return { ok: true, data, meta };
}

test('prepares live playback through stream-token BFF and stores token only in memory', async () => {
  const remembered = [];
  const calls = [];
  const runtime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      requestStreamToken: async (receivedSession, cameraId, input) => {
        calls.push({ receivedSession, cameraId, input });
        return ok({
          token: 'opaque-stream-token',
          cameraId,
          quality: input.quality,
          playbackVariant: 'webrtc',
          playbackStatus: 'ready',
          expiresAt: '2026-07-08T00:15:00.000Z',
          expiresInSec: 900,
        });
      },
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async (id, handoff) => {
        remembered.push({ id, handoff });
        return true;
      },
    },
    clock: () => new Date('2026-07-08T00:00:00.000Z'),
  });

  const result = await runtime.prepareLivePlayback({
    cameraId: 'camera-1',
    quality: 'hd',
    ttlSeconds: 900,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {
      receivedSession: session,
      cameraId: 'camera-1',
      input: { quality: 'hd', ttlSeconds: 900 },
    },
  ]);
  assert.equal(remembered.length, 1);
  assert.equal(remembered[0].id, 'live:camera-1');
  assert.equal(remembered[0].handoff.token, 'opaque-stream-token');
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    handoffId: 'live:camera-1',
    resourceType: 'camera',
    resourceId: 'camera-1',
    status: 'ready',
    playbackStatus: 'ready',
    playbackVariant: 'webrtc',
    quality: 'hd',
    expiresAt: '2026-07-08T00:15:00.000Z',
    expiresInSec: 900,
    generatedAt: '2026-07-08T00:00:00.000Z',
  });
  assert.equal(result.data.token, undefined);
});

test('starts native WHEP session after stream-token handoff when runtime is configured', async () => {
  const remembered = [];
  const whepCalls = [];
  const runtime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      requestStreamToken: async (_receivedSession, cameraId) =>
        ok({
          token: 'opaque-stream-token',
          cameraId,
          quality: 'auto',
          playbackVariant: 'sd',
          playbackStatus: 'ready',
          expiresAt: '2026-07-08T00:15:00.000Z',
          expiresInSec: 900,
        }),
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async (id, handoff) => {
        remembered.push({ id, handoff });
        return true;
      },
    },
    liveWhepRuntime: {
      startLiveSession: async (input) => {
        whepCalls.push(input);
        return ok({
          cameraId: input.cameraId,
          sessionId: 'whep-session-1',
          status: 'connected',
          transport: 'whep',
        });
      },
    },
    clock: () => new Date('2026-07-08T00:00:00.000Z'),
  });

  const result = await runtime.prepareLivePlayback({ cameraId: 'camera-1' });

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(whepCalls)), [
    {
      session,
      cameraId: 'camera-1',
      streamToken: 'opaque-stream-token',
    },
  ]);
  assert.equal(remembered[0].handoff.liveSessionId, 'whep-session-1');
  assert.equal(remembered[0].handoff.liveSessionStatus, 'connected');
  assert.equal(result.data.liveSessionStatus, 'connected');
  assert.equal(result.data.token, undefined);
  assert.equal(result.data.liveSessionId, undefined);
});

test('does not call BFF when no native session is available', async () => {
  const calls = [];
  const runtime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      requestStreamToken: async () => {
        calls.push('stream');
        return ok({});
      },
    },
    sessionRuntime: {
      loadSession: async () => null,
      rememberMediaHandoffForCurrentViewOnly: async () => true,
    },
  });

  const result = await runtime.prepareLivePlayback({ cameraId: 'camera-1' });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UNAUTHENTICATED');
  assert.deepEqual(calls, []);
});

test('fails closed and does not remember raw stream or storage references', async () => {
  const remembered = [];
  const runtime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      requestStreamToken: async () =>
        ok({
          token: 'opaque-stream-token',
          internalStream: 'rtsp://camera.internal/live',
        }),
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async (id, handoff) => {
        remembered.push({ id, handoff });
        return true;
      },
    },
  });

  const result = await runtime.prepareLivePlayback({ cameraId: 'camera-1' });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
  assert.deepEqual(remembered, []);
  assert.equal(
    mediaModule.validateSafeNativeMediaHandoff({
      downloadUrl: 'https://storage.googleapis.com/private.mp4?X-Goog-Signature=abc',
    }).ok,
    false,
  );
  assert.equal(
    mediaModule.validateSafeNativeMediaHandoff({ url: '/api/mobile/v1/media/1' }).ok,
    false,
  );
});

test('recording playback uses an opaque handle bound to native-held BFF selection', async () => {
  const remembered = [];
  const calls = [];
  const runtime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      requestRecordingPlaybackToken: async (_session, recordingId, input) => {
        calls.push({ recordingId, input });
        return ok({
          token: 'recording-token',
          tokenType: 'veyviz-mobile-recording-playback',
          recordingId,
          playbackStatus: 'ready',
          playbackVariant: 'mp4-proxy',
          expiresAt: '2026-07-08T00:10:00.000Z',
        });
      },
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async (id, handoff) => {
        remembered.push({ id, handoff });
        return true;
      },
    },
    selectionRuntime: {
      resolveSelectionHandle: (handle, resourceType) =>
        handle === 'media-selection-v1_nonce-recording-0001' && resourceType === 'recording'
          ? ok('recording-1')
          : { ok: false, error: { code: 'MOBILE_VALIDATION_FAILED', message: 'stale', retryable: false }, meta: {} },
    },
    clock: () => new Date('2026-07-08T00:00:00.000Z'),
  });
  const pendingRuntime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      requestRecordingPlaybackToken: async () => ok({}),
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async () => true,
    },
    selectionRuntime: {
      resolveSelectionHandle: () => ok('recording-2'),
    },
  });

  const result = await runtime.prepareRecordingPlayback({
    selectionHandle: 'media-selection-v1_nonce-recording-0001',
  });
  const pending = await pendingRuntime.prepareRecordingPlayback({
    selectionHandle: 'media-selection-v1_nonce-recording-0002',
  });
  const directId = await runtime.prepareRecordingPlayback({ recordingId: 'recording-1' });

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {
      recordingId: 'recording-1',
      input: { playbackVariant: 'mp4-proxy' },
    },
  ]);
  assert.equal(remembered[0].id, 'media-selection-v1_nonce-recording-0001');
  assert.equal(remembered[0].handoff.token, 'recording-token');
  assert.equal(result.data.token, undefined);
  assert.equal(result.data.handoffId, 'media-selection-v1_nonce-recording-0001');
  assert.equal(result.data.playbackVariant, 'mp4-proxy');
  assert.equal(pending.ok, false);
  assert.equal(pending.error.code, 'MOBILE_ACTION_BACKEND_PENDING');
  assert.equal(directId.ok, false);
  assert.equal(directId.error.code, 'MOBILE_VALIDATION_FAILED');
});

test('recording export uses BFF job flow and returns only safe job state', async () => {
  const calls = [];
  const runtime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      startExport: async (receivedSession, recordingId, input) => {
        calls.push({ receivedSession, recordingId, input });
        return ok({
          jobId: 'export-job-1',
          recordingId,
          status: 'queued',
          format: input.format,
          includeWatermark: input.includeWatermark,
          requestedAt: '2026-07-08T00:01:00.000Z',
        });
      },
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async () => {
        throw new Error('export jobs are not media handoffs');
      },
    },
    clock: () => new Date('2026-07-08T00:00:00.000Z'),
  });

  const result = await runtime.startRecordingExport({
    recordingId: 'recording-1',
    idempotencyKey: 'export-recording-1',
    format: 'mp4',
    includeWatermark: true,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {
      receivedSession: session,
      recordingId: 'recording-1',
      input: {
        idempotencyKey: 'export-recording-1',
        format: 'mp4',
        includeWatermark: true,
      },
    },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    exportId: 'export-job-1',
    recordingId: 'recording-1',
    status: 'queued',
    progress: { phase: 'queued', percent: 0 },
    format: 'mp4',
    includeWatermark: true,
    requestedAt: '2026-07-08T00:01:00.000Z',
    generatedAt: '2026-07-08T00:00:00.000Z',
  });
});

test('recording export status polls BFF and returns only safe status state', async () => {
  const calls = [];
  const runtime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      getExportStatus: async (receivedSession, recordingId, exportId) => {
        calls.push({ receivedSession, recordingId, exportId });
        return ok({
          jobId: exportId,
          recordingId,
          status: 'running',
          progress: { phase: 'running', percent: 40 },
          format: 'mp4',
          includeWatermark: true,
          requestedAt: '2026-07-08T00:01:00.000Z',
          updatedAt: '2026-07-08T00:02:00.000Z',
        });
      },
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async () => true,
    },
    clock: () => new Date('2026-07-08T00:03:00.000Z'),
  });

  const result = await runtime.getRecordingExportStatus({
    recordingId: 'recording-1',
    exportId: 'export-job-1',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {
      receivedSession: session,
      recordingId: 'recording-1',
      exportId: 'export-job-1',
    },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    exportId: 'export-job-1',
    recordingId: 'recording-1',
    status: 'running',
    progress: { phase: 'running', percent: 40 },
    format: 'mp4',
    includeWatermark: true,
    requestedAt: '2026-07-08T00:01:00.000Z',
    updatedAt: '2026-07-08T00:02:00.000Z',
    generatedAt: '2026-07-08T00:03:00.000Z',
  });
});

test('completed recording export downloads through native-only token handoff', async () => {
  const calls = [];
  const runtime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      getExportStatus: async (receivedSession, recordingId, exportId) => {
        calls.push({ kind: 'status', receivedSession, recordingId, exportId });
        return ok({
          jobId: exportId,
          recordingId,
          status: 'completed',
          progress: { phase: 'completed', percent: 100 },
          format: 'mp4',
        });
      },
      requestRecordingExportDownloadToken: async (
        receivedSession,
        recordingId,
        exportId,
      ) => {
        calls.push({ kind: 'token', receivedSession, recordingId, exportId });
        return ok({
          token: 'opaque-export-download-token',
          tokenType: 'veyviz-mobile-recording-export-download',
          recordingId,
          jobId: exportId,
          downloadStatus: 'ready',
        });
      },
    },
    exportDownloadRuntime: {
      downloadCompletedExport: async (input) => {
        calls.push({ kind: 'download', ...input });
        return ok({
          exportId: input.exportId,
          recordingId: input.recordingId,
          status: 'downloaded',
          fileName: 'recording-1-job-1.mp4',
          bytesWritten: 1024,
          generatedAt: '2026-07-08T00:04:00.000Z',
        });
      },
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async () => {
        throw new Error('export downloads are not media handoffs');
      },
    },
    clock: () => new Date('2026-07-08T00:04:00.000Z'),
  });

  const result = await runtime.downloadCompletedRecordingExport({
    recordingId: 'recording-1',
    exportId: 'export-job-1',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    exportId: 'export-job-1',
    recordingId: 'recording-1',
    status: 'downloaded',
    fileName: 'recording-1-job-1.mp4',
    bytesWritten: 1024,
    generatedAt: '2026-07-08T00:04:00.000Z',
  });
  assert.equal(calls[2].downloadToken, 'opaque-export-download-token');
  assert.doesNotMatch(JSON.stringify(result), /opaque-export-download-token|url|uri|path|gs:\/\//i);
});

test('completed recording export shares through native-only downloaded export boundary', async () => {
  const calls = [];
  const runtime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      getExportStatus: async (receivedSession, recordingId, exportId) => {
        calls.push({ kind: 'status', receivedSession, recordingId, exportId });
        return ok({
          jobId: exportId,
          recordingId,
          status: 'completed',
          progress: { phase: 'completed', percent: 100 },
          format: 'mp4',
        });
      },
      requestRecordingExportDownloadToken: async (_session, recordingId, exportId) => {
        calls.push({ kind: 'token', recordingId, exportId });
        return ok({ token: 'opaque-export-share-token' });
      },
    },
    exportDownloadRuntime: {
      downloadCompletedExport: async () => {
        throw new Error('share should not request a new download');
      },
      shareCompletedExport: async (input) => {
        calls.push({ kind: 'share', ...input });
        return ok({
          exportId: input.exportId,
          recordingId: input.recordingId,
          status: 'shared',
          fileName: 'recording-1-job-1.mp4',
          generatedAt: '2026-07-08T00:05:00.000Z',
        });
      },
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async () => {
        throw new Error('export shares are not media handoffs');
      },
    },
    clock: () => new Date('2026-07-08T00:05:00.000Z'),
  });

  const result = await runtime.shareCompletedRecordingExport({
    recordingId: 'recording-1',
    exportId: 'export-job-1',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    exportId: 'export-job-1',
    recordingId: 'recording-1',
    status: 'shared',
    fileName: 'recording-1-job-1.mp4',
    generatedAt: '2026-07-08T00:05:00.000Z',
  });
  assert.deepEqual(calls.map((call) => call.kind), ['status', 'token', 'share']);
  assert.equal(calls[2].downloadToken, 'opaque-export-share-token');
  assert.doesNotMatch(JSON.stringify(result), /token|url|uri|path|gs:\/\//i);
});
test('recording export download fails closed before requesting token when unsafe or incomplete', async () => {
  let tokenRequests = 0;
  const noDownloaderRuntime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      getExportStatus: async () => {
        throw new Error('status should not be loaded without downloader');
      },
      requestRecordingExportDownloadToken: async () => {
        tokenRequests += 1;
        return ok({ token: 'unexpected' });
      },
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async () => true,
    },
  });

  const noDownloader = await noDownloaderRuntime.downloadCompletedRecordingExport({
    recordingId: 'recording-1',
    exportId: 'export-job-1',
  });
  assert.equal(noDownloader.ok, false);
  assert.equal(noDownloader.error.code, 'MOBILE_ACTION_BACKEND_PENDING');
  assert.equal(tokenRequests, 0);

  const incompleteRuntime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      getExportStatus: async () =>
        ok({
          jobId: 'export-job-1',
          recordingId: 'recording-1',
          status: 'running',
        }),
      requestRecordingExportDownloadToken: async () => {
        tokenRequests += 1;
        return ok({ token: 'unexpected' });
      },
    },
    exportDownloadRuntime: {
      downloadCompletedExport: async () => {
        throw new Error('download should not start before completion');
      },
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async () => true,
    },
  });
  const incomplete = await incompleteRuntime.downloadCompletedRecordingExport({
    recordingId: 'recording-1',
    exportId: 'export-job-1',
  });
  assert.equal(incomplete.ok, false);
  assert.equal(incomplete.error.code, 'MOBILE_ACTION_BACKEND_PENDING');
  assert.equal(tokenRequests, 0);
});

test('recording export download rejects unsafe token or downloader metadata', async () => {
  const unsafeTokenRuntime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      getExportStatus: async () =>
        ok({
          jobId: 'export-job-1',
          recordingId: 'recording-1',
          status: 'completed',
        }),
      requestRecordingExportDownloadToken: async () =>
        ok({
          token: 'opaque-export-download-token',
          signedUrl: 'https://storage.googleapis.com/private/export.mp4',
        }),
    },
    exportDownloadRuntime: {
      downloadCompletedExport: async () => {
        throw new Error('download should not start for unsafe token payload');
      },
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async () => true,
    },
  });
  const unsafeToken = await unsafeTokenRuntime.downloadCompletedRecordingExport({
    recordingId: 'recording-1',
    exportId: 'export-job-1',
  });
  assert.equal(unsafeToken.ok, false);
  assert.equal(unsafeToken.error.code, 'MOBILE_VALIDATION_FAILED');

  const unsafeDownloadRuntime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      getExportStatus: async () =>
        ok({
          jobId: 'export-job-1',
          recordingId: 'recording-1',
          status: 'completed',
        }),
      requestRecordingExportDownloadToken: async () =>
        ok({ token: 'opaque-export-download-token' }),
    },
    exportDownloadRuntime: {
      downloadCompletedExport: async () =>
        ok({
          exportId: 'export-job-1',
          recordingId: 'recording-1',
          status: 'downloaded',
          localUri: 'file:///tmp/export.mp4',
        }),
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async () => true,
    },
  });
  const unsafeDownload = await unsafeDownloadRuntime.downloadCompletedRecordingExport({
    recordingId: 'recording-1',
    exportId: 'export-job-1',
  });
  assert.equal(unsafeDownload.ok, false);
  assert.equal(unsafeDownload.error.code, 'MOBILE_VALIDATION_FAILED');
});

test('recording export fails closed when backend returns storage references', async () => {
  const runtime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      startExport: async () =>
        ok({
          jobId: 'export-job-1',
          exportObjectRef: 'gs://private-bucket/export.mp4',
        }),
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async () => true,
    },
  });

  const result = await runtime.startRecordingExport({
    recordingId: 'recording-1',
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
  assert.equal(
    mediaModule.validateSafeNativeMediaHandoff({
      jobId: 'export-job-1',
      exportObjectRef: 'recordings/export-job-1.mp4',
    }).ok,
    false,
  );
  assert.equal(
    mediaModule.validateSafeNativeMediaHandoff({
      jobId: 'export-job-1',
      proxy_path: '/api/mobile/v1/media/export-job-1',
    }).ok,
    false,
  );
  assert.equal(
    mediaModule.validateSafeNativeMediaHandoff({
      jobId: 'export-job-1',
      storageKey: 'recordings/export-job-1.mp4',
    }).ok,
    false,
  );

  const statusRuntime = new mediaModule.NativeMobileMediaHandoffRuntime({
    api: {
      getExportStatus: async () =>
        ok({
          jobId: 'export-job-1',
          downloadUrl: 'https://storage.googleapis.com/private/export.mp4',
        }),
    },
    sessionRuntime: {
      loadSession: async () => session,
      rememberMediaHandoffForCurrentViewOnly: async () => true,
    },
  });
  const statusResult = await statusRuntime.getRecordingExportStatus({
    recordingId: 'recording-1',
    exportId: 'export-job-1',
  });
  assert.equal(statusResult.ok, false);
  assert.equal(statusResult.error.code, 'MOBILE_VALIDATION_FAILED');
});

test('does not infer media selections by scanning sanitized screen state', () => {
  const attentionState = {
    needsAttention: [{ cameraId: 'camera-critical-1', status: 'offline' }],
  };
  const recordingsState = {
    items: [
      {
        recordingId: 'recording-1',
        cameraId: 'camera-1',
      },
    ],
  };

  assert.equal(
    mediaModule.resolvePrimaryCameraIdFromScreenState(attentionState),
    undefined,
  );
  assert.equal(
    mediaModule.resolvePrimaryRecordingIdFromScreenState(recordingsState),
    undefined,
  );
  assert.equal(
    mediaModule.resolvePrimaryCameraIdFromScreenState({
      sites: [{ id: 'site-1' }],
      floors: [{ id: 'floor-1' }],
      zones: [{ id: 'zone-1' }],
    }),
    undefined,
  );
  assert.equal(
    mediaModule.resolvePrimaryCameraIdFromScreenState({
      floors: [{ id: 'floor-1', cameras: [{ id: 'camera-stable-1' }] }],
    }),
    undefined,
  );
  assert.equal(
    mediaModule.resolvePrimaryCameraIdFromScreenState({
      needsAttention: [{ cameraId: 'camera-critical-1' }],
      floors: [{ id: 'floor-1', cameras: [{ id: 'camera-stable-1' }] }],
    }),
    undefined,
  );
  assert.equal(
    mediaModule.resolvePrimaryRecordingIdFromScreenState({
      items: [{ recordingId: 'recording-1' }, { recordingId: 'recording-2' }],
    }),
    undefined,
  );
});

test('safe media state strips accidental sensitive fields before UI exposure', () => {
  const safe = mediaModule.stripSensitiveMediaState({
    handoffId: 'live:camera-1',
    resourceType: 'camera',
    resourceId: 'camera-1',
    status: 'ready',
    token: 'must-not-return',
    url: 'must-not-return',
    playbackStatus: 'ready',
    expiresInSec: 900,
  });

  assert.deepEqual(JSON.parse(JSON.stringify(safe)), {
    handoffId: 'live:camera-1',
    resourceType: 'camera',
    resourceId: 'camera-1',
    status: 'ready',
    playbackStatus: 'ready',
    expiresInSec: 900,
  });

  const exportSafe = mediaModule.stripSensitiveExportState({
    exportId: 'export-job-1',
    recordingId: 'recording-1',
    status: 'completed',
    progress: { phase: 'completed', percent: 100 },
    exportObjectRef: 'must-not-return',
    downloadUrl: 'must-not-return',
    generatedAt: '2026-07-08T00:00:00.000Z',
  });
  assert.deepEqual(JSON.parse(JSON.stringify(exportSafe)), {
    exportId: 'export-job-1',
    recordingId: 'recording-1',
    status: 'completed',
    progress: { phase: 'completed', percent: 100 },
    generatedAt: '2026-07-08T00:00:00.000Z',
  });
});
